/**
 * How a VM gets its address. It asks once, when it starts: without an answer, it runs and nobody can reach it.
 *
 * On a cloud with a network host, `neutron-dhcp-agent` tells dnsmasq about each new port. When the agent stops, dnsmasq
 * goes on and still answers the ports it knows (seen on a lab: Academy, "A new instance gets no IP address").
 */
import type { Cloud } from './cloud.ts';
import { AGENT_START, METADATA_AGENT, agentReady, helperReady, isUp, wired } from './hosts.ts';
import { setting, textOf } from './deployed.ts';
import { stableId, stableMac } from './ids.ts';
import { DHCP_PORT, ROUTER_INTERFACE, freeAddress, newPort } from './network.ts';
import { carrier } from './switches.ts';
import { controls, dhcpHosts, routerHost } from './cluster.ts';
import type { CloudState, Host, Port, Server } from './types.ts';

/** With Kolla-Ansible, on a cloud in use, the control host is also the one of the networks. */
export const networkHost = (state: CloudState): Host | undefined =>
  state.hosts.find((h) => h.role === 'network') ?? carrier(state);

/** The hosts that may serve a network now. With several control hosts, Neutron gives each network to one of them. */
const servers = (state: CloudState, network_id: string, at: number): Host[] =>
  state.cluster ? dhcpHosts(state, network_id, at) : [networkHost(state)].filter((h) => h !== undefined);

/** The host whose metadata agent answers a VM: the one of its router. */
function metadataHost(state: CloudState, port: Port, at: number): Host | undefined {
  if (!state.cluster) return networkHost(state);
  const plug = state.ports.find((p) => p.device_owner === ROUTER_INTERFACE && p.network_id === port.network_id);
  return plug && routerHost(state, plug.device_id, at);
}

const DHCP_AGENT = 'neutron_dhcp_agent';

/** The DHCP agent takes orders. On a control host, it is one container among others. */
function dhcpReady(state: CloudState, node: Host, at: number): boolean {
  if (node.role === 'network') return agentReady(node, at);
  const kept = state.deployment?.hosts[node.name]?.containers[DHCP_AGENT];
  return isUp(node, at) && kept !== undefined && !kept.stopped_at && (kept.started_at === null || kept.started_at + AGENT_START <= at);
}

/** Where dnsmasq sends the questions about names: `dnsmasq_dns_servers`, in the file that the DHCP agent runs with. */
export function forwarders(state: CloudState): string[] | undefined {
  const node = networkHost(state);
  const loaded = node && state.deployment?.hosts[node.name]?.containers[DHCP_AGENT]?.loaded['/etc/neutron/dhcp_agent.ini'];
  if (!loaded) return undefined;
  return (setting(textOf(state.deployment!, loaded) ?? '', 'DEFAULT', 'dnsmasq_dns_servers') ?? '').split(',').map((a) => a.trim()).filter(Boolean);
}

const dhcpPort = (state: CloudState, subnet_id: string) =>
  state.ports.find((p) => p.device_owner === DHCP_PORT && p.fixed_ips.some((f) => f.subnet_id === subnet_id));

/** The networks that have a dnsmasq. */
export const dhcpNetworks = (state: CloudState) => [
  ...new Set(state.ports.filter((p) => p.device_owner === DHCP_PORT).map((p) => p.network_id)),
];

function answers(state: CloudState, port: Port, at: number): boolean {
  return port.fixed_ips.some(({ subnet_id }) => {
    if (!state.subnets.find((s) => s.id === subnet_id)?.enable_dhcp) return false;
    if (!networkHost(state)) return true;
    return servers(state, port.network_id, at).some((node) => isUp(node, at) && (dhcpReady(state, node, at) || (port.served && dhcpPort(state, subnet_id) !== undefined)));
  });
}

/**
 * A VM starts and asks for its address. The DNS servers of the subnet come with it.
 * Without any, Neutron says nothing, and dnsmasq gives its own address.
 */
export function askAddress(state: CloudState, server: Server, at: number): void {
  const port = wired(state, server, at) ? state.ports.find((p) => p.device_id === server.id && answers(state, p, at)) : undefined;
  server.online = port !== undefined;
  server.dns = port ? dnsOf(state, port) : [];
  if (port) server.mtu = state.networks.find((n) => n.id === port.network_id)!.mtu;
  askMetadata(state, server, at, port);
}

/** Then it asks for its public key, at each start as CirrOS does. A key that it has already stays on its disk. */
function askMetadata(state: CloudState, server: Server, at: number, port?: Port): void {
  const node = port && metadataHost(state, port, at);
  const answered = server.online && (!networkHost(state) || (node !== undefined && helperReady(node, METADATA_AGENT, at)));
  server.metadata_answer = answered ? 'received' : 'missed';
  if (answered) server.key_installed = server.key_name !== null;
}

export const dnsOf = (state: CloudState, port: Port): string[] =>
  port.fixed_ips.flatMap(({ subnet_id }) => {
    const given = state.subnets.find((s) => s.id === subnet_id)?.dns_nameservers ?? [];
    return given.length ? given : (dhcpPort(state, subnet_id)?.fixed_ips.map((f) => f.ip_address) ?? []);
  });

/** A VM created now on this network would get its address. */
export function servesNewPorts(state: CloudState, network_id: string, now: number): boolean {
  const subnets = state.subnets.filter((s) => s.network_id === network_id);
  return subnets.length > 0 && subnets.every((s) => s.enable_dhcp) && (!networkHost(state) || servers(state, network_id, now).some((h) => dhcpReady(state, h, now)));
}

/** The DHCP service has a port, with an address, on each subnet it serves. */
export function addDhcpPorts(state: CloudState, at: number): void {
  const node = networkHost(state);
  if (!node) return;
  for (const subnet of state.subnets) {
    const existing = dhcpPort(state, subnet.id);
    if (!subnet.enable_dhcp) state.ports = state.ports.filter((p) => p !== existing);
    const ip_address = subnet.enable_dhcp && !existing && freeAddress(state, subnet);
    if (!ip_address) continue;
    state.ports.push(
      newPort(subnet.network_id, {
        id: stableId(`dhcp port ${subnet.id}`),
        mac_address: stableMac(`dhcp port ${subnet.id}`),
        fixed_ips: [{ subnet_id: subnet.id, ip_address }],
        device_id: `dhcp${stableId(node.name)}-${subnet.network_id}`,
        device_owner: DHCP_PORT,
        status: 'ACTIVE',
        project_id: subnet.project_id,
        created_at: new Date(at).toISOString().replace(/\.\d+Z$/, 'Z'),
      }),
    );
  }
}

/** The agent, when it works, tells dnsmasq about every port and every subnet. */
export function settleDhcp(cloud: Cloud): void {
  const { state } = cloud;
  const now = cloud.now();
  const nodes = state.cluster ? controls(state) : [networkHost(state)].filter((h) => h !== undefined);
  if (!nodes.some((h) => dhcpReady(state, h, now))) return;
  addDhcpPorts(state, now);
  const served = new Set(state.subnets.filter((s) => s.enable_dhcp && servers(state, s.network_id, now).some((h) => dhcpReady(state, h, now))).map((s) => s.id));
  for (const port of state.ports) if (!state.cluster || !port.served) port.served = port.fixed_ips.some((f) => served.has(f.subnet_id));
}
