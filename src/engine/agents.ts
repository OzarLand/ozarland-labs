/**
 * The agents of Neutron, which only the administrator sees. The DHCP agent, the metadata agent and
 * the Open vSwitch agent of a compute host can fail alone.
 */
import { networkHost, servesNewPorts, dhcpNetworks } from './dhcp.ts';
import { AGENT_DOWN_AFTER, METADATA_AGENT, helperReady, lastReport, ovsReport } from './hosts.ts';
import { ApiError, json } from './http.ts';
import type { ApiRequest, ApiResponse } from './http.ts';
import { AGENT } from './switches.ts';
import { stableId } from './ids.ts';
import { filterItems } from './lists.ts';
import type { Context } from './network.ts';
import type { CloudState, Host, Network } from './types.ts';

const OVS = ['Open vSwitch agent', 'neutron-openvswitch-agent', 'N/A', null] as const;
const DHCP = ['DHCP agent', 'neutron-dhcp-agent', 'dhcp_agent', 'nova'] as const;
const L3 = ['L3 agent', 'neutron-l3-agent', 'l3_agent', 'nova'] as const;
const METADATA = ['Metadata agent', 'neutron-metadata-agent', 'N/A', null] as const;
type Kind = typeof OVS | typeof DHCP | typeof L3 | typeof METADATA;

const text = (ms: number) => new Date(ms).toISOString().slice(0, 19).replace('T', ' ');

const stoppedAt = (state: CloudState, host: Host) => state.deployment?.hosts[host.name]?.containers[AGENT]?.stopped_at;

/** `stopped`: since when its container does not run. */
function view(host: Host, kind: Kind, now: number, stopped?: number) {
  const [agent_type, binary, topic, availability_zone] = kind;
  // The other agents go silent only when the host does.
  const off = host.off_since !== null && (host.power !== 'on' || host.booted_at > now);
  const silent = kind === METADATA && !helperReady(host, METADATA_AGENT, now) ? host.helpers[METADATA_AGENT]!.stopped_at : null;
  // On a network host, the lab can stop the DHCP agent: it is its main one. On a control host, this one is nova-scheduler.
  const heard = kind === DHCP && host.role === 'network' ? lastReport(host, now) : off ? host.off_since! : kind === OVS ? Math.min(stopped ?? now, ovsReport(host, now)) : (silent ?? now);
  return {
    id: stableId(`${agent_type} ${host.name}`),
    agent_type,
    binary,
    topic,
    host: host.name,
    availability_zone,
    admin_state_up: true,
    alive: now - heard <= AGENT_DOWN_AFTER,
    heartbeat_timestamp: text(heard),
    description: null,
  };
}

/** The Open vSwitch agent of a host has reported lately. */
export const agentAlive = (state: CloudState, host: Host, now: number): boolean => view(host, OVS, now, stoppedAt(state, host)).alive;

/** Between two reports of an agent (`report_interval`). */
const REPORT = 30_000;

/** The agents that Neutron has in its lists for a host. A report brings back the one that was deleted. */
export function kindsOf(host: Host, now: number): Kind[] {
  if (host.role === 'network' || host.role === 'control') return [OVS, DHCP, L3, METADATA];
  const known = host.role === 'compute' && (host.agent_deleted_at === undefined || ovsReport(host, now) > host.agent_deleted_at + REPORT);
  return known ? [OVS] : [];
}

export function agents({ cloud, state, caller }: Context, req: ApiRequest, id: string | undefined): ApiResponse {
  // Neutron hides what the caller may not see, instead of refusing.
  const all = caller.admin
    ? state.hosts.flatMap((h) => kindsOf(h, cloud.now()).map((k) => view(h, k, cloud.now(), k === OVS ? stoppedAt(state, h) : undefined)))
    : [];
  if (!id) return json(200, { agents: filterItems(all, req.query) });
  const found = all.find((a) => a.id === id);
  if (!found) throw new ApiError(404, 'AgentNotFound', `Agent ${id} could not be found.`);
  if (req.method === 'DELETE') {
    const host = state.hosts.find((h) => h.name === found.host)!;
    if (host.role !== 'compute') throw new ApiError(501, 'NotImplemented', 'This simulated cloud only deletes the agent of a compute host.');
    host.agent_deleted_at = cloud.now();
    return json(204, null);
  }
  return json(200, { agent: found });
}

function hosting({ cloud, state, caller }: Context, kind: Kind, rule: string, hosted: boolean): ApiResponse {
  if (!caller.admin) throw new ApiError(403, 'PolicyNotAuthorized', `rule:${rule} is disallowed by policy`);
  const node = networkHost(state);
  if (!node) throw new ApiError(501, 'NotImplemented', 'This simulated cloud does not say which host carries its networks.');
  return json(200, { agents: hosted ? [view(node, kind, cloud.now())] : [] });
}

/** The agents that serve a network. It stays with its agent when the agent stops. */
export const dhcpAgents = (c: Context, network: Network) =>
  hosting(c, DHCP, 'get_dhcp-agents', dhcpNetworks(c.state).includes(network.id) || servesNewPorts(c.state, network.id, c.cloud.now()));

export const l3Agents = (c: Context) => hosting(c, L3, 'get_l3-agents', true);
