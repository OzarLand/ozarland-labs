/** Follows a packet, from the learner's computer to a VM or from a VM to the world. It answers yes or no, never how fast. */
import { routerHost } from './cluster.ts';
import { forwarders, networkHost } from './dhcp.ts';
import { isRunning, isUp, wired } from './hosts.ts';
import { parseCidr, toNumber } from './ipv4.ts';
import { longAnswers } from './mtu.ts';
import { cablesOf, cablesOfNetwork, cablesOfVm } from './switches.ts';
import { DHCP_PORT, ROUTER_GATEWAY, ROUTER_INTERFACE } from './network.ts';
import type { CloudState, Port, Router, SecurityGroupRule, Server } from './types.ts';

/** Address of the learner's computer on the simulated Internet. */
export const HOME_ADDRESS = '198.51.100.10';

/** `lost`: no answer ever comes. `refused`: the VM answers that nothing listens on this port. */
export type Outcome = 'answer' | 'refused' | 'lost';

type Protocol = 'icmp' | 'tcp' | 'udp';

/** The only service that runs in the VMs of the labs. */
const LISTENING = [22];

/** The machines of the simulated Internet, and the ports that answer. There is nobody else. */
export const MIRROR = 'mirror.example.com';
const INTERNET: Record<string, { name?: string; ports: number[] }> = {
  '192.0.2.53': { ports: [53] },
  '198.51.100.80': { name: MIRROR, ports: [80, 443] },
};

/** What the other side answers, once the packet is there. */
const received = (protocol: Protocol, port: number | undefined, open: number[]): Outcome =>
  protocol === 'icmp' || open.includes(port!) ? 'answer' : 'refused';

export function reach(
  state: CloudState,
  address: string,
  protocol: Protocol,
  port?: number,
  now = Date.now() + state.clock_shift,
  from = HOME_ADDRESS,
): Outcome {
  // A VM on a provider network needs no router: its own host carries its packets to the cable.
  const direct = state.ports.find((p) => hasAddress(p, address) && state.servers.some((s) => s.id === p.device_id) && cableOfVm(state, p));
  if (direct) return arrive(state, direct, protocol, port, { address: from }, now);
  // The routers live on the network host.
  if (!state.cluster && !routerCarried(state, '', now)) return 'lost';
  if (!leadsOutside(state, address)) return 'lost';
  const gateway = state.ports.find((p) => p.device_owner === ROUTER_GATEWAY && hasAddress(p, address));
  if (gateway) return protocol === 'icmp' && routerCarried(state, gateway.device_id, now) ? 'answer' : 'lost';
  // Private addresses exist only inside the cloud: from outside, the floating IP is the only door.
  const floating = state.floating_ips.find((f) => f.address === address);
  const target = floating && state.ports.find((p) => p.id === floating.port_id);
  if (!target) return 'lost';
  const router = state.routers.find((r) => r.id === floating.router_id);
  if (!router?.admin_state_up || !routerCarried(state, router.id, now)) return 'lost';
  return arrive(state, target, protocol, port, { address: from }, now);
}

/** The cable that a VM reaches from its own host, when its network describes it. */
function cableOfVm(state: CloudState, port: Port): string | undefined {
  const network = state.networks.find((n) => n.id === port.network_id);
  const host = state.servers.find((s) => s.id === port.device_id)?.host ?? null;
  const found = network ? cablesOf(state).filter((c) => cablesOfVm(state, host, network).includes(c.name)) : [];
  const subnet = state.subnets.find((s) => s.id === port.fixed_ips[0]?.subnet_id);
  return found.find((c) => c.gateway === subnet?.gateway_ip && inRange(c.cidr, port.fixed_ips[0]!.ip_address))?.name;
}
export const leavesByCable = (state: CloudState, port: Port): boolean => cableOfVm(state, port) !== undefined;
export const isRouterAddress = (port: Port): boolean => port.device_owner === ROUTER_GATEWAY || port.device_owner === ROUTER_INTERFACE;
/** The address outside of the router of a VM. */
export const routerGateway = (state: CloudState, port: Port): string | undefined => {
  const router = routerOf(state, port);
  return state.ports.find((p) => p.device_id === router?.id && p.device_owner === ROUTER_GATEWAY)?.fixed_ips[0]?.ip_address;
};

const inRange = (cidr: string, address: string) => toNumber(address) >= parseCidr(cidr)!.first && toNumber(address) <= parseCidr(cidr)!.last;

/** The external network of OpenStack must describe the real one: the same addresses, and the same way out. */
function leadsOutside(state: CloudState, address: string): boolean {
  if (!state.outside) return true;
  const at = toNumber(address);
  const cable = cablesOf(state).find(({ cidr }) => at >= parseCidr(cidr)!.first && at <= parseCidr(cidr)!.last);
  if (!cable) return false;
  return state.subnets.some((s) => {
    const range = parseCidr(s.cidr)!;
    const network = state.networks.find((n) => n.id === s.network_id);
    return network && cablesOfNetwork(state, network).includes(cable.name) && s.gateway_ip === cable.gateway && at >= range.first && at <= range.last;
  });
}

/** From a VM. `unknown`: nobody has this address in the simulation, so nobody can tell. */
export function reachFrom(
  state: CloudState,
  server: Server,
  address: string,
  protocol: Protocol,
  port?: number,
  now = Date.now() + state.clock_shift,
): Outcome | 'unknown' {
  const own = state.ports.find((p) => p.device_id === server.id);
  if (!own || !server.online || !isRunning(state, server) || !wired(state, server, now)) return 'lost';
  if (hasAddress(own, address)) return received(protocol, port, LISTENING);
  const subnet = state.subnets.find((s) => s.id === own.fixed_ips[0]?.subnet_id);
  const range = subnet && parseCidr(subnet.cidr);
  if (!subnet || !range) return 'lost';
  const router = routerOf(state, own);
  const inside = state.ports.find((p) => hasAddress(p, address) && p.device_owner !== ROUTER_GATEWAY && near(state, own, router, p));
  const outside = INTERNET[address];
  const ours = state.floating_ips.some((f) => f.address === address) || state.ports.some((p) => p.device_owner === ROUTER_GATEWAY && hasAddress(p, address));
  const neighbour = toNumber(address) >= range.first && toNumber(address) <= range.last;
  if (!inside && !outside && !ours && !neighbour) return 'unknown';

  // An answer is always let in: only the way out is looked at here.
  if (!allows(state, own, 'egress', protocol, port, { address })) return 'lost';
  if (inside) {
    // Another network is behind the router.
    if (inside.network_id !== own.network_id && !(router && routerWorks(state, router, now))) return 'lost';
    if (inside.device_owner === ROUTER_INTERFACE) {
      return routerCarried(state, inside.device_id, now) && protocol === 'icmp' ? 'answer' : 'lost';
    }
    if (inside.device_owner === DHCP_PORT) {
      if (protocol === 'icmp') return 'answer';
      // The DHCP service also answers the names. Without its file, nobody can say whom it asks.
      const asked = protocol === 'udp' && port === 53 ? forwarders(state) : undefined;
      if (!asked) return 'unknown';
      // It has an address in the network of the VM, and its questions leave by the router of this network.
      const itsRouter = routerOf(state, inside);
      const goesOut = itsRouter && routerWorks(state, itsRouter, now) && sourceOutside(state, inside, itsRouter);
      return goesOut && leadsOutside(state, goesOut) && asked.some((a) => INTERNET[a]?.ports.includes(53)) ? 'answer' : 'lost';
    }
    return arrive(state, inside, protocol, port, { address: own.fixed_ips[0]!.ip_address, port: own }, now);
  }
  if (neighbour) return 'lost';
  const source = cableOfVm(state, own) ? own.fixed_ips[0]!.ip_address : router && routerWorks(state, router, now) && sourceOutside(state, own, router);
  if (!source) return 'lost';
  if (!cableOfVm(state, own) && !leadsOutside(state, source)) return 'lost';
  return outside ? received(protocol, port, outside.ports) : reach(state, address, protocol, port, now, source);
}

/** The address of a name, asked by a VM to the DNS servers that it received when it started. */
export function lookUp(state: CloudState, server: Server, name: string, now?: number): { address: string } | { failure: 'no-server' | 'no-name' | 'unknown' } {
  const answers = server.dns.map((dns) => reachFrom(state, server, dns, 'udp', 53, now));
  if (!answers.includes('answer')) return { failure: answers.includes('unknown') ? 'unknown' : 'no-server' };
  const found = Object.entries(INTERNET).find(([, machine]) => machine.name === name);
  return found ? { address: found[0] } : { failure: 'no-name' };
}

/** A VM can fetch a file from the Internet, by the name of the machine that holds it. */
export function downloads(state: CloudState, server: Server, now?: number): boolean {
  const found = lookUp(state, server, MIRROR, now);
  return 'address' in found && longAnswers(state, server, found.address) && reachFrom(state, server, found.address, 'tcp', 443, now) === 'answer';
}

export const hasAddress = (port: Port, address: string) => port.fixed_ips.some((f) => f.ip_address === address);

const routerCarried = (state: CloudState, id: string, now: number) => {
  if (state.cluster) return routerHost(state, id, now) !== undefined;
  const node = networkHost(state);
  return !node || isUp(node, now);
};
const routerWorks = (state: CloudState, router: Router, now: number) => router.admin_state_up && routerCarried(state, router.id, now);

/** The router that holds the gateway address of the VM. */
function routerOf(state: CloudState, port: Port): Router | undefined {
  const gateways = state.subnets.filter((s) => port.fixed_ips.some((f) => f.subnet_id === s.id)).map((s) => s.gateway_ip);
  const plug = state.ports.find(
    (p) => p.device_owner === ROUTER_INTERFACE && p.network_id === port.network_id && gateways.some((ip) => ip && hasAddress(p, ip)),
  );
  return state.routers.find((r) => r.id === plug?.device_id);
}

/** Two ports on the same network, or on two networks of the same router. */
const near = (state: CloudState, own: Port, router: Router | undefined, other: Port) =>
  own.network_id === other.network_id ||
  (router !== undefined &&
    state.ports.some((p) => p.device_id === router.id && p.device_owner === ROUTER_INTERFACE && p.network_id === other.network_id));

/** The public address that a VM wears outside: its floating IP, or else the one of the router, when it shares it. */
function sourceOutside(state: CloudState, port: Port, router: Router): string | undefined {
  const floating = state.floating_ips.find((f) => f.port_id === port.id && f.router_id === router.id);
  if (floating) return floating.address;
  if (!router.external_network_id || !router.enable_snat) return undefined;
  return state.ports.find((p) => p.device_id === router.id && p.device_owner === ROUTER_GATEWAY)?.fixed_ips[0]?.ip_address;
}

/** The other end of a packet: its address, and its port when it is a VM of the cloud. */
interface Peer {
  address: string;
  port?: Port;
}

/** The packet is at the door of a VM. */
function arrive(state: CloudState, target: Port, protocol: Protocol, port: number | undefined, from: Peer, now: number): Outcome {
  const server = state.servers.find((s) => s.id === target.device_id);
  if (!server?.online || !isRunning(state, server) || !wired(state, server, now)) return 'lost';
  if (!allows(state, target, 'ingress', protocol, port, from)) return 'lost';
  return received(protocol, port, LISTENING);
}

/** Doors that the labs talk about: `ssh`, two for a website, and one for a database. */
const DOORS: [string, Protocol, number?][] = [['icmp', 'icmp'], ['tcp/22', 'tcp', 22], ['tcp/80', 'tcp', 80], ['tcp/443', 'tcp', 443], ['tcp/3306', 'tcp', 3306]];

/** What the security groups of a port let in from an address, or from another VM. */
export const doors = (state: CloudState, own: Port, from: string | Port): string[] => {
  const peer = typeof from === 'string' ? { address: from } : { address: from.fixed_ips[0]?.ip_address ?? '', port: from };
  return DOORS.filter(([, protocol, port]) => allows(state, own, 'ingress', protocol, port, peer)).map(([name]) => name);
};

/** One rule that agrees is enough. */
function allows(
  state: CloudState,
  own: Port,
  direction: SecurityGroupRule['direction'],
  protocol: Protocol,
  port: number | undefined,
  peer: Peer,
): boolean {
  const rules = state.security_groups.filter((g) => own.security_group_ids.includes(g.id)).flatMap((g) => g.rules);
  return rules.some((rule) => {
    if (rule.direction !== direction || rule.ethertype !== 'IPv4') return false;
    if (rule.protocol && rule.protocol !== protocol) return false;
    if (rule.remote_group_id) {
      const other = peer.port ?? state.ports.find((p) => p.device_owner.startsWith('compute:') && hasAddress(p, peer.address));
      if (!other?.security_group_ids.includes(rule.remote_group_id)) return false;
    }
    if (rule.remote_ip_prefix) {
      const range = parseCidr(rule.remote_ip_prefix);
      const address = toNumber(peer.address);
      if (!range || address < range.first || address > range.last) return false;
    }
    if (protocol === 'icmp' || rule.port_range_min === null) return true;
    return port! >= rule.port_range_min && port! <= (rule.port_range_max ?? rule.port_range_min);
  });
}
