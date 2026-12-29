/** Turns the short description of a cloud (`clouds/*.yaml`) into the full state the engine plays. */
import { buildArray } from './array.ts';
import type { ArrayDescription } from './array.ts';
import { backendNamed, backendsOf, hasStorage, makeVolume, openedStorage, plugVolume } from './backends.ts';
import { breakCeph, buildCeph, fillCeph } from './ceph.ts';
import type { CephDescription } from './ceph.ts';
import { certificatesOf, renewedCertificate } from './certificates.ts';
import { fingerprint } from './compute.ts';
import { clusterAtStart } from './cluster.ts';
import { believes } from './mtu.ts';
import { noteRefusal, settleSwitches, switchesAtStart } from './switches.ts';
import { addDhcpPorts, dnsOf } from './dhcp.ts';
import { DATABASE, databaseStarted, databaseStopped } from './database.ts';
import { DAILY, ETC, HOME, emptyHost, filesToLoad, newDeployment, textOf, writeFile } from './deployed.ts';
import { FAULT_AGE, neverDeployed, newMachine, prepareHost, settleHosts, writeBindingFailure, writeLog } from './hosts.ts';
import type { HostFault } from './hosts.ts';
import { hardwareOf, wear } from './hardware.ts';
import type { HardwareDescription, Spare } from './hardware.ts';
import { stableHex, stableId, stableMac } from './ids.ts';
import { newNode } from './node.ts';
import type { NodeDescription } from './node.ts';
import { ROUTER_GATEWAY, ROUTER_INTERFACE } from './network.ts';
import { allocate, allocations, resourcesOf } from './placement.ts';
import type { Cable, CloudState, Deployment, KollaTools, Port, SecurityGroupRule, Server, TimelineEvent, Volume } from './types.ts';
import { writeRefusal } from './volumes.ts';

interface RuleDescription {
  /** Without a protocol, everything is let in. */
  protocol?: 'icmp' | 'tcp' | 'udp';
  /** One port, or two: the first and the last. */
  ports?: [number, number?];
  from?: string;
}

/** One thing that a colleague did on the deploy host: files, then a command of `kolla-ansible`. */
export interface PastStep {
  write?: Record<string, string>;
  /** Another `passwords.yml` takes the place of the first one, which stays beside it as `passwords.yml.old`. */
  new_passwords?: boolean;
  /** In a file that exists, a text that is there once, and what is in its place. */
  replace?: { file: string; from: string; to: string }[];
  /** Text added at the end of files that exist. */
  append?: Record<string, string>;
  run?: string;
  /** Where its output is, in the home folder. */
  output?: string;
  /** A server that nobody could reach any more during this command: after how many tasks. */
  lost?: { host: string; after: number };
  /** This command ended with an error. */
  fails?: boolean;
}

/** The computer of the learner, in a lab with `control_hosts`. */
export interface DeployHost {
  /** `empty`: an Ubuntu, and nothing else. */
  servers?: 'empty' | 'deployed';
  kolla_ansible?: KollaTools;
  /** Names of the two network interfaces of each server. */
  interfaces?: [string, string];
  /** `example`: as Kolla-Ansible gives it. `ready`: with the servers of the lab. */
  inventory?: 'none' | 'example' | 'ready';
  configuration?: 'none' | 'example' | 'ready';
  /** The commands of `kolla-ansible` that empty servers can take, besides `install-deps`. */
  commands?: string[];
  /** Docker is already there: `bootstrap-servers` ran. */
  prepared?: boolean;
  /** The cloud is there: `deploy` ran. */
  deployed?: boolean;
  /** People use the cloud: `post-deploy` ran too, and the account of the administrator is loaded. */
  in_service?: boolean;
  /** What a colleague did since, with the files by their full path. */
  past?: PastStep[];
  /** Images with a new build in the registry, such as `glance-api`. */
  new_builds?: string[];
  registry?: Deployment['registry'];
  /** The services answer in HTTPS, with a certificate that ends in some days. The next one is in `~/new-certificate`. */
  certificate?: { days_left: number };
  /** Disks that someone plugged into a server since the last deployment. */
  new_disks?: { host: string; name: string; size_gb: number }[];
  /** A file that someone changed on a server: a text, and what is in its place. */
  edited?: { host: string; file: string; from: string; to: string }[];
  /** Containers that someone stopped some hours ago, or that read their files again after an `edited`. */
  containers?: { host: string; name: string; stopped_hours_ago?: number; restarted?: boolean }[];
  /** Servers whose clock nobody keeps right. */
  clock_stopped?: string[];
  /** Addresses that a forgotten machine has. */
  strangers?: string[];
  /** Servers whose interfaces have other names. */
  other_interfaces?: Record<string, [string, string]>;
  /** Cards that someone added. */
  more_cards?: Record<string, string[]>;
  /** Someone removed the passwords. */
  empty_passwords?: boolean;
  /** Lines to put in place of those with the same name in `globals.yml`. */
  globals?: Record<string, string>;
  /** Other files, by their name in the home folder, or by their full path. */
  files?: Record<string, string>;
}

/** What a file of `clouds/` holds. Its shape is checked by `schemas/cloud.schema.json`. */
export interface CloudDescription {
  title: string;
  release: string;
  project: string;
  user: string;
  /** The learner also gets the account of the administrator. */
  admin?: boolean;
  quota: CloudState['quota'];
  hosts: {
    name: string;
    vcpus: number;
    ram_mb: number;
    disk_gb: number;
    disabled?: string;
    fault?: HostFault;
    /** `drop_flows_on_start` is `True` in the file of its Open vSwitch agent. */
    drops_flows?: boolean;
  }[];
  /** The hosts of the routers and of the DHCP service. Without one, the cloud has them, and nobody sees where. */
  network_hosts?: { name: string; fault?: HostFault }[];
  /** The host of the volumes. Without one, the cloud has it, and nobody sees where. */
  storage_hosts?: { name: string; fault?: HostFault }[];
  /** The host of the APIs and of the databases. The computer of the learner is then the deploy host, with `kolla-ansible`. */
  control_hosts?: { name: string; vcpus?: number; ram_mb?: number; disk_gb?: number; fault?: 'no-power' | 'turned-off-and-on' }[];
  /** Servers that joined the island since the last deployment: nothing is on them yet. */
  new_servers?: { name: string; vcpus: number; ram_mb: number; disk_gb: number }[];
  /** The machines behind the hosts, by the name of the host: their parts, their age, what wears out. */
  hardware?: HardwareDescription[];
  /** The system and the network of the servers, under OpenStack. Then all the servers have one. */
  nodes?: NodeDescription[];
  /** Servers on the shelf. */
  spares?: Spare[];
  /** What happens in the years to come. The learner turns the pages with `calendar next`. */
  timeline?: TimelineEvent[];
  /** What is already done there. By default, all of it: Kolla-Ansible has deployed the cloud. */
  deploy_host?: DeployHost;
  /** The storage beside the cloud: a Ceph cluster, and an array. Only with a cloud in service. */
  ceph?: CephDescription;
  array?: ArrayDescription;
  volume_types?: { name: string; backend_name?: string }[];
  flavors: { name: string; id: string; vcpus: number; ram_mb: number; disk_gb: number }[];
  images: {
    name: string;
    size_mb: number;
    disk_mb: number;
    /** `qcow2` when it says nothing. */
    format?: 'qcow2' | 'raw';
    min_disk_gb?: number;
    min_ram_mb?: number;
    os_distro?: string;
    login?: string;
  }[];
  /** What the cable of the external network leads to. Without it, any external network works. */
  outside?: CloudState['outside'];
  cables?: Cable[];
  road_mtu?: number;
  networks: { name: string; external?: boolean; physical_network?: string; vlan?: number; subnet: { name: string; cidr: string; dns?: string[]; dhcp?: boolean } }[];
  /** `address` is the one the router takes on the external network. */
  routers?: { name: string; external: string; address: string; networks: string[]; snat?: boolean }[];
  /** The group `default` always exists, as in any project. */
  security_groups?: { name: string; description?: string; rules: RuleDescription[]; lets_out?: boolean }[];
  keypairs?: { name: string; public_key: string }[];
  servers?: {
    name: string;
    image: string;
    flavor: string;
    status: 'ACTIVE' | 'SHUTOFF' | 'ERROR';
    /** Reason of the error. `{id}` is the one of the VM. */
    fault?: string;
    /** Hosts that failed to build it, because Neutron refused its port. */
    tried?: string[];
    host?: string;
    network: string;
    address?: string;
    key?: string;
    security_groups?: string[];
    created_minutes_ago?: number;
    /** It asked for its address when it started, and nobody answered. */
    no_address?: boolean;
    /** It asked for its public key when it started, and nobody answered. */
    no_metadata?: boolean;
    /** The DNS servers it received, when they are not those of the subnet. */
    dns?: string[];
    /** Someone deletes it since 25 minutes, and it does not end: its host has a fault. */
    deleting?: boolean;
    /** The learner may log in. Only for an Ubuntu VM. */
    open?: boolean;
  }[];
  volumes?: {
    name: string;
    size: number;
    /** The VM that has it. */
    server?: string;
    /** In a cloud with several backends. */
    type?: string;
    backend?: string;
    /** In GiB. */
    used?: number;
    /**
     * Someone asked to detach it, and it never ended. `waiting`: for the agent of the host. `lost`: that agent was
     * restarted meanwhile. `refused`: the VM gave it back, and `cinder-volume` was not there to hear it.
     */
    detach?: 'waiting' | 'lost' | 'refused';
  }[];
  floating_ips?: { address: string; network: string; server?: string }[];
  /** Room that Placement still counts on a host, for a VM that is elsewhere, or that no longer exists. */
  leftover_allocations?: { name: string; host: string; flavor: string }[];
}

/** Some fields of a description, down to some fields of the items of its lists. */
export type CloudChanges = {
  [K in keyof CloudDescription]?: NonNullable<CloudDescription[K]> extends (infer T)[] ? Partial<T>[] : CloudDescription[K];
};

/** An object keeps its other fields. In a list, an item is recognised by its name, or by its address, its title or its serial number when it has none. An unknown one is added. */
export function changeCloud(base: CloudDescription, changes: CloudChanges = {}): CloudDescription {
  const result: Record<string, unknown> = { ...base };
  const key = (item: any) => item.name ?? item.address ?? item.title ?? item.serial;
  for (const [field, value] of Object.entries(changes)) {
    if (!Array.isArray(value)) {
      result[field] = value && typeof value === 'object' ? { ...(result[field] as object | undefined), ...value } : value;
      continue;
    }
    const items = [...((result[field] as object[] | undefined) ?? [])];
    for (const change of value) {
      const at = items.findIndex((item) => key(item) === key(change));
      if (at < 0) items.push(change);
      else {
        const files = { ...(items[at] as any).files, ...(change as any).files };
        items[at] = { ...items[at], ...change, ...(Object.keys(files).length ? { files } : {}) };
      }
    }
    result[field] = items;
  }
  return result as unknown as CloudDescription;
}

const MIB = 1024 ** 2;
const CREATED_AT = '2026-04-01T08:00:00Z';

/** Passwords of the fictional users. They open nothing but the simulation. */
export const LAB_PASSWORD = 'lab';

/** What a first run of `kolla-ansible` leaves behind it (`tools/kolla-start.ts`), and the files of the deploy host. */
export interface KollaStart {
  deployment: Deployment;
  files: Record<string, string>;
}

/** The deployment of the lab, and what went wrong with its servers since. */
function deploymentOf({ deploy_host: d = {}, new_servers = [] }: CloudDescription, { deployment }: KollaStart, now: number): Deployment {
  const result: Deployment = { ...structuredClone(deployment), strangers: d.strangers ?? [], in_service: d.in_service ?? false, new_builds: d.new_builds ?? [] };
  if (d.registry) result.registry = d.registry;
  if (d.certificate) result.certificates = certificatesOf(now, d.certificate.days_left);
  if (d.in_service) result.commands = d.commands ?? DAILY;
  for (const { host, file, from, to } of d.edited ?? []) {
    const path = `${ETC}/${file}`;
    const text = textOf(result, result.hosts[host]!.files[path]);
    if (!text?.includes(from)) throw new Error(`${path} on ${host} does not hold "${from}".`);
    writeFile(result, host, path, text.replaceAll(from, to));
  }
  for (const { host, name, stopped_hours_ago: hours, restarted } of d.containers ?? []) {
    const container = result.hosts[host]!.containers[name]!;
    const at = now - (hours ?? 14) * 3_600_000;
    if (restarted) container.loaded = filesToLoad(result, host, name)!;
    if (name === DATABASE && restarted) databaseStarted(result, container, at);
    if (name === DATABASE && hours) databaseStopped(container, at);
    if (hours) container.stopped_at = at;
  }
  for (const { host, name, size_gb } of d.new_disks ?? []) (result.hosts[host]!.disks ??= []).push({ name, size_gb });
  for (const { name } of new_servers) {
    result.hosts[name] = newDeployment([name]).hosts[name]!;
    emptyHost(result, name);
  }
  for (const name of d.clock_stopped ?? []) result.hosts[name]!.clock = 'stopped';
  for (const [name, cards] of Object.entries(d.other_interfaces ?? {})) result.hosts[name]!.interfaces = cards;
  for (const [name, cards] of Object.entries(d.more_cards ?? {})) result.hosts[name]!.more_cards = cards;
  return result;
}

/** The files of the deploy host. The passwords of a line go away when the lab says so; the keys, on several lines, stay. */
export function filesOf({ deploy_host }: CloudDescription, kolla?: KollaStart): Record<string, string> {
  const path = `${ETC}/passwords.yml`;
  const files = { ...kolla?.files };
  // A colleague left them there after the last run.
  if (deploy_host?.in_service) for (const [name, text] of Object.entries(deploy_host.files ?? {})) files[name.startsWith('/') ? name : `${HOME}/${name}`] = text;
  if (deploy_host?.certificate) for (const [name, text] of Object.entries(renewedCertificate())) files[`${HOME}/new-certificate/${name}`] = text;
  if (deploy_host?.empty_passwords) files[path] = files[path]!.replace(/^(\w+: *)\S.*$/gm, (_, name: string) => name.trimEnd());
  return files;
}

/** `now` is the time of the learner: what happened to a host happened a while before. */
export function buildCloud(d: CloudDescription, now = Date.now(), kolla?: KollaStart): CloudState {
  const created_at = CREATED_AT;
  const admins = { id: stableHex('project admin'), name: 'admin' };
  /** A cloud that the learner deploys has the accounts that Kolla-Ansible makes. */
  const fresh = d.deploy_host?.servers === 'empty';
  const project = fresh ? admins : { id: stableHex(`project ${d.project}`), name: d.project };
  const user = { id: stableHex(`user ${d.user}`), name: d.user, password: LAB_PASSWORD, project_id: project.id, admin: false };
  const administrator = { id: stableHex('user admin'), name: 'admin', password: LAB_PASSWORD, project_id: admins.id, admin: true };
  const owner = (external?: boolean) => (external ? admins.id : project.id);
  const subnetId = (network: string) => stableId(`subnet of ${network}`);
  const networkId = (network: string) => stableId(`network ${network}`);
  const hosts = [
    ...d.hosts.map((h) => ({ ...h, role: 'compute' as const })),
    ...(d.network_hosts ?? []).map((h) => ({ vcpus: 8, ram_mb: 16384, disk_gb: 100, disabled: undefined, ...h, role: 'network' as const })),
    ...(d.storage_hosts ?? []).map((h) => ({ vcpus: 8, ram_mb: 16384, disk_gb: 2000, disabled: undefined, ...h, role: 'storage' as const })),
    ...(d.control_hosts ?? []).map((h) => ({ vcpus: 8, ram_mb: 32768, disk_gb: 500, disabled: undefined, ...h, role: 'control' as const })),
    // The last ones, so that the others keep their addresses.
    ...(d.new_servers ?? []).map((h) => ({ disabled: undefined, fault: undefined, ...h, role: 'compute' as const })),
  ];
  const state: CloudState = {
    ...(kolla ? { deployment: deploymentOf(d, kolla, now) } : {}),
    release: d.release,
    ...(d.outside ? { outside: d.outside } : {}),
    ...(d.cables ? { cables: d.cables } : {}),
    ...(d.road_mtu ? { road_mtu: d.road_mtu } : {}),
    ...(d.ceph ? { ceph: buildCeph(d.ceph, now) } : {}),
    ...(d.array ? { array: buildArray(d.array, now) } : {}),
    ...(d.volume_types ? { volume_types: d.volume_types.map(({ name, backend_name }) => ({ id: stableId(`volume type ${name}`), name, description: null, is_public: true, extra_specs: (backend_name ? { volume_backend_name: backend_name } : {}) as Record<string, string> })) } : {}),
    ...(d.spares ? { spares: structuredClone(d.spares) } : {}),
    ...(d.timeline ? { timeline: { events: structuredClone(d.timeline), done: 0 } } : {}),
    projects: fresh ? [admins, { id: stableHex('project service'), name: 'service' }] : [project, admins],
    users: fresh ? [administrator] : d.admin ? [user, administrator] : [user],
    quota: { ...d.quota },
    clock_shift: 0,
    tokens: [],
    images: d.images.map((i) => ({
      id: stableId(`image ${i.name}`),
      name: i.name,
      size: i.size_mb * MIB,
      virtual_size: i.disk_mb * MIB,
      min_disk: i.min_disk_gb ?? 0,
      min_ram: i.min_ram_mb ?? 0,
      disk_format: i.format ?? 'qcow2',
      ...(i.os_distro ? { os_distro: i.os_distro } : {}),
      ...(i.login ? { login: i.login } : {}),
    })),
    flavors: d.flavors.map((f) => ({ id: f.id, name: f.name, vcpus: f.vcpus, ram: f.ram_mb, disk: f.disk_gb })),
    networks: d.networks.map((n) => ({
      id: networkId(n.name),
      name: n.name,
      external: n.external ?? false,
      shared: false,
      mtu: n.external || n.physical_network ? 1500 : fresh ? 1450 : 1442,
      ...(fresh && (n.external || n.physical_network) ? { physical_network: n.physical_network ?? 'physnet1', ...(n.vlan ? { vlan: n.vlan } : {}) } : {}),
      project_id: owner(n.external),
      created_at,
      description: '',
      admin_state_up: true,
    })),
    subnets: d.networks.map((n) => ({
      id: subnetId(n.name),
      name: n.subnet.name,
      network_id: networkId(n.name),
      cidr: n.subnet.cidr,
      gateway_ip: n.subnet.cidr.replace(/\.\d+\/\d+$/, '.1'),
      enable_dhcp: n.subnet.dhcp ?? !n.external,
      dns_nameservers: n.subnet.dns ?? [],
      project_id: owner(n.external),
      created_at,
      description: '',
    })),
    routers: (d.routers ?? []).map((r) => ({
      id: stableId(`router ${r.name}`),
      name: r.name,
      description: '',
      admin_state_up: true,
      external_network_id: networkId(r.external),
      enable_snat: r.snat ?? true,
      project_id: project.id,
      created_at,
    })),
    ports: [],
    floating_ips: [],
    security_groups: (fresh ? [admins] : [project, admins]).map((p) => defaultGroup(p.id)),
    keypairs: (d.keypairs ?? []).map((k) => ({
      ...k,
      fingerprint: fingerprint(k.public_key),
      type: 'ssh',
      user_id: user.id,
      created_at,
    })),
    servers: [],
    volumes: [],
    attachments: [],
    allocations: [],
    placement_generation: 0,
    migrations: [],
    hosts: hosts.map((h) => ({
      name: h.name,
      role: h.role,
      vcpus: h.vcpus,
      ram: h.ram_mb,
      disk: h.disk_gb,
      enabled: h.disabled === undefined,
      disabled_reason: h.disabled ?? null,
      ...newMachine(now, h.role),
      drops_flows: 'drops_flows' in h && h.drops_flows === true,
    })),
  };

  for (const g of d.security_groups ?? []) {
    state.security_groups.push({
      id: stableId(`security group ${g.name}`),
      name: g.name,
      description: g.description ?? '',
      project_id: project.id,
      created_at,
      rules: [
        ...(g.lets_out === false
          ? []
          : [rule(`${g.name} out 4`, { direction: 'egress' }), rule(`${g.name} out 6`, { direction: 'egress', ethertype: 'IPv6' })]),
        ...g.rules.map((r) =>
          rule(`${g.name} ${JSON.stringify(r)}`, {
            protocol: r.protocol ?? null,
            port_range_min: r.ports?.[0] ?? null,
            port_range_max: r.ports?.[1] ?? r.ports?.[0] ?? null,
            remote_ip_prefix: r.from ?? '0.0.0.0/0',
          }),
        ),
      ],
    });
  }

  const addPort = (seed: string, network: string, ip_address: string, over: Partial<Port>) => {
    const id = stableId(`port ${seed}`);
    state.ports.push({
      id,
      name: '',
      network_id: networkId(network),
      mac_address: stableMac(seed),
      fixed_ips: [{ subnet_id: subnetId(network), ip_address }],
      device_id: '',
      device_owner: '',
      status: 'ACTIVE',
      security_group_ids: [],
      served: true,
      project_id: project.id,
      created_at,
      ...over,
    });
  };
  for (const r of d.routers ?? []) {
    const device_id = stableId(`router ${r.name}`);
    addPort(`${r.name} out`, r.external, r.address, { device_id, device_owner: ROUTER_GATEWAY, project_id: '' });
    for (const name of r.networks) {
      const { gateway_ip } = state.subnets.find((s) => s.id === subnetId(name))!;
      addPort(`${r.name} ${name}`, name, gateway_ip!, { device_id, device_owner: ROUTER_INTERFACE });
    }
  }

  for (const s of d.servers ?? []) {
    const at = s.created_minutes_ago ? now - s.created_minutes_ago * 60_000 : Date.parse(created_at);
    const id = stableId(`server ${s.name}`);
    const groups = s.security_groups ?? ['default'];
    const failed = s.status === 'ERROR';
    const server: Server = {
      id,
      name: s.name,
      project_id: project.id,
      user_id: user.id,
      image_id: stableId(`image ${s.image}`),
      flavor_id: d.flavors.find((f) => f.name === s.flavor)!.id,
      key_name: s.key ?? null,
      security_groups: groups,
      network_ids: [networkId(s.network)],
      vm_state: { ACTIVE: 'active', SHUTOFF: 'stopped', ERROR: 'error' }[s.status] as Server['vm_state'],
      task: null,
      host: failed ? null : (s.host ?? d.hosts[0]!.name),
      fault: failed ? { code: 500, message: (s.fault ?? '').replace('{id}', id), created: new Date(at).toISOString().replace(/\.\d+Z$/, 'Z') } : null,
      created_at: at,
      updated_at: at,
      launched_at: failed ? null : at,
      metadata: {},
      resized_from: null,
      interrupted: false,
      online: !s.no_address,
      dns: s.no_address ? [] : (s.dns ?? d.networks.find((n) => n.name === s.network)!.subnet.dns ?? []),
      metadata_answer: s.no_address || s.no_metadata ? 'missed' : 'received',
      key_installed: s.key !== undefined && !s.no_address && !s.no_metadata,
      mappings: [],
      disks: [],
      open: s.open ?? false,
      actions: [
        {
          request_id: `req-${stableId(`request ${s.name}`)}`,
          action: 'create',
          start_time: at,
          updated_at: at,
          message: failed ? 'Error' : null,
        },
      ],
    };
    if (s.status === 'SHUTOFF') {
      server.actions.push({
        request_id: `req-${stableId(`stop ${s.name}`)}`,
        action: 'stop',
        start_time: at + 3_600_000,
        updated_at: at + 3_604_000,
        message: null,
      });
      server.updated_at = at + 3_604_000;
    }
    if (s.deleting) {
      // Just after the fault: for Nova, the host was still there.
      const asked = now - FAULT_AGE + 20_000;
      server.task = { name: 'delete', step: 'finish', started_at: asked, next_at: asked };
      server.updated_at = asked;
      server.actions.push({ request_id: `req-${stableId(`delete ${s.name}`)}`, action: 'delete', start_time: asked, updated_at: asked, message: null });
    }
    state.servers.push(server);
    if (failed) continue;
    addPort(s.name, s.network, s.address!, {
      device_id: id,
      device_owner: 'compute:nova',
      served: !s.no_address,
      status: s.status === 'ACTIVE' ? 'ACTIVE' : 'DOWN',
      security_group_ids: state.security_groups
        .filter((g) => g.project_id === project.id && groups.includes(g.name))
        .map((g) => g.id),
    });
  }

  for (const f of d.floating_ips ?? []) {
    const port = f.server ? state.ports.find((p) => p.id === stableId(`port ${f.server}`))! : null;
    const router = d.routers?.find((r) => r.external === f.network && r.networks.some((n) => networkId(n) === port?.network_id));
    state.floating_ips.push({
      id: stableId(`floating ip ${f.address}`),
      address: f.address,
      network_id: networkId(f.network),
      port_id: port?.id ?? null,
      fixed_ip: port?.fixed_ips[0]?.ip_address ?? null,
      router_id: port && router ? stableId(`router ${router.name}`) : null,
      description: '',
      project_id: project.id,
      created_at,
    });
  }
  addDhcpPorts(state, now);
  // On a subnet without a DNS server, a VM has received the address of the DHCP service.
  for (const server of state.servers) {
    const port = state.ports.find((p) => p.device_id === server.id);
    if (server.online && !server.dns.length && port) server.dns = dnsOf(state, port);
  }
  for (const { name } of d.new_servers ?? []) neverDeployed(state.hosts.find((h) => h.name === name)!);
  state.hosts.forEach((host, i) => host.unknown_to_nova || prepareHost(state, host, now, hosts[i]!.fault));
  for (const { name, faults = [], ...machine } of d.hardware ?? []) {
    const host = state.hosts.find((h) => h.name === name)!;
    host.hardware = hardwareOf(machine, now);
    for (const fault of faults) wear(host, fault, now - (fault.hours_ago ?? 14) * 3_600_000);
  }
  for (const { host: name, arrives } of d.timeline ?? []) {
    const host = arrives && state.hosts.find((h) => h.name === name);
    if (host) Object.assign(host, { away: 'not-there-yet', power: 'off', off_since: now });
  }
  clusterAtStart(state, now);
  switchesAtStart(state, now - 14 * 3_600_000);
  if (d.road_mtu) for (const server of state.servers) server.mtu = believes(state, server);
  settleHosts({ state, now: () => now });
  settleSwitches({ state, now: () => now });
  for (const s of d.servers ?? []) {
    const { id, created_at: at } = state.servers.find((v) => v.name === s.name)!;
    (s.tried ?? []).forEach((name, i) => {
      writeBindingFailure(state.hosts.find((h) => h.name === name)!, id, stableId(`port ${s.name} ${name}`), at + 5000 + i * 10_000);
      noteRefusal(state, stableId(`port ${s.name} ${name}`), name, state.networks.find((n) => n.name === s.network)!, at + 5000 + i * 10_000);
    });
  }
  if (hasStorage(state)) fillStorage(state, now);
  for (const v of d.volumes ?? []) addVolume(state, v, now);
  if (state.ceph) breakCeph(state.ceph, d.ceph!.faults ?? [], now);
  for (const a of d.leftover_allocations ?? []) addLeftover(state, a, now);
  for (const n of d.nodes ?? []) {
    const host = state.hosts.find((h) => h.name === n.name)!;
    (state.nodes ??= {})[n.name] = newNode(n, host.booted_at);
  }
  return state;
}

/** The containers have opened their storage long ago, before anything went wrong. */
function fillStorage(state: CloudState, now: number): void {
  fillCeph(state, now);
  for (const { containers } of Object.values(state.deployment!.hosts)) {
    for (const [name, container] of Object.entries(containers)) {
      const opened = openedStorage(state, name, now);
      if (opened) container.opened = opened;
    }
  }
}

type VolumeDescription = NonNullable<CloudDescription['volumes']>[number];

function addVolume(state: CloudState, v: VolumeDescription, now: number): void {
  const created = Date.parse(CREATED_AT);
  const id = stableId(`volume ${v.name}`);
  const server = state.servers.find((s) => s.name === v.server);
  const volume: Volume = {
    id,
    name: v.name,
    description: null,
    size: v.size,
    status: server ? 'in-use' : 'available',
    metadata: {},
    project_id: state.projects[0]!.id,
    user_id: state.users[0]!.id,
    created_at: created,
    updated_at: created,
    ...(v.type ? { type: v.type } : {}),
    ...(hasStorage(state) ? { backend: v.backend ?? backendsOf(state)[0]!.name } : {}),
    task: null,
  };
  state.volumes.push(volume);
  if (backendNamed(state, volume.backend)) makeVolume(state, volume, created, (v.used ?? v.size * 0.4) * 1024 ** 3);
  if (!server) return;
  const device = `/dev/vd${'bcdefgh'[server.mappings.length]}`;
  const attachment_id = stableId(`attachment ${v.name}`);
  state.attachments.push({ id: attachment_id, volume_id: id, server_id: server.id, device, status: 'attached', attached_at: created + 600_000 });
  server.mappings.push({ id: stableId(`mapping ${v.name}`), volume_id: id, device, attachment_id });
  const { paths } = hasStorage(state) ? plugVolume(state, server, volume, server.host!, now) : {};
  if (v.detach !== 'refused') server.disks.push({ volume_id: id, device, ...(paths ? { paths, opened_at: now } : {}) });
  if (!v.detach) return;

  // The fault of the host is a little older, or a little younger, than the request.
  const at = now - FAULT_AGE + { waiting: 20_000, lost: -9_000, refused: 180_000 }[v.detach];
  const ended = v.detach === 'refused';
  const request_id = `req-${stableId(`detach ${v.name}`)}`;
  volume.status = 'detaching';
  volume.updated_at = at;
  server.actions.push({
    request_id,
    action: 'detach_volume',
    start_time: at,
    updated_at: ended ? at + 303_000 : at,
    message: ended ? 'Error' : null,
    result: ended ? 'Error' : null,
  });
  if (v.detach === 'waiting') {
    volume.task = { name: 'detach', step: 'host', next_at: at, server_id: server.id, attachment_id, request_id };
    return;
  }
  const host = state.hosts.find((h) => h.name === server.host)!;
  const text = `[instance: ${server.id}] Attempting to driver detach volume ${id} from mountpoint ${device}`;
  writeLog(host, at + 1000, 'INFO', 'nova.virt.block_device', text, `None ${request_id}`);
  if (ended) writeRefusal(host, at + 303_000, attachment_id, `None ${request_id}`);
  host.log.sort((a, b) => a.at - b.at);
}

/** The agent of the host sees it at each round, and leaves it there (Nova, `_remove_deleted_instances_allocations`). */
function addLeftover(state: CloudState, { name, host, flavor }: NonNullable<CloudDescription['leftover_allocations']>[number], now: number): void {
  const consumer = stableId(`server ${name}`);
  const server = state.servers.find((s) => s.id === consumer);
  const resources = resourcesOf(state.flavors.find((f) => f.name === flavor)!);
  allocate(state, consumer, { ...allocations(state).get(consumer), [host]: resources });
  const shown = JSON.stringify({ resources }).replaceAll('"', "'").replaceAll(':', ': ').replaceAll(',', ', ');
  const [level, text] = server
    ? (['WARNING', `Instance ${consumer} has been moved to another host ${server.host}(${server.host}). There are allocations remaining against the source host that might need to be removed: ${shown}.`] as const)
    : (['INFO', `Instance ${consumer} has allocations against this compute host but is not found in the database.`] as const);
  const node = state.hosts.find((h) => h.name === host)!;
  for (const minutes of [3, 2, 1]) {
    writeLog(node, now - minutes * 60_000 + 20_000, level, 'nova.compute.resource_tracker', text, `None req-${stableId(`${host} update`)} - - - - - -`);
  }
}

function rule(seed: string, over: Partial<SecurityGroupRule>): SecurityGroupRule {
  return {
    id: stableId(`rule ${seed}`),
    direction: 'ingress',
    ethertype: 'IPv4',
    protocol: null,
    port_range_min: null,
    port_range_max: null,
    remote_ip_prefix: null,
    remote_group_id: null,
    description: '',
    created_at: CREATED_AT,
    ...over,
  };
}

/** Lets everything out, and lets in only the VMs of the same group. */
function defaultGroup(project_id: string) {
  const id = stableId(`security group default ${project_id}`);
  const rules = (['IPv4', 'IPv6'] as const).flatMap((ethertype) => [
    rule(`${id} out ${ethertype}`, { direction: 'egress', ethertype }),
    rule(`${id} in ${ethertype}`, { ethertype, remote_group_id: id }),
  ]);
  return { id, name: 'default', description: 'Default security group', project_id, created_at: CREATED_AT, rules };
}
