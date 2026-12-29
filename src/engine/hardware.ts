/**
 * The machines themselves: what they are made of, what wears out, and what someone does to them with their hands.
 *
 * Real: a memory module gives warnings before it fails, a BMC keeps a log of them, a reinstalled system has new SSH keys.
 * Invented: the times, the models, and `WARNING_TIME`, after which a part that nobody changed fails.
 */
import type { Cloud } from './cloud.ts';
import { emptyHost, newDeployment } from './deployed.ts';
import { forgetDisk } from './cluster.ts';
import { cutPower, neverDeployed, powerOn } from './hosts.ts';
import type { CloudState, Hardware, Host, TimelineEvent } from './types.ts';

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
/** How long a part goes on working after its first warning. */
const WARNING_TIME = 60 * DAY;

export type HandsAction = 'hands-memory' | 'hands-reinstall' | 'hands-replace' | 'hands-retire' | 'events-clear' | 'key-forget' | 'key-accept';

/** What a file of `clouds/` says of a machine. */
export interface HardwareDescription {
  name: string;
  model: string;
  serial: string;
  bought_days_ago: number;
  warranty_days_left: number;
  memory: { slot: string; size_gb: number }[];
  /** Parts that give warnings, or that no longer work, since some hours. */
  faults?: Fault[];
}

/** `memory` and `disk` give warnings, `board` is dead. */
export interface Fault {
  part: 'memory' | 'disk' | 'board';
  slot?: string;
  hours_ago?: number;
}

/** A machine in its box, that takes the place of another one. */
export type Spare = Omit<HardwareDescription, 'name' | 'faults' | 'bought_days_ago'> & { vcpus: number; ram_mb: number; disk_gb: number };

export function hardwareOf(d: Omit<HardwareDescription, 'name'>, now: number): Hardware {
  const { model, serial, bought_days_ago, warranty_days_left, memory } = d;
  return { model, serial, bought_at: now - bought_days_ago * DAY, warranty_until: now + warranty_days_left * DAY, memory: memory.map((m) => ({ ...m })), events: [], work: [] };
}

const note = (host: Host, at: number, sensor: string, text: string): void => {
  host.hardware!.events.push({ at, sensor, text });
};

/** A part starts to fail, and the BMC writes it in its log. */
export function wear(host: Host, { part, slot }: Fault, at: number): void {
  const hardware = host.hardware!;
  if (part === 'board') {
    hardware.dead = 'board';
    return note(host, at, 'System Board', 'Transition to Non-recoverable');
  }
  if (part === 'disk') {
    hardware.disk_failing_since = at;
    return note(host, at, 'Drive Slot 0', 'Predictive Failure');
  }
  hardware.memory.find((m) => m.slot === slot)!.failing_since = at;
  // The counter fills up, faster and faster.
  for (const minutes of [0, 190, 260]) note(host, at + minutes * MINUTE, `Memory ${slot}`, 'Correctable ECC');
}

export const isHealthy = ({ hardware: h }: Host): boolean => !h || (!h.dead && h.disk_failing_since === undefined && h.memory.every((m) => m.failing_since === undefined));

/** Nova still has VMs there: what they become without their server is not simulated. */
export const stillHolds = (state: CloudState, host: Host): string[] => state.servers.filter((s) => s.host === host.name).map((s) => s.name);

/** Why the person in the server room does not do it. */
export function objection(state: CloudState, host: Host, action: HandsAction, slot: string | undefined, now: number): string | undefined {
  const h = host.hardware!;
  if (host.power === 'on') return `The light of ${host.name} is green: it is on. I do not open a server that runs. Turn it off first, then call me again.`;
  if (action === 'hands-memory') return h.memory.some((m) => m.slot === slot) ? undefined : `${host.name} has no slot with this name. I see ${h.memory.map((m) => m.slot).join(', ')}.`;
  if (action === 'hands-replace' && !state.spares?.length) return 'The shelf is empty: there is no other server to put in its place.';
  if (action === 'hands-retire' && h.warranty_until > now) return `${host.name} is under warranty until ${day(h.warranty_until)}. Jo keeps it until then.`;
  const held = stillHolds(state, host);
  if (held.length) return `Wait. For Nova, ${held.join(' and ')} still ${held.length > 1 ? 'live' : 'lives'} on ${host.name}, and I am about to erase its disk. Give ${held.length > 1 ? 'them' : 'it'} another server first.`;
  if (action === 'hands-reinstall' && h.dead === 'board') return `Nothing starts: the board of ${host.name} is dead. Another disk changes nothing. The whole server must be replaced.`;
  return undefined;
}

export const day = (ms: number) => new Date(ms).toISOString().slice(0, 10);

/** A system that has just been installed: nothing of OpenStack, and other SSH keys. The lists of Nova and of Neutron do not change. */
function install(state: CloudState, host: Host, now: number): void {
  const d = state.deployment!;
  const { interfaces, more_cards } = d.hosts[host.name]!;
  d.hosts[host.name] = { ...newDeployment([host.name]).hosts[host.name]!, ...(interfaces ? { interfaces } : {}), ...(more_cards ? { more_cards } : {}) };
  emptyHost(d, host.name);
  const { unknown_to_nova, agent_deleted_at, agent } = host;
  const { last_report } = agent;
  neverDeployed(host);
  forgetDisk(state, host.name);
  // It had a place in these lists, and keeps it.
  if (!unknown_to_nova) delete host.unknown_to_nova;
  if (agent_deleted_at === undefined) delete host.agent_deleted_at;
  else host.agent_deleted_at = agent_deleted_at;
  host.agent.last_report = last_report;
  for (const helper of Object.values(host.helpers)) helper.stopped_at = now;
  Object.assign(host, { power: 'on', booted_at: now, off_since: null, leftovers: [], cut_off_vms: [], drops_flows: false });
  host.installs = (host.installs ?? 0) + 1;
  host.ssh_key = 'changed';
}

/** What is done to a machine. `objection` has said that it can be. */
export function handle(cloud: Cloud, host: Host, action: HandsAction, slot?: string): void {
  const { state } = cloud;
  if (action === 'key-forget') return void (host.ssh_key = 'unknown');
  if (action === 'key-accept') return void delete host.ssh_key;
  const h = host.hardware!;
  if (action === 'events-clear') {
    h.events = h.events.filter((e) => e.at > cloud.now());
    return note(host, cloud.now(), 'Event Logging Disabled SEL', 'Log area reset/cleared');
  }
  if (objection(state, host, action, slot, cloud.now())) return;
  switch (action) {
    case 'hands-memory': {
      cloud.advance(600);
      const module = h.memory.find((m) => m.slot === slot)!;
      if (module.failing_since !== undefined) h.work.push(`memory ${slot}`);
      delete module.failing_since;
      return;
    }
    case 'hands-reinstall':
      cloud.advance(1800);
      h.work.push(h.disk_failing_since === undefined ? 'system' : 'disk and system');
      delete h.disk_failing_since;
      delete h.dead;
      return install(state, host, cloud.now());
    case 'hands-replace': {
      cloud.advance(3600);
      const { vcpus, ram_mb, disk_gb, ...machine } = state.spares!.shift()!;
      Object.assign(host, { vcpus, ram: ram_mb, disk: disk_gb, hardware: { ...hardwareOf({ ...machine, bought_days_ago: 0 }, cloud.now()), work: [...h.work, 'server'] } });
      return install(state, host, cloud.now());
    }
    case 'hands-retire':
      cloud.advance(1800);
      host.away = 'retired';
  }
}

// ---------------------------------------------------------------- the calendar

/** Nobody changed the part in time. */
function giveWay(state: CloudState, host: Host, at: number): void {
  const h = host.hardware;
  if (!h || host.away || host.power !== 'on') return;
  const late = (since: number | undefined) => since !== undefined && since + WARNING_TIME <= at;
  if (late(h.disk_failing_since)) {
    host.crashed = true;
    cutPower(state, host, at);
    host.power = 'broken';
    h.dead = 'disk';
    return note(host, at, 'Drive Slot 0', 'Drive Fault');
  }
  const module = h.memory.find((m) => late(m.failing_since));
  if (!module) return;
  note(host, at, `Memory ${module.slot}`, 'Uncorrectable ECC');
  host.crashed = true;
  cutPower(state, host, at);
  powerOn(state, host, at);
}

/** What the calendar has written so far, the last event at the end. */
export const pastEvents = ({ timeline: t }: CloudState): TimelineEvent[] => t?.events.slice(0, t.done) ?? [];

/** Goes to the day of the next event. What nobody repaired gets worse on the way. */
export function nextEvent(cloud: Cloud): void {
  const { state } = cloud;
  const { timeline } = state;
  const event = timeline?.events[timeline.done];
  if (!event) return;
  cloud.advance(event.after_days * 86_400);
  for (const host of state.hosts) giveWay(state, host, cloud.now());
  timeline!.done++;
  event.at = cloud.now();
  const host = state.hosts.find((h) => h.name === event.host);
  if (host?.away === 'not-there-yet' && event.arrives) {
    delete host.away;
    Object.assign(host, { power: 'on', booted_at: cloud.now(), off_since: null });
    // The time that it spent in its box does not count.
    if (host.hardware) {
      const { warranty_until, bought_at } = host.hardware;
      Object.assign(host.hardware, { bought_at: cloud.now(), warranty_until: cloud.now() + warranty_until - bought_at });
    }
  }
  if (host && event.fault && !host.away) wear(host, event.fault, cloud.now() - (event.fault.hours_ago ?? 6) * 60 * MINUTE);
  cloud.settle();
}
