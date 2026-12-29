/**
 * How big a packet can be. Neutron computes it once, when a network is made, from what its files say of the road between
 * the servers. The road may carry less: then the big packets are lost, and nobody says it.
 */
import { isDeployed, setting, textOf } from './deployed.ts';
import { hasAddress, isRouterAddress, leavesByCable, routerGateway } from './path.ts';
import { carrier } from './switches.ts';
import type { CloudState, Network, Port, Server } from './types.ts';

const CARD = 1500;
/** `IP_HEADER_LENGTH` and `VXLAN_ENCAP_OVERHEAD`, in neutron-lib. */
export const TUNNEL = 20 + 30;

/** `too_big`: a machine of the way knows its limit, and says it. `lost`: nobody does. `unknown`: not simulated. */
export type Passage = 'passes' | 'lost' | 'unknown' | { limit: number; said_by?: string };

/** The biggest packet between two servers. */
export const road = (state: CloudState): number => state.road_mtu ?? CARD;

/** The biggest value that Neutron gives to a network: `get_mtu` of its type, with the files that its server runs with. */
export function networkMtu(state: CloudState, network: Pick<Network, 'physical_network'>): number {
  const host = carrier(state);
  const loaded = host && state.deployment!.hosts[host.name]!.containers.neutron_server?.loaded;
  const read = (file: string, section: string, name: string) => Number(setting(textOf(state.deployment!, loaded?.[file]) ?? '', section, name)) || 0;
  const card = (loaded && read('/etc/neutron/neutron.conf', 'DEFAULT', 'global_physnet_mtu')) || CARD;
  if (network.physical_network) return card;
  // The first labs have a cloud with OVN, which takes 58 bytes.
  if (!isDeployed(state)) return 1442;
  const path = (loaded && read('/etc/neutron/plugins/ml2/ml2_conf.ini', 'ml2', 'path_mtu')) || card;
  return Math.min(card, path) - TUNNEL;
}

/** What a VM believes: it learnt it with its address, at its last start. */
export const believes = (state: CloudState, server: Server): number =>
  server.mtu ?? state.networks.find((n) => n.id === state.ports.find((p) => p.device_id === server.id)?.network_id)?.mtu ?? CARD;

/** A packet that must not be cut, on a way that is open for the small ones. `from` is a VM, or nothing: the computer of the learner. */
export function passage(state: CloudState, from: Server | undefined, address: string, size: number): Passage {
  const target = state.ports.find((p) => hasAddress(p, address)) ?? state.ports.find((p) => p.id === state.floating_ips.find((f) => f.address === address)?.port_id);
  const vm = state.servers.find((s) => s.id === target?.device_id);
  if (!from) {
    if (size > CARD) return { limit: CARD };
    if (!target || !vm) return target ? 'passes' : 'unknown';
    if (leavesByCable(state, target)) return 'passes';
    const { mtu } = networkOf(state, target);
    // The router knows the limit of the network behind it.
    if (size > mtu) return { limit: mtu, said_by: routerGateway(state, target) };
    return crosses(state, vm.host, routerHost(state), size, believes(state, vm));
  }
  const own = state.ports.find((p) => p.device_id === from.id)!;
  const limit = believes(state, from);
  if (size > limit) return { limit };
  if (vm?.id === from.id || leavesByCable(state, own)) return 'passes';
  if (vm && target!.network_id !== own.network_id) return 'unknown';
  if (vm) return crosses(state, from.host, vm.host, size, believes(state, vm));
  // The router, the DHCP service, or the world: the network host first.
  if (target && !isRouterAddress(target) && target.network_id !== own.network_id) return 'unknown';
  return crosses(state, from.host, routerHost(state), size, CARD);
}

const networkOf = (state: CloudState, port: Port) => state.networks.find((n) => n.id === port.network_id)!;
/** With several control hosts, all of them are as far from the VMs. */
const routerHost = (state: CloudState) => carrier(state)?.name ?? null;

/** Between two servers, a packet goes in a tunnel, which needs its own part. */
function crosses(state: CloudState, from: string | null, to: string | null, size: number, listener: number): Passage {
  if (from !== to && size + TUNNEL > road(state)) return 'lost';
  return size > listener ? 'unknown' : 'passes';
}

/** A long answer: TCP fills its packets, as big as both ends accept. */
export function longAnswers(state: CloudState, from: Server | undefined, address: string): boolean {
  if (state.road_mtu === undefined) return true;
  const target = state.ports.find((p) => p.id === state.floating_ips.find((f) => f.address === address)?.port_id) ?? state.ports.find((p) => hasAddress(p, address));
  const vm = state.servers.find((s) => s.id === target?.device_id);
  const sides = [from, vm].filter((s): s is Server => s !== undefined).map((s) => believes(state, s));
  // The router tells the outside to cut. A VM on the same network has nobody to tell it.
  const through = [from, vm].filter((s) => s !== undefined).map((s) => networkOf(state, state.ports.find((p) => p.device_id === s.id)!).mtu);
  const size = Math.min(CARD, ...sides, ...(from && vm ? [] : through));
  return passage(state, from, address, size) !== 'lost';
}
