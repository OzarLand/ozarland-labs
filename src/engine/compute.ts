/** Nova: flavors, key pairs, and the life of the VMs. */
import { md5 } from 'js-md5';
import { computeDisks, computeRefusal, imageReadable, isStranded, makeVmDisk, removeRbd, vmDisk } from './ceph.ts';
import { hasStorage, ioOf, waitingDisk, reopen, startRefusal } from './backends.ts';
import { noAnswer, rebuildDisks, serverVolumes, unplugVolumes } from './volumes.ts';
import { ApiError, CLOUD_URL, json, notSimulated } from './http.ts';
import type { ApiRequest, ApiResponse } from './http.ts';
import type { Caller, Cloud } from './cloud.ts';
import { carries, noteRefusal } from './switches.ts';
import { agentReady, bindsPorts, dueAt, plugsNow, writeBindingFailure, hostAddress, instanceName, isUp, lastReport, leaveBehind, serviceUp, writeLog } from './hosts.ts';
import { askAddress } from './dhcp.ts';
import { newId, stableId } from './ids.ts';
import { page } from './lists.ts';
import { applyMove, coldMigrate, closeMove, evacuate, listMigrations, liveMigrate, MOVES } from './moves.ts';
import type { Move } from './moves.ts';
import { plugServer, unplugServer } from './network.ts';
import { writeChoice } from './scheduler.ts';
import { chooseHost, computes, flavorOf, noValidHost, usedOn } from './placement.ts';
import type { CloudState, Flavor, Host, Image, Server, Task, VmState } from './types.ts';

const LATEST = 103;
const GIB = 1024 ** 3;

/** How long each kind of work takes, in simulated milliseconds. Invented: every real cloud has its own pace. */
const PACE = { schedule: 1000, plug: 2000, retry: 10_000, boot: 8000, delete: 3000, start: 3000, stop: 4000, reboot: 5000 };

export const bad = (message: string) => new ApiError(400, 'badRequest', message);
export const missing = (message: string) => new ApiError(404, 'itemNotFound', message);
export const conflict = (message: string) => new ApiError(409, 'conflictingRequest', message);
const forbidden = (message: string) => new ApiError(403, 'forbidden', message);
export const unknown = (message: string) => new ApiError(501, 'notImplemented', message);
export const policy = (rule: string) => forbidden(`Policy doesn't allow ${rule} to be performed.`);

const NETWORK_REFUSED = (id: string) =>
  `Build of instance ${id} aborted: Failed to allocate the network(s), not rescheduling.`;
export const NO_MORE_HOSTS = (id: string) =>
  `Exceeded maximum number of retries. Exhausted all hosts available for retrying build failures for instance ${id}.`;

const iso = (ms: number) => new Date(ms).toISOString().replace(/\.\d+Z$/, 'Z');
export const micro = (ms: number) => new Date(ms).toISOString().replace('Z', '000');

// ---------------------------------------------------------------- the life of a VM

/** Applies, in the order of the clock, every step that is due. */
export function settleServers(cloud: Cloud): void {
  for (;;) {
    const now = cloud.now();
    const due = cloud.state.servers
      .map((server) => ({ server, at: dueAt(cloud.state, server, now) }))
      .filter(({ at }) => at <= now)
      .sort((a, b) => a.at - b.at)[0];
    if (!due) return;
    applyStep(cloud, due.server, due.server.task!, due.at);
  }
}

function applyStep(cloud: Cloud, server: Server, task: Task, at: number): void {
  const finish = (state: VmState) => {
    server.vm_state = state;
    server.task = null;
    server.updated_at = at;
    server.actions.at(-1)!.updated_at = at;
  };
  /** Neutron follows the network card of the VM: it goes away when the VM stops. */
  const portsTo = (status: 'ACTIVE' | 'DOWN') => {
    for (const port of cloud.state.ports) if (port.device_id === server.id) port.status = status;
  };
  const fail = (message: string) => {
    server.fault = { code: 500, message, created: iso(at) };
    server.actions.at(-1)!.message = 'Error';
    finish('error');
  };
  if (isMove(task)) return applyMove(cloud, server, task, at, finish);
  switch (task.name) {
    case 'create':
      if (task.step === 'schedule') {
        const usable = (h: Host) => serviceUp(h, at);
        writeChoice(cloud.state, server, usable, at);
        const host = chooseHost(cloud.state, flavorOf(cloud.state, server), usable);
        if (!host) return fail(noValidHost(cloud.state, flavorOf(cloud.state, server)));
        server.host = host.name;
        server.task = { ...task, step: 'plug', next_at: task.started_at + PACE.plug };
      } else if (task.step === 'plug') {
        const refused = server.network_ids.find((id) => {
          const network = cloud.state.networks.find((n) => n.id === id);
          return network?.external && !network.shared;
        });
        if (refused) {
          // Nova only finds out on the compute node: the request is accepted, then the VM falls in error.
          server.host = null;
          return fail(NETWORK_REFUSED(server.id));
        }
        plugServer(cloud, server, at);
        const host = cloud.state.hosts.find((h) => h.name === server.host)!;
        const away = server.network_ids.map((id) => cloud.state.networks.find((n) => n.id === id)!).find((n) => !bindsPorts(host, at) || !carries(cloud.state, host.name, n));
        const why = away ? undefined : diskRefusal(cloud.state, server, host, at);
        if (away || why) {
          // Neutron refuses the port, or the disk cannot be made. The host gives the VM back, and Nova tries the next one.
          if (why) writeBuildFailure(host, server.id, why, at);
          else if (away) {
            const port = cloud.state.ports.find((p) => p.device_id === server.id && p.network_id === away.id)!.id;
            writeBindingFailure(host, server.id, port, at);
            noteRefusal(cloud.state, port, host.name, away, at);
          }
          unplugServer(cloud, server);
          const tried = [...(task.tried ?? []), host.name];
          server.host = null;
          const next = chooseHost(cloud.state, flavorOf(cloud.state, server), (h) => serviceUp(h, at) && !tried.includes(h.name));
          if (!next) return fail(NO_MORE_HOSTS(server.id));
          server.host = next.name;
          server.task = { ...task, tried, next_at: at + PACE.retry };
          return;
        }
        server.task = { ...task, step: 'finish', next_at: at + PACE.boot - PACE.plug };
      } else if (server.network_ids.length && !plugsNow(cloud.state.hosts.find((h) => h.name === server.host)!, at)) {
        unplugServer(cloud, server);
        server.host = null;
        return fail(NETWORK_REFUSED(server.id));
      } else {
        if (hasStorage(cloud.state)) {
          server.disk = computeDisks(cloud.state, server.host!);
          if (server.disk === 'ceph') makeVmDisk(cloud.state, server, cloud.state.images.find((i) => i.id === server.image_id), flavorOf(cloud.state, server).disk, at);
        }
        server.launched_at = at;
        portsTo('ACTIVE');
        askAddress(cloud.state, server, at);
        finish('active');
      }
      return;
    case 'delete':
      unplugServer(cloud, server);
      unplugVolumes(cloud.state, server);
      removeRbd(cloud.state, 'vms', vmDisk(server.id));
      cloud.state.servers = cloud.state.servers.filter((s) => s.id !== server.id);
      return;
    case 'stop':
      server.interrupted = true;
      portsTo('DOWN');
      return finish('stopped');
    case 'reboot':
    case 'start': {
      if (task.name === 'reboot') server.interrupted = true;
      const builds = task.hard || task.name === 'start';
      const why = builds && hasStorage(cloud.state) ? bootRefusal(cloud.state, server, at) : undefined;
      if (why) {
        writeStartFailure(cloud.state.hosts.find((h) => h.name === server.host)!, server.id, why, at);
        portsTo('DOWN');
        server.actions.at(-1)!.message = 'Error';
        return finish(task.hard ? 'error' : 'stopped');
      }
      if (task.hard) rebuildDisks(cloud.state, server);
      else if (builds) server.disks = server.mappings.map(({ volume_id, device }) => ({ volume_id, device }));
      if (builds) reopen(cloud.state, server, server.host!, at);
      askAddress(cloud.state, server, at);
      portsTo('ACTIVE');
      return finish('active');
    }
  }
}

/** What stops a host from making the disk of a new VM. */
function diskRefusal(state: CloudState, server: Server, host: Host, at: number): string | undefined {
  if (!hasStorage(state)) return undefined;
  const image = state.images.find((i) => i.id === server.image_id);
  if (image && !imageReadable(state, image, host.name, at)) return `glanceclient.exc.HTTPInternalServerError: HTTP 500 Internal Server Error: The server has either erred or is incapable of performing the requested operation.`;
  return computeDisks(state, host.name) === 'ceph' ? computeRefusal(state, host.name, at) : undefined;
}

/** What stops a host from starting a VM that it has. */
function bootRefusal(state: CloudState, server: Server, at: number): string | undefined {
  return (server.disk === 'ceph' ? computeRefusal(state, server.host!, at) : undefined) ?? startRefusal(state, server, server.host!, at);
}

const writeBuildFailure = (host: Host, id: string, why: string, at: number) =>
  writeLog(host, at, 'ERROR', 'nova.compute.manager', `[instance: ${id}] Failed to build and run instance: ${why}`, `None req-${stableId(`${id} ${host.name} build`)}`);
const writeStartFailure = (host: Host, id: string, why: string, at: number) =>
  writeLog(host, at, 'ERROR', 'nova.virt.libvirt.driver', `[instance: ${id}] Failed to start libvirt guest: ${why}`, `None req-${stableId(`${id} ${at}`)}`);

export function serverStatus(server: Server): string {
  if (server.task?.name === 'reboot') return 'REBOOT';
  if (server.task && isMove(server.task) && MOVES[server.task.name].status) return MOVES[server.task.name].status!;
  return { building: 'BUILD', active: 'ACTIVE', stopped: 'SHUTOFF', error: 'ERROR', resized: 'VERIFY_RESIZE' }[server.vm_state];
}

const isMove = (task: Task): task is Task & { name: Move } => Object.hasOwn(MOVES, task.name);

export function taskState(server: Server): string | null {
  const { task } = server;
  if (!task) return null;
  if (task.name === 'create') return { schedule: 'scheduling', plug: 'networking', finish: 'spawning' }[task.step];
  if (isMove(task)) return MOVES[task.name].task_state || null;
  const others = { delete: 'deleting', start: 'powering-on', stop: 'powering-off', reboot: 'rebooting' };
  return others[task.name as keyof typeof others];
}

/** Everything a request needs to know. */
export interface Context {
  cloud: Cloud;
  state: CloudState;
  caller: Caller;
}

// ---------------------------------------------------------------- what the API shows

/** The minor version the client asked for: some fields only exist from a given one. */
function microversion(req: ApiRequest): number {
  const asked = /compute (\S+)/.exec(req.headers['openstack-api-version'] ?? '')?.[1];
  const value = asked ?? req.headers['x-openstack-nova-api-version'] ?? '2.1';
  return value === 'latest' ? LATEST : Number(value.split('.')[1] ?? 1);
}

function flavorView(flavor: Flavor, version: number) {
  return {
    id: flavor.id,
    name: flavor.name,
    ram: flavor.ram,
    disk: flavor.disk,
    vcpus: flavor.vcpus,
    swap: version >= 75 ? 0 : '',
    rxtx_factor: 1.0,
    'OS-FLV-EXT-DATA:ephemeral': 0,
    'OS-FLV-DISABLED:disabled': false,
    'os-flavor-access:is_public': true,
    ...(version >= 55 ? { description: null } : {}),
    ...(version >= 61 ? { extra_specs: {} } : {}),
    links: [{ rel: 'self', href: `${CLOUD_URL}/compute/v2.1/flavors/${flavor.id}` }],
  };
}

/** A size of VM, which only the administrator adds. */
function createFlavor({ state }: Context, req: ApiRequest): ApiResponse {
  const { name, id, ram, vcpus, disk, swap, rxtx_factor, description, ...more } = req.body.flavor;
  const { 'os-flavor-access:is_public': is_public, 'OS-FLV-EXT-DATA:ephemeral': ephemeral } = more;
  if (is_public === false || Number(ephemeral ?? 0) || Number(swap ?? 0) || Number(rxtx_factor ?? 1) !== 1 || description) {
    throw unknown('This simulated cloud only knows public flavors, with a name, an id, RAM, vCPUs and a disk.');
  }
  for (const [field, value, least] of [['ram', ram, 1], ['vcpus', vcpus, 1], ['disk', disk, 0]] as const) {
    if (!(Number(value) >= least)) throw bad(`Invalid input for field/attribute ${field}. Value: ${value}. ${value} is less than the minimum of ${least}`);
  }
  const flavor: Flavor = { id: String(id ?? crypto.randomUUID()), name: String(name).trim(), ram: Number(ram), vcpus: Number(vcpus), disk: Number(disk) };
  if (state.flavors.some((f) => f.id === flavor.id)) throw conflict(`Flavor with ID ${flavor.id} already exists.`);
  if (state.flavors.some((f) => f.name === flavor.name)) throw conflict(`Flavor with name ${flavor.name} already exists.`);
  state.flavors.push(flavor);
  return json(200, { flavor: flavorView(flavor, microversion(req)) });
}

/** The limits of the learner's project. The other projects have none of their own here. */
function updateQuota({ state, caller }: Context, req: ApiRequest, project: string): ApiResponse {
  if (!caller.admin) throw policy('os_compute_api:os-quota-sets:update');
  const { force: _, ...asked } = req.body.quota_set as Record<string, unknown>;
  const known = ['instances', 'cores', 'ram', 'key_pairs'] as const;
  if (project !== state.projects[0]!.id || Object.keys(asked).some((k) => !(known as readonly string[]).includes(k))) throw notSimulated(req);
  for (const name of known) if (asked[name] !== undefined) state.quota[name] = Number(asked[name]);
  const { instances, cores, ram, key_pairs } = state.quota;
  return json(200, { quota_set: { instances, cores, ram, key_pairs, metadata_items: 128, server_groups: 10, server_group_members: 10 } });
}

/** What Nova thinks of the host of a VM. `UNKNOWN`: its service no longer reports. */
function hostStatus({ cloud, state }: Context, server: Server): string {
  const host = state.hosts.find((h) => h.name === server.host);
  if (!host) return '';
  if (host.forced_down) return 'DOWN';
  if (!host.enabled) return 'MAINTENANCE';
  return serviceUp(host, cloud.now()) ? 'UP' : 'UNKNOWN';
}

function serverView(c: Context, server: Server, version: number) {
  const { state, caller } = c;
  const flavor = flavorOf(state, server);
  const addresses: Record<string, unknown[]> = {};
  for (const port of state.ports.filter((p) => p.device_id === server.id)) {
    const name = state.networks.find((n) => n.id === port.network_id)?.name ?? port.network_id;
    for (const { ip_address } of port.fixed_ips) {
      addresses[name] ??= [];
      addresses[name].push({
        version: 4,
        addr: ip_address,
        'OS-EXT-IPS:type': 'fixed',
        'OS-EXT-IPS-MAC:mac_addr': port.mac_address,
      });
      const floating = state.floating_ips.find((f) => f.port_id === port.id);
      if (floating) {
        addresses[name].push({
          version: 4,
          addr: floating.address,
          'OS-EXT-IPS:type': 'floating',
          'OS-EXT-IPS-MAC:mac_addr': port.mac_address,
        });
      }
    }
  }
  const link = (kind: string, id: string) => ({ rel: 'bookmark', href: `${CLOUD_URL}/compute/${kind}/${id}` });
  const status = serverStatus(server);
  return {
    id: server.id,
    name: server.name,
    status,
    tenant_id: server.project_id,
    user_id: server.user_id,
    metadata: server.metadata,
    hostId: server.host ? (md5(server.project_id + server.host) + md5(server.host)).slice(0, 56) : '',
    image: { id: server.image_id, links: [link('images', server.image_id)] },
    flavor:
      version >= 47
        ? {
            original_name: flavor.name,
            vcpus: flavor.vcpus,
            ram: flavor.ram,
            disk: flavor.disk,
            ephemeral: 0,
            swap: 0,
            extra_specs: {},
          }
        : { id: flavor.id, links: [link('flavors', flavor.id)] },
    created: iso(server.created_at),
    updated: iso(server.updated_at),
    addresses,
    accessIPv4: '',
    accessIPv6: '',
    links: [{ rel: 'self', href: `${CLOUD_URL}/compute/v2.1/servers/${server.id}` }, link('servers', server.id)],
    'OS-DCF:diskConfig': 'MANUAL',
    ...(['ACTIVE', 'BUILD', 'REBOOT'].includes(status) ? { progress: status === 'ACTIVE' ? 100 : 0 } : {}),
    'OS-EXT-AZ:availability_zone': server.host ? 'nova' : '',
    config_drive: '',
    key_name: server.key_name,
    'OS-SRV-USG:launched_at': server.launched_at ? micro(server.launched_at) : null,
    'OS-SRV-USG:terminated_at': null,
    ...(server.host || server.vm_state === 'error'
      ? { security_groups: server.security_groups.map((name) => ({ name })) }
      : {}),
    'OS-EXT-STS:task_state': taskState(server),
    'OS-EXT-STS:vm_state': server.vm_state,
    'OS-EXT-STS:power_state': { building: 0, active: 1, stopped: 4, error: 0 }[server.vm_state === 'resized' ? server.resized_from! : server.vm_state],
    'os-extended-volumes:volumes_attached': server.mappings.map((m) => ({ id: m.volume_id, ...(version >= 3 ? { delete_on_termination: false } : {}) })),
    ...(server.fault ? { fault: server.fault } : {}),
    ...(caller.admin
      ? {
          'OS-EXT-SRV-ATTR:host': server.host,
          'OS-EXT-SRV-ATTR:hypervisor_hostname': server.host,
          'OS-EXT-SRV-ATTR:instance_name': instanceName(server.id),
          ...(version >= 16 ? { host_status: hostStatus(c, server) } : {}),
        }
      : {}),
    ...(version >= 9 ? { locked: false } : {}),
    ...(version >= 19 ? { description: null } : {}),
    ...(version >= 26 ? { tags: [] } : {}),
    ...(version >= 63 ? { trusted_image_certificates: null } : {}),
    ...(version >= 71 ? { server_groups: [] } : {}),
    ...(version >= 73 ? { locked_reason: null } : {}),
    ...(version >= 90 ? { 'OS-EXT-SRV-ATTR:hostname': server.name.toLowerCase().replace(/[^a-z0-9-]+/g, '-') } : {}),
    ...(version >= 96 ? { pinned_availability_zone: null } : {}),
    ...(version >= 100 ? { scheduler_hints: {} } : {}),
  };
}

/** The kernel of Linux, when a disk does not answer for two minutes. */
const hung = (disk: string) => [`INFO: task jbd2/${disk}-8:187 blocked for more than 120 seconds.`, '"echo 0 > /proc/sys/kernel/hung_task_timeout_secs" disables this message.'];

/** What a VM has written on its console so far. A few lines, not a real boot. */
function consoleText(cloud: Cloud, server: Server, image: Image | undefined): string {
  if (!server.launched_at) return '';
  const lines = [`Booting ${image?.name ?? 'the image'} on ${server.name}`, server.online ? 'Network: address received by DHCP' : 'Network: no answer to the DHCP requests, no address'];
  if (server.online && server.metadata_answer === 'missed') lines.push('Metadata: 20 requests to http://169.254.169.254 failed, no public key received');
  else if (server.online) lines.push(server.key_name ? `Public key "${server.key_name}" received from the metadata service` : 'Metadata: received, without a public key');
  lines.push('', image?.login ?? '', `${server.name} login: `);
  const io = ioOf(cloud.state, server, cloud.now());
  if (io !== 'ok') lines.push('', ...hung(waitingDisk(cloud.state, server, cloud.now()) ?? 'vdb'));
  if (io === 'errors') lines.push('Buffer I/O error on dev vdb, logical block 0, async page read', 'EXT4-fs (vdb): Remounting filesystem read-only');
  return lines.join('\n');
}

// ---------------------------------------------------------------- creating a VM

const CREATE_FIELDS = new Set([
  'name',
  'imageRef',
  'flavorRef',
  'key_name',
  'networks',
  'security_groups',
  'min_count',
  'max_count',
  'metadata',
  'block_device_mapping_v2',
  'OS-DCF:diskConfig',
  'config_drive',
]);

function createServer(c: Context, req: ApiRequest): ApiResponse {
  const { cloud, state, caller } = c;
  const asked = req.body?.server ?? {};
  for (const field of Object.keys(asked)) {
    if (!CREATE_FIELDS.has(field)) {
      throw unknown(`This simulated cloud does not know the option "${field}" of a VM yet.`);
    }
  }
  const disks: Record<string, unknown>[] = asked.block_device_mapping_v2 ?? [];
  if (disks.some((d) => d.source_type !== 'image' || d.destination_type !== 'local') || disks.length > 1) {
    throw unknown('This simulated cloud does not start a VM from a volume, nor with one.');
  }
  if (typeof asked.name !== 'string' || !asked.name.trim() || asked.name.length > 255) {
    throw bad("Invalid input for field/attribute name. Value must be a name of 1 to 255 characters.");
  }

  const groups: string[] = [...new Set<string>((asked.security_groups ?? [{ name: 'default' }]).map((g: any) => g.name))];
  const groupNames = groups.map((wanted) => {
    const found = ownGroups(c).find((g) => g.id === wanted || g.name === wanted);
    if (!found) throw bad(`Security group ${wanted} not found for project ${caller.project.id}.`);
    return found.name;
  });
  const flavor = state.flavors.find((f) => f.id === String(asked.flavorRef));
  if (!flavor) throw bad(`Flavor ${asked.flavorRef} could not be found.`);
  const image = state.images.find((i) => i.id === (asked.imageRef || disks[0]?.uuid));
  if (!image) throw bad('Can not find requested image');
  if (asked.key_name && !ownKeys(c).some((k) => k.name === asked.key_name)) throw bad('Invalid key_name provided.');
  if (flavor.ram < image.min_ram) throw bad("Flavor's memory is too small for requested image.");
  if (flavor.disk > 0) {
    const size = flavor.disk * GIB;
    if (image.virtual_size > size) {
      throw bad(
        `Flavor's disk is too small for requested image. Flavor disk is ${size} bytes, image is ${image.virtual_size} bytes.`,
      );
    }
    if (image.min_disk > flavor.disk) {
      throw bad(
        "Flavor's disk is smaller than the minimum size specified in image metadata. " +
          `Flavor disk is ${size} bytes, minimum size is ${image.min_disk * GIB} bytes.`,
      );
    }
  }
  const network_ids = chooseNetworks(c, asked.networks, microversion(req));
  const count = checkQuota(c, flavor, Number(asked.min_count ?? 1), Number(asked.max_count ?? asked.min_count ?? 1));

  const now = cloud.now();
  const servers = Array.from({ length: count }, (_, i): Server => ({
    id: newId(),
    name: count > 1 ? `${asked.name}-${i + 1}` : asked.name,
    project_id: caller.project.id,
    user_id: caller.user.id,
    image_id: image.id,
    flavor_id: flavor.id,
    key_name: asked.key_name ?? null,
    security_groups: groupNames,
    network_ids,
    vm_state: 'building',
    task: { name: 'create', step: 'schedule', started_at: now, next_at: now + PACE.schedule },
    host: null,
    fault: null,
    created_at: now,
    updated_at: now,
    launched_at: null,
    metadata: asked.metadata ?? {},
    resized_from: null,
    interrupted: false,
    online: false,
    dns: [],
    metadata_answer: 'missed',
    key_installed: false,
    mappings: [],
    disks: [],
    open: false,
    actions: [newAction('create', now)],
  }));
  state.servers.push(...servers);
  const first = servers[0]!;
  return json(202, {
    server: {
      id: first.id,
      links: [{ rel: 'self', href: `${CLOUD_URL}/compute/v2.1/servers/${first.id}` }],
      'OS-DCF:diskConfig': 'MANUAL',
      security_groups: groupNames.map((name) => ({ name })),
      adminPass: newId().replaceAll('-', '').slice(0, 12),
    },
  });
}

const ownGroups = ({ state, caller }: Context) => state.security_groups.filter((g) => g.project_id === caller.project.id);
const ownKeys = ({ state, caller }: Context) => state.keypairs.filter((k) => k.user_id === caller.user.id);

export const newAction = (action: string, now: number) => ({
  request_id: `req-${newId()}`,
  action,
  start_time: now,
  updated_at: now,
  message: null,
});

/** The networks a new VM is plugged into, with the refusals of Nova. */
function chooseNetworks({ state, caller }: Context, asked: unknown, version: number): string[] {
  if (asked === 'none') return [];
  if (asked === undefined && version >= 37) throw bad("Invalid input for field/attribute server. 'networks' is a required property");
  const available = state.networks.filter((n) => n.shared || n.project_id === caller.project.id);
  let chosen: string[];
  if (asked === 'auto' || asked === undefined || (Array.isArray(asked) && asked.length === 0)) {
    if (available.length > 1) {
      throw conflict('Multiple possible networks found, use a Network ID to be more specific.');
    }
    if (available.length === 0) {
      if (asked === 'auto') throw bad(`Unable to automatically allocate a network for project ${caller.project.id}`);
      return [];
    }
    chosen = [available[0]!.id];
  } else {
    chosen = (asked as Record<string, string>[]).map((entry) => {
      if (!entry.uuid || entry.port || entry.fixed_ip) {
        throw unknown('This simulated cloud plugs a VM into a network, not into a port or a chosen address.');
      }
      return entry.uuid;
    });
  }
  for (const id of chosen) {
    if (!available.some((n) => n.id === id) && !state.networks.some((n) => n.id === id && n.external)) {
      throw bad(`Network ${id} could not be found.`);
    }
    if (!state.subnets.some((s) => s.network_id === id)) {
      throw bad(`Network ${id} requires a subnet in order to boot instances on.`);
    }
  }
  return chosen;
}

function usage(state: CloudState, project: string) {
  const flavors = state.servers.filter((s) => s.project_id === project).map((s) => flavorOf(state, s));
  return {
    instances: flavors.length,
    cores: flavors.reduce((sum, f) => sum + f.vcpus, 0),
    ram: flavors.reduce((sum, f) => sum + f.ram, 0),
  };
}

/** How many VMs can be created, between `min` and `max`; refuses when even `min` is too many. */
function checkQuota({ state, caller }: Context, flavor: Flavor, min: number, max: number): number {
  const used = usage(state, caller.project.id);
  const { quota } = state;
  const names = ['cores', 'instances', 'ram'] as const;
  const wanted = (count: number) => ({ instances: count, cores: count * flavor.vcpus, ram: count * flavor.ram });
  const over = (count: number) => names.filter((n) => quota[n] >= 0 && used[n] + wanted(count)[n] > quota[n]);
  for (let count = Math.max(min, max); count >= min; count--) if (over(count).length === 0) return count;
  const overs = over(min);
  const list = (from: Record<(typeof names)[number], number>) => overs.map((n) => from[n]).join(', ');
  const what = overs.join(', ');
  throw forbidden(
    `Quota exceeded for ${what}: Requested ${list(wanted(min))}, but already used ${list(used)} of ${list(quota)} ${what}`,
  );
}

// ---------------------------------------------------------------- acting on a VM

function act(c: Context, server: Server, body: Record<string, any>, req: ApiRequest): ApiResponse {
  const { cloud, state } = c;
  const name = Object.keys(body ?? {})[0];
  const begin = (task: Task['name'], label: string, allowed: VmState[], duration: number) => {
    const refuse = (attr: string, value: string | null) =>
      conflict(`Cannot '${label}' instance ${server.id} while it is in ${attr} ${value}`);
    if (!allowed.includes(server.vm_state)) throw refuse('vm_state', server.vm_state);
    if (server.task) throw refuse('task_state', taskState(server));
    startTask(cloud, server, task, duration);
    return json(202, null);
  };
  const stranded = () => {
    if (hasStorage(state) && isStranded(state, server)) throw unknown(`The disk of ${server.name} is a file of ${server.host}, and Nova there now looks for the disks in Ceph. What becomes of this VM when it starts again is not simulated. Move the VMs away before you change where Nova puts the disks.`);
  };
  switch (name) {
    case 'os-start':
      stranded();
      return begin('start', 'start', ['stopped'], PACE.start);
    case 'os-stop':
      return begin('stop', 'stop', ['active', 'error'], PACE.stop);
    case 'reboot': {
      const hard = body.reboot?.type === 'HARD';
      if (hard) stranded();
      const answer = begin('reboot', 'reboot', ['active', ...(hard ? (['stopped', 'error'] as const) : [])], PACE.reboot);
      server.task!.hard = hard;
      return answer;
    }
    case 'os-getConsoleOutput': {
      if (!server.host) throw conflict(`Instance ${server.id} is not ready`);
      if (!agentReady(state.hosts.find((h) => h.name === server.host)!, cloud.now())) {
        throw noAnswer(cloud);
      }
      const text = consoleText(cloud, server, state.images.find((i) => i.id === server.image_id));
      const length = body[name]?.length;
      return json(200, { output: length ? text.split('\n').slice(-Number(length)).join('\n') : text });
    }
  }
  const version = microversion(req);
  if (name === 'evacuate') return evacuate(c, server, body.evacuate ?? {}, version);
  if (name === 'os-migrateLive') return liveMigrate(c, server, body[name] ?? {}, version);
  if (name === 'migrate') return coldMigrate(c, server, body.migrate ?? {}, version);
  if (name === 'confirmResize' || name === 'revertResize') return closeMove(c, server, name);
  if (name === 'addSecurityGroup' || name === 'removeSecurityGroup') {
    const wanted = body[name]?.name;
    const group = ownGroups(c).find((g) => g.name === wanted || g.id === wanted);
    if (!group) throw missing(`Security group ${wanted} not found for project ${server.project_id}.`);
    const own = state.ports.filter((p) => p.device_id === server.id);
    if (name === 'addSecurityGroup') {
      server.security_groups = [...new Set([...server.security_groups, group.name])];
      for (const p of own) p.security_group_ids = [...new Set([...p.security_group_ids, group.id])];
    } else {
      if (!own.some((p) => p.security_group_ids.includes(group.id))) {
        throw conflict(`Security group ${group.name} not associated with the instance ${server.id}`);
      }
      server.security_groups = server.security_groups.filter((n) => n !== group.name);
      for (const p of own) p.security_group_ids = p.security_group_ids.filter((id) => id !== group.id);
    }
    return json(202, null);
  }
  throw notSimulated({ ...req, path: `${req.path} (${name})` });
}

export function startTask(cloud: Cloud, server: Server, name: Task['name'], duration: number, action: string = name): void {
  const now = cloud.now();
  server.task = { name, step: 'finish', started_at: now, next_at: now + duration };
  server.updated_at = now;
  server.actions.push(newAction(action, now));
}

function listServers({ state, caller }: Context, query: URLSearchParams): Server[] {
  const everyone = ['1', 'true'].includes((query.get('all_tenants') ?? '').toLowerCase());
  if (everyone && !caller.admin) throw policy('os_compute_api:servers:detail:get_all_tenants');
  let found = state.servers.filter((s) => everyone || s.project_id === caller.project.id).reverse();
  const host = query.get('host');
  if (host && caller.admin) found = found.filter((s) => s.host === host);
  const project = query.get('project_id') ?? query.get('tenant_id');
  if (project && caller.admin) found = found.filter((s) => s.project_id === project);
  const name = query.get('name');
  if (name) {
    let pattern: RegExp;
    try {
      pattern = new RegExp(name, 'i');
    } catch {
      throw bad(`Invalid filter name: ${name}`);
    }
    found = found.filter((s) => pattern.test(s.name));
  }
  const statuses = query.getAll('status').map((s) => s.toUpperCase());
  if (statuses.length) found = found.filter((s) => statuses.includes(serverStatus(s)));
  const image = query.get('image');
  if (image) found = found.filter((s) => s.image_id === image);
  const flavor = query.get('flavor');
  if (flavor) found = found.filter((s) => s.flavor_id === flavor);
  const marker = query.get('marker');
  if (marker && !found.some((s) => s.id === marker)) throw bad(`marker [${marker}] not found`);
  return page(found, query);
}

function servers(c: Context, req: ApiRequest, parts: string[]): ApiResponse {
  const { cloud, state, caller } = c;
  const [id, sub, subId] = parts;
  const version = microversion(req);
  if (!id) {
    if (req.method === 'POST') return createServer(c, req);
    if (req.method === 'GET') {
      const list = listServers(c, req.query).map(({ id, name }) => ({
        id,
        name,
        links: [{ rel: 'self', href: `${CLOUD_URL}/compute/v2.1/servers/${id}` }],
      }));
      return json(200, { servers: list });
    }
    throw notSimulated(req);
  }
  if (id === 'detail' && req.method === 'GET') {
    return json(200, { servers: listServers(c, req.query).map((s) => serverView(c, s, version)) });
  }
  const server = state.servers.find((s) => s.id === id && (caller.admin || s.project_id === caller.project.id));
  if (!server) throw missing(`Instance ${id} could not be found.`);
  if (!sub) {
    if (req.method === 'GET') return json(200, { server: serverView(c, server, version) });
    if (req.method === 'DELETE') {
      const host = state.hosts.find((h) => h.name === server.host);
      if (host && !serviceUp(host, cloud.now())) {
        // Nobody on the host can act: Nova only forgets the VM.
        leaveBehind(state, host, server, 'deleted');
        applyStep(cloud, server, { name: 'delete', step: 'finish', started_at: cloud.now(), next_at: 0 }, cloud.now());
      } else if (server.task?.name !== 'delete') startTask(cloud, server, 'delete', PACE.delete);
      return json(204, null);
    }
    if (req.method === 'PUT' && Object.keys(req.body?.server ?? {}).every((k) => k === 'name') && req.body.server.name) {
      server.name = req.body.server.name;
      server.updated_at = cloud.now();
      return json(200, { server: serverView(c, server, version) });
    }
    throw notSimulated(req);
  }
  if (sub === 'action' && req.method === 'POST') return act(c, server, req.body, req);
  if (sub === 'os-volume_attachments') return serverVolumes(cloud, caller, server, req, subId, version);
  if (req.method !== 'GET') throw notSimulated(req);
  if (sub === 'os-interface' && !subId) {
    const interfaceAttachments = state.ports
      .filter((p) => p.device_id === server.id)
      .map((p) => ({
        fixed_ips: p.fixed_ips,
        mac_addr: p.mac_address,
        net_id: p.network_id,
        port_id: p.id,
        port_state: p.status,
      }));
    return json(200, { interfaceAttachments });
  }
  if (sub === 'os-security-groups' && !subId) {
    const security_groups = state.security_groups
      .filter((g) => g.project_id === server.project_id && server.security_groups.includes(g.name))
      .map((g) => ({ id: g.id, name: g.name, description: g.description, tenant_id: g.project_id, rules: [] }));
    return json(200, { security_groups });
  }
  if (sub === 'os-instance-actions') {
    const view = (a: Server['actions'][number]) => ({
      action: a.action,
      instance_uuid: server.id,
      request_id: a.request_id,
      user_id: server.user_id,
      project_id: server.project_id,
      start_time: micro(a.start_time),
      message: a.message,
      ...(version >= 58 ? { updated_at: micro(a.updated_at) } : {}),
    });
    if (!subId) return json(200, { instanceActions: [...server.actions].reverse().map(view) });
    const action = server.actions.find((a) => a.request_id === subId);
    if (!action) throw missing(`Action for request_id ${subId} on instance ${server.id} not found`);
    // Nova shows its events to the administrator, and to everyone from 2.51.
    const events = action.result === undefined || !(caller.admin || version >= 51) ? [] : [eventView(action)];
    return json(200, { instanceAction: { ...view(action), events } });
  }
  throw notSimulated(req);
}

/** What the agent of the host noted about an action. The trace of an error is not simulated. */
function eventView({ action, start_time, updated_at, result }: Server['actions'][number]) {
  return {
    event: `compute_${action}`,
    start_time: micro(start_time),
    finish_time: result ? micro(updated_at) : null,
    result: result ?? null,
    traceback: null,
  };
}

// ---------------------------------------------------------------- key pairs

/** The fingerprint Nova keeps for an SSH key: the MD5 of the key, two characters at a time. */
export function fingerprint(publicKey: string): string {
  const [type, data] = publicKey.trim().split(/\s+/);
  const refused = bad('Keypair data is invalid: failed to generate fingerprint');
  if (!type || !data || !/^(ssh-|ecdsa-)/.test(type)) throw refused;
  let bytes: Uint8Array;
  try {
    bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
  } catch {
    throw refused;
  }
  return md5(bytes).match(/../g)!.join(':');
}

function keypairs(c: Context, req: ApiRequest, name: string | undefined): ApiResponse {
  const { cloud, state, caller } = c;
  const own = ownKeys(c);
  if (!name) {
    if (req.method === 'GET') {
      const list = [...own].sort((a, b) => a.name.localeCompare(b.name));
      const view = page(list, req.query, 'name').map(({ created_at: _, user_id: _owner, ...keypair }) => ({ keypair }));
      return json(200, { keypairs: view });
    }
    if (req.method === 'POST') {
      const asked = req.body?.keypair ?? {};
      if (!asked.public_key || (asked.type && asked.type !== 'ssh')) {
        throw unknown('This simulated cloud stores SSH public keys; it does not make keys.');
      }
      if (typeof asked.name !== 'string' || !/^[\w .@-]{1,255}$/.test(asked.name)) {
        throw bad('Keypair data is invalid: Keypair name contains unsafe characters');
      }
      const print = fingerprint(asked.public_key);
      if (own.some((k) => k.name === asked.name)) throw conflict(`Key pair '${asked.name}' already exists.`);
      if (own.length >= state.quota.key_pairs) throw forbidden('Quota exceeded, too many key pairs.');
      const keypair = { name: asked.name, public_key: asked.public_key, fingerprint: print, type: 'ssh' as const };
      state.keypairs.push({ ...keypair, user_id: caller.user.id, created_at: micro(cloud.now()) });
      return json(201, { keypair: { ...keypair, user_id: caller.user.id } });
    }
    throw notSimulated(req);
  }
  const found = own.find((k) => k.name === name);
  if (!found) throw missing(`Keypair ${name} not found for user ${caller.user.id}`);
  if (req.method === 'GET') {
    const id = state.keypairs.indexOf(found) + 1;
    return json(200, {
      keypair: { ...found, id, deleted: false, deleted_at: null, updated_at: null },
    });
  }
  if (req.method === 'DELETE') {
    state.keypairs = state.keypairs.filter((k) => k !== found);
    return json(204, null);
  }
  throw notSimulated(req);
}

// ---------------------------------------------------------------- the rest

export function compute(cloud: Cloud, req: ApiRequest): ApiResponse {
  const answer = route(cloud, req);
  const version = `2.${microversion(req)}`;
  return { ...answer, headers: { ...answer.headers, 'OpenStack-API-Version': `compute ${version}` } };
}

function route(cloud: Cloud, req: ApiRequest): ApiResponse {
  const { state } = cloud;
  const v21 = {
    id: 'v2.1',
    status: 'CURRENT',
    version: `2.${LATEST}`,
    min_version: '2.1',
    updated: '2013-07-23T11:33:21Z',
    links: [{ rel: 'self', href: `${CLOUD_URL}/compute/v2.1/` }],
  };
  if (req.method === 'GET' && req.path === '/') return json(200, { versions: [v21] });
  if (req.method === 'GET' && req.path === '/v2.1') return json(200, { version: v21 });
  const caller = cloud.requireToken(req);
  const c: Context = { cloud, state, caller };
  const [, root, kind, ...parts] = req.path.split('/').map(decodeURIComponent);
  if (root !== 'v2.1') throw missing('The resource could not be found.');
  if (kind === 'servers') return servers(c, req, parts);
  if (kind === 'os-keypairs') return keypairs(c, req, parts[0]);

  if (kind === 'os-services') return services(c, req, parts[0]);

  if (kind === 'flavors' && req.method === 'POST' && !parts.length && caller.admin) return createFlavor(c, req);
  if (kind === 'os-quota-sets' && req.method === 'PUT' && parts.length === 1) return updateQuota(c, req, parts[0]!);
  if (req.method !== 'GET') {
    if (kind === 'flavors' && !caller.admin) throw policy('os_compute_api:os-flavor-manage:create');
    throw notSimulated(req);
  }
  const [id, sub] = parts;
  switch (kind) {
    case 'os-migrations':
      return listMigrations(c, req, microversion(req));
    case 'flavors': {
      const version = microversion(req);
      const list = () => page([...state.flavors].sort((a, b) => a.ram - b.ram), req.query);
      if (!id) return json(200, { flavors: list().map(({ id, name }) => ({ id, name, links: [] })) });
      if (id === 'detail') return json(200, { flavors: list().map((f) => flavorView(f, version)) });
      const flavor = state.flavors.find((f) => f.id === id);
      if (!flavor) throw missing(`Flavor ${id} could not be found.`);
      if (sub === 'os-extra_specs') return json(200, { extra_specs: {} });
      return json(200, { flavor: flavorView(flavor, version) });
    }
    case 'limits': {
      const used = usage(state, caller.project.id);
      return json(200, {
        limits: {
          rate: [],
          absolute: {
            maxTotalInstances: state.quota.instances,
            maxTotalCores: state.quota.cores,
            maxTotalRAMSize: state.quota.ram,
            maxTotalKeypairs: state.quota.key_pairs,
            maxServerMeta: 128,
            maxServerGroups: 10,
            maxServerGroupMembers: 10,
            totalInstancesUsed: used.instances,
            totalCoresUsed: used.cores,
            totalRAMUsed: used.ram,
            totalServerGroupsUsed: 0,
          },
        },
      });
    }
    case 'os-quota-sets': {
      if (id !== caller.project.id && !caller.admin) throw policy('os_compute_api:os-quota-sets:show');
      const { instances, cores, ram, key_pairs } = state.quota;
      const limits = { instances, cores, ram, key_pairs, metadata_items: 128, server_groups: 10, server_group_members: 10 };
      if (sub !== 'detail') return json(200, { quota_set: { id, ...limits } });
      const used: Record<string, number> = usage(state, id!);
      const detail = Object.entries(limits).map(([k, limit]) => [k, { limit, in_use: used[k] ?? 0, reserved: 0 }]);
      return json(200, { quota_set: { id, ...Object.fromEntries(detail) } });
    }
    case 'os-availability-zone':
      if (id === 'detail') throw policy('os_compute_api:os-availability-zone:detail');
      return json(200, { availabilityZoneInfo: [{ zoneName: 'nova', zoneState: { available: true }, hosts: null }] });
    case 'os-server-groups':
      if (!id) return json(200, { server_groups: [] });
      break;
    case 'os-hypervisors':
      if (!caller.admin) throw policy(`os_compute_api:os-hypervisors:list${id === 'detail' ? '-detail' : ''}`);
      return hypervisors(c, req, id, sub);
    case 'os-aggregates':
      if (!caller.admin) throw policy('os_compute_api:os-aggregates:index');
      if (!id) return json(200, { aggregates: [] });
  }
  throw notSimulated(req);
}

// ---------------------------------------------------------------- what only the administrator sees

const serviceId = (host: Host) => stableId(`nova-compute ${host.name}`);

/** The nova-compute services, which the administrator can take out of the scheduler and put back. */
function services({ cloud, state, caller }: Context, req: ApiRequest, id: string | undefined): ApiResponse {
  const view = (host: Host) => ({
    id: serviceId(host),
    binary: 'nova-compute',
    host: host.name,
    zone: 'nova',
    status: host.enabled ? 'enabled' : 'disabled',
    state: serviceUp(host, cloud.now()) ? 'up' : 'down',
    updated_at: micro(lastReport(host, cloud.now())),
    disabled_reason: host.disabled_reason,
    forced_down: host.forced_down,
  });
  if (req.method === 'GET' && !id) {
    if (!caller.admin) throw policy('os_compute_api:os-services:list');
    const host = req.query.get('host');
    const binary = req.query.get('binary');
    // The services of the control host are only there when the lab shows this host.
    const central = state.hosts
      .filter((h) => h.role === 'control')
      .flatMap((h) => ['nova-scheduler', 'nova-conductor'].map((name) => ({ ...view(h), id: stableId(`${name} ${h.name}`), binary: name, zone: 'internal', ...(name === 'nova-conductor' && isUp(h, cloud.now()) ? { state: 'up', updated_at: micro(cloud.now()) } : {}) })));
    const found = [...central, ...computes(state).map(view)].filter((s) => (!host || s.host === host) && (!binary || s.binary === binary));
    return json(200, { services: found });
  }
  if (req.method === 'PUT' && id && microversion(req) >= 53) {
    if (!caller.admin) throw policy('os_compute_api:os-services:update');
    const host = computes(state).find((h) => serviceId(h) === id);
    if (!host) throw missing(`Compute service ${id} could not be found.`);
    const { status, disabled_reason, forced_down, ...rest } = req.body ?? {};
    if (Object.keys(rest).length || ![undefined, 'enabled', 'disabled'].includes(status)) throw notSimulated(req);
    if (status === undefined && forced_down === undefined) {
      throw bad("No updates were requested. Fields 'status' or 'forced_down' should be specified.");
    }
    if (forced_down === false && host.leftovers.some((l) => l.reason === 'evacuated')) {
      throw bad(
        `Unable to force up host ${host.name} as \`done\` evacuation migration records remain associated with the host. ` +
          'Ensure the compute service has been restarted, allowing these records to move to `completed` before retrying ' +
          'this request.',
      );
    }
    if (status !== undefined) {
      host.enabled = status === 'enabled';
      host.disabled_reason = host.enabled ? null : (disabled_reason ?? null);
    }
    if (forced_down !== undefined) host.forced_down = forced_down === true;
    return json(200, { service: view(host) });
  }
  if (req.method === 'DELETE' && id && microversion(req) >= 53) {
    if (!caller.admin) throw policy('os_compute_api:os-services:delete');
    const host = computes(state).find((h) => serviceId(h) === id);
    if (!host) throw notSimulated(req);
    if (state.servers.some((s) => s.host === host.name)) {
      throw conflict('Unable to delete compute service that is hosting instances. Migrate or delete the instances first.');
    }
    // A service that still runs does not come back alone: it makes its record when it starts.
    Object.assign(host, { unknown_to_nova: true, enabled: true, disabled_reason: null, forced_down: false });
    return json(204, null);
  }
  throw notSimulated(req);
}

/** The compute hosts. Since the version 2.88 of the API, what they have and use is no longer shown here. */
function hypervisors({ cloud, state }: Context, req: ApiRequest, id: string | undefined, sub: string | undefined): ApiResponse {
  const version = microversion(req);
  const hostId = (host: Host) => stableId(`hypervisor ${host.name}`);
  const brief = (host: Host) => ({
    id: hostId(host),
    hypervisor_hostname: host.name,
    state: serviceUp(host, cloud.now()) ? 'up' : 'down',
    status: host.enabled ? 'enabled' : 'disabled',
  });
  const view = (host: Host) => {
    const used = usedOn(state, host);
    return {
      ...brief(host),
      hypervisor_type: 'QEMU',
      hypervisor_version: 8002002,
      host_ip: hostAddress(state, host),
      service: { id: serviceId(host), host: host.name, disabled_reason: host.disabled_reason },
      ...(version >= 88
        ? { uptime: null }
        : {
            vcpus: host.vcpus,
            vcpus_used: used.vcpus,
            memory_mb: host.ram,
            memory_mb_used: host.reserved_ram + used.ram,
            free_ram_mb: host.ram - host.reserved_ram - used.ram,
            local_gb: host.disk,
            local_gb_used: used.disk,
            free_disk_gb: host.disk - used.disk,
            running_vms: used.vms,
            current_workload: 0,
            disk_available_least: host.disk - used.disk,
            cpu_info: {},
          }),
    };
  };
  if (!id || id === 'detail') {
    const pattern = req.query.get('hypervisor_hostname_pattern');
    const found = computes(state).filter((h) => !pattern || h.name.includes(pattern));
    if (pattern && !found.length) throw missing(`No hypervisor matching '${pattern}' could be found.`);
    return json(200, { hypervisors: found.map(id ? view : brief) });
  }
  if (id === 'statistics' && version < 88) {
    const total: Record<string, number> = { count: computes(state).length };
    for (const [name, value] of computes(state).flatMap((h) => Object.entries(view(h)))) {
      if (typeof value === 'number' && name !== 'hypervisor_version') total[name] = (total[name] ?? 0) + value;
    }
    return json(200, { hypervisor_statistics: total });
  }
  if (sub) throw notSimulated(req);
  const host = computes(state).find((h) => hostId(h) === id);
  if (!host) throw missing(`Compute host ${id} could not be found.`);
  return json(200, { hypervisor: view(host) });
}
