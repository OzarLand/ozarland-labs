/** The storage behind Cinder: which backends `cinder-volume` has, which ones work, and where a volume goes. */
import { arrayHostName, arrayVolumeName, controllerUp, iqnOf, pathsLostSince, usedInArray, PATH_TIMEOUT } from './array.ts';
import { addRbd, available, cinderRefusal, glanceStores, poolStops, glanceRefusal, removeRbd, secretRefusal, volumeName } from './ceph.ts';
import { runningNova, setting, textOf } from './deployed.ts';
import { agentOf, writeLog } from './hosts.ts';
import type { CloudState, DeployedContainer, Host, Server, Volume, VolumeType } from './types.ts';

const GIB = 1024 ** 3;

export interface Backend {
  /** Its section in `cinder.conf`. */
  name: string;
  kind: 'lvm' | 'rbd' | 'pure' | 'other';
  /** `volume_backend_name`, which the types of volumes ask for. */
  label: string;
  conf: string;
}

/** The cloud has more than the disk of one server: each backend then has a life of its own. */
export const hasStorage = (state: CloudState) => Boolean(state.deployment?.in_service && (state.ceph || state.array));

const holderOf = (state: CloudState): [string, DeployedContainer] | undefined => {
  const [host, place] = Object.entries(state.deployment?.hosts ?? {}).find(([, h]) => 'cinder_volume' in h.containers) ?? [];
  return host && place ? [host, place.containers.cinder_volume!] : undefined;
};

export function backendsOf(state: CloudState): Backend[] {
  const [, container] = holderOf(state) ?? [];
  const conf = textOf(state.deployment!, container?.loaded['/etc/cinder/cinder.conf']) ?? '';
  const names = (setting(conf, 'DEFAULT', 'enabled_backends') ?? '').split(',').map((s) => s.trim()).filter(Boolean);
  return names.map((name) => {
    const driver = setting(conf, name, 'volume_driver') ?? '';
    const kind = /RBDDriver$/.test(driver) ? 'rbd' : /PureISCSIDriver$/.test(driver) ? 'pure' : /LVMVolumeDriver$/.test(driver) ? 'lvm' : 'other';
    return { name, kind, label: setting(conf, name, 'volume_backend_name') ?? name, conf };
  });
}
export const backendNamed = (state: CloudState, name: string | undefined) => (hasStorage(state) ? backendsOf(state).find((b) => b.name === name) : undefined);

/** The driver meets its storage: what stops it, in its own words. */
export function backendRefusal(state: CloudState, b: Backend, now: number): string | undefined {
  if (b.kind === 'rbd') return cinderRefusal(state, now, b.name);
  if (b.kind !== 'pure') return 'This backend is not simulated.';
  const { array } = state;
  const [, container] = holderOf(state)!;
  if (!array || !container.image_name?.endsWith(`:${array.image_tag}`)) return "cinder.volume.drivers.pure.PureDriverException: Missing 'py-pure-client' python module, ensure the library is installed and available.";
  const [address, token] = [setting(b.conf, b.name, 'san_ip') ?? '', setting(b.conf, b.name, 'pure_api_token') ?? ''];
  const answers = address === array.address && array.controllers.some((c) => controllerUp(c, now));
  return answers && array.users.some((u) => u.token === token) ? undefined : `self.do_setup failed to set up primary array: ${address}`;
}

/** `glance_store/driver.py`: it goes on without a way to add images, until its next start. */
export const GLANCE_REFUSED = (why: string) => `WARNING glance_store.driver Failed to configure store correctly: Store rbd could not be configured correctly. Reason: ${why} Disabling add method.`;

/** What a container could open when it started. It does not try again later. */
export function openedStorage(state: CloudState, container: string, now: number): string[] | undefined {
  if (!hasStorage(state)) return undefined;
  if (container === 'glance_api') return state.ceph && glanceStores(state).names.includes('rbd') && !glanceRefusal(state, now, false) ? ['rbd'] : [];
  if (container !== 'cinder_volume') return undefined;
  return backendsOf(state).filter((b) => !backendRefusal(state, b, now)).map((b) => b.name);
}

/** A container that needs a storage has just read its files. */
export function noteOpened(state: CloudState, name: string, container: DeployedContainer, now: number): void {
  const opened = openedStorage(state, name, now);
  if (!opened) return;
  container.opened = opened;
  if (name === 'cinder_volume') writeDrivers(state, container, now);
  else if (glanceStores(state).names.includes('rbd') && !opened.length) (container.log ??= []).push({ at: now + 5000, text: GLANCE_REFUSED(glanceRefusal(state, now, false)!) });
}

/** `cinder-volume` starts: its log says what each driver met. */
function writeDrivers(state: CloudState, container: DeployedContainer, at: number): void {
  const log = (container.log ??= []);
  for (const b of backendsOf(state)) {
    const why = backendRefusal(state, b, at);
    if (!why) log.push({ at: at + 4000, text: 'INFO cinder.volume.manager Driver initialization completed successfully.' });
    else {
      log.push({ at: at + 12_000, text: `${b.kind === 'pure' && why.startsWith('self.') ? 'WARNING cinder.volume.drivers.pure' : 'ERROR cinder.volume.manager'} ${why}` });
      log.push({ at: at + 13_000, text: `ERROR cinder.service Manager for service cinder-volume ${holderOf(state)![0]}@${b.name} is reporting problems, not sending heartbeat. Service will appear "down".` });
    }
  }
}

/** From when a backend takes orders. */
export function backendReadyAt(state: CloudState, name: string | undefined, now: number): number {
  const [, container] = holderOf(state) ?? [];
  const b = backendsOf(state).find((x) => x.name === name);
  if (!container || !b || container.stopped_at || !container.opened?.includes(b.name) || backendRefusal(state, b, now)) return Infinity;
  if (b.kind === 'rbd' && poolStops(state.ceph!, poolOf(b), now)) return Infinity;
  return (container.started_at ?? 0) + 5000;
}

const poolOf = (b: Backend) => setting(b.conf, b.name, 'rbd_pool') ?? '';

const freeIn = (state: CloudState, b: Backend) => (b.kind === 'rbd' ? available(state.ceph!) : state.array!.size - usedInArray(state.array!));

/** `cinder-scheduler`: the backends that the type accepts and that answer, the one with the most room first. */
export function chooseBackend(state: CloudState, type: VolumeType | undefined, size: number, now: number): string | undefined {
  const wanted = type?.extra_specs.volume_backend_name;
  return backendsOf(state)
    .filter((b) => (!wanted || b.label === wanted) && backendReadyAt(state, b.name, now) !== Infinity && freeIn(state, b) >= size * GIB)
    .sort((a, b) => freeIn(state, b) - freeIn(state, a))[0]?.name;
}

export function makeVolume(state: CloudState, volume: Volume, at: number, used = 0): void {
  const b = backendNamed(state, volume.backend);
  if (b?.kind === 'rbd') addRbd(state, { pool: poolOf(b), name: volumeName(volume.id), size: volume.size * GIB, used, created_at: at });
  if (b?.kind === 'pure') state.array!.volumes.push({ name: arrayVolumeName(volume.id), size: volume.size * GIB, hosts: [] });
}

export function resizeVolume(state: CloudState, volume: Volume): void {
  const image = state.ceph?.images.find((i) => i.name === volumeName(volume.id));
  const inArray = state.array?.volumes.find((v) => v.name === arrayVolumeName(volume.id));
  for (const kept of [image, inArray]) if (kept) kept.size = volume.size * GIB;
}

export function removeVolume(state: CloudState, volume: Volume, at: number): void {
  const b = backendNamed(state, volume.backend);
  if (b?.kind === 'rbd') removeRbd(state, poolOf(b), volumeName(volume.id));
  const kept = state.array?.volumes.find((v) => v.name === arrayVolumeName(volume.id));
  if (kept) Object.assign(kept, { hosts: [], destroyed_at: at });
}

/** Nova opens each path of a disk of the array when `volume_use_multipath` is on and `multipathd` runs. Else, the first one that answers. */
export function pathsFor(state: CloudState, host: string, now: number): string[] {
  const { containers = {} } = state.deployment!.hosts[host] ?? {};
  const many = /^true$/i.test(setting(runningNova(state.deployment!, host), 'libvirt', 'volume_use_multipath') ?? '') && containers.multipathd && !containers.multipathd.stopped_at;
  const up = state.array!.controllers.filter((c) => controllerUp(c, now)).map((c) => c.name);
  return many ? state.array!.controllers.map((c) => c.name) : up.slice(0, 1);
}

/** The hypervisor opens a volume for a VM. What it says when it cannot; the paths of the disk when it can. */
export function plugVolume(state: CloudState, server: Server, volume: Volume, host: string, at: number): { refusal?: string; paths?: string[] } {
  const b = backendNamed(state, volume.backend);
  if (!b) return {};
  if (b.kind === 'rbd') {
    const refusal = secretRefusal(state, host, setting(b.conf, b.name, 'rbd_secret_uuid') ?? '', setting(b.conf, b.name, 'rbd_user') ?? '', poolOf(b), at);
    return refusal ? { refusal } : {};
  }
  const array = state.array!;
  const paths = pathsFor(state, host, at);
  if (!paths.length) return { refusal: 'os_brick.exception.VolumeDeviceNotFound: Volume device not found at .' };
  const name = arrayHostName(host);
  if (!array.hosts.some((h) => h.name === name)) array.hosts.push({ name, iqn: iqnOf(host) });
  const kept = array.volumes.find((v) => v.name === arrayVolumeName(volume.id));
  if (kept) kept.hosts = [name];
  return { paths };
}

export function unplugVolume(state: CloudState, volume: Volume): void {
  const kept = state.array?.volumes.find((v) => v.name === arrayVolumeName(volume.id));
  if (kept) kept.hosts = [];
}

/** A VM starts again, or arrives on another host: its volumes are opened again there. */
export function reopen(state: CloudState, server: Server, host: string, at: number): void {
  if (!hasStorage(state)) return;
  delete server.disk_errors;
  for (const disk of server.disks) {
    const volume = state.volumes.find((v) => v.id === disk.volume_id);
    const { paths } = volume ? plugVolume(state, server, volume, host, at) : {};
    if (paths) Object.assign(disk, { paths, opened_at: at });
  }
}

/** Why a VM cannot start on its host with the disks that it has. */
export function startRefusal(state: CloudState, server: Server, host: string, now: number): string | undefined {
  for (const { volume_id } of server.mappings) {
    const volume = state.volumes.find((v) => v.id === volume_id);
    const { refusal } = volume ? plugVolume(state, server, volume, host, now) : {};
    if (refusal) return refusal;
  }
  return undefined;
}

export function writeAttachError(host: Host, server: Server, volume: Volume, why: string, at: number, context: string): void {
  if (!agentOf(host)) return;
  writeLog(host, at, 'ERROR', 'nova.virt.block_device', `[instance: ${server.id}] Driver failed to attach volume ${volume.id} at ${server.mappings.find((m) => m.volume_id === volume.id)?.device ?? ''}: ${why}`, context);
}

/**
 * How the disks of a VM answer. `waiting`: its reads or its writes wait, and the VM looks alive. `errors`: the wait was too
 * long, and the system inside made its disk read-only until it starts again.
 */
export function ioOf(state: CloudState, server: Server, now: number): 'ok' | 'waiting' | 'errors' {
  return !hasStorage(state) || !['active', 'resized'].includes(server.vm_state) ? 'ok' : server.disk_errors ? 'errors' : waitingDisk(state, server, now) ? 'waiting' : 'ok';
}

/** The first disk that does not answer, by its name in the VM. */
export function waitingDisk(state: CloudState, server: Server, now: number): string | undefined {
  if (server.disk === 'ceph' && state.ceph && poolStops(state.ceph, 'vms', now)) return 'vda1';
  for (const { volume_id, device, paths } of server.disks) {
    const name = device.replace('/dev/', '');
    const b = backendNamed(state, state.volumes.find((v) => v.id === volume_id)?.backend);
    if (b?.kind === 'rbd' && poolStops(state.ceph!, poolOf(b), now)) return name;
    if (paths && state.array && pathsLostSince(state.array, paths, now) !== null) return name;
  }
  return undefined;
}

/** A disk of the array that no path carried for two minutes gave errors to its VM. */
export function settleArray(state: CloudState, now: number): void {
  const { array } = state;
  if (!array) return;
  for (const server of state.servers) {
    if (!['active', 'resized'].includes(server.vm_state)) continue;
    for (const { paths, opened_at = 0 } of server.disks) {
      if (!paths) continue;
      const mine = array.controllers.filter((c) => paths.includes(c.name));
      // The moments when all its paths were away at once.
      const from = Math.max(opened_at, ...mine.map((c) => c.ready_at - 300_000));
      const to = Math.min(now, ...mine.map((c) => c.ready_at));
      if (mine.length && to - from >= PATH_TIMEOUT) server.disk_errors = true;
    }
  }
}
