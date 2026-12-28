/**
 * How a VM gets its address. It asks once, when it starts: without an answer, it runs and nobody can reach it.
 *
 * On a cloud with a network host, `neutron-dhcp-agent` tells dnsmasq about each new port. When the agent stops, dnsmasq
 * goes on and still answers the ports it knows (seen on a lab: Academy, "A new instance gets no IP address").
 */
import type { Cloud } from './cloud.ts';
import { METADATA_AGENT, agentReady, helperReady, isUp, wired } from './hosts.ts';
import { stableId, stableMac } from './ids.ts';
import { DHCP_PORT, freeAddress, newPort } from './network.ts';
import type { CloudState, Host, Port, Server } from './types.ts';

export const networkHost = (state: CloudState): Host | undefined => state.hosts.find((h) => h.role === 'network');

const dhcpPort = (state: CloudState, subnet_id: string) =>
  state.ports.find((p) => p.device_owner === DHCP_PORT && p.fixed_ips.some((f) => f.subnet_id === subnet_id));

/** The networks that have a dnsmasq. */
export const dhcpNetworks = (state: CloudState) => [
  ...new Set(state.ports.filter((p) => p.device_owner === DHCP_PORT).map((p) => p.network_id)),
];

function answers(state: CloudState, port: Port, at: number): boolean {
  const node = networkHost(state);
  return port.fixed_ips.some(({ subnet_id }) => {
    if (!state.subnets.find((s) => s.id === subnet_id)?.enable_dhcp) return false;
    if (!node) return true;
    return isUp(node, at) && (agentReady(node, at) || (port.served && dhcpPort(state, subnet_id) !== undefined));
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
  askMetadata(state, server, at);
}

/** Then it asks for its public key, at each start as CirrOS does. A key that it has already stays on its disk. */
function askMetadata(state: CloudState, server: Server, at: number): void {
  const node = networkHost(state);
  const answered = server.online && (!node || helperReady(node, METADATA_AGENT, at));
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
  const node = networkHost(state);
  const subnets = state.subnets.filter((s) => s.network_id === network_id);
  return subnets.length > 0 && subnets.every((s) => s.enable_dhcp) && (!node || agentReady(node, now));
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
  const node = networkHost(state);
  if (!node || !agentReady(node, cloud.now())) return;
  addDhcpPorts(state, cloud.now());
  const served = new Set(state.subnets.filter((s) => s.enable_dhcp).map((s) => s.id));
  for (const port of state.ports) port.served = port.fixed_ips.some((f) => served.has(f.subnet_id));
}
