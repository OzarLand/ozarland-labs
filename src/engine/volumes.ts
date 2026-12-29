/**
 * Volumes: Cinder keeps them, Nova plugs them into the VMs, and libvirt alone knows what a VM really has.
 *
 * The three views are kept apart, because a fault leaves them in disagreement: `state.attachments` is the one of Cinder,
 * `server.mappings` the one of Nova, and `server.disks` what the hypervisor gave to the VM.
 * Rules and messages: Cinder 28.3.0 and Nova 33.0.2. How long a step takes is invented, but not how long Nova insists.
 */
import type { Caller, Cloud } from './cloud.ts';
import { conflict, bad, micro, missing, newAction, unknown } from './compute.ts';
import { ApiError, CLOUD_URL, json, notSimulated } from './http.ts';
import type { ApiRequest, ApiResponse } from './http.ts';
import { agentReady, deployedStorage, readyAt, serviceUp, storageHost, storageReadyAt, writeLog } from './hosts.ts';
import { newId } from './ids.ts';
import { runningNova, setting } from './deployed.ts';
import { page } from './lists.ts';
import { backendNamed, backendReadyAt, backendsOf, chooseBackend, hasStorage, makeVolume, plugVolume, removeVolume, reopen, resizeVolume, unplugVolume, writeAttachError } from './backends.ts';
import { DEFAULT_TYPE, typeOf, typeView, volumeTypes } from './volume-types.ts';
import type { Attachment, CloudState, Host, Server, Volume } from './types.ts';

const SECOND = 1000;
const PACE = { create: 3 * SECOND, delete: 3 * SECOND, plug: 3 * SECOND };
/** Nova asks five times, and Cinder waits a minute for `cinder-volume` each time. */
export const INSIST = 300 * SECOND;
/** Defaults of Cinder. */
const QUOTA = { volumes: 10, gigabytes: 1000 };
const TYPE = DEFAULT_TYPE.name;
const LATEST = 71;
const BROKEN = 'The server has either erred or is incapable of performing the requested operation.';

/** The host whose name the volumes have. */
const hostOfVolumes = (state: CloudState) => deployedStorage(state)?.host ?? storageHost(state)?.name ?? 'storage';
const readyFor = (state: CloudState, volume: Pick<Volume, 'backend'>, now: number) => storageReadyAt(state, now, [volume.backend]);
const storageReady = (cloud: Cloud, volume: Volume) => readyFor(cloud.state, volume, cloud.now()) <= cloud.now();
/** `host@backend#pool`, as Cinder writes where a volume is. */
const placeOf = (state: CloudState, volume: Volume) => {
  if (!hasStorage(state)) return `${hostOfVolumes(state)}@lvm-1#lvm-1`;
  const b = backendNamed(state, volume.backend);
  return b ? `${hostOfVolumes(state)}@${b.name}#${b.label}` : null;
};
const iso = (ms: number) => micro(ms).replace('Z', '');
const refused = (reason: string) => bad(`Invalid volume: ${reason}`);
/** The way Nova repeats a refusal of Cinder. */
const repeated = (reason: string) => refused(`Invalid input received: Invalid volume: ${reason} (HTTP 400) (Request-ID: req-${newId()})`);

// ---------------------------------------------------------------- the work in progress

/** Applies, in the order of the clock, every step on a volume that is due. */
export function settleVolumes(cloud: Cloud): void {
  const { state } = cloud;
  for (;;) {
    const now = cloud.now();
    const due = state.volumes
      .map((volume) => ({ volume, at: dueAt(state, volume, now) }))
      .filter(({ at }) => at <= now)
      .sort((a, b) => a.at - b.at)[0];
    if (!due) return;
    applyStep(state, due.volume, due.at);
  }
}

function dueAt(state: CloudState, volume: Volume, now: number): number {
  const { task } = volume;
  if (!task) return Infinity;
  if (task.step === 'host') {
    const host = state.hosts.find((h) => h.name === state.servers.find((s) => s.id === task.server_id)?.host);
    return Math.max(task.next_at, host ? (readyAt(host) ?? Infinity) : 0);
  }
  return Math.min(Math.max(task.next_at, readyFor(state, volume, now)), task.deadline ?? Infinity);
}

function applyStep(state: CloudState, volume: Volume, at: number): void {
  const task = volume.task!;
  const server = state.servers.find((s) => s.id === task.server_id);
  const host = state.hosts.find((h) => h.name === server?.host);
  const end = (result: 'Success' | 'Error') => {
    volume.task = null;
    volume.updated_at = at;
    const action = server?.actions.find((a) => a.request_id === task.request_id);
    if (action) Object.assign(action, { updated_at: at, message: result === 'Error' ? 'Error' : null, result });
  };
  const context = `None ${task.request_id ?? '-'}`;
  const heard = readyFor(state, volume, at) <= at;
  switch (task.name) {
    case 'create':
      // `cinder-scheduler` finds no host for it.
      volume.status = heard ? 'available' : 'error';
      if (heard) makeVolume(state, volume, at);
      return end('Success');
    case 'delete':
      removeVolume(state, volume, at);
      state.volumes = state.volumes.filter((v) => v !== volume);
      return;
    case 'extend':
      volume.size = task.new_size!;
      resizeVolume(state, volume);
      volume.status = state.attachments.some((a) => a.volume_id === volume.id) ? 'in-use' : 'available';
      return end('Success');
    case 'attach': {
      const record = state.attachments.find((a) => a.id === task.attachment_id);
      if (!server || !record) return end('Error');
      if (!heard) {
        // Nova gives the volume back by itself.
        release(state, volume, record);
        forget(server, volume);
        return end('Error');
      }
      const { refusal, paths } = hasStorage(state) ? plugVolume(state, server, volume, server.host!, at) : {};
      if (refusal) {
        if (host) writeAttachError(host, server, volume, refusal, at, context);
        release(state, volume, record);
        forget(server, volume);
        return end('Error');
      }
      Object.assign(record, { status: 'attached', attached_at: at });
      server.disks.push({ volume_id: volume.id, device: record.device, ...(paths ? { paths, opened_at: at } : {}) });
      volume.status = 'in-use';
      return end('Success');
    }
    case 'detach': {
      if (!server) return end('Error');
      const record = state.attachments.find((a) => a.id === task.attachment_id);
      if (task.step === 'host') {
        const device = server.mappings.find((m) => m.volume_id === volume.id)?.device ?? '';
        if (host) {
          const text = `Attempting to driver detach volume ${volume.id} from mountpoint ${device}`;
          writeLog(host, at, 'INFO', 'nova.virt.block_device', `[instance: ${server.id}] ${text}`, context);
          if (!server.disks.some((d) => d.volume_id === volume.id)) {
            const gone = `Device ${device.replace('/dev/', '')} not found in instance.`;
            writeLog(host, at, 'INFO', 'nova.virt.libvirt.driver', `[instance: ${server.id}] ${gone}`, context);
          }
        }
        server.disks = server.disks.filter((d) => d.volume_id !== volume.id);
        volume.task = { ...task, step: 'storage', next_at: at, deadline: at + INSIST };
        return;
      }
      if (!heard) {
        // The VM no longer has the disk, and the two services still say that it does.
        if (host) writeRefusal(host, at, task.attachment_id!, context);
        return end('Error');
      }
      if (record) release(state, volume, record);
      forget(server, volume);
      return end('Success');
    }
  }
}

export function writeRefusal(host: Host, at: number, attachment: string, context: string): void {
  const text = `Delete attachment failed for attachment ${attachment}. Error: ${BROKEN} (HTTP 500) Code: 500`;
  writeLog(host, at, 'ERROR', 'nova.volume.cinder', text, context);
}

/** Cinder forgets an attachment. Without any, the volume is free. */
function release(state: CloudState, volume: Volume, record: Attachment): void {
  state.attachments = state.attachments.filter((a) => a !== record);
  if (state.attachments.some((a) => a.volume_id === volume.id)) return;
  volume.status = 'available';
  unplugVolume(state, volume);
}

function forget(server: Server, volume: Volume): void {
  server.mappings = server.mappings.filter((m) => m.volume_id !== volume.id);
}

/** A VM is deleted: its volumes stay, and are free again. */
export function unplugVolumes(state: CloudState, server: Server): void {
  for (const { volume_id, attachment_id } of server.mappings) {
    const volume = state.volumes.find((v) => v.id === volume_id);
    const record = state.attachments.find((a) => a.id === attachment_id);
    if (volume?.task?.server_id === server.id) volume.task = null;
    if (volume && record) release(state, volume, record);
  }
}

/**
 * A hard reboot builds the VM again from the records of Nova, once it has dropped those that Cinder no longer has
 * (seen on a lab: Academy, "Volume stuck in attaching, reserved or detaching").
 */
export function rebuildDisks(state: CloudState, server: Server): void {
  server.mappings = server.mappings.filter((m) => state.attachments.some((a) => a.id === m.attachment_id));
  server.disks = server.mappings.map(({ volume_id, device }) => ({ volume_id, device }));
}

/**
 * An evacuation gives each volume a new attachment, then closes the old one: `cinder-volume` must answer for that.
 * `false`: it did not, and the new attachment stays there, reserved (Nova, `_do_rebuild_instance`).
 */
export function moveVolumes(state: CloudState, server: Server, dest: Host, at: number): boolean {
  for (const mapping of server.mappings) {
    const old = state.attachments.find((a) => a.id === mapping.attachment_id);
    const record: Attachment = { id: newId(), volume_id: mapping.volume_id, server_id: server.id, device: mapping.device, status: 'reserved', attached_at: null };
    state.attachments.push(record);
    if (readyFor(state, state.volumes.find((v) => v.id === mapping.volume_id)!, at) > at) {
      writeRefusal(dest, at, mapping.attachment_id, `None ${server.actions.at(-1)?.request_id ?? '-'}`);
      return false;
    }
    state.attachments = state.attachments.filter((a) => a !== old);
    Object.assign(record, { status: 'attached', attached_at: at });
    mapping.attachment_id = record.id;
  }
  reopen(state, server, dest.name, at);
  return true;
}

// ---------------------------------------------------------------- the volumes of a VM, asked to Nova

function mappingView(server: Server, { id, volume_id, device, attachment_id }: Server['mappings'][number], version: number) {
  return {
    ...(version < 89 ? { id: volume_id } : {}),
    volumeId: volume_id,
    serverId: server.id,
    device,
    ...(version >= 70 ? { tag: null } : {}),
    ...(version >= 79 ? { delete_on_termination: false } : {}),
    ...(version >= 89 ? { attachment_id, bdm_uuid: id } : {}),
  };
}

export function serverVolumes(cloud: Cloud, caller: Caller, server: Server, req: ApiRequest, id: string | undefined, version: number): ApiResponse {
  const { state } = cloud;
  const mapping = server.mappings.find((m) => m.volume_id === id);
  const host = state.hosts.find((h) => h.name === server.host);
  if (req.method === 'GET') {
    if (!id) return json(200, { volumeAttachments: server.mappings.map((m) => mappingView(server, m, version)) });
    if (!mapping) throw missing(`Instance ${server.id} is not attached to volume ${id}`);
    return json(200, { volumeAttachment: mappingView(server, mapping, version) });
  }
  const states = ['active', 'stopped', 'resized'];
  const check = (what: string) => {
    if (!states.includes(server.vm_state)) throw conflict(`Cannot '${what}' instance ${server.id} while it is in vm_state ${server.vm_state}`);
    if (server.task) throw conflict(`Cannot '${what}' instance ${server.id} while it is in task_state ${server.task.name === 'reboot' ? 'rebooting' : server.task.name}`);
  };
  if (req.method === 'POST' && !id) {
    const { volumeId, device: asked, tag, delete_on_termination, ...rest } = req.body?.volumeAttachment ?? {};
    if (tag || delete_on_termination || Object.values(rest).some((v) => v !== null)) throw unknown('This simulated cloud attaches a volume without any option.');
    const volume = visible(state, caller).find((v) => v.id === volumeId);
    if (!volume) throw missing(`Volume ${volumeId} could not be found.`);
    check('attach_volume');
    if (state.deployment?.in_service) needWholeCinder(state, server, volume);
    // Nova looks at its own records first: an administrator may have forced the status in Cinder.
    const holders = state.servers.filter((s) => s.mappings.some((m) => m.volume_id === volume.id));
    if (holders.length) throw refused(`volume ${volume.id} is already attached to instances: ${holders.map((s) => s.id).join(' ')}`);
    if (host && !agentReady(host, cloud.now())) throw noAnswer(cloud);
    if (volume.status !== 'available') {
      throw repeated(`Volume ${volume.id} status must be available or downloading to reserve, but the current status is ${volume.status}.`);
    }
    const taken = [...server.mappings, ...server.disks].map((d) => d.device);
    const device = asked || [...'bcdefghijklmnopqrstuvwxyz'].map((l) => `/dev/vd${l}`).find((d) => !taken.includes(d))!;
    if (taken.includes(device)) throw conflict(`The supplied device path (${device}) is in use.`);
    const now = cloud.now();
    const record: Attachment = { id: newId(), volume_id: volume.id, server_id: server.id, device, status: 'reserved', attached_at: null };
    state.attachments.push(record);
    server.mappings.push({ id: newId(), volume_id: volume.id, device, attachment_id: record.id });
    const action = newAction('attach_volume', now);
    server.actions.push({ ...action, result: null });
    volume.status = 'reserved';
    volume.task = {
      name: 'attach', step: 'storage', next_at: now + PACE.plug, deadline: now + INSIST + 60 * SECOND,
      server_id: server.id, attachment_id: record.id, request_id: action.request_id,
    };
    return version >= 101 ? json(202, null) : json(200, { volumeAttachment: mappingView(server, server.mappings.at(-1)!, Math.min(version, 88)) });
  }
  if (req.method === 'DELETE' && id) {
    const volume = visible(state, caller).find((v) => v.id === id);
    if (!volume) throw missing(`Volume ${id} could not be found.`);
    if (!mapping) throw missing(`Instance ${server.id} is not attached to volume ${id}`);
    check('detach_volume');
    if (host && !serviceUp(host, cloud.now())) throw conflict('Service is unavailable at this time.');
    const record = state.attachments.find((a) => a.id === mapping.attachment_id && a.status === 'attached');
    if (volume.status !== 'in-use' || !record) {
      throw repeated("Unable to detach volume. Volume status must be 'in-use' and attach_status must be 'attached' to detach.");
    }
    const now = cloud.now();
    const action = newAction('detach_volume', now);
    server.actions.push({ ...action, result: null });
    volume.status = 'detaching';
    volume.updated_at = now;
    volume.task = { name: 'detach', step: 'host', next_at: now + PACE.plug, server_id: server.id, attachment_id: record.id, request_id: action.request_id };
    return json(202, null);
  }
  throw notSimulated(req);
}

/** What a VM of this host needs besides the API of Cinder, and that Kolla-Ansible has not deployed. */
export function lacksForVolumes(state: CloudState, compute: string, backend?: string): string[] {
  const { deployment } = state;
  const kinds = hasStorage(state) ? backendsOf(state).filter((b) => !backend || b.name === backend).map((b) => b.kind) : ['lvm'];
  const { hosts } = deployment!;
  const runs = (host: string, container: string) => hosts[host]?.containers[container] && !hosts[host]!.containers[container]!.stopped_at;
  const storage = deployedStorage({ deployment })?.host;
  return [
    ...(setting(runningNova(deployment!, compute), 'cinder', 'catalog_info') ? [] : ['the section [cinder] in the nova.conf of nova_compute']),
    ...(kinds.every((k) => k === 'rbd') || runs(compute, 'iscsid') ? [] : [`the container iscsid on ${compute}`]),
    ...(!kinds.includes('lvm') || (storage && runs(storage, 'tgtd')) ? [] : ['the container tgtd beside cinder_volume']),
  ];
}

/** What Nova does with half of Cinder is not in the simulation, which says so. */
function needWholeCinder(state: CloudState, server: Server, volume: Volume): void {
  const lacks = lacksForVolumes(state, server.host!, volume.backend);
  if (lacks.length) throw new ApiError(501, 'notImplemented', `Cinder is not deployed in full, and this simulated cloud does not play what happens then. It lacks ${lacks.join(', ')}.`);
}

/** Nova asks the agent of the host, waits a minute for its answer, and gives up. */
export function noAnswer(cloud: Cloud): ApiError {
  cloud.advance(60);
  return new ApiError(
    500,
    'computeFault',
    'Unexpected API Error. Please report this at http://bugs.launchpad.net/nova/ and attach the Nova API log if ' +
      "possible.\n<class 'oslo_messaging.exceptions.MessagingTimeout'>",
  );
}

// ---------------------------------------------------------------- the API of Cinder

const visible = (state: CloudState, caller: Caller) => state.volumes.filter((v) => caller.admin || v.project_id === caller.project.id);

const VERSION = {
  id: 'v3.0',
  status: 'CURRENT',
  version: `3.${LATEST}`,
  min_version: '3.0',
  updated: '2023-08-31T00:00:00Z',
  links: [
    { rel: 'describedby', type: 'text/html', href: 'https://docs.openstack.org/' },
    { rel: 'self', href: `${CLOUD_URL}/volume/v3/` },
  ],
  'media-types': [{ base: 'application/json', type: 'application/vnd.openstack.volume+json;version=3' }],
};

function volumeView(state: CloudState, caller: Caller, v: Volume, version: number) {
  const records = state.attachments.filter((a) => a.volume_id === v.id && a.status === 'attached');
  return {
    id: v.id,
    status: v.status,
    size: v.size,
    availability_zone: 'nova',
    created_at: iso(v.created_at),
    updated_at: iso(v.updated_at),
    name: v.name,
    description: v.description,
    volume_type: v.type ?? TYPE,
    snapshot_id: null,
    source_volid: null,
    metadata: v.metadata,
    links: [{ rel: 'self', href: `${CLOUD_URL}/volume/v3/volumes/${v.id}` }],
    user_id: v.user_id,
    bootable: 'false',
    encrypted: false,
    replication_status: null,
    consistencygroup_id: null,
    multiattach: false,
    attachments: records.map((a) => ({
      id: v.id,
      attachment_id: a.id,
      volume_id: v.id,
      server_id: a.server_id,
      host_name: caller.admin ? (state.servers.find((s) => s.id === a.server_id)?.host ?? null) : null,
      device: a.device,
      attached_at: iso(a.attached_at ?? v.updated_at),
    })),
    ...(caller.admin ? { migration_status: null, 'os-vol-host-attr:host': placeOf(state, v) } : {}),
    'os-vol-tenant-attr:tenant_id': v.project_id,
    ...(version >= 13 ? { group_id: null } : {}),
  };
}

const attachmentView = (a: Attachment, detail: boolean) => ({
  id: a.id,
  status: a.status,
  instance: a.server_id,
  volume_id: a.volume_id,
  ...(detail ? { attached_at: a.attached_at ? iso(a.attached_at) : '', detached_at: '', attach_mode: a.status === 'attached' ? 'rw' : null, connection_info: {} } : {}),
});

const isTrue = (value: string | null) => ['1', 'true'].includes((value ?? '').toLowerCase());

export function volume(cloud: Cloud, req: ApiRequest): ApiResponse {
  const { state } = cloud;
  if (req.method === 'GET' && req.path === '/') return json(300, { versions: [VERSION] });
  if (req.method === 'GET' && req.path === '/v3') return json(200, { versions: [VERSION] });
  const caller = cloud.requireToken(req);
  const parts = req.path.split('/').slice(2).map(decodeURIComponent);
  // Some clients write the project in the address.
  if (parts[0] === caller.project.id) parts.shift();
  const [kind, id, sub] = parts;
  const version = Number(/volume 3\.(\d+)/.exec(req.headers['openstack-api-version'] ?? '')?.[1] ?? 0);
  const policy = (rule: string) => new ApiError(403, 'forbidden', `Policy doesn't allow ${rule} to be performed.`);

  if (kind === 'volumes') {
    if (!id && req.method === 'POST') return createVolume(cloud, caller, req, version);
    if ((!id || id === 'detail') && req.method === 'GET') {
      const everyone = caller.admin && isTrue(req.query.get('all_tenants'));
      let found = state.volumes.filter((v) => everyone || v.project_id === caller.project.id).reverse();
      for (const field of ['name', 'status'] as const) {
        const wanted = req.query.get(field);
        if (wanted) found = found.filter((v) => v[field] === wanted);
      }
      found = page(found, req.query);
      return json(200, { volumes: found.map((v) => (id ? volumeView(state, caller, v, version) : { id: v.id, name: v.name, links: [] })) });
    }
    const found = visible(state, caller).find((v) => v.id === id);
    if (!found) throw missing(`Volume ${id} could not be found.`);
    if (!sub && req.method === 'GET') return json(200, { volume: volumeView(state, caller, found, version) });
    if (!sub && req.method === 'PUT') {
      const { name, display_name, description, display_description, ...rest } = req.body?.volume ?? {};
      if (Object.keys(rest).length) throw notSimulated(req);
      found.name = name ?? display_name ?? found.name;
      found.description = description ?? display_description ?? found.description;
      return json(200, { volume: volumeView(state, caller, found, version) });
    }
    if (!sub && req.method === 'DELETE') {
      if (isTrue(req.query.get('force')) || isTrue(req.query.get('cascade'))) throw notSimulated(req);
      const attached = state.attachments.some((a) => a.volume_id === found.id && a.status === 'attached');
      if (!['available', 'error'].includes(found.status) || attached) {
        throw refused(
          'Volume status must be available or error or error_restoring or error_extending or error_managing and must not be ' +
            'migrating, attached, belong to a group, have snapshots, awaiting a transfer, or be disassociated from snapshots ' +
            'after volume transfer.',
        );
      }
      found.status = 'deleting';
      found.task = { name: 'delete', step: 'storage', next_at: cloud.now() + PACE.delete };
      return json(202, null);
    }
    if (sub === 'action' && req.method === 'POST' && req.body?.['os-reset_status']) {
      if (!caller.admin) throw policy('volume_extension:volume_admin_actions:reset_status');
      return resetStatus(state, found, req.body['os-reset_status'], req);
    }
    if (sub === 'action' && req.method === 'POST' && req.body?.['os-extend']) return extend(cloud, caller, found, Number(req.body['os-extend'].new_size), req, version);
    throw notSimulated(req);
  }
  if (kind === 'attachments' && version >= 27) {
    const own = state.attachments.filter((a) => visible(state, caller).some((v) => v.id === a.volume_id));
    if (req.method === 'GET' && (!id || id === 'detail')) {
      const wanted = own.filter(
        (a) => (caller.admin && isTrue(req.query.get('all_tenants'))) || state.volumes.some((v) => v.id === a.volume_id && v.project_id === caller.project.id),
      );
      const only = req.query.get('volume_id');
      return json(200, { attachments: wanted.filter((a) => !only || a.volume_id === only).map((a) => attachmentView(a, id === 'detail')) });
    }
    const found = own.find((a) => a.id === id);
    if (!found) throw missing(`Volume attachment could not be found with filter: attachment_id = ${id}.`);
    if (req.method === 'GET') return json(200, { attachment: attachmentView(found, true) });
    if (req.method === 'DELETE') {
      if (found.status === 'attached') {
        if (state.servers.some((s) => s.mappings.some((m) => m.attachment_id === found.id))) {
          throw conflict(`ConflictNovaUsingAttachment: Detach volume from instance ${found.server_id} using the Compute API`);
        }
        if (!storageReady(cloud, state.volumes.find((v) => v.id === found.volume_id)!)) {
          cloud.advance(60);
          throw new ApiError(500, 'computeFault', BROKEN);
        }
      }
      release(state, state.volumes.find((v) => v.id === found.volume_id)!, found);
      return json(200, { attachments: [] });
    }
    throw notSimulated(req);
  }
  if (kind === 'types') {
    const answer = volumeTypes(cloud, caller, req, id, sub, parts[3]);
    if (answer) return answer;
  }
  if (req.method !== 'GET') throw notSimulated(req);
  if (kind === 'types') {
    const type = typeView(DEFAULT_TYPE);
    if (!id) return json(200, { volume_types: [type] });
    if (id === type.id || id === 'default') return json(200, { volume_type: type });
    throw missing(`Volume type ${id} could not be found.`);
  }
  const own = state.volumes.filter((v) => v.project_id === caller.project.id);
  const used = { volumes: own.length, gigabytes: own.reduce((sum, v) => sum + v.size, 0) };
  if (kind === 'limits') {
    const absolute = {
      maxTotalVolumes: QUOTA.volumes,
      maxTotalSnapshots: 10,
      maxTotalVolumeGigabytes: QUOTA.gigabytes,
      maxTotalBackups: 10,
      maxTotalBackupGigabytes: 1000,
      totalVolumesUsed: used.volumes,
      totalSnapshotsUsed: 0,
      totalGigabytesUsed: used.gigabytes,
      totalBackupsUsed: 0,
      totalBackupGigabytesUsed: 0,
    };
    return json(200, { limits: { rate: [], absolute } });
  }
  if (kind === 'os-quota-sets' && id) {
    if (id !== caller.project.id && !caller.admin) throw policy('volume_extension:quotas:show');
    const limits = { volumes: QUOTA.volumes, snapshots: 10, gigabytes: QUOTA.gigabytes, backups: 10, backup_gigabytes: 1000, groups: 10, per_volume_gigabytes: -1 };
    if (!isTrue(req.query.get('usage'))) return json(200, { quota_set: { id, ...limits } });
    const detailed = Object.entries(limits).map(([k, limit]) => [k, { limit, in_use: used[k as keyof typeof used] ?? 0, reserved: 0 }]);
    return json(200, { quota_set: { id, ...Object.fromEntries(detailed) } });
  }
  if (kind === 'os-services') {
    if (!caller.admin) throw policy('volume_extension:services:index');
    return json(200, { services: services(cloud, req.query, version) });
  }
  throw notSimulated(req);
}

function services(cloud: Cloud, query: URLSearchParams, version: number) {
  const now = cloud.now();
  const host = storageHost(cloud.state);
  const deployed = cloud.state.deployment?.in_service ? deployedStorage(cloud.state) : undefined;
  const alive = deployed ? deployed.ready_at <= now : !host || serviceUp(host, now);
  const view = (binary: string, name: string, alive: boolean, at: number) => ({
    binary,
    host: name,
    zone: 'nova',
    status: 'enabled',
    state: alive ? 'up' : 'down',
    updated_at: iso(at),
    ...(version >= 7 ? { cluster: null } : {}),
    ...(version >= 49 && binary === 'cinder-volume' ? { backend_state: alive ? 'up' : null } : {}),
    disabled_reason: null,
  });
  const reported = host && !agentReady(host, now) ? host.agent.last_report : now;
  const holder = Object.values(cloud.state.deployment?.hosts ?? {}).find((h) => 'cinder_volume' in h.containers)?.containers.cinder_volume;
  // A driver that never started says nothing: its service is down. One that lost its storage still reports.
  const ofBackend = (name: string) => {
    const starts = Boolean(holder?.opened?.includes(name)) && !holder?.stopped_at && (holder?.started_at ?? 0) + 5000 <= now;
    const since = holder?.stopped_at ?? holder?.started_at ?? now - 3_600_000;
    const row = view('cinder-volume', `${hostOfVolumes(cloud.state)}@${name}`, starts || now - since <= 60_000, starts ? now : since);
    return version >= 49 ? { ...row, backend_state: starts ? (backendReadyAt(cloud.state, name, now) <= now ? 'up' : 'down') : null } : row;
  };
  return [
    view('cinder-scheduler', 'control-1', true, now),
    ...(hasStorage(cloud.state) ? backendsOf(cloud.state).map((b) => ofBackend(b.name)) : [view('cinder-volume', `${hostOfVolumes(cloud.state)}@lvm-1`, alive, reported)]),
  ].filter((s) => (!query.get('host') || s.host.split('@')[0] === query.get('host')) && (!query.get('binary') || s.binary === query.get('binary')));
}

function createVolume(cloud: Cloud, caller: Caller, req: ApiRequest, version: number): ApiResponse {
  const { state } = cloud;
  const { name, description, size, metadata, availability_zone, volume_type, ...rest } = req.body?.volume ?? {};
  const other = Object.entries(rest).find(([, value]) => value !== null);
  if (other || (availability_zone && availability_zone !== 'nova') || (volume_type && !typeOf(state, volume_type) && !hasStorage(state))) {
    throw unknown(`This simulated cloud creates empty volumes only. It does not know the option "${other?.[0] ?? 'type or zone'}" yet.`);
  }
  const type = typeOf(state, volume_type ?? TYPE);
  if (!type) throw missing(`Volume type ${volume_type} could not be found.`);
  if (!Number.isInteger(size) || size < 1) throw bad(`Invalid input received: Invalid volume size provided for create request: ${size} (size argument must be an integer (or string representation of an integer) and greater than zero).`);
  const own = state.volumes.filter((v) => v.project_id === caller.project.id);
  if (own.length >= QUOTA.volumes) {
    throw new ApiError(413, 'overLimit', `VolumeLimitExceeded: Maximum number of volumes allowed (${QUOTA.volumes}) exceeded for quota 'volumes'.`);
  }
  const used = own.reduce((sum, v) => sum + v.size, 0);
  if (used + size > QUOTA.gigabytes) {
    throw new ApiError(
      413,
      'overLimit',
      'VolumeSizeExceedsAvailableQuota: Requested volume or snapshot exceeds allowed gigabytes quota. ' +
        `Requested ${size}G, quota is ${QUOTA.gigabytes}G and ${used}G has been consumed.`,
    );
  }
  const now = cloud.now();
  const backend = hasStorage(state) ? chooseBackend(state, type, size, now) : undefined;
  const waits = hasStorage(state) ? !backend : state.deployment?.in_service && storageReadyAt(state) === Infinity;
  const made: Volume = {
    id: newId(), name: name ?? '', description: description ?? null, size, status: 'creating', metadata: metadata ?? {},
    project_id: caller.project.id, user_id: caller.user.id, created_at: now, updated_at: now,
    ...(type.name === TYPE ? {} : { type: type.name }), ...(backend ? { backend } : {}),
    task: { name: 'create', step: 'storage', next_at: now + PACE.create, ...(waits ? { deadline: now + PACE.create } : {}) },
  };
  state.volumes.push(made);
  return json(202, { volume: volumeView(state, caller, made, version) });
}

/** `VolumeActionsController._extend`, then `volume.api.API._extend`. Before the version 3.42, only a volume that nobody uses can grow. */
function extend(cloud: Cloud, caller: Caller, volume: Volume, size: number, req: ApiRequest, version: number): ApiResponse {
  const { state } = cloud;
  if (!storageReady(cloud, volume)) throw notSimulated(req);
  if (size <= volume.size) {
    throw bad(`Invalid input received: New size for extend must be greater than current size. (current: ${volume.size}, extended: ${size}).`);
  }
  const expected = version >= 42 && volume.status === 'in-use' ? 'in-use' : 'available';
  if (volume.status !== expected) {
    throw refused(`Volume ${volume.id} status must be '{'status': '${expected}'}' to extend, currently ${volume.status}.`);
  }
  const used = state.volumes.filter((v) => v.project_id === caller.project.id).reduce((sum, v) => sum + v.size, 0);
  if (used + size - volume.size > QUOTA.gigabytes) {
    throw new ApiError(
      413,
      'overLimit',
      'VolumeSizeExceedsAvailableQuota: Requested volume or snapshot exceeds allowed gigabytes quota. ' +
        `Requested ${size - volume.size}G, quota is ${QUOTA.gigabytes}G and ${used}G has been consumed.`,
    );
  }
  volume.status = 'extending';
  volume.task = { name: 'extend', step: 'storage', next_at: cloud.now() + PACE.create, new_size: size };
  return json(202, null);
}

/** Changes the records of Cinder, and nothing else. Work in progress goes on. */
function resetStatus(state: CloudState, volume: Volume, asked: Record<string, string | null>, req: ApiRequest): ApiResponse {
  if (asked.migration_status || asked.attach_status === 'attached') throw notSimulated(req);
  const known: Volume['status'][] = ['available', 'in-use', 'reserved', 'detaching', 'creating', 'error'];
  const status = asked.status?.toLowerCase();
  if (status) {
    if (status === 'deleting') throw bad(`Cannot reset-state to ${status}`);
    if (status === 'in-use' && !state.attachments.some((a) => a.volume_id === volume.id)) {
      throw bad('Cannot reset-state to in-use because volume does not have any attachments.');
    }
    if (!(known as string[]).includes(status)) throw unknown(`This simulated cloud does not play a volume in "${status}".`);
    volume.status = status as Volume['status'];
  }
  if (asked.attach_status === 'detached') {
    for (const record of state.attachments.filter((a) => a.volume_id === volume.id)) release(state, volume, record);
  }
  return json(202, null);
}
