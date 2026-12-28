/** Follows a packet from the learner's computer, outside the cloud, to a VM. It answers yes or no, never how fast. */
import { networkHost } from './dhcp.ts';
import { isRunning, isUp } from './hosts.ts';
import { parseCidr, toNumber } from './ipv4.ts';
import { ROUTER_GATEWAY } from './network.ts';
import type { CloudState, SecurityGroupRule } from './types.ts';

/** Address of the learner's computer on the simulated Internet. */
export const HOME_ADDRESS = '198.51.100.10';

/** `lost`: no answer ever comes. `refused`: the VM answers that nothing listens on this port. */
export type Outcome = 'answer' | 'refused' | 'lost';

/** The only service that runs in the VMs of the labs. */
const LISTENING = [22];

export function reach(
  state: CloudState,
  address: string,
  protocol: 'icmp' | 'tcp',
  port?: number,
  now = Date.now() + state.clock_shift,
): Outcome {
  // The routers live on the network host.
  const node = networkHost(state);
  if (node && !isUp(node, now)) return 'lost';
  const isGateway = state.ports.some(
    (p) => p.device_owner === ROUTER_GATEWAY && p.fixed_ips.some((f) => f.ip_address === address),
  );
  if (isGateway) return protocol === 'icmp' ? 'answer' : 'lost';
  // Private addresses exist only inside the cloud: from outside, the floating IP is the only door.
  const floating = state.floating_ips.find((f) => f.address === address);
  const target = floating && state.ports.find((p) => p.id === floating.port_id);
  if (!target) return 'lost';
  const router = state.routers.find((r) => r.id === floating.router_id);
  if (!router?.admin_state_up) return 'lost';
  const server = state.servers.find((s) => s.id === target.device_id);
  if (!server?.online || !isRunning(state, server)) return 'lost';
  const rules = state.security_groups.filter((g) => target.security_group_ids.includes(g.id)).flatMap((g) => g.rules);
  if (!rules.some((rule) => letsIn(rule, protocol, port))) return 'lost';
  return protocol === 'icmp' || LISTENING.includes(port!) ? 'answer' : 'refused';
}

function letsIn(rule: SecurityGroupRule, protocol: string, port: number | undefined): boolean {
  if (rule.direction !== 'ingress' || rule.ethertype !== 'IPv4') return false;
  // A rule that names a group only lets in the VMs of that group.
  if (rule.remote_group_id) return false;
  if (rule.protocol && rule.protocol !== protocol) return false;
  if (rule.remote_ip_prefix) {
    const range = parseCidr(rule.remote_ip_prefix);
    const from = toNumber(HOME_ADDRESS);
    if (!range || from < range.first || from > range.last) return false;
  }
  if (protocol !== 'tcp' || rule.port_range_min === null) return true;
  return port! >= rule.port_range_min && port! <= (rule.port_range_max ?? rule.port_range_min);
}
