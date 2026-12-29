/** Neutron: networks, subnets, ports, routers, floating IPs and security groups. */
import { ApiError, CLOUD_URL, json, notSimulated } from './http.ts';
import type { ApiRequest, ApiResponse } from './http.ts';
import type { Caller, Cloud } from './cloud.ts';
import { newId, newMac } from './ids.ts';
import { overlaps, parseCidr, toNumber, toText } from './ipv4.ts';
import { agents, carried, dhcpAgents, l3Agents } from './agents.ts';
import { networkMtu } from './mtu.ts';
import { physicalNetworks } from './switches.ts';
import { filterItems } from './lists.ts';
import { isDeployed } from './deployed.ts';
import type {
  CloudState,
  FloatingIp,
  Network,
  Port,
  Router,
  SecurityGroup,
  SecurityGroupRule,
  Server,
  Subnet,
} from './types.ts';

export const DHCP_PORT = 'network:dhcp';
export const ROUTER_INTERFACE = 'network:router_interface';
export const ROUTER_GATEWAY = 'network:router_gateway';

const EXTENSIONS: [string, string][] = [
  ['external-net', 'Neutron external network'],
  ['net-mtu', 'Network MTU'],
  ['port-security', 'Port Security'],
  ['project-id', 'project_id field enabled'],
  ['quotas', 'Quota management support'],
  ['quota_details', 'Quota details management support'],
  ['router', 'Neutron L3 Router'],
  ['security-group', 'security-group'],
  ['standard-attr-description', 'standard-attr-description'],
  ['standard-attr-timestamp', 'Resource timestamps'],
];

const missing = (kind: string, id: string) =>
  new ApiError(404, `${kind.replace(' ', '')}NotFound`, `${kind} ${id} could not be found.`);
const noGroup = (id: string) => new ApiError(404, 'SecurityGroupNotFound', `Security group ${id} does not exist`);
const invalid = (message: string) => new ApiError(400, 'InvalidInput', `Invalid input for operation: ${message}.`);
const bad = (resource: string, message: string) =>
  new ApiError(400, 'BadRequest', `Bad ${resource} request: ${message}.`);
const inUse = (kind: string, message: string) => new ApiError(409, kind, message);
export const forbidden = (rule: string) => new ApiError(403, 'PolicyNotAuthorized', `${rule} is disallowed by policy`);
const unknown = (message: string) => new ApiError(501, 'NotImplemented', message);
const iso = (ms: number) => new Date(ms).toISOString().replace(/\.\d+Z$/, 'Z');

// ---------------------------------------------------------------- addresses and ports

/** An address of the subnet that nobody uses. The network address, the broadcast and the gateway stay out. */
export function freeAddress(state: CloudState, subnet: Subnet): string | null {
  const range = parseCidr(subnet.cidr)!;
  const taken = takenAddresses(state, subnet);
  if (subnet.pools) {
    const free = subnet.pools.flatMap(({ start, end }) => Array.from({ length: toNumber(end) - toNumber(start) + 1 }, (_, i) => toText(toNumber(start) + i))).filter((a) => !taken.has(a));
    return free[crypto.getRandomValues(new Uint32Array(1))[0]! % free.length] ?? null;
  }
  const first = range.first + 1;
  const size = range.last - first;
  if (size <= 0) return null;
  // Neutron hands out addresses in no particular order: start somewhere in the block, then walk.
  const start = crypto.getRandomValues(new Uint32Array(1))[0]! % size;
  for (let i = 0; i < Math.min(size, taken.size + 1); i++) {
    const address = toText(first + ((start + i) % size));
    if (!taken.has(address)) return address;
  }
  return null;
}

function takenAddresses(state: CloudState, subnet: Subnet): Set<string> {
  const taken = new Set<string>(
    state.ports.flatMap((p) => p.fixed_ips.filter((f) => f.subnet_id === subnet.id).map((f) => f.ip_address)),
  );
  for (const ip of state.floating_ips) if (ip.network_id === subnet.network_id) taken.add(ip.address);
  if (subnet.gateway_ip) taken.add(subnet.gateway_ip);
  return taken;
}

const noMoreAddresses = (id: string) =>
  inUse('IpAddressGenerationFailure', `No more IP addresses available on network ${id}.`);

export function newPort(network_id: string, over: Partial<Port>): Port {
  return {
    id: newId(),
    name: '',
    network_id,
    mac_address: newMac(),
    fixed_ips: [],
    device_id: '',
    device_owner: '',
    status: 'DOWN',
    security_group_ids: [],
    served: false,
    project_id: '',
    created_at: '',
    ...over,
  };
}

/** Makes one port per network asked for. Called while the VM is being built. */
export function plugServer(cloud: Cloud, server: Server, at: number): void {
  const { state } = cloud;
  for (const network_id of server.network_ids) {
    const subnet = state.subnets.find((s) => s.network_id === network_id);
    const address = subnet && freeAddress(state, subnet);
    if (!address) continue;
    const groups = state.security_groups.filter(
      (g) => g.project_id === server.project_id && server.security_groups.includes(g.name),
    );
    state.ports.push(
      newPort(network_id, {
        fixed_ips: [{ subnet_id: subnet.id, ip_address: address }],
        device_id: server.id,
        device_owner: 'compute:nova',
        status: 'BUILD',
        security_group_ids: groups.map((g) => g.id),
        project_id: server.project_id,
        created_at: iso(at),
      }),
    );
  }
}

export function unplugServer(cloud: Cloud, server: Server): void {
  for (const port of cloud.state.ports.filter((p) => p.device_id === server.id)) removePort(cloud.state, port);
}

/** A floating IP outlives the port it points to. */
function removePort(state: CloudState, port: Port): void {
  for (const ip of state.floating_ips) if (ip.port_id === port.id) detach(ip);
  state.ports = state.ports.filter((p) => p !== port);
}

function detach(ip: FloatingIp): void {
  ip.port_id = null;
  ip.fixed_ip = null;
  ip.router_id = null;
}

/** The ports of a router that lead to the networks of the project. */
export const interfacesOf = (state: CloudState, router: Router): Port[] =>
  state.ports.filter((p) => p.device_id === router.id && p.device_owner === ROUTER_INTERFACE);

// ---------------------------------------------------------------- what the API shows

const common = (item: { project_id: string; created_at: string }) => ({
  project_id: item.project_id,
  tenant_id: item.project_id,
  created_at: item.created_at,
  updated_at: item.created_at,
  revision_number: 1,
  tags: [],
});

/** The number of its tunnel, in `vni_ranges` of Kolla-Ansible: 1 to 1000. */
const vni = (n: Network) => (parseInt(n.id.slice(0, 8), 16) % 1000) + 1;

const networkView = (state: CloudState) => (n: Network) => ({
  id: n.id,
  name: n.name,
  description: n.description,
  admin_state_up: n.admin_state_up,
  status: 'ACTIVE',
  mtu: n.mtu,
  shared: n.shared,
  'router:external': n.external,
  subnets: state.subnets.filter((s) => s.network_id === n.id).map((s) => s.id),
  availability_zone_hints: [],
  availability_zones: ['nova'],
  ipv4_address_scope: null,
  ipv6_address_scope: null,
  port_security_enabled: true,
  ...(n.physical_network ? { 'provider:network_type': n.vlan ? 'vlan' : 'flat', 'provider:physical_network': n.physical_network, 'provider:segmentation_id': n.vlan ?? null }
    : isDeployed(state) ? { 'provider:network_type': 'vxlan', 'provider:physical_network': null, 'provider:segmentation_id': vni(n) } : {}),
  ...common(n),
});

function subnetView(s: Subnet) {
  const range = parseCidr(s.cidr)!;
  const gateway = s.gateway_ip ? toNumber(s.gateway_ip) : null;
  const first = gateway === range.first + 1 ? range.first + 2 : range.first + 1;
  return {
    id: s.id,
    name: s.name,
    description: s.description,
    network_id: s.network_id,
    ip_version: 4,
    cidr: s.cidr,
    gateway_ip: s.gateway_ip,
    allocation_pools: s.pools ?? [{ start: toText(first), end: toText(range.last - 1) }],
    enable_dhcp: s.enable_dhcp,
    dns_nameservers: s.dns_nameservers,
    host_routes: [],
    ipv6_address_mode: null,
    ipv6_ra_mode: null,
    segment_id: null,
    service_types: [],
    subnetpool_id: null,
    dns_publish_fixed_ip: false,
    ...common(s),
  };
}

const portView = (p: Port) => ({
  id: p.id,
  name: p.name,
  description: '',
  admin_state_up: true,
  status: p.status,
  network_id: p.network_id,
  mac_address: p.mac_address,
  fixed_ips: p.fixed_ips,
  device_id: p.device_id,
  device_owner: p.device_owner,
  security_groups: p.security_group_ids,
  allowed_address_pairs: [],
  extra_dhcp_opts: [],
  'binding:vnic_type': 'normal',
  port_security_enabled: p.device_owner !== ROUTER_INTERFACE && p.device_owner !== ROUTER_GATEWAY,
  ...common(p),
});

const routerView = (state: CloudState) => (r: Router) => {
  const gateway = state.ports.find((p) => p.device_id === r.id && p.device_owner === ROUTER_GATEWAY);
  return {
    id: r.id,
    name: r.name,
    description: r.description,
    admin_state_up: r.admin_state_up,
    status: 'ACTIVE',
    external_gateway_info: r.external_network_id
      ? { network_id: r.external_network_id, external_fixed_ips: gateway?.fixed_ips ?? [], enable_snat: r.enable_snat }
      : null,
    routes: [],
    availability_zones: ['nova'],
    availability_zone_hints: [],
    flavor_id: null,
    ...common(r),
  };
};

const floatingIpView = (state: CloudState) => (f: FloatingIp) => {
  const port = state.ports.find((p) => p.id === f.port_id);
  return {
    id: f.id,
    description: f.description,
    floating_ip_address: f.address,
    floating_network_id: f.network_id,
    fixed_ip_address: f.fixed_ip,
    port_id: f.port_id,
    router_id: f.router_id,
    status: port ? 'ACTIVE' : 'DOWN',
    port_details: port
      ? {
          name: port.name,
          network_id: port.network_id,
          mac_address: port.mac_address,
          admin_state_up: true,
          status: port.status,
          device_id: port.device_id,
          device_owner: port.device_owner,
        }
      : null,
    port_forwardings: [],
    dns_domain: '',
    dns_name: '',
    qos_policy_id: null,
    ...common(f),
  };
};

const rulesOf = (g: SecurityGroup) =>
  g.rules.map((rule) => ({
    ...rule,
    remote_address_group_id: null,
    normalized_cidr: rule.remote_ip_prefix,
    security_group_id: g.id,
    ...common({ project_id: g.project_id, created_at: rule.created_at }),
  }));

const groupView = (g: SecurityGroup) => ({
  id: g.id,
  name: g.name,
  description: g.description,
  stateful: true,
  shared: false,
  security_group_rules: rulesOf(g),
  ...common(g),
});

// ---------------------------------------------------------------- the collections

type Asked = Record<string, any>;

/** Everything a request needs to know. */
export interface Context {
  cloud: Cloud;
  state: CloudState;
  caller: Caller;
}

/** Refuses the options that this engine would silently forget. */
function onlyKnown(asked: Asked, known: string[]): void {
  for (const field of Object.keys(asked)) {
    if (!known.includes(field)) throw unknown(`This simulated cloud does not know the option "${field}" yet.`);
  }
}

function checkQuota({ state, caller }: Context, items: { project_id: string }[], quota: keyof CloudState['quota']): void {
  if (items.filter((i) => i.project_id === caller.project.id).length >= state.quota[quota]) {
    const resource = { floating_ips: 'floatingip' }[quota as string] ?? quota.slice(0, -1);
    throw new ApiError(409, 'OverQuota', `Quota exceeded for resources: ['${resource}'].`);
  }
}

const owns = ({ caller }: Context, item: { project_id: string }) => caller.admin || item.project_id === caller.project.id;

/** What every new resource carries. */
const born = ({ cloud, caller }: Context) => ({ project_id: caller.project.id, created_at: iso(cloud.now()) });

const OWNER_FIELDS = ['project_id', 'tenant_id'];

/** One kind of resource: how to list, show, make, change and remove it. */
interface Collection<T extends { id: string }> {
  /** Name in the JSON of one item, such as `network`. */
  one: string;
  items(c: Context): T[];
  view(state: CloudState): (item: T) => object;
  missing(id: string): ApiError;
  create?(c: Context, asked: Asked): T;
  update?(c: Context, item: T, asked: Asked): void;
  remove?(c: Context, item: T): void;
}

const PROVIDER = ['provider:network_type', 'provider:physical_network', 'provider:segmentation_id'];

/**
 * A flat network goes on a physical network that Kolla-Ansible has declared, and only once. A VLAN needs a range there,
 * and an administrator may ask for a number out of it (`type_flat.py` and `type_vlan.py`, in Neutron).
 */
function physicalNetwork(c: Context, asked: Asked): Pick<Network, 'physical_network' | 'vlan'> {
  if (PROVIDER.every((field) => asked[field] === undefined)) return {};
  if (!c.caller.admin) throw forbidden('(rule:create_network and rule:create_network:provider:network_type)');
  const name = asked['provider:physical_network'];
  const type = asked['provider:network_type'];
  if (!isDeployed(c.state) || !['flat', 'vlan'].includes(type)) throw unknown('This simulated cloud only knows the flat provider networks, and the VLANs, of a cloud deployed with Kolla-Ansible.');
  const known = physicalNetworks(c.state);
  const vlan = asked['provider:segmentation_id'] === undefined || asked['provider:segmentation_id'] === null ? undefined : Number(asked['provider:segmentation_id']);
  if (type === 'flat') {
    if (!name) throw invalid('physical_network required for flat provider network');
    if (!known.flat.includes(name) && !known.flat.includes('*')) throw invalid(known.flat.length ? `physical_network '${name}' unknown for flat provider network` : 'Flat provider networks are disabled');
    if (vlan) throw invalid('segmentation_id prohibited for flat provider network');
    if (c.state.networks.some((n) => n.physical_network === name && !n.vlan)) {
      throw inUse('FlatNetworkInUse', `Unable to create the flat network. Physical network ${name} is in use.`);
    }
    return { physical_network: name };
  }
  if (!name) {
    if (vlan !== undefined) throw invalid('segmentation_id requires physical_network for VLAN provider network');
    throw unknown('In this simulated cloud, a VLAN needs --provider-physical-network.');
  }
  if (!(name in known.vlan)) throw invalid(`physical_network '${name}' unknown for VLAN provider network`);
  const taken = c.state.networks.filter((n) => n.physical_network === name && n.vlan).map((n) => n.vlan!);
  if (vlan !== undefined) {
    if (!(vlan >= 1 && vlan <= 4094)) throw invalid('segmentation_id out of range (1 through 4094)');
    if (taken.includes(vlan)) throw inUse('VlanIdInUse', `Unable to create the network. The VLAN ${vlan} on physical network ${name} is in use.`);
    return { physical_network: name, vlan };
  }
  const free = known.vlan[name]!.flatMap(([first, last]) => Array.from({ length: Math.max(0, last - first + 1) }, (_, i) => first + i)).filter((v) => !taken.includes(v));
  if (!free.length) throw new ApiError(503, 'NoNetworkAvailable', 'Unable to create the network. No tenant network is available for allocation.');
  return { physical_network: name, vlan: free[0]! };
}

/** The addresses that Neutron may give in a subnet. */
function poolsOf(asked: Asked, cidr: string, gateway: string | null): Subnet['pools'] {
  if (!asked.allocation_pools?.length) return undefined;
  const range = parseCidr(cidr)!;
  for (const { start, end } of asked.allocation_pools) {
    const pool = `${start}-${end}`;
    const [first, last] = [toNumber(start), toNumber(end)];
    if (!(first <= last)) throw new ApiError(400, 'InvalidAllocationPool', `The allocation pool ${pool} is not valid.`);
    if (first <= range.first || last >= range.last) throw new ApiError(400, 'OutOfBoundsAllocationPool', `The allocation pool ${pool} spans beyond the subnet cidr ${cidr}.`);
    if (gateway && toNumber(gateway) >= first && toNumber(gateway) <= last) {
      throw inUse('GatewayConflictWithAllocationPools', `Gateway ip ${gateway} conflicts with allocation pool ${pool}.`);
    }
  }
  return asked.allocation_pools;
}

/** `_get_network_mtu`, in the ML2 plugin: what was asked, up to what the type of the network can carry. */
function mtuOf(state: CloudState, network: Pick<Network, 'physical_network'>, asked?: number | string | null): number {
  const most = networkMtu(state, network);
  if (!asked) return most;
  if (!(Number(asked) >= 68)) throw unknown(`An MTU of ${asked}`);
  if (Number(asked) > most) throw invalid(`Requested MTU is too big, maximum is ${most}`);
  return Number(asked);
}

const networks: Collection<Network> = {
  one: 'network',
  items: (c) => c.state.networks.filter((n) => owns(c, n) || n.shared || n.external),
  view: networkView,
  missing: (id) => missing('Network', id),
  create(c, asked) {
    onlyKnown(asked, ['name', 'admin_state_up', 'description', 'shared', 'router:external', 'mtu', ...PROVIDER, ...OWNER_FIELDS]);
    for (const field of ['shared', 'router:external']) {
      if (asked[field] === true && !c.caller.admin) {
        throw forbidden(`(rule:create_network and rule:create_network:${field})`);
      }
    }
    const provider = physicalNetwork(c, asked);
    checkQuota(c, c.state.networks, 'networks');
    const network: Network = {
      id: newId(),
      name: asked.name ?? '',
      external: asked['router:external'] ?? false,
      shared: asked.shared ?? false,
      mtu: mtuOf(c.state, provider, asked.mtu),
      ...provider,
      description: asked.description ?? '',
      admin_state_up: asked.admin_state_up ?? true,
      ...born(c),
    };
    c.state.networks.push(network);
    return network;
  },
  update(c, network, asked) {
    if (!owns(c, network)) throw forbidden('rule:update_network');
    const { [PROVIDER[0]!]: type, [PROVIDER[1]!]: physical, ...rest } = asked;
    if (isDeployed(c.state) && (type ?? physical)) {
      if (!c.caller.admin) throw forbidden(`(rule:update_network and rule:update_network:${type ? PROVIDER[0] : PROVIDER[1]})`);
      const now = networkView(c.state)(network) as Asked;
      // `_update_provider_network_attributes`, in the ML2 plugin: the cable of a network is chosen once.
      if (PROVIDER.slice(0, 2).some((name) => asked[name] && asked[name] !== now[name])) {
        throw invalid(`Plugin does not support updating the following provider network attributes: ${PROVIDER.slice(0, 2).join(', ')}`);
      }
      asked = rest;
    }
    onlyKnown(asked, ['name', 'description', 'mtu']);
    Object.assign(network, asked, 'mtu' in asked ? { mtu: mtuOf(c.state, network, asked.mtu) } : {});
  },
  remove({ state, ...c }, network) {
    if (!owns({ state, ...c }, network)) throw forbidden('rule:delete_network');
    const ports = state.ports.filter((p) => p.network_id === network.id && p.device_owner !== DHCP_PORT).map((p) => p.id);
    if (ports.length) {
      throw inUse(
        'NetworkInUse',
        `Unable to complete operation on network ${network.id}. ` +
          `There are one or more ports still in use on the network, id for these ports is: ${ports.join(',')}.`,
      );
    }
    state.ports = state.ports.filter((p) => p.network_id !== network.id);
    state.subnets = state.subnets.filter((s) => s.network_id !== network.id);
    state.networks = state.networks.filter((n) => n !== network);
  },
};

const subnets: Collection<Subnet> = {
  one: 'subnet',
  items: (c) => c.state.subnets.filter((s) => owns(c, s)),
  view: () => subnetView,
  missing: (id) => missing('Subnet', id),
  create(c, asked) {
    const { state } = c;
    const known = ['name', 'network_id', 'cidr', 'ip_version', 'gateway_ip', 'enable_dhcp', 'dns_nameservers', 'allocation_pools', 'description'];
    onlyKnown(asked, [...known, ...OWNER_FIELDS]);
    if (Number(asked.ip_version ?? 4) !== 4) throw unknown('This simulated cloud only knows IPv4 subnets.');
    const network = networks.items(c).find((n) => n.id === asked.network_id);
    if (!network) throw missing('Network', asked.network_id);
    if (!owns(c, network)) throw forbidden('rule:create_subnet');
    const range = parseCidr(asked.cidr ?? '');
    if (!range) throw invalid(`'${asked.cidr}' is not a valid IP subnet`);
    const cidr = `${toText(range.first)}/${range.prefix}`;
    for (const other of state.subnets.filter((s) => s.network_id === network.id)) {
      if (overlaps(range, parseCidr(other.cidr)!)) {
        throw invalid(`Requested subnet with cidr: ${cidr} for network: ${network.id} overlaps with another subnet`);
      }
    }
    checkQuota(c, state.subnets, 'subnets');
    const gateway_ip = asked.gateway_ip === undefined ? toText(range.first + 1) : asked.gateway_ip;
    const pools = poolsOf(asked, cidr, gateway_ip);
    const subnet: Subnet = {
      id: newId(),
      name: asked.name ?? '',
      network_id: network.id,
      cidr,
      gateway_ip,
      ...(pools ? { pools } : {}),
      enable_dhcp: asked.enable_dhcp ?? true,
      dns_nameservers: asked.dns_nameservers ?? [],
      description: asked.description ?? '',
      ...born(c),
    };
    state.subnets.push(subnet);
    return subnet;
  },
  update(_c, subnet, asked) {
    onlyKnown(asked, ['name', 'description', 'dns_nameservers', 'enable_dhcp']);
    Object.assign(subnet, asked);
  },
  remove({ state }, subnet) {
    if (state.ports.some((p) => p.device_owner !== DHCP_PORT && p.fixed_ips.some((f) => f.subnet_id === subnet.id))) {
      throw inUse(
        'SubnetInUse',
        `Unable to complete operation on subnet ${subnet.id}: One or more ports have an IP allocation from this subnet.`,
      );
    }
    state.ports = state.ports.filter((p) => !p.fixed_ips.some((f) => f.subnet_id === subnet.id));
    state.subnets = state.subnets.filter((s) => s !== subnet);
  },
};

const ports: Collection<Port> = {
  one: 'port',
  items: (c) => c.state.ports.filter((p) => owns(c, p)),
  view: () => portView,
  missing: (id) => missing('Port', id),
  update(c, port, asked) {
    onlyKnown(asked, ['name', 'security_groups']);
    if (asked.name !== undefined) port.name = asked.name;
    if (asked.security_groups) {
      for (const id of asked.security_groups) if (!groups.items(c).some((g) => g.id === id)) throw noGroup(id);
      port.security_group_ids = asked.security_groups;
    }
  },
  remove({ state }, port) {
    if (port.device_owner === ROUTER_INTERFACE || port.device_owner === ROUTER_GATEWAY) {
      throw inUse(
        'ServicePortInUse',
        `Port ${port.id} cannot be deleted directly via the port API: has device owner ${port.device_owner}.`,
      );
    }
    removePort(state, port);
  },
};

const routers: Collection<Router> = {
  one: 'router',
  items: (c) => c.state.routers.filter((r) => owns(c, r)),
  view: routerView,
  missing: (id) => missing('Router', id),
  create(c, asked) {
    onlyKnown(asked, ['name', 'description', 'admin_state_up', 'external_gateway_info', ...OWNER_FIELDS]);
    checkQuota(c, c.state.routers, 'routers');
    const router: Router = {
      id: newId(),
      name: asked.name ?? '',
      description: asked.description ?? '',
      admin_state_up: asked.admin_state_up ?? true,
      external_network_id: null,
      enable_snat: true,
      ...born(c),
    };
    setGateway(c, router, asked.external_gateway_info);
    c.state.routers.push(router);
    return router;
  },
  update(c, router, asked) {
    onlyKnown(asked, ['name', 'description', 'admin_state_up', 'external_gateway_info']);
    if (asked.external_gateway_info !== undefined) setGateway(c, router, asked.external_gateway_info);
    const { external_gateway_info: _, ...rest } = asked;
    Object.assign(router, rest);
  },
  remove({ state }, router) {
    const attached = interfacesOf(state, router).map((p) => p.id);
    if (attached.length) {
      throw inUse('RouterInUse', `Router ${router.id} has ports still attached: ${attached.join(', ')}`);
    }
    state.ports = state.ports.filter((p) => p.device_id !== router.id);
    state.routers = state.routers.filter((r) => r !== router);
  },
};

/** Plugs the router into an external network, changes it, or unplugs it. */
function setGateway(c: Context, router: Router, info: Asked | null | undefined): void {
  const { state } = c;
  const wanted: string | null = info?.network_id ?? null;
  if (wanted) {
    onlyKnown(info!, ['network_id', 'enable_snat']);
    const network = networks.items(c).find((n) => n.id === wanted);
    if (!network) throw missing('Network', String(wanted));
    if (!network.external) throw bad('router', `Network ${wanted} is not an external network`);
  }
  if (info?.enable_snat !== undefined && !c.caller.admin) {
    throw forbidden('(rule:update_router and rule:update_router:external_gateway_info:enable_snat)');
  }
  // Not said is the default, even when it was off before.
  const enable_snat = info?.enable_snat ?? true;
  if (wanted === router.external_network_id) {
    router.enable_snat = enable_snat;
    return;
  }
  if (router.external_network_id && state.floating_ips.some((f) => f.router_id === router.id)) {
    throw inUse(
      'RouterExternalGatewayInUseByFloatingIp',
      `Gateway cannot be updated for router ${router.id}, since a gateway to external network ` +
        `${router.external_network_id} is required by one or more floating IPs.`,
    );
  }
  state.ports = state.ports.filter((p) => !(p.device_id === router.id && p.device_owner === ROUTER_GATEWAY));
  router.external_network_id = wanted;
  router.enable_snat = enable_snat;
  const subnet = state.subnets.find((s) => s.network_id === wanted);
  if (!wanted || !subnet) return;
  const ip_address = freeAddress(state, subnet);
  if (!ip_address) throw noMoreAddresses(wanted);
  // This port belongs to no project: only the administrator sees it.
  const fixed_ips = [{ subnet_id: subnet.id, ip_address }];
  state.ports.push(
    newPort(wanted, { fixed_ips, device_id: router.id, device_owner: ROUTER_GATEWAY, status: 'ACTIVE', created_at: born(c).created_at }),
  );
}

function addInterface(c: Context, router: Router, asked: Asked): ApiResponse {
  const { state } = c;
  onlyKnown(asked, ['subnet_id']);
  const subnet = subnets.items(c).find((s) => s.id === asked.subnet_id);
  if (!subnet) throw missing('Subnet', asked.subnet_id);
  if (!subnet.gateway_ip) throw bad('router', 'Subnet for router interface must have a gateway IP');
  const range = parseCidr(subnet.cidr)!;
  for (const { fixed_ips } of interfacesOf(state, router)) {
    for (const { subnet_id } of fixed_ips) {
      if (subnet_id === subnet.id) throw bad('router', `Router already has a port on subnet ${subnet.id}`);
      const other = state.subnets.find((s) => s.id === subnet_id)!;
      if (overlaps(range, parseCidr(other.cidr)!)) {
        throw bad('router', `Cidr ${subnet.cidr} of subnet ${subnet.id} overlaps with cidr ${other.cidr} of subnet ${other.id}`);
      }
    }
  }
  if (state.ports.some((p) => p.fixed_ips.some((f) => f.subnet_id === subnet.id && f.ip_address === subnet.gateway_ip))) {
    throw inUse(
      'IpAddressAlreadyAllocated',
      `IP address ${subnet.gateway_ip} already allocated in subnet ${subnet.id}`,
    );
  }
  const port = newPort(subnet.network_id, {
    fixed_ips: [{ subnet_id: subnet.id, ip_address: subnet.gateway_ip }],
    device_id: router.id,
    device_owner: ROUTER_INTERFACE,
    status: 'ACTIVE',
    ...born(c),
    project_id: router.project_id,
  });
  state.ports.push(port);
  return interfaceAnswer(router, subnet, port);
}

function removeInterface(c: Context, router: Router, asked: Asked): ApiResponse {
  const { state } = c;
  onlyKnown(asked, ['subnet_id']);
  const subnet = subnets.items(c).find((s) => s.id === asked.subnet_id);
  if (!subnet) throw missing('Subnet', asked.subnet_id);
  const port = interfacesOf(state, router).find((p) => p.fixed_ips.some((f) => f.subnet_id === subnet.id));
  if (!port) {
    throw new ApiError(
      404,
      'RouterInterfaceNotFoundForSubnet',
      `Router ${router.id} has no interface on subnet ${subnet.id}`,
    );
  }
  const range = parseCidr(subnet.cidr)!;
  const inside = (ip: string | null) => ip !== null && toNumber(ip) >= range.first && toNumber(ip) <= range.last;
  if (state.floating_ips.some((f) => f.router_id === router.id && inside(f.fixed_ip))) {
    throw inUse(
      'RouterInterfaceInUseByFloatingIP',
      `Router interface for subnet ${subnet.id} on router ${router.id} cannot be deleted, as it is required by one or more floating IPs.`,
    );
  }
  removePort(state, port);
  return interfaceAnswer(router, subnet, port);
}

const interfaceAnswer = (router: Router, subnet: Subnet, port: Port) =>
  json(200, {
    id: router.id,
    project_id: router.project_id,
    tenant_id: router.project_id,
    port_id: port.id,
    network_id: subnet.network_id,
    subnet_id: subnet.id,
    subnet_ids: [subnet.id],
    tags: [],
  });

const floatingIps: Collection<FloatingIp> = {
  one: 'floatingip',
  items: (c) => c.state.floating_ips.filter((f) => owns(c, f)),
  view: floatingIpView,
  missing: (id) => missing('Floating IP', id),
  create(c, asked) {
    const { state } = c;
    onlyKnown(asked, ['floating_network_id', 'floating_ip_address', 'port_id', 'description', ...OWNER_FIELDS]);
    const network = networks.items(c).find((n) => n.id === asked.floating_network_id);
    if (!network) throw missing('Network', asked.floating_network_id);
    if (!network.external) throw bad('floatingip', `Network ${network.id} is not a valid external network`);
    if (asked.floating_ip_address && !c.caller.admin) {
      throw forbidden('(rule:create_floatingip and rule:create_floatingip:floating_ip_address)');
    }
    checkQuota(c, state.floating_ips, 'floating_ips');
    const subnet = state.subnets.find((s) => s.network_id === network.id);
    const address = asked.floating_ip_address ?? (subnet && freeAddress(state, subnet));
    if (!address) throw noMoreAddresses(network.id);
    const ip: FloatingIp = {
      id: newId(),
      address,
      network_id: network.id,
      port_id: null,
      fixed_ip: null,
      router_id: null,
      description: asked.description ?? '',
      ...born(c),
    };
    if (asked.port_id) attach(c, ip, asked.port_id);
    state.floating_ips.push(ip);
    return ip;
  },
  update(c, ip, asked) {
    onlyKnown(asked, ['port_id', 'fixed_ip_address', 'description']);
    if (asked.fixed_ip_address) throw unknown('This simulated cloud chooses the address of the port by itself.');
    if (asked.description !== undefined) ip.description = asked.description;
    if (asked.port_id) attach(c, ip, asked.port_id);
    else if (asked.port_id === null) detach(ip);
  },
  remove({ state }, ip) {
    state.floating_ips = state.floating_ips.filter((f) => f !== ip);
  },
};

/** Points a floating IP to a port. It needs a router between the two networks. */
function attach(c: Context, ip: FloatingIp, portId: string): void {
  const { state } = c;
  const port = ports.items(c).find((p) => p.id === portId);
  if (!port) throw missing('Port', portId);
  const fixed = port.fixed_ips[0];
  if (!fixed) throw bad('floatingip', `Cannot add floating IP to port ${port.id} that has no fixed IPv4 addresses`);
  const other = state.floating_ips.find((f) => f !== ip && f.port_id === port.id && f.network_id === ip.network_id);
  if (other) {
    throw inUse(
      'FloatingIPPortAlreadyAssociated',
      `Cannot associate floating IP ${ip.address} (${ip.id}) with port ${port.id} using fixed IP ${fixed.ip_address}, ` +
        `as that fixed IP already has a floating IP on external network ${ip.network_id}.`,
    );
  }
  const router = state.routers.find(
    (r) =>
      r.external_network_id === ip.network_id &&
      interfacesOf(state, r).some((p) => p.fixed_ips.some((f) => f.subnet_id === fixed.subnet_id)),
  );
  if (!router) {
    throw new ApiError(
      404,
      'ExternalGatewayForFloatingIPNotFound',
      `External network ${ip.network_id} is not reachable from subnet ${fixed.subnet_id}. ` +
        `Therefore, cannot associate Port ${port.id} with a Floating IP.`,
    );
  }
  ip.port_id = port.id;
  ip.fixed_ip = fixed.ip_address;
  ip.router_id = router.id;
}

const groups: Collection<SecurityGroup> = {
  one: 'security_group',
  items: (c) => c.state.security_groups.filter((g) => owns(c, g)),
  view: () => groupView,
  missing: noGroup,
  create(c, asked) {
    onlyKnown(asked, ['name', 'description', ...OWNER_FIELDS]);
    checkQuota(c, c.state.security_groups, 'security_groups');
    if (asked.name === 'default') throw inUse('SecurityGroupDefaultAlreadyExists', 'Default security group already exists.');
    const out = (ethertype: 'IPv4' | 'IPv6') => newRule({ direction: 'egress', ethertype, created_at: iso(c.cloud.now()) });
    const group: SecurityGroup = {
      id: newId(),
      name: asked.name ?? '',
      description: asked.description ?? '',
      rules: [out('IPv4'), out('IPv6')],
      ...born(c),
    };
    c.state.security_groups.push(group);
    return group;
  },
  update(_c, group, asked) {
    onlyKnown(asked, ['name', 'description']);
    if (group.name === 'default' && asked.name) {
      throw inUse('SecurityGroupCannotUpdateDefault', 'Updating default security group not allowed.');
    }
    Object.assign(group, asked);
  },
  remove({ state, caller }, group) {
    if (state.ports.some((p) => p.security_group_ids.includes(group.id))) {
      throw inUse('SecurityGroupInUse', `Security Group ${group.id} in use.`);
    }
    if (group.name === 'default' && !caller.admin) {
      throw inUse('SecurityGroupCannotRemoveDefault', 'Insufficient rights for removing default security group.');
    }
    state.security_groups = state.security_groups.filter((g) => g !== group);
  },
};

function newRule(over: Partial<SecurityGroupRule>): SecurityGroupRule {
  return {
    id: newId(),
    direction: 'ingress',
    ethertype: 'IPv4',
    protocol: null,
    port_range_min: null,
    port_range_max: null,
    remote_ip_prefix: null,
    remote_group_id: null,
    description: '',
    created_at: '',
    ...over,
  };
}

type RuleView = ReturnType<typeof rulesOf>[number];
const PROTOCOLS = ['tcp', 'udp', 'icmp'];

const rules: Collection<RuleView> = {
  one: 'security_group_rule',
  items: (c) => groups.items(c).flatMap(rulesOf),
  view: () => (rule) => rule,
  missing: (id) => new ApiError(404, 'SecurityGroupRuleNotFound', `Security group rule ${id} does not exist`),
  create(c, asked) {
    const known = ['security_group_id', 'direction', 'ethertype', 'protocol', 'port_range_min', 'port_range_max'];
    onlyKnown(asked, [...known, 'remote_ip_prefix', 'remote_group_id', 'description', ...OWNER_FIELDS]);
    const group = groups.items(c).find((g) => g.id === asked.security_group_id);
    if (!group) throw noGroup(asked.security_group_id);
    const protocol: string | null = asked.protocol?.toLowerCase() ?? null;
    if (protocol && !PROTOCOLS.includes(protocol)) {
      throw unknown(`This simulated cloud knows the protocols ${PROTOCOLS.join(', ')}.`);
    }
    const min: number | null = asked.port_range_min ?? null;
    const max: number | null = asked.port_range_max ?? null;
    if (!protocol && (min !== null || max !== null)) {
      throw new ApiError(400, 'SecurityGroupProtocolRequiredWithPorts', 'Must also specify protocol if port range is given.');
    }
    if (protocol !== 'icmp' && min !== null && max !== null && min > max) {
      throw new ApiError(400, 'SecurityGroupInvalidPortRange', 'For TCP/UDP protocols, port_range_min must be <= port_range_max');
    }
    if (asked.remote_ip_prefix && asked.remote_group_id) {
      throw new ApiError(
        400,
        'SecurityGroupMultipleRemoteEntites',
        'Only one of remote_ip_prefix or remote_group_id or remote_address_group_id may be provided.',
      );
    }
    const isIpv6 = asked.ethertype === 'IPv6';
    if (asked.remote_ip_prefix && !isIpv6 && !parseCidr(asked.remote_ip_prefix)) {
      throw invalid(`'${asked.remote_ip_prefix}' is not a valid CIDR`);
    }
    const rule = newRule({
      direction: asked.direction,
      ethertype: isIpv6 ? 'IPv6' : 'IPv4',
      protocol,
      port_range_min: min,
      port_range_max: max,
      remote_ip_prefix: asked.remote_ip_prefix ?? null,
      remote_group_id: asked.remote_group_id ?? null,
      description: asked.description ?? '',
      created_at: iso(c.cloud.now()),
    });
    const same = group.rules.find((r) =>
      (Object.keys(r) as (keyof SecurityGroupRule)[]).every((k) => ['id', 'description', 'created_at'].includes(k) || anywhere(r[k]) === anywhere(rule[k])),
    );
    if (same) {
      throw inUse('SecurityGroupRuleExists', `Security group rule already exists. Rule id is ${same.id}.`);
    }
    checkQuota(c, rules.items(c), 'security_group_rules');
    group.rules.push(rule);
    return rulesOf(group).at(-1)!;
  },
  remove({ state }, rule) {
    const group = state.security_groups.find((g) => g.id === rule.security_group_id)!;
    group.rules = group.rules.filter((r) => r.id !== rule.id);
  },
};

/** `0.0.0.0/0` and no prefix at all mean the same. */
const anywhere = (value: unknown) => (value === '0.0.0.0/0' || value === '::/0' ? null : value);

const COLLECTIONS: Record<string, Collection<any>> = {
  networks,
  subnets,
  ports,
  routers,
  floatingips: floatingIps,
  'security-groups': groups,
  'security-group-rules': rules,
};

// ---------------------------------------------------------------- routes

export function network(cloud: Cloud, req: ApiRequest): ApiResponse {
  const { state } = cloud;
  if (req.method === 'GET' && req.path === '/') {
    const links = [{ rel: 'self', href: `${CLOUD_URL}/network/v2.0/` }];
    return json(200, { versions: [{ id: 'v2.0', status: 'CURRENT', links }] });
  }
  const c: Context = { cloud, state, caller: cloud.requireToken(req) };
  const [, root, kind = '', id, sub, last] = req.path.split('/').map(decodeURIComponent);
  if (root !== 'v2.0') throw new ApiError(404, 'HTTPNotFound', 'The resource could not be found.');

  if (kind === 'extensions' && req.method === 'GET') {
    const all = EXTENSIONS.map(([alias, name]) => ({ alias, name, description: name, updated: '', links: [] }));
    if (!id) return json(200, { extensions: all });
    const found = all.find((e) => e.alias === id);
    if (!found) throw new ApiError(404, 'HTTPNotFound', 'The resource could not be found.');
    return json(200, { extension: found });
  }
  if (kind === 'agents' && (req.method === 'GET' || (req.method === 'DELETE' && id)) && !sub) return agents(c, req, id);
  if (kind === 'agents' && id && ((/^(l3-routers|dhcp-networks)$/.test(sub ?? '') && (last ? req.method === 'DELETE' : /^(GET|POST)$/.test(req.method))))) return carried(c, req, id, sub!, last);
  if (kind === 'quotas' && id && req.method === 'GET') return quotas(c, id, sub);

  const collection = Object.hasOwn(COLLECTIONS, kind) ? COLLECTIONS[kind] : undefined;
  if (!collection) throw notSimulated(req);
  const { one } = collection;
  const view = collection.view(state);
  if (!id) {
    if (req.method === 'GET') {
      return json(200, { [kind.replaceAll('-', '_')]: filterItems(collection.items(c).map(view), req.query) });
    }
    if (req.method === 'POST' && collection.create && req.body?.[one]) {
      return json(201, { [one]: view(collection.create(c, req.body[one])) });
    }
    throw notSimulated(req);
  }
  const item = collection.items(c).find((i) => i.id === id);
  if (!item) throw collection.missing(id);
  if (sub) {
    if (kind === 'routers' && req.method === 'PUT') {
      if (sub === 'add_router_interface') return addInterface(c, item, req.body ?? {});
      if (sub === 'remove_router_interface') return removeInterface(c, item, req.body ?? {});
    }
    if (kind === 'networks' && sub === 'dhcp-agents' && req.method === 'GET') return dhcpAgents(c, item);
    if (kind === 'routers' && sub === 'l3-agents' && req.method === 'GET') return l3Agents(c, item);
    throw notSimulated(req);
  }
  if (req.method === 'GET') return json(200, { [one]: view(item) });
  if (req.method === 'PUT' && collection.update && req.body?.[one]) {
    collection.update(c, item, req.body[one]);
    return json(200, { [one]: view(item) });
  }
  if (req.method === 'DELETE' && collection.remove) {
    collection.remove(c, item);
    return json(204, null);
  }
  throw notSimulated(req);
}

function quotas({ state, caller }: Context, project: string, sub: string | undefined): ApiResponse {
  if (project !== caller.project.id && !caller.admin) throw forbidden('rule:get_quota');
  const { quota } = state;
  const ofProject = (items: { project_id: string }[]) => items.filter((i) => i.project_id === project).length;
  const resources: Record<string, [limit: number, used: number]> = {
    network: [quota.networks, ofProject(state.networks)],
    subnet: [quota.subnets, ofProject(state.subnets)],
    port: [quota.ports, ofProject(state.ports)],
    router: [quota.routers, ofProject(state.routers)],
    floatingip: [quota.floating_ips, ofProject(state.floating_ips)],
    security_group: [quota.security_groups, ofProject(state.security_groups)],
    security_group_rule: [quota.security_group_rules, ofProject(state.security_groups.flatMap(rulesOf))],
  };
  const show = ([limit, used]: [number, number]) => (sub === 'details.json' || sub === 'details' ? { limit, used, reserved: 0 } : limit);
  return json(200, { quota: Object.fromEntries(Object.entries(resources).map(([name, r]) => [name, show(r)])) });
}
