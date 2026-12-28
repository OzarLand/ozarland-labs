/**
 * The agents of Neutron, which only the administrator sees. The DHCP agent and the metadata agent can fail alone. The
 * Open vSwitch agent reports nothing while there is no switch to look after.
 */
import { networkHost, servesNewPorts, dhcpNetworks } from './dhcp.ts';
import { METADATA_AGENT, OVS_SWITCH, helperReady, helperRuns, lastReport } from './hosts.ts';
import { ApiError, json } from './http.ts';
import type { ApiRequest, ApiResponse } from './http.ts';
import { stableId } from './ids.ts';
import { filterItems } from './lists.ts';
import type { Context } from './network.ts';
import type { Host, Network } from './types.ts';

/** `agent_down_time`, in Neutron. */
const DOWN_AFTER = 75_000;

const OVS = ['Open vSwitch agent', 'neutron-openvswitch-agent', 'N/A', null] as const;
const DHCP = ['DHCP agent', 'neutron-dhcp-agent', 'dhcp_agent', 'nova'] as const;
const L3 = ['L3 agent', 'neutron-l3-agent', 'l3_agent', 'nova'] as const;
const METADATA = ['Metadata agent', 'neutron-metadata-agent', 'N/A', null] as const;
type Kind = typeof OVS | typeof DHCP | typeof L3 | typeof METADATA;

const text = (ms: number) => new Date(ms).toISOString().slice(0, 19).replace('T', ' ');

function view(host: Host, kind: Kind, now: number) {
  const [agent_type, binary, topic, availability_zone] = kind;
  // The other agents go silent only when the host does.
  const off = host.off_since !== null && (host.power !== 'on' || host.booted_at > now);
  const carrier = kind === OVS ? host.helpers[OVS_SWITCH] : undefined;
  const silent =
    kind === METADATA && !helperReady(host, METADATA_AGENT, now)
      ? host.helpers[METADATA_AGENT]!.stopped_at
      : carrier && !helperRuns(carrier, now)
        ? carrier.stopped_at
        : null;
  const heard = kind === DHCP ? lastReport(host, now) : off ? host.off_since! : (silent ?? now);
  return {
    id: stableId(`${agent_type} ${host.name}`),
    agent_type,
    binary,
    topic,
    host: host.name,
    availability_zone,
    admin_state_up: true,
    alive: now - heard <= DOWN_AFTER,
    heartbeat_timestamp: text(heard),
    description: null,
  };
}

export function agents({ cloud, state, caller }: Context, req: ApiRequest, id: string | undefined): ApiResponse {
  // Neutron hides what the caller may not see, instead of refusing.
  const all = caller.admin
    ? state.hosts.flatMap((h) => (h.role === 'network' ? [OVS, DHCP, L3, METADATA] : h.role === 'compute' ? [OVS] : []).map((k) => view(h, k, cloud.now())))
    : [];
  if (!id) return json(200, { agents: filterItems(all, req.query) });
  const found = all.find((a) => a.id === id);
  if (!found) throw new ApiError(404, 'AgentNotFound', `Agent ${id} could not be found.`);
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
