/**
 * The way from a provider network to a cable, on a cloud that Kolla-Ansible keeps: Neutron names a physical network, the
 * Open vSwitch agent maps it to a bridge, and the bridge holds a card. One missing link, and no packet passes.
 *
 * The role `openvswitch` makes the bridges, the role `neutron` writes the mappings.
 */
import type { Cloud } from './cloud.ts';
import { cardsOf, setting, textOf } from './deployed.ts';
import { isUp } from './hosts.ts';
import { stableId } from './ids.ts';
import type { Cable, CloudState, DeployedContainer, Host, Network } from './types.ts';

export const AGENT = 'neutron_openvswitch_agent';
const AGENT_FILE = '/etc/neutron/plugins/ml2/openvswitch_agent.ini';
const ML2_FILE = '/etc/neutron/plugins/ml2/ml2_conf.ini';
/** From the start of the agent to its work, and between two starts of its unit when it cannot. */
const START = 5_000;
export const AGAIN = 11_000;

/** The control host of a cloud in use also carries its networks. With several, they have the same files and the same cards: one that is on. */
export function carrier(state: CloudState): Host | undefined {
  if (!state.deployment?.in_service) return undefined;
  const all = state.hosts.filter((h) => h.role === 'control');
  return all.find((h) => state.cluster && h.power === 'on' && AGENT in state.deployment!.hosts[h.name]!.containers) ?? all[0];
}

const placeOf = (state: CloudState, host: string) => state.deployment!.hosts[host]!;
export const bridgesOf = (state: CloudState, host: string): Record<string, string[]> => placeOf(state, host).bridges ?? {};

/** What a container runs with, in one of its files. */
function running(state: CloudState, host: string, container: string, file: string, section: string, name: string): string {
  const d = state.deployment!;
  return setting(textOf(d, d.hosts[host]?.containers[container]?.loaded[file]) ?? '', section, name) ?? '';
}

const items = (text: string) => text.split(',').map((i) => i.trim()).filter(Boolean);

/** `bridge_mappings` of the running agent: physical network, then bridge. */
export const mappingsOf = (state: CloudState, host: string): [string, string][] =>
  items(running(state, host, AGENT, AGENT_FILE, 'ovs', 'bridge_mappings')).map((m) => m.split(':') as [string, string]);

/** The first bridge that the agent looks for in vain. It stops there. */
export const missingBridge = (state: CloudState, host: string): [string, string] | undefined =>
  mappingsOf(state, host).find(([, bridge]) => !(bridge in bridgesOf(state, host)));

/** What Neutron accepts: the flat networks, and the ranges of VLANs. Read when it starts. */
export function physicalNetworks(state: CloudState): { flat: string[]; vlan: Record<string, [number, number][]> } {
  const host = carrier(state);
  if (!host) return { flat: ['physnet1'], vlan: {} };
  const read = (section: string, name: string) => items(running(state, host.name, 'neutron_server', ML2_FILE, section, name));
  const vlan: Record<string, [number, number][]> = {};
  for (const entry of read('ml2_type_vlan', 'network_vlan_ranges')) {
    const [name = '', first, last] = entry.split(':');
    (vlan[name] ??= []).push(...(first ? [[Number(first), Number(last)] as [number, number]] : []));
  }
  return { flat: read('ml2_type_flat', 'flat_networks'), vlan };
}

/** Every cable that reaches the servers: the one of the outside, on the second card, and those of the lab. */
export function cablesOf(state: CloudState): Cable[] {
  const { outside, deployment, cables = [] } = state;
  const host = carrier(state);
  return [...(outside ? [{ name: 'outside', card: host ? cardsOf(deployment!, host.name)[1] : '', ...outside }] : []), ...cables];
}

/** The cables that a provider network reaches from a host, by its bridge. */
function reached(state: CloudState, host: string, network: Network): string[] {
  const bridge = mappingsOf(state, host).find(([name]) => name === network.physical_network)?.[1];
  const cards = (bridge && bridgesOf(state, host)[bridge]) || [];
  return cablesOf(state).filter((c) => cards.includes(c.card) && c.vlan === network.vlan).map((c) => c.name);
}

/** The agent works: its container runs, for long enough. */
export function switchAgentReady(state: CloudState, host: Host, now: number): boolean {
  const kept = placeOf(state, host.name).containers[AGENT];
  return isUp(host, now) && kept !== undefined && !kept.stopped_at && (kept.started_at === null || kept.started_at + START <= now);
}

/** Its container has just started: it goes on, or stops at once, and its unit starts it again. */
export function switchAgentStarted(state: CloudState, host: Host, now: number): void {
  const kept = state.deployment?.in_service && state.deployment.hosts[host.name]?.containers[AGENT];
  if (!kept) return;
  delete kept.failing_since;
  const missing = missingBridge(state, host.name);
  if (!missing) return;
  (kept.log ??= []).push({ at: now, text: complaint(missing) });
  Object.assign(kept, { failing_since: now, stopped_at: now });
  // On a compute host, this container also has a clock of its own.
  const helper = host.helpers[AGENT];
  if (helper) Object.assign(helper, { started_at: null, stopped_at: now, stops_at: null });
}

/** The cloud that the learner finds: the networks that have a way are plugged, and an agent without its bridge fails since `then`. */
export function switchesAtStart(state: CloudState, then: number): void {
  const place = carrier(state);
  if (!place) return;
  for (const host of state.hosts) if (missingBridge(state, host.name)) switchAgentStarted(state, host, then);
  for (const network of state.networks) if (network.physical_network) network.cables = reached(state, place.name, network);
}

/** `setup_physical_bridges`, in the agent of Neutron 28.0.2. */
const complaint = ([network, bridge]: [string, string]) => `Bridge ${bridge} for physical network ${network} does not exist. Agent terminated!`;

/** The attempts of an agent that cannot start: it writes the same line each time. */
export function agentErrors(kept: DeployedContainer, now: number): { at: number; text: string }[] {
  const past = (kept.log ?? []).slice(0, kept.failing_since === undefined ? undefined : -1);
  if (kept.failing_since === undefined) return past;
  const { text } = kept.log!.at(-1)!;
  const tries = Math.floor((now - kept.failing_since) / AGAIN);
  // The last ones are enough.
  const shown = Array.from({ length: Math.min(tries, 4) + 1 }, (_, i) => tries - Math.min(tries, 4) + i);
  return [...past, ...shown.map((n) => ({ at: kept.failing_since! + n * AGAIN, text }))];
}

/** The agent of the network host plugs the provider networks. While it is stopped, what it did stays. */
export function settleSwitches(cloud: Pick<Cloud, 'state' | 'now'>): void {
  const { state } = cloud;
  const now = cloud.now();
  const host = carrier(state);
  if (!host) return;
  for (const { name, helpers } of state.hosts) {
    const kept = placeOf(state, name).containers[AGENT];
    if (kept?.failing_since === undefined || missingBridge(state, name)) continue;
    // The bridge is there now: the next attempt of the unit goes on.
    delete kept.failing_since;
    delete kept.stopped_at;
    kept.started_at = now;
    if (helpers[AGENT]) Object.assign(helpers[AGENT], { started_at: now, restarted: true });
  }
  if (!switchAgentReady(state, host, now)) return;
  for (const network of state.networks) if (network.physical_network) network.cables = reached(state, host.name, network);
}

/** The agent of a host has this physical network in its mappings: Neutron accepts to plug a VM there (`check_segment_for_agent`). */
export const carries = (state: CloudState, host: string, network: Network): boolean =>
  !network.physical_network || !state.deployment?.in_service || mappingsOf(state, host).some(([name]) => name === network.physical_network);

/** The cables that a VM on this network reaches from its own host, without a router. */
export const cablesOfVm = (state: CloudState, host: string | null, network: Network): string[] =>
  network.physical_network && host && state.deployment?.in_service ? reached(state, host, network) : [];

/** Neutron has refused a port: only the log of its server says where, and for which network. */
export function noteRefusal(state: CloudState, port: string, host: string, network: Network, at: number): void {
  const place = carrier(state);
  const kept = place && placeOf(state, place.name).containers.neutron_server;
  if (!kept) return;
  const segment = `{'id': '${stableId(`segment ${network.id}`)}', 'network_type': '${!network.physical_network ? 'vxlan' : network.vlan ? 'vlan' : 'flat'}', 'physical_network': ${network.physical_network ? `'${network.physical_network}'` : 'None'}, 'segmentation_id': ${network.vlan ?? 'None'}, 'network_id': '${network.id}'}`;
  (kept.log ??= []).push({ at, text: `Failed to bind port ${port} on host ${host} for vnic_type normal using segments [${segment}]` });
}

/** The cables where the packets of a network arrive, by the network host. */
export const cablesOfNetwork = (state: CloudState, network: Network): string[] =>
  carrier(state) ? (network.cables ?? []) : network.physical_network ? ['outside'] : [];

// ---------------------------------------------------------------- the modules of Ansible

/** `openvswitch_bridge`: true when it makes one. */
export function makeBridge(state: CloudState, host: string, name: string, dry: boolean): boolean {
  const place = placeOf(state, host);
  if (place.bridges?.[name]) return false;
  if (!dry) (place.bridges ??= {})[name] = [];
  return true;
}

/** `openvswitch_port`, which calls `ovs-vsctl add-port`. A card is in one bridge only. */
export function plugCard(state: CloudState, host: string, bridge: string, card: string, dry: boolean): { changed: boolean } | { error: string } {
  const bridges = bridgesOf(state, host);
  if (bridges[bridge]?.includes(card)) return { changed: false };
  if (dry) return { changed: true };
  const other = Object.keys(bridges).find((b) => bridges[b]!.includes(card));
  if (other) return { error: `ovs-vsctl: cannot create a port named ${card} because a port named ${card} already exists on bridge ${other}` };
  if (!bridges[bridge]) return { error: `ovs-vsctl: no bridge named ${bridge}` };
  bridges[bridge]!.push(card);
  return { changed: true };
}

/** `ovs-vsctl del-port`, by hand. */
export function unplugCard(state: CloudState, host: string, card: string): void {
  for (const cards of Object.values(bridgesOf(state, host))) if (cards.includes(card)) cards.splice(cards.indexOf(card), 1);
}
