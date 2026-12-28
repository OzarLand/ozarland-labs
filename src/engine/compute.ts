/** Nova: flavors, key pairs, and the life of the VMs. */
import { md5 } from 'js-md5';
import { ApiError, CLOUD_URL, json, notSimulated } from './http.ts';
import type { ApiRequest, ApiResponse } from './http.ts';
import type { Cloud } from './cloud.ts';
import { newId } from './ids.ts';
import { page } from './lists.ts';
import { plugServer, unplugServer } from './network.ts';
import type { Flavor, Host, Image, Server, Task, VmState } from './types.ts';

const LATEST = 103;
const GIB = 1024 ** 3;

/** How long each kind of work takes, in simulated milliseconds. Invented: every real cloud has its own pace. */
const PACE = { schedule: 1000, plug: 2000, boot: 8000, delete: 3000, start: 3000, stop: 4000, reboot: 5000 };

const bad = (message: string) => new ApiError(400, 'badRequest', message);
const missing = (message: string) => new ApiError(404, 'itemNotFound', message);
const conflict = (message: string) => new ApiError(409, 'conflictingRequest', message);
const forbidden = (message: string) => new ApiError(403, 'forbidden', message);
const policy = (rule: string) => forbidden(`Policy doesn't allow ${rule} to be performed.`);

const NETWORK_REFUSED = (id: string) =>
  `Build of instance ${id} aborted: Failed to allocate the network(s), not rescheduling.`;

const iso = (ms: number) => new Date(ms).toISOString().replace(/\.\d+Z$/, 'Z');
const micro = (ms: number) => new Date(ms).toISOString().replace('Z', '000');

// ---------------------------------------------------------------- the life of a VM

/** Applies, in the order of the clock, every step that is due. */
export function settleServers(cloud: Cloud): void {
  for (;;) {
    const now = cloud.now();
    const due = cloud.state.servers
      .filter((s) => s.task && s.task.next_at <= now)
      .sort((a, b) => a.task!.next_at - b.task!.next_at)[0];
    if (!due) return;
    applyStep(cloud, due, due.task!);
  }
}

function applyStep(cloud: Cloud, server: Server, task: Task): void {
  const at = task.next_at;
  const finish = (state: VmState) => {
    server.vm_state = state;
    server.task = null;
    server.updated_at = at;
    server.actions.at(-1)!.updated_at = at;
  };
  const fail = (message: string) => {
    server.fault = { code: 500, message, created: iso(at) };
    server.actions.at(-1)!.message = 'Error';
    finish('error');
  };
  switch (task.name) {
    case 'create':
      if (task.step === 'schedule') {
        const host = chooseHost(cloud, server);
        if (!host) return fail('No valid host was found. ');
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
        server.task = { ...task, step: 'finish', next_at: task.started_at + PACE.boot };
      } else {
        server.launched_at = at;
        for (const port of cloud.state.ports) if (port.device_id === server.id) port.status = 'ACTIVE';
        finish('active');
      }
      return;
    case 'delete':
      unplugServer(cloud, server);
      cloud.state.servers = cloud.state.servers.filter((s) => s.id !== server.id);
      return;
    case 'stop':
      return finish('stopped');
    case 'start':
    case 'reboot':
      return finish('active');
  }
}

/** The first enabled host with enough of everything left, the emptiest first. */
function chooseHost(cloud: Cloud, server: Server): Host | null {
  const wanted = flavorOf(cloud, server);
  const free = cloud.state.hosts
    .filter((h) => h.enabled)
    .map((host) => {
      const guests = cloud.state.servers.filter((s) => s.host === host.name).map((s) => flavorOf(cloud, s));
      const used = (key: 'vcpus' | 'ram' | 'disk') => guests.reduce((sum, f) => sum + f[key], 0);
      return { host, vcpus: host.vcpus - used('vcpus'), ram: host.ram - used('ram'), disk: host.disk - used('disk') };
    })
    .filter((h) => h.vcpus >= wanted.vcpus && h.ram >= wanted.ram && h.disk >= wanted.disk);
  return free.sort((a, b) => b.ram - a.ram)[0]?.host ?? null;
}

function flavorOf(cloud: Cloud, server: Server): Flavor {
  return cloud.state.flavors.find((f) => f.id === server.flavor_id)!;
}

export function serverStatus(server: Server): string {
  if (server.task?.name === 'reboot') return 'REBOOT';
  return { building: 'BUILD', active: 'ACTIVE', stopped: 'SHUTOFF', error: 'ERROR' }[server.vm_state];
}

function taskState(server: Server): string | null {
  const { task } = server;
  if (!task) return null;
  if (task.name === 'create') return { schedule: 'scheduling', plug: 'networking', finish: 'spawning' }[task.step];
  return { delete: 'deleting', start: 'powering-on', stop: 'powering-off', reboot: 'rebooting' }[task.name];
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

function serverView(cloud: Cloud, server: Server, version: number) {
  const { state } = cloud;
  const flavor = flavorOf(cloud, server);
  const addresses: Record<string, unknown[]> = {};
  for (const port of state.ports.filter((p) => p.device_id === server.id)) {
    const name = state.networks.find((n) => n.id === port.network_id)?.name ?? port.network_id;
    for (const { ip_address } of port.fixed_ips) {
      (addresses[name] ??= []).push({
        version: 4,
        addr: ip_address,
        'OS-EXT-IPS:type': 'fixed',
        'OS-EXT-IPS-MAC:mac_addr': port.mac_address,
      });
    }
  }
  const link = (kind: string, id: string) => ({ rel: 'bookmark', href: `${CLOUD_URL}/compute/${kind}/${id}` });
  const status = serverStatus(server);
  return {
    id: server.id,
    name: server.name,
    status,
    tenant_id: state.project.id,
    user_id: state.user.id,
    metadata: server.metadata,
    hostId: server.host ? (md5(state.project.id + server.host) + md5(server.host)).slice(0, 56) : '',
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
    'OS-EXT-STS:power_state': { building: 0, active: 1, stopped: 4, error: 0 }[server.vm_state],
    'os-extended-volumes:volumes_attached': [],
    ...(server.fault ? { fault: server.fault } : {}),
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

/** What a VM has written on its console so far. A few lines, not a real boot. */
function consoleText(cloud: Cloud, server: Server, image: Image | undefined): string {
  if (!server.launched_at) return '';
  const lines = [`Booting ${image?.name ?? 'the image'} on ${server.name}`, 'Network: address received by DHCP'];
  if (server.key_name) lines.push(`Public key "${server.key_name}" received from the metadata service`);
  lines.push('', image?.login ?? '', `${server.name} login: `);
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

function createServer(cloud: Cloud, req: ApiRequest): ApiResponse {
  const { state } = cloud;
  const asked = req.body?.server ?? {};
  for (const field of Object.keys(asked)) {
    if (!CREATE_FIELDS.has(field)) {
      throw new ApiError(501, 'notImplemented', `This simulated cloud does not know the option "${field}" of a VM yet.`);
    }
  }
  const disks: Record<string, unknown>[] = asked.block_device_mapping_v2 ?? [];
  if (disks.some((d) => d.source_type !== 'image' || d.destination_type !== 'local') || disks.length > 1) {
    throw new ApiError(501, 'notImplemented', 'This simulated cloud has no volumes yet.');
  }
  if (typeof asked.name !== 'string' || !asked.name.trim() || asked.name.length > 255) {
    throw bad("Invalid input for field/attribute name. Value must be a name of 1 to 255 characters.");
  }

  const groups: string[] = [...new Set<string>((asked.security_groups ?? [{ name: 'default' }]).map((g: any) => g.name))];
  const groupNames = groups.map((wanted) => {
    const found = state.security_groups.find((g) => g.id === wanted || g.name === wanted);
    if (!found) throw bad(`Security group ${wanted} not found for project ${state.project.id}.`);
    return found.name;
  });
  const flavor = state.flavors.find((f) => f.id === String(asked.flavorRef));
  if (!flavor) throw bad(`Flavor ${asked.flavorRef} could not be found.`);
  const image = state.images.find((i) => i.id === (asked.imageRef || disks[0]?.uuid));
  if (!image) throw bad('Can not find requested image');
  if (asked.key_name && !state.keypairs.some((k) => k.name === asked.key_name)) throw bad('Invalid key_name provided.');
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
  const network_ids = chooseNetworks(cloud, asked.networks, microversion(req));
  const count = checkQuota(cloud, flavor, Number(asked.min_count ?? 1), Number(asked.max_count ?? asked.min_count ?? 1));

  const now = cloud.now();
  const servers = Array.from({ length: count }, (_, i): Server => ({
    id: newId(),
    name: count > 1 ? `${asked.name}-${i + 1}` : asked.name,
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

const newAction = (action: string, now: number) => ({
  request_id: `req-${newId()}`,
  action,
  start_time: now,
  updated_at: now,
  message: null,
});

/** The networks a new VM is plugged into, with the refusals of Nova. */
function chooseNetworks(cloud: Cloud, asked: unknown, version: number): string[] {
  const { state } = cloud;
  if (asked === 'none') return [];
  if (asked === undefined && version >= 37) throw bad("Invalid input for field/attribute server. 'networks' is a required property");
  const available = state.networks.filter((n) => n.shared || n.project_id === state.project.id);
  let chosen: string[];
  if (asked === 'auto' || asked === undefined || (Array.isArray(asked) && asked.length === 0)) {
    if (available.length > 1) {
      throw conflict('Multiple possible networks found, use a Network ID to be more specific.');
    }
    if (available.length === 0) {
      if (asked === 'auto') throw bad(`Unable to automatically allocate a network for project ${state.project.id}`);
      return [];
    }
    chosen = [available[0]!.id];
  } else {
    chosen = (asked as Record<string, string>[]).map((entry) => {
      if (!entry.uuid || entry.port || entry.fixed_ip) {
        throw new ApiError(501, 'notImplemented', 'This simulated cloud plugs a VM into a network, not into a port or a chosen address.');
      }
      return entry.uuid;
    });
  }
  for (const id of chosen) {
    const network = state.networks.find((n) => n.id === id);
    if (!network) throw bad(`Network ${id} could not be found.`);
    if (!state.subnets.some((s) => s.network_id === id)) {
      throw bad(`Network ${id} requires a subnet in order to boot instances on.`);
    }
  }
  return chosen;
}

function usage(cloud: Cloud) {
  const flavors = cloud.state.servers.map((s) => flavorOf(cloud, s));
  return {
    instances: flavors.length,
    cores: flavors.reduce((sum, f) => sum + f.vcpus, 0),
    ram: flavors.reduce((sum, f) => sum + f.ram, 0),
  };
}

/** How many VMs can be created, between `min` and `max`; refuses when even `min` is too many. */
function checkQuota(cloud: Cloud, flavor: Flavor, min: number, max: number): number {
  const used = usage(cloud);
  const { quota } = cloud.state;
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

function act(cloud: Cloud, server: Server, body: Record<string, any>, req: ApiRequest): ApiResponse {
  const name = Object.keys(body ?? {})[0];
  const begin = (task: Task['name'], label: string, allowed: VmState[], duration: number) => {
    const refuse = (attr: string, value: string | null) =>
      conflict(`Cannot '${label}' instance ${server.id} while it is in ${attr} ${value}`);
    if (!allowed.includes(server.vm_state)) throw refuse('vm_state', server.vm_state);
    if (server.task) throw refuse('task_state', taskState(server));
    startTask(cloud, server, task, duration);
    return json(202, null);
  };
  switch (name) {
    case 'os-start':
      return begin('start', 'start', ['stopped'], PACE.start);
    case 'os-stop':
      return begin('stop', 'stop', ['active', 'error'], PACE.stop);
    case 'reboot':
      return begin('reboot', 'reboot', ['active', ...(body.reboot?.type === 'HARD' ? (['stopped', 'error'] as const) : [])], PACE.reboot);
    case 'os-getConsoleOutput': {
      if (!server.host) throw conflict(`Instance ${server.id} is not ready`);
      const text = consoleText(cloud, server, cloud.state.images.find((i) => i.id === server.image_id));
      const length = body[name]?.length;
      return json(200, { output: length ? text.split('\n').slice(-Number(length)).join('\n') : text });
    }
  }
  throw notSimulated({ ...req, path: `${req.path} (${name})` });
}

function startTask(cloud: Cloud, server: Server, name: Task['name'], duration: number): void {
  const now = cloud.now();
  server.task = { name, step: 'finish', started_at: now, next_at: now + duration };
  server.updated_at = now;
  server.actions.push(newAction(name, now));
}

function listServers(cloud: Cloud, query: URLSearchParams): Server[] {
  if (['1', 'true'].includes((query.get('all_tenants') ?? '').toLowerCase())) {
    throw policy('os_compute_api:servers:detail:get_all_tenants');
  }
  let found = [...cloud.state.servers].reverse();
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

function servers(cloud: Cloud, req: ApiRequest, parts: string[]): ApiResponse {
  const [id, sub, subId] = parts;
  const version = microversion(req);
  if (!id) {
    if (req.method === 'POST') return createServer(cloud, req);
    if (req.method === 'GET') {
      const list = listServers(cloud, req.query).map(({ id, name }) => ({
        id,
        name,
        links: [{ rel: 'self', href: `${CLOUD_URL}/compute/v2.1/servers/${id}` }],
      }));
      return json(200, { servers: list });
    }
    throw notSimulated(req);
  }
  if (id === 'detail' && req.method === 'GET') {
    return json(200, { servers: listServers(cloud, req.query).map((s) => serverView(cloud, s, version)) });
  }
  const server = cloud.state.servers.find((s) => s.id === id);
  if (!server) throw missing(`Instance ${id} could not be found.`);
  if (!sub) {
    if (req.method === 'GET') return json(200, { server: serverView(cloud, server, version) });
    if (req.method === 'DELETE') {
      if (server.task?.name !== 'delete') startTask(cloud, server, 'delete', PACE.delete);
      return json(204, null);
    }
    if (req.method === 'PUT' && Object.keys(req.body?.server ?? {}).every((k) => k === 'name') && req.body.server.name) {
      server.name = req.body.server.name;
      server.updated_at = cloud.now();
      return json(200, { server: serverView(cloud, server, version) });
    }
    throw notSimulated(req);
  }
  if (sub === 'action' && req.method === 'POST') return act(cloud, server, req.body, req);
  if (req.method !== 'GET') throw notSimulated(req);
  if (sub === 'os-interface' && !subId) {
    const interfaceAttachments = cloud.state.ports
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
  if (sub === 'os-volume_attachments' && !subId) return json(200, { volumeAttachments: [] });
  if (sub === 'os-security-groups' && !subId) {
    const security_groups = cloud.state.security_groups
      .filter((g) => server.security_groups.includes(g.name))
      .map((g) => ({ id: g.id, name: g.name, description: g.description, tenant_id: g.project_id, rules: [] }));
    return json(200, { security_groups });
  }
  if (sub === 'os-instance-actions') {
    const view = (a: Server['actions'][number]) => ({
      action: a.action,
      instance_uuid: server.id,
      request_id: a.request_id,
      user_id: cloud.state.user.id,
      project_id: cloud.state.project.id,
      start_time: micro(a.start_time),
      message: a.message,
      ...(version >= 58 ? { updated_at: micro(a.updated_at) } : {}),
    });
    if (!subId) return json(200, { instanceActions: [...server.actions].reverse().map(view) });
    const action = server.actions.find((a) => a.request_id === subId);
    if (!action) throw missing(`Action for request_id ${subId} on instance ${server.id} not found`);
    return json(200, { instanceAction: { ...view(action), events: [] } });
  }
  throw notSimulated(req);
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

function keypairs(cloud: Cloud, req: ApiRequest, name: string | undefined): ApiResponse {
  const { state } = cloud;
  if (!name) {
    if (req.method === 'GET') {
      const list = [...state.keypairs].sort((a, b) => a.name.localeCompare(b.name));
      const view = page(list, req.query, 'name').map(({ created_at: _, ...keypair }) => ({ keypair }));
      return json(200, { keypairs: view });
    }
    if (req.method === 'POST') {
      const asked = req.body?.keypair ?? {};
      if (!asked.public_key || (asked.type && asked.type !== 'ssh')) {
        throw new ApiError(501, 'notImplemented', 'This simulated cloud stores SSH public keys; it does not make keys.');
      }
      if (typeof asked.name !== 'string' || !/^[\w .@-]{1,255}$/.test(asked.name)) {
        throw bad('Keypair data is invalid: Keypair name contains unsafe characters');
      }
      const print = fingerprint(asked.public_key);
      if (state.keypairs.some((k) => k.name === asked.name)) throw conflict(`Key pair '${asked.name}' already exists.`);
      if (state.keypairs.length >= state.quota.key_pairs) throw forbidden('Quota exceeded, too many key pairs.');
      const keypair = { name: asked.name, public_key: asked.public_key, fingerprint: print, type: 'ssh' as const };
      state.keypairs.push({ ...keypair, created_at: micro(cloud.now()) });
      return json(201, { keypair: { ...keypair, user_id: state.user.id } });
    }
    throw notSimulated(req);
  }
  const found = state.keypairs.find((k) => k.name === name);
  if (!found) throw missing(`Keypair ${name} not found for user ${state.user.id}`);
  if (req.method === 'GET') {
    const id = state.keypairs.indexOf(found) + 1;
    return json(200, {
      keypair: { ...found, id, user_id: state.user.id, deleted: false, deleted_at: null, updated_at: null },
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
  cloud.requireToken(req);
  const [, root, kind, ...parts] = req.path.split('/').map(decodeURIComponent);
  if (root !== 'v2.1') throw missing('The resource could not be found.');
  if (kind === 'servers') return servers(cloud, req, parts);
  if (kind === 'os-keypairs') return keypairs(cloud, req, parts[0]);

  if (req.method !== 'GET') {
    if (kind === 'flavors') throw policy('os_compute_api:os-flavor-manage:create');
    throw notSimulated(req);
  }
  const [id, sub] = parts;
  switch (kind) {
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
      const used = usage(cloud);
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
      if (id !== state.project.id) throw policy('os_compute_api:os-quota-sets:show');
      const { instances, cores, ram, key_pairs } = state.quota;
      const limits = { instances, cores, ram, key_pairs, metadata_items: 128, server_groups: 10, server_group_members: 10 };
      if (sub !== 'detail') return json(200, { quota_set: { id, ...limits } });
      const used: Record<string, number> = usage(cloud);
      const detail = Object.entries(limits).map(([k, limit]) => [k, { limit, in_use: used[k] ?? 0, reserved: 0 }]);
      return json(200, { quota_set: { id, ...Object.fromEntries(detail) } });
    }
    case 'os-availability-zone':
      if (id === 'detail') throw policy('os_compute_api:os-availability-zone:detail');
      return json(200, { availabilityZoneInfo: [{ zoneName: 'nova', zoneState: { available: true }, hosts: null }] });
    case 'os-server-groups':
      if (!id) return json(200, { server_groups: [] });
      break;
    case 'os-services':
      throw policy('os_compute_api:os-services:list');
    case 'os-hypervisors':
      throw policy('os_compute_api:os-hypervisors:list-detail');
    case 'os-aggregates':
      throw policy('os_compute_api:os-aggregates:index');
  }
  throw notSimulated(req);
}
