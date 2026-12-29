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
import { controls } from './cluster.ts';
import type { CloudState, Host, Network, Router } from './types.ts';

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
  const last = Math.min(heard, host.silent_since ?? now);
  return {
    id: stableId(`${agent_type} ${host.name}`),
    agent_type,
    binary,
    topic,
    host: host.name,
    availability_zone,
    admin_state_up: true,
    alive: now - last <= AGENT_DOWN_AFTER,
    heartbeat_timestamp: text(last),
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

/** Neutron answers with the word `null`. */
const NOTHING: ApiResponse = { ...json(201, {}), body: 'null' };

/** `/agents/{id}/l3-routers` and `/agents/{id}/dhcp-networks`: what an agent carries, given and taken away by hand. */
export function carried({ cloud, state, caller }: Context, req: ApiRequest, id: string, sub: string, item: string | undefined): ApiResponse {
  const routers = sub === 'l3-routers';
  const { cluster: c } = state;
  if (!c) throw new ApiError(501, 'NotImplemented', 'This simulated cloud has one host for its routers and its DHCP service: nothing can move.');
  if (!caller.admin) throw new ApiError(403, 'PolicyNotAuthorized', `rule:${req.method === 'GET' ? 'get' : req.method === 'POST' ? 'create' : 'delete'}_${routers ? 'l3-router' : 'dhcp-network'}${req.method === 'GET' ? 's' : ''} is disallowed by policy`);
  const now = cloud.now();
  const kind = routers ? L3 : DHCP;
  const host = state.hosts.find((h) => kindsOf(h, now).some((k) => view(h, k, now).id === id));
  if (!host) throw new ApiError(404, 'AgentNotFound', `Agent ${id} could not be found.`);
  const right = view(host, kind, now).id === id;
  if (req.method === 'GET') {
    const here = right ? (routers ? state.routers.filter((r) => c.routers[r.id]?.host === host.name) : state.networks.filter((n) => c.dhcp[n.id]?.hosts.includes(host.name))) : [];
    return json(200, { [routers ? 'routers' : 'networks']: here.map((r) => ({ id: r.id, name: r.name, admin_state_up: true, status: 'ACTIVE', project_id: r.project_id, ...('external_network_id' in r ? { external_gateway_info: { network_id: r.external_network_id }, ha: false, distributed: false } : { subnets: state.subnets.filter((s) => s.network_id === r.id).map((s) => s.id) }) })) });
  }
  const wanted = item ?? req.body?.[routers ? 'router_id' : 'network_id'];
  const known: { id: string }[] = routers ? state.routers : state.networks;
  if (!known.some((r) => r.id === wanted)) throw routers ? new ApiError(404, 'RouterNotFound', `Router ${wanted} could not be found.`) : new ApiError(404, 'NetworkNotFound', `Network ${wanted} could not be found.`);
  if (req.method === 'POST' && !right) throw routers ? new ApiError(404, 'InvalidL3Agent', `Agent ${id} is not a L3 Agent or has been disabled`) : new ApiError(404, 'InvalidDHCPAgent', `Agent ${id} is not a valid DHCP Agent or has been disabled.`);
  if (routers) {
    const holder = c.routers[wanted]?.host;
    if (req.method === 'POST') {
      if (holder && holder !== host.name) throw new ApiError(409, 'RouterHostedByL3Agent', `The router ${wanted} has been already hosted by the L3 Agent ${view(state.hosts.find((h) => h.name === holder)!, L3, now).id}.`);
      if (!holder) c.routers[wanted] = { host: host.name, since: now };
      return NOTHING;
    }
    // Neutron says nothing when the router was not there.
    if (right && holder === host.name) c.routers[wanted] = { host: null, since: now };
    return json(204, null);
  }
  const place = (c.dhcp[wanted] ??= { hosts: [], since: now });
  if (req.method === 'POST') {
    if (place.hosts.includes(host.name)) throw new ApiError(409, 'NetworkHostedByDHCPAgent', `The network ${wanted} has been already hosted by the DHCP Agent ${id}.`);
    if (!place.hosts.length) place.since = now;
    place.hosts.push(host.name);
    return NOTHING;
  }
  if (!right || !place.hosts.includes(host.name)) throw new ApiError(409, 'NetworkNotHostedByDhcpAgent', `The network ${wanted} is not hosted by the DHCP Agent ${id}.`);
  place.hosts = place.hosts.filter((n) => n !== host.name);
  return json(204, null);
}

/** `hosts`: with several control hosts, those that carry this network or this router. */
function hosting({ cloud, state, caller }: Context, kind: Kind, rule: string, hosted: boolean, hosts: (string | null)[] = []): ApiResponse {
  if (!caller.admin) throw new ApiError(403, 'PolicyNotAuthorized', `rule:${rule} is disallowed by policy`);
  if (state.cluster) return json(200, { agents: controls(state).filter((h) => hosted && hosts.includes(h.name)).map((h) => view(h, kind, cloud.now())) });
  const node = networkHost(state);
  if (!node) throw new ApiError(501, 'NotImplemented', 'This simulated cloud does not say which host carries its networks.');
  return json(200, { agents: hosted ? [view(node, kind, cloud.now())] : [] });
}

/** The agents that serve a network. It stays with its agent when the agent stops. */
export const dhcpAgents = (c: Context, network: Network) =>
  hosting(c, DHCP, 'get_dhcp-agents', dhcpNetworks(c.state).includes(network.id) || servesNewPorts(c.state, network.id, c.cloud.now()), c.state.cluster?.dhcp[network.id]?.hosts);

export const l3Agents = (c: Context, router: Router) => hosting(c, L3, 'get_l3-agents', true, [c.state.cluster?.routers[router.id]?.host ?? null]);
