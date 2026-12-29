/**
 * Several control hosts: who has the shared address, whether the database and the queues still have a majority, and which
 * host carries each router. Only in a cloud in use, with more than one control host.
 *
 * The rules are those of keepalived (`nopreempt`, the priorities of Kolla-Ansible 22.2.0), of Galera (`gcomm/src/pc_proto.cpp`),
 * of the quorum queues of RabbitMQ 4.2, and of the schedulers of Neutron 28.0.2. How long a step takes is invented.
 */
import type { Cloud } from './cloud.ts';
import { AGENT_DOWN_AFTER, hostAddress, isUp, lastReport } from './hosts.ts';
import { readyLine } from './database.ts';
import type { CloudState, Cluster, DeployedContainer, Host } from './types.ts';

const SECOND = 1000;
/** A server of the database that comes back receives what it missed, or everything when its disk is new. */
const CATCH_UP = 10 * SECOND;
const COPY_ALL = 40 * SECOND;
/** An agent of Neutron makes the router, or the DHCP service, that it has just received. */
const TAKES_OVER = 3 * SECOND;
/** Neutron takes the networks of a DHCP agent away after twice `agent_down_time`. It leaves the routers (`allow_automatic_l3agent_failover`). */
const dhcpFailover = () => 2 * AGENT_DOWN_AFTER;
/** From one attempt of a server of the database that finds no cluster to the next: `pc.wait_prim_timeout`, then the wait of its unit. */
const ATTEMPT = 41 * SECOND;
/** One change per second in the database, for the numbers of `wsrep-recover`. Invented. */
const FIRST_CHANGE = 48213;

export const controls = (state: CloudState): Host[] => state.hosts.filter((h) => h.role === 'control');
const hostOf = (state: CloudState, name: string) => state.hosts.find((h) => h.name === name)!;
const containerOf = (state: CloudState, name: string, container: string): DeployedContainer | undefined => state.deployment!.hosts[name]?.containers[container];

/** A container of a control host runs, and its host too. */
export function works(state: CloudState, name: string, container: string, now: number): boolean {
  const kept = containerOf(state, name, container);
  return kept !== undefined && kept.stopped_at === undefined && isUp(hostOf(state, name), now);
}

/** The process of the database is there, even if it looks for the others in vain. */
const present = (state: CloudState, name: string, now: number) =>
  works(state, name, 'mariadb', now) || (containerOf(state, name, 'mariadb')?.waiting === true && isUp(hostOf(state, name), now));

const changesAt = (c: Cluster, now: number) => FIRST_CHANGE + Math.max(0, Math.floor((now - c.since) / SECOND));

// ---------------------------------------------------------------- the database

/** Hosts leave the cluster of the database. A process that ends well says goodbye, a power cut does not. */
export function leave(c: Cluster, names: string[], crashed: boolean, now: number): void {
  const { database: d } = c;
  const gone = d.view.filter((n) => names.includes(n));
  for (const name of gone) {
    if (d.primary) d.position[name] = changesAt(c, now);
    delete d.synced_at[name];
  }
  d.running = d.running.filter((n) => !names.includes(n));
  // Whoever ends well forgets who the others were (`gvwstate.dat`).
  if (!crashed) d.remembers = d.remembers.filter((n) => !names.includes(n));
  if (!d.primary || !gone.length) return;
  const left = d.view.filter((n) => !gone.includes(n));
  if (left.length && (!crashed || left.length * 2 > d.view.length)) {
    d.view = left;
    d.remembers = [...left];
    return;
  }
  d.primary = false;
  if (!left.length && !crashed) d.view = [];
}

function settleDatabase(state: CloudState, c: Cluster, now: number): void {
  const { database: d } = c;
  const names = controls(state).map((h) => h.name);
  const gone = [...new Set([...d.view, ...d.running])].filter((n) => !present(state, n, now) && (d.running.includes(n) || d.primary));
  const crashed = gone.filter((n) => hostOf(state, n).crashed);
  leave(c, gone.filter((n) => !crashed.includes(n)), false, now);
  if (crashed.length) leave(c, crashed, true, now);
  const here = names.filter((n) => present(state, n, now));
  // All those of the last cluster are there again, and remember each other.
  if (!d.primary && d.view.length && d.view.every((n) => here.includes(n) && d.remembers.includes(n))) {
    d.primary = true;
    for (const name of d.view) d.synced_at[name] = now;
  }
  for (const name of here) {
    const kept = containerOf(state, name, 'mariadb')!;
    if (d.primary) {
      if (kept.waiting) {
        for (const field of ['waiting', 'failing_since', 'stopped_at'] as const) delete kept[field];
        kept.started_at = now;
        (kept.log ??= []).push(readyLine(now));
      }
      if (!d.view.includes(name)) {
        d.view.push(name);
        const from = Math.min(now, Math.max(hostOf(state, name).booted_at, kept.started_at ?? 0));
        d.synced_at[name] = from + (d.position[name] === undefined ? COPY_ALL : CATCH_UP);
        d.position[name] = changesAt(c, now);
        d.remembers = [...d.view];
      }
      if (!d.running.includes(name)) d.running.push(name);
    } else if (!d.running.includes(name) && !kept.waiting) {
      const since = Math.max(hostOf(state, name).booted_at, kept.started_at ?? 0);
      // It never gets as far as this line.
      if (kept.log?.at(-1)?.text === readyLine(kept.log?.at(-1)?.at ?? 0).text) kept.log.pop();
      Object.assign(kept, { waiting: true, failing_since: since, stopped_at: since });
    }
  }
}

/** Its container has just started again. With `bootstrap`, it makes a new cluster, alone. */
export function databaseRestarted(state: CloudState, name: string, bootstrap: boolean, now: number): void {
  const c = state.cluster;
  if (!c) return;
  const kept = containerOf(state, name, 'mariadb')!;
  delete kept.waiting;
  leave(c, [name], false, now);
  if (bootstrap) {
    const { database: d } = c;
    Object.assign(d, { primary: true, view: [name], running: [name], remembers: [name], synced_at: { [name]: now } });
    d.position[name] ??= FIRST_CHANGE;
  }
  settleDatabase(state, c, now);
}

/** What a server of the database says of itself. */
export function databaseStatus(state: CloudState, name: string, now: number): { size: number; primary: boolean; comment: string } {
  const { database: d } = state.cluster!;
  const member = d.primary && d.view.includes(name);
  if (!member) return { size: 1, primary: false, comment: 'Initialized' };
  return { size: d.view.length, primary: true, comment: (d.synced_at[name] ?? 0) <= now ? 'Synced' : 'Joined' };
}

/** How far the data of a server go, as `mariadbd --wsrep-recover` says it. */
export const positionOf = ({ cluster: c }: CloudState, name: string): number => c?.database.position[name] ?? FIRST_CHANGE;
export const lastChange = (state: CloudState, name: string, now: number): number =>
  state.cluster!.database.primary ? changesAt(state.cluster!, now) : positionOf(state, name);

/** The last attempts of a server that finds no cluster: what Galera 4 writes. */
export function attempts(kept: DeployedContainer, now: number): { at: number; lines: string[] }[] {
  const since = kept.failing_since! + 30 * SECOND;
  if (since > now) return [];
  const count = Math.floor((now - since) / ATTEMPT);
  return Array.from({ length: Math.min(count, 1) + 1 }, (_, i) => count - Math.min(count, 1) + i).map((n) => ({
    at: since + n * ATTEMPT,
    lines: ['[ERROR] WSREP: failed to open gcomm backend connection: 110: failed to reach primary view: 110 (Connection timed out)', '[ERROR] Aborting'],
  }));
}

// ---------------------------------------------------------------- the queues

export const nodeName = (host: string) => `rabbit@${host}`;
export const runningNodes = (state: CloudState, now: number): string[] => state.cluster!.queues.members.filter((n) => works(state, n, 'rabbitmq', now));
const copiesUp = (state: CloudState, now: number) => state.cluster!.queues.copies.filter((n) => !state.cluster!.queues.empty.includes(n) && works(state, n, 'rabbitmq', now));

function settleQueues(state: CloudState, c: Cluster, now: number): void {
  const { queues: q } = c;
  for (const { name } of controls(state)) if (!q.members.includes(name) && works(state, name, 'rabbitmq', now)) q.members.push(name);
  // More than half of the copies, and more than half of the nodes, which keep the list of the queues together.
  c.messages = copiesUp(state, now).length * 2 > q.copies.length && runningNodes(state, now).length * 2 > q.members.length;
}

export type QueueAction = 'queues-forget' | 'queues-grow' | 'queues-shrink';

/** `rabbitmqctl forget_cluster_node`, `rabbitmq-queues grow` and `shrink`. */
export function changeQueues(state: CloudState, action: QueueAction, name: string): void {
  const { queues: q } = state.cluster!;
  if (action === 'queues-grow') {
    if (!q.copies.includes(name)) q.copies.push(name);
    return;
  }
  if (action === 'queues-forget') q.members = q.members.filter((n) => n !== name);
  q.copies = q.copies.filter((n) => n !== name);
  q.empty = q.empty.filter((n) => n !== name);
}

/** If this node stops, the queues stop: what `check_if_node_is_quorum_critical` looks at. */
export const isCritical = (state: CloudState, now: number): boolean => copiesUp(state, now).length <= Math.floor(state.cluster!.queues.copies.length / 2) + 1;

/** The disk of a control host is new: nothing of the cluster is on it any more. */
export function forgetDisk(state: CloudState, name: string): void {
  const c = state.cluster;
  if (!c) return;
  delete c.database.position[name];
  c.database.remembers = c.database.remembers.filter((n) => n !== name);
  if (c.queues.copies.includes(name) && !c.queues.empty.includes(name)) c.queues.empty.push(name);
}

// ---------------------------------------------------------------- the address

const DOORS = ['keepalived', 'haproxy', 'proxysql'];

function settleAddress(state: CloudState, c: Cluster, now: number): void {
  const able = controls(state).map((h) => h.name).filter((n) => DOORS.every((d) => works(state, n, d, now)));
  // `nopreempt`: whoever has it keeps it. The highest priority is the one of the last host of the group.
  if (!c.address || !able.includes(c.address)) c.address = able.at(-1) ?? null;
}

// ---------------------------------------------------------------- the routers and the DHCP service

/** The host that carries a router, when it can. */
export function routerHost(state: CloudState, id: string, now: number): Host | undefined {
  const place = state.cluster?.routers[id];
  const host = place?.host ? hostOf(state, place.host) : undefined;
  return host && isUp(host, now) && place!.since + TAKES_OVER <= now ? host : undefined;
}

const silentSince = (state: CloudState, host: Host, now: number) => Math.min(host.silent_since ?? now, isUp(host, now) ? now : (host.off_since ?? now));

function settleNetworks(state: CloudState, c: Cluster, now: number): void {
  const live = controls(state).filter((h) => now - silentSince(state, h, now) <= AGENT_DOWN_AFTER);
  const [first] = live;
  if (!first || !c.messages || !c.database.primary) return;
  for (const { id } of state.routers) c.routers[id] ??= { host: first.name, since: now };
  for (const { id } of state.networks) {
    const hosts = (c.dhcp[id] ??= { hosts: [first.name], since: now });
    const dead = hosts.hosts.filter((n) => now - silentSince(state, hostOf(state, n), now) > dhcpFailover());
    if (dead.length && dead.length === hosts.hosts.length) Object.assign(hosts, { hosts: [first.name], since: now });
  }
}

/** The hosts that serve the addresses of a network. */
export const dhcpHosts = (state: CloudState, network_id: string, now: number): Host[] => {
  const place = state.cluster!.dhcp[network_id];
  return place && place.since + TAKES_OVER <= now ? place.hosts.map((n) => hostOf(state, n)) : [];
};

// ---------------------------------------------------------------- all of it

/** With no database or no queue, the agents talk to nobody. */
function settleReports(state: CloudState, c: Cluster, now: number): void {
  const heard = c.messages && c.database.primary;
  for (const host of state.hosts) {
    if (heard) delete host.silent_since;
    else if (host.silent_since === undefined) {
      host.agent.last_report = lastReport(host, now);
      host.silent_since = now;
    }
  }
}

function writeTroubles(state: CloudState, c: Cluster, now: number): void {
  const add = (what: Cluster['troubles'][number], is: boolean) => is && !c.troubles.includes(what) && c.troubles.push(what);
  add('api', !c.address || !c.database.primary);
  add('messages', !c.messages);
  add('router', Object.values(c.routers).some(({ host }) => host && !isUp(hostOf(state, host), now)));
}

export function settleCluster(cloud: Pick<Cloud, 'state' | 'now'>): void {
  const { state } = cloud;
  const c = state.cluster;
  if (!c) return;
  const now = cloud.now();
  settleDatabase(state, c, now);
  settleQueues(state, c, now);
  settleAddress(state, c, now);
  settleReports(state, c, now);
  settleNetworks(state, c, now);
  writeTroubles(state, c, now);
}

/** The cluster that the learner finds. What happened to its hosts happened `then`, one after the other when they were turned off. */
export function clusterAtStart(state: CloudState, now: number): void {
  const names = controls(state).map((h) => h.name);
  if (!state.deployment?.in_service || names.length < 2) return;
  const first = { host: names[0]!, since: 0 };
  state.cluster = {
    since: now - 86_400_000,
    address: names.at(-1)!,
    messages: true,
    database: { primary: true, view: [...names], running: [...names], remembers: [...names], synced_at: Object.fromEntries(names.map((n) => [n, 0])), position: Object.fromEntries(names.map((n) => [n, FIRST_CHANGE])) },
    queues: { members: [...names], copies: [...names], empty: [] },
    routers: Object.fromEntries(state.routers.map((r) => [r.id, { ...first }])),
    dhcp: Object.fromEntries(state.networks.map((n) => [n.id, { hosts: [first.host], since: 0 }])),
    troubles: [],
  };
  const fallen = controls(state).filter((h) => h.off_since !== null).sort((a, b) => a.off_since! - b.off_since!);
  for (const host of fallen) leave(state.cluster, [host.name], host.crashed ?? false, host.off_since!);
  settleCluster({ state, now: () => now });
}

/** The addresses of the servers of the database, as `wsrep_incoming_addresses` gives them. */
export const incoming = (state: CloudState): string => state.cluster!.database.view.map((n) => `${hostAddress(state, hostOf(state, n))}:3306`).join(',');

/** What the objectives look at. */
export interface ClusterView {
  name: string;
  /** Who has the shared address. */
  address: string;
  /** How many servers of the database are `Synced`. 0 when they do not answer. */
  database: number;
  /** How many hosts hold a copy of the queues, and answer. */
  queues: number;
  messages: boolean;
  /** What the cloud has lost at least once: `api`, `messages`, `router`. */
  lost: string[];
}

export function clusterView(state: CloudState, now: number): ClusterView {
  const { address, database: d, messages, troubles } = state.cluster!;
  return {
    name: 'control',
    address: address ?? '',
    database: d.primary ? d.view.filter((n) => (d.synced_at[n] ?? 0) <= now).length : 0,
    queues: copiesUp(state, now).length,
    messages,
    lost: [...troubles],
  };
}
