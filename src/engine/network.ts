/** Neutron: the networks a VM is plugged into. Networks and subnets can be made; the rest is read only here. */
import { ApiError, CLOUD_URL, json, notSimulated } from './http.ts';
import type { ApiRequest, ApiResponse } from './http.ts';
import type { Cloud } from './cloud.ts';
import { newId, newMac } from './ids.ts';
import { overlaps, parseCidr, toNumber, toText } from './ipv4.ts';
import { filterItems } from './lists.ts';
import type { Network, Port, Router, SecurityGroup, Server, Subnet } from './types.ts';

const EXTENSIONS: [string, string][] = [
  ['external-net', 'Neutron external network'],
  ['net-mtu', 'Network MTU'],
  ['port-security', 'Port Security'],
  ['project-id', 'project_id field enabled'],
  ['quotas', 'Quota management support'],
  ['router', 'Neutron L3 Router'],
  ['security-group', 'security-group'],
  ['standard-attr-description', 'standard-attr-description'],
  ['standard-attr-timestamp', 'Resource timestamps'],
];

const missing = (kind: string, id: string) =>
  new ApiError(404, `${kind.replace(' ', '')}NotFound`, `${kind} ${id} could not be found.`);
const invalid = (message: string) => new ApiError(400, 'InvalidInput', `Invalid input for operation: ${message}.`);
const iso = (ms: number) => new Date(ms).toISOString().replace(/\.\d+Z$/, 'Z');

/** The network addresses, the gateway, the first DHCP address and those already taken stay out of the pool. */
function freeAddress(cloud: Cloud, subnet: Subnet): string | null {
  const range = parseCidr(subnet.cidr)!;
  const taken = new Set<string>(
    cloud.state.ports.flatMap((p) => p.fixed_ips.filter((f) => f.subnet_id === subnet.id).map((f) => f.ip_address)),
  );
  if (subnet.gateway_ip) taken.add(subnet.gateway_ip);
  const first = range.first + 1;
  const last = range.last - 1;
  const size = last - first + 1;
  if (size <= 0) return null;
  // Neutron hands out addresses in no particular order: start somewhere in the block, then walk.
  const start = crypto.getRandomValues(new Uint32Array(1))[0]! % size;
  for (let i = 0; i < Math.min(size, taken.size + 1); i++) {
    const address = toText(first + ((start + i) % size));
    if (!taken.has(address)) return address;
  }
  return null;
}

/** Makes one port per network asked for. Called while the VM is being built. */
export function plugServer(cloud: Cloud, server: Server, at: number): void {
  const { state } = cloud;
  for (const network_id of server.network_ids) {
    const subnet = state.subnets.find((s) => s.network_id === network_id);
    const address = subnet && freeAddress(cloud, subnet);
    if (!address) continue;
    state.ports.push({
      id: newId(),
      name: '',
      network_id,
      mac_address: newMac(),
      fixed_ips: [{ subnet_id: subnet.id, ip_address: address }],
      device_id: server.id,
      device_owner: 'compute:nova',
      status: 'BUILD',
      security_group_ids: state.security_groups.filter((g) => server.security_groups.includes(g.name)).map((g) => g.id),
      project_id: state.project.id,
      created_at: iso(at),
    });
  }
}

export function unplugServer(cloud: Cloud, server: Server): void {
  cloud.state.ports = cloud.state.ports.filter((p) => p.device_id !== server.id);
}

// ---------------------------------------------------------------- what the API shows

const common = (item: { project_id: string; created_at: string }) => ({
  project_id: item.project_id,
  tenant_id: item.project_id,
  created_at: item.created_at,
  updated_at: item.created_at,
  revision_number: 1,
  tags: [],
});

function networkView(cloud: Cloud, n: Network) {
  return {
    id: n.id,
    name: n.name,
    description: n.description,
    admin_state_up: n.admin_state_up,
    status: 'ACTIVE',
    mtu: n.mtu,
    shared: n.shared,
    'router:external': n.external,
    subnets: cloud.state.subnets.filter((s) => s.network_id === n.id).map((s) => s.id),
    availability_zone_hints: [],
    availability_zones: ['nova'],
    ipv4_address_scope: null,
    ipv6_address_scope: null,
    port_security_enabled: true,
    ...common(n),
  };
}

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
    allocation_pools: [{ start: toText(first), end: toText(range.last - 1) }],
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

function portView(p: Port) {
  return {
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
    port_security_enabled: true,
    ...common(p),
  };
}

function routerView(r: Router) {
  return {
    id: r.id,
    name: r.name,
    description: '',
    admin_state_up: true,
    status: 'ACTIVE',
    external_gateway_info: r.external_network_id ? { network_id: r.external_network_id, external_fixed_ips: [] } : null,
    routes: [],
    availability_zones: ['nova'],
    availability_zone_hints: [],
    flavor_id: null,
    ...common(r),
  };
}

function rulesOf(g: SecurityGroup) {
  return g.rules.map((rule) => ({ ...rule, security_group_id: g.id, description: '', ...common(g) }));
}

function groupView(g: SecurityGroup) {
  return {
    id: g.id,
    name: g.name,
    description: g.description,
    stateful: true,
    shared: false,
    security_group_rules: rulesOf(g),
    ...common(g),
  };
}

// ---------------------------------------------------------------- networks and subnets

/** Refuses the options that this engine would silently forget. */
function onlyKnown(asked: Record<string, unknown>, known: string[]): void {
  for (const field of Object.keys(asked)) {
    if (!known.includes(field)) {
      throw new ApiError(501, 'NotImplemented', `This simulated cloud does not know the option "${field}" yet.`);
    }
  }
}

function overQuota(resource: string): ApiError {
  return new ApiError(409, 'OverQuota', `Quota exceeded for resources: ['${resource}'].`);
}

function createNetwork(cloud: Cloud, asked: Record<string, any>): Network {
  const { state } = cloud;
  onlyKnown(asked, ['name', 'admin_state_up', 'description', 'shared', 'router:external', 'project_id', 'tenant_id', 'mtu']);
  for (const [field, attribute] of [['shared', 'shared'], ['router:external', 'router:external']] as const) {
    if (asked[field] === true) {
      throw new ApiError(
        403,
        'PolicyNotAuthorized',
        `(rule:create_network and rule:create_network:${attribute}) is disallowed by policy`,
      );
    }
  }
  if (state.networks.filter((n) => n.project_id === state.project.id).length >= state.quota.networks) {
    throw overQuota('network');
  }
  const network: Network = {
    id: newId(),
    name: asked.name ?? '',
    external: false,
    shared: false,
    mtu: asked.mtu ?? 1442,
    project_id: state.project.id,
    created_at: iso(cloud.now()),
    description: asked.description ?? '',
    admin_state_up: asked.admin_state_up ?? true,
  };
  state.networks.push(network);
  return network;
}

function createSubnet(cloud: Cloud, asked: Record<string, any>): Subnet {
  const { state } = cloud;
  const known = ['name', 'network_id', 'cidr', 'ip_version', 'gateway_ip', 'enable_dhcp', 'dns_nameservers', 'description'];
  onlyKnown(asked, [...known, 'project_id', 'tenant_id']);
  if (Number(asked.ip_version ?? 4) !== 4) {
    throw new ApiError(501, 'NotImplemented', 'This simulated cloud only knows IPv4 subnets.');
  }
  const network = state.networks.find((n) => n.id === asked.network_id);
  if (!network) throw missing('Network', asked.network_id);
  if (network.project_id !== state.project.id) {
    throw new ApiError(403, 'PolicyNotAuthorized', 'rule:create_subnet is disallowed by policy');
  }
  const range = parseCidr(asked.cidr ?? '');
  if (!range) throw invalid(`'${asked.cidr}' is not a valid IP subnet`);
  const cidr = `${toText(range.first)}/${range.prefix}`;
  for (const other of state.subnets.filter((s) => s.network_id === network.id)) {
    if (overlaps(range, parseCidr(other.cidr)!)) {
      throw invalid(`Requested subnet with cidr: ${cidr} for network: ${network.id} overlaps with another subnet`);
    }
  }
  if (state.subnets.filter((s) => s.project_id === state.project.id).length >= state.quota.subnets) {
    throw overQuota('subnet');
  }
  const subnet: Subnet = {
    id: newId(),
    name: asked.name ?? '',
    network_id: network.id,
    cidr,
    gateway_ip: asked.gateway_ip === undefined ? toText(range.first + 1) : asked.gateway_ip,
    enable_dhcp: asked.enable_dhcp ?? true,
    dns_nameservers: asked.dns_nameservers ?? [],
    project_id: state.project.id,
    created_at: iso(cloud.now()),
    description: asked.description ?? '',
  };
  state.subnets.push(subnet);
  return subnet;
}

function deleteNetwork(cloud: Cloud, network: Network): void {
  const { state } = cloud;
  if (network.project_id !== state.project.id) throw missing('Network', network.id);
  const ports = state.ports.filter((p) => p.network_id === network.id).map((p) => p.id);
  const routed = state.subnets.some((s) => s.network_id === network.id && state.routers.some((r) => r.subnet_ids.includes(s.id)));
  if (ports.length || routed) {
    throw new ApiError(
      409,
      'NetworkInUse',
      `Unable to complete operation on network ${network.id}. ` +
        `There are one or more ports still in use on the network, id for these ports is: ${ports.join(',')}.`,
    );
  }
  state.subnets = state.subnets.filter((s) => s.network_id !== network.id);
  state.networks = state.networks.filter((n) => n !== network);
}

function deleteSubnet(cloud: Cloud, subnet: Subnet): void {
  const { state } = cloud;
  if (subnet.project_id !== state.project.id) throw missing('Subnet', subnet.id);
  const busy =
    state.ports.some((p) => p.fixed_ips.some((f) => f.subnet_id === subnet.id)) ||
    state.routers.some((r) => r.subnet_ids.includes(subnet.id));
  if (busy) {
    throw new ApiError(
      409,
      'SubnetInUse',
      `Unable to complete operation on subnet ${subnet.id}: One or more ports have an IP allocation from this subnet.`,
    );
  }
  state.subnets = state.subnets.filter((s) => s !== subnet);
}

// ---------------------------------------------------------------- routes

export function network(cloud: Cloud, req: ApiRequest): ApiResponse {
  const { state } = cloud;
  if (req.method === 'GET' && req.path === '/') {
    const links = [{ rel: 'self', href: `${CLOUD_URL}/network/v2.0/` }];
    return json(200, { versions: [{ id: 'v2.0', status: 'CURRENT', links }] });
  }
  cloud.requireToken(req);
  const [, root, kind, id, sub] = req.path.split('/').map(decodeURIComponent);
  if (root !== 'v2.0') throw new ApiError(404, 'HTTPNotFound', 'The resource could not be found.');

  if (req.method === 'POST' && !id) {
    if (kind === 'networks') return json(201, { network: networkView(cloud, createNetwork(cloud, req.body?.network ?? {})) });
    if (kind === 'subnets') return json(201, { subnet: subnetView(createSubnet(cloud, req.body?.subnet ?? {})) });
  }
  if (req.method === 'DELETE' && id && !sub) {
    if (kind === 'networks') {
      const found = state.networks.find((n) => n.id === id);
      if (!found) throw missing('Network', id);
      deleteNetwork(cloud, found);
      return json(204, null);
    }
    if (kind === 'subnets') {
      const found = state.subnets.find((s) => s.id === id);
      if (!found) throw missing('Subnet', id);
      deleteSubnet(cloud, found);
      return json(204, null);
    }
  }
  if (req.method !== 'GET' || sub) throw notSimulated(req);

  /** The list of a collection, or one item of it. */
  const read = <T extends { id: string }>(plural: string, singular: string, label: string, items: T[]): ApiResponse => {
    if (!id) return json(200, { [plural]: filterItems(items, req.query) });
    const found = items.find((i) => i.id === id);
    if (!found && kind === 'security-groups') {
      throw new ApiError(404, 'SecurityGroupNotFound', `Security group ${id} does not exist`);
    }
    if (!found) throw missing(label, id);
    return json(200, { [singular]: found });
  };
  switch (kind) {
    case 'networks':
      return read('networks', 'network', 'Network', state.networks.map((n) => networkView(cloud, n)));
    case 'subnets':
      return read('subnets', 'subnet', 'Subnet', state.subnets.filter((s) => s.project_id === state.project.id).map(subnetView));
    case 'ports':
      return read('ports', 'port', 'Port', state.ports.map(portView));
    case 'routers':
      return read('routers', 'router', 'Router', state.routers.map(routerView));
    case 'security-groups':
      return read('security_groups', 'security_group', 'Security group', state.security_groups.map(groupView));
    case 'security-group-rules':
      return read('security_group_rules', 'security_group_rule', 'Security group rule', state.security_groups.flatMap(rulesOf));
    case 'floatingips':
      return read('floatingips', 'floatingip', 'Floating IP', []);
    case 'extensions': {
      const all = EXTENSIONS.map(([alias, name]) => ({ alias, name, description: name, updated: '', links: [] }));
      if (!id) return json(200, { extensions: all });
      const found = all.find((e) => e.alias === id);
      if (!found) throw new ApiError(404, 'HTTPNotFound', 'The resource could not be found.');
      return json(200, { extension: found });
    }
    case 'quotas':
      if (id === state.project.id) {
        return json(200, { quota: { network: state.quota.networks, subnet: state.quota.subnets } });
      }
  }
  throw notSimulated(req);
}
