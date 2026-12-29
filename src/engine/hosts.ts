/**
 * The hosts seen from the inside: power, their agent (`nova-compute`, `neutron-dhcp-agent` on a network host,
 * `cinder-volume` on a storage host), its log and the journal of systemd.
 *
 * Layout and names are those of Kolla-Ansible 22.2.0 with Docker; the messages come from Nova 33.0.2 and
 * oslo.messaging. How long a start or a power-on takes is invented.
 */
import { md5 } from 'js-md5';
import type { Cloud } from './cloud.ts';
import { stableId } from './ids.ts';
import { changeDisk, groupOf } from './lvm.ts';
import type { LvmAction } from './lvm.ts';
import { handle, nextEvent } from './hardware.ts';
import type { HandsAction } from './hardware.ts';
import { actOnNode } from './node.ts';
import { changeQueues, controls, databaseRestarted, settleCluster } from './cluster.ts';
import type { QueueAction } from './cluster.ts';
import { DATABASE, databaseStarted, databaseStopped } from './database.ts';
import { RESERVED, TIME_SERVICE, loadFiles, runningNova, setting } from './deployed.ts';
import { switchAgentStarted, unplugCard } from './switches.ts';
import { backendReadyAt, backendsOf, hasStorage } from './backends.ts';
import { operateStorage } from './storage-orders.ts';
import type { CloudState, Helper, Host, LogLine, Server } from './types.ts';

/** What someone can do to a host without the API: on the host itself, or to its power. */
export type HostAction =
  | LvmAction
  | HandsAction
  | QueueAction
  /** On no host in particular: the calendar goes to its next event. */
  | 'calendar-next'
  /** An order for the Ceph cluster, or for the array: a text in JSON (`storage-orders.ts`). */
  | 'storage'
  /** The system of a server: the rest is a `NodeAction`, in JSON. */
  | 'node'
  | 'unit-start'
  | 'unit-stop'
  | 'unit-restart'
  | 'container-start'
  | 'container-stop'
  | 'container-restart'
  | 'container-remove'
  | 'card-unplug'
  | 'power-on'
  | 'power-off'
  | 'reboot'
  /** By the BMC: the system has no time to stop anything. */
  | 'power-cut'
  | 'power-reset';

/** The fault a lab puts on a host. */
export type HostFault = 'agent-stopped' | 'agent-cut-off' | 'agent-restarted' | 'no-power' | 'metadata-stopped' | 'switch-stopped' | 'network-agent-stopped' | 'rebooted' | 'file-changed' | 'turned-off-and-on';

/** The agent of a host that a lab can break, and where it writes. */
const AGENTS = {
  compute: {
    container: 'nova_compute',
    log: '/var/log/kolla/nova/nova-compute.log',
    started: ['nova.service', 'Starting compute node (version 33.0.2)'],
  },
  network: {
    container: 'neutron_dhcp_agent',
    log: '/var/log/kolla/neutron/neutron-dhcp-agent.log',
    started: ['neutron.agent.dhcp.agent', 'DHCP agent started'],
  },
  storage: {
    container: 'cinder_volume',
    log: '/var/log/kolla/cinder/cinder-volume.log',
    started: ['cinder.volume.manager', 'Driver initialization completed successfully.'],
  },
  control: {
    container: 'nova_scheduler',
    log: '/var/log/kolla/nova/nova-scheduler.log',
    started: ['nova.service', 'Starting scheduler node (version 33.0.2)'],
  },
} as const;
export const LIBVIRT = 'nova_libvirt';
/** `cinder_volume_group` of Kolla-Ansible. */
export const VOLUME_GROUP = 'cinder-volumes';
export const OVS_AGENT = 'neutron_openvswitch_agent';
/** `ovs-vswitchd`, which carries the packets of the VMs. */
export const OVS_SWITCH = 'openvswitch_vswitchd';
export const METADATA_AGENT = 'neutron_metadata_agent';
/** The other containers that a lab can restart. */
const HELPERS: Record<Host['role'], string[]> = { compute: [LIBVIRT, OVS_AGENT, OVS_SWITCH], network: [METADATA_AGENT], storage: [], control: [METADATA_AGENT] };
export const agentOf = (host: Host) => AGENTS[host.role];
export const unitOf = (container: string) => `kolla-${container}-container.service`;
const unitOfAgent = (host: Host) => unitOf(agentOf(host).container);
const SECOND = 1000;
const MINUTE = 60 * SECOND;
/**
 * How long a container takes to stop. On the lab of the Academy, a restart of the Open vSwitch agent took 62 to 70
 * seconds: Kolla-Ansible gives it 60 seconds (`docker_graceful_timeout`), and it uses them.
 */
export const stopTime = (container: string) => (container === OVS_AGENT ? 60 * SECOND : SECOND);
/** From the erased flows, or an empty switch, to the new ones. */
const REWIRE = 10 * SECOND;
const DAY = 24 * 60 * MINUTE;
/** `reserved_host_memory_mb`, in Nova. */
export const RESERVED_RAM = 512;
/** `service_down_time`, in Nova: silent for longer, a service is `down`. */
const DOWN_AFTER = 60 * SECOND;
/** From the start of the container to the first report. */
export const AGENT_START = 5 * SECOND;
/** From the power button to a host that answers. */
const BOOT = 45 * SECOND;
/** `RestartSec` of the units of Kolla-Ansible: (client_timeout 120 // restart_retries 10) - 1. */
const UNIT_RESTART = 11 * SECOND;
/** The first round that looks for deleted VMs, after a start: 54 seconds on the lab of the Academy. */
const REAP_DELETED = 54 * SECOND;

// ---------------------------------------------------------------- questions

export const hostAddress = (state: CloudState, host: Host) => `192.0.2.${11 + state.hosts.indexOf(host)}`;

/** The name of a VM for libvirt. */
export const instanceName = (id: string) => `instance-${md5(id).slice(0, 8)}`;

/** The operating system answers. */
export const isUp = (host: Host, now: number) => host.power === 'on' && host.booted_at <= now;

export const agentRuns = ({ agent }: Host, now: number) => agent.started_at !== null && agent.started_at <= now;

/** From when the agent takes orders; `null` as long as it cannot. */
export function readyAt({ agent, silent_since }: Host): number | null {
  if (silent_since !== undefined) return null;
  return agent.started_at !== null && agent.connected ? agent.started_at + AGENT_START : null;
}

export function agentReady(host: Host, now: number): boolean {
  const from = readyAt(host);
  return from !== null && from <= now;
}

/** From when one of the other containers does its work. */
const helperReadyAt = (host: Host, name: string) => (host.helpers[name]?.started_at ?? Infinity) + AGENT_START;
export const helperReady = (host: Host, name: string, now: number) => isUp(host, now) && helperReadyAt(host, name) <= now;
export const helperRuns = ({ started_at, stops_at }: Helper, now: number) =>
  (stops_at !== null && now < stops_at) || (started_at !== null && started_at <= now);

/** `agent_down_time`, in Neutron. */
export const AGENT_DOWN_AFTER = 75 * SECOND;
/** `vif_plugging_timeout`, in Nova. */
const PLUG_TIMEOUT = 300 * SECOND;

/** The last report of the Open vSwitch agent. It says nothing while there is no switch to look after. */
export function ovsReport(host: Host, now: number): number {
  const silent = [OVS_AGENT, OVS_SWITCH].map((name) => host.helpers[name]).filter((h) => h && !helperRuns(h, now));
  return Math.min(now, host.silent_since ?? now, ...silent.map((h) => h!.stopped_at ?? now));
}

/** Neutron accepts to plug a VM on this host. */
export const bindsPorts = (host: Host, now: number) => now - ovsReport(host, now) <= AGENT_DOWN_AFTER;
/** From when the Open vSwitch agent plugs the VMs of this host. */
const plugsFrom = (host: Host) => (host.role === 'compute' ? Math.max(helperReadyAt(host, OVS_AGENT), helperReadyAt(host, OVS_SWITCH)) : 0);
export const plugsNow = (host: Host, now: number) => isUp(host, now) && plugsFrom(host) <= now;

/** The network of the VMs of this host works: Open vSwitch has their flows. */
export function wired(state: CloudState, server: Server, now: number): boolean {
  const host = state.hosts.find((h) => h.name === server.host);
  const carrier = host?.helpers[OVS_SWITCH];
  return !host || (host.flows_back_at <= now && (!carrier || helperRuns(carrier, now)));
}

export const lastReport = (host: Host, now: number) => (agentReady(host, now) ? now : host.agent.last_report);

/** The `State` of the service, for Nova: its last report is recent, and nobody says otherwise. */
export const serviceUp = (host: Host, now: number) => !host.forced_down && now - lastReport(host, now) <= DOWN_AFTER;

export const storageHost = (state: CloudState): Host | undefined => state.hosts.find((h) => h.role === 'storage');

/** The host where Kolla-Ansible put `cinder-volume`. It looks for its volume group only when it starts, and never works without it. */
export function deployedStorage({ deployment }: Pick<CloudState, 'deployment'>): { host: string; ready_at: number } | undefined {
  const [host, place] = Object.entries(deployment?.hosts ?? {}).find(([, h]) => 'cinder_volume' in h.containers) ?? [];
  if (!host || !place) return undefined;
  const { stopped_at, started_at } = place.containers.cinder_volume!;
  const since = groupOf(deployment!, host, VOLUME_GROUP)?.grouped_at ?? Infinity;
  return { host, ready_at: !stopped_at && (started_at ?? 0) >= since ? (started_at ?? 0) + AGENT_START : Infinity };
}

/** From when `cinder-volume` takes orders. A cloud without a storage host has it, and nobody sees where. */
export const storageReadyAt = (state: CloudState, now = 0, backends?: (string | undefined)[]): number => {
  if (hasStorage(state)) return Math.max(0, ...(backends ?? backendsOf(state).map((b) => b.name)).map((name) => backendReadyAt(state, name, now)));
  const host = storageHost(state);
  if (state.deployment?.in_service) return deployedStorage(state)?.ready_at ?? Infinity;
  return host ? (readyAt(host) ?? Infinity) : 0;
};

/** When the work in progress on a VM takes effect. It waits for the agent of its host. */
export function dueAt(state: CloudState, server: Server, now = 0): number {
  const { task } = server;
  if (!task) return Infinity;
  const host = state.hosts.find((h) => h.name === (task.host ?? server.host));
  if (task.step === 'schedule') {
    // One scheduler is enough.
    const ready = controls(state).map((h) => readyAt(h) ?? Infinity);
    return ready.length ? Math.max(task.next_at, Math.min(...ready)) : task.next_at;
  }
  if (!host) return task.next_at;
  // Nova asks libvirt, and waits for the Open vSwitch agent to plug a VM that starts.
  if (task.name === 'create') {
    // Nova builds the VM once Neutron says that it is plugged, and gives up after five minutes.
    const from = Math.max(task.next_at, readyAt(host) ?? Infinity, helperReadyAt(host, LIBVIRT));
    return task.step === 'finish' ? Math.max(from, Math.min(plugsFrom(host), task.started_at + PLUG_TIMEOUT)) : from;
  }
  const plugs = task.name !== 'delete' && task.name !== 'stop';
  // A soft reboot leaves the VM plugged.
  const soft = task.name === 'reboot' && !task.hard;
  const needed = [LIBVIRT, ...(plugs ? [OVS_AGENT] : []), ...(plugs && !soft ? [OVS_SWITCH] : [])];
  const from = Math.max(task.next_at, readyAt(host) ?? Infinity, ...(host.role === 'compute' ? needed.map((n) => helperReadyAt(host, n)) : []));
  const backends = server.mappings.map((m) => state.volumes.find((v) => v.id === m.volume_id)?.backend);
  return task.deadline === undefined ? from : Math.max(from, Math.min(storageReadyAt(state, now, backends), task.deadline));
}

/** The virtual machines that libvirt has on a host. */
export function domains(state: CloudState, host: Host): { id: string; running: boolean }[] {
  const own = state.servers.filter((s) => s.host === host.name && s.launched_at !== null && s.vm_state !== 'building');
  return [
    ...own.map((s) => ({ id: s.id, running: (s.vm_state === 'active' || (s.vm_state === 'resized' && s.resized_from === 'active')) && !host.cut_off_vms.includes(s.id) })),
    ...host.leftovers.map(({ id, running }) => ({ id, running })),
  ];
}

/** A VM that runs on the host where Nova has it. */
export function isRunning(state: CloudState, server: Server): boolean {
  const active = server.vm_state === 'active' || (server.vm_state === 'resized' && server.resized_from === 'active');
  const host = state.hosts.find((h) => h.name === server.host);
  return active && (!host || runsOn(state, host, server.id));
}

export const runsOn = (state: CloudState, host: Host, id: string) =>
  host.power === 'on' && domains(state, host).some((d) => d.id === id && d.running);

// ---------------------------------------------------------------- what is written on the host

export const writeLog = (host: Host, at: number, level: LogLine['level'], logger: string, text: string, context = '-') =>
  host.log.push({ at, level, logger, context, text });

/** Neutron refused the port of a new VM on this host (`_build_and_run_instance`). */
export function writeBindingFailure(host: Host, server_id: string, port_id: string, at: number): void {
  const reason = `nova.exception.PortBindingFailed: Binding failed for port ${port_id}, please check neutron logs for more information.`;
  const context = `None req-${stableId(`${server_id} ${host.name} build`)}`;
  writeLog(host, at, 'ERROR', 'nova.compute.manager', `[instance: ${server_id}] Failed to build and run instance: ${reason}`, context);
}

/** The context of a periodic task: a request that nobody asked for. */
const periodic = (host: Host, seed: string) => `None req-${stableId(`${host.name} ${seed}`)} - - - - - -`;

function systemd(host: { journal: Host['journal'] }, at: number, ...lines: string[]): void {
  for (const text of lines) host.journal.push({ at, from: 'systemd[1]', text });
}
const describe = (unit: string) => `${unit} - docker ${unit}`;
const described = (host: Host) => describe(unitOfAgent(host));

function writeStart(host: Host, at: number): void {
  systemd(host, at, `Started ${described(host)}.`);
}

function writeStop(host: Host, at: number): void {
  systemd(host, at, `Stopping ${described(host)}...`);
  host.journal.push({ at: at + SECOND, from: 'docker[48123]', text: agentOf(host).container });
  systemd(host, at + SECOND, `${unitOfAgent(host)}: Deactivated successfully.`, `Stopped ${described(host)}.`);
}

function writeHelperStop(helper: Helper, name: string, at: number, end: number): void {
  systemd(helper, at, `Stopping ${describe(unitOf(name))}...`);
  helper.journal.push({ at: end, from: 'docker[48123]', text: name });
  systemd(helper, end, `${unitOf(name)}: Deactivated successfully.`, `Stopped ${describe(unitOf(name))}.`);
}

function writeAgentStart(host: Host, at: number): void {
  const [logger, text] = agentOf(host).started;
  writeLog(host, at, 'INFO', logger, text);
}

// ---------------------------------------------------------------- building

type Machine = Pick<Host, 'forced_down' | 'reserved_ram' | 'power' | 'booted_at' | 'off_since' | 'agent' | 'helpers' | 'drops_flows' | 'flows_back_at' | 'leftovers' | 'cut_off_vms' | 'ran_twice' | 'clean_restart' | 'journal' | 'log'>;

export const newMachine = (now: number, role: Host['role']): Machine => ({
  forced_down: false,
  power: 'on',
  booted_at: now - 20 * DAY,
  off_since: null,
  agent: {
    started_at: now - 15 * DAY,
    stopped_at: null,
    connected: true,
    unit_active: true,
    last_report: now,
    returning: false,
  },
  helpers: Object.fromEntries(
    HELPERS[role].map((name): [string, Helper] => {
      const at = now - 15 * DAY;
      const journal = [{ at, from: 'systemd[1]', text: `Started ${describe(unitOf(name))}.` }];
      return [name, { started_at: at, stopped_at: null, stops_at: null, before: null, restarted: false, journal }];
    }),
  ),
  reserved_ram: RESERVED_RAM,
  drops_flows: false,
  flows_back_at: 0,
  leftovers: [],
  cut_off_vms: [],
  ran_twice: false,
  clean_restart: false,
  journal: [],
  log: [],
});

/** A server on which no container of OpenStack ever ran. */
export function neverDeployed(host: Host): void {
  host.unknown_to_nova = true;
  host.agent_deleted_at = 0;
  host.journal = [];
  host.log = [];
  Object.assign(host.agent, { started_at: null, stopped_at: null, unit_active: false, last_report: 0 });
  for (const helper of Object.values(host.helpers)) Object.assign(helper, { started_at: null, stopped_at: 0, journal: [] });
}

/** How long ago the fault of a lab happened. */
export const FAULT_AGE = 25 * MINUTE;

/** Puts the host in the state a lab wants, a while before the learner arrives. */
export function prepareHost(state: CloudState, host: Host, now: number, fault?: HostFault): void {
  if (state.deployment?.in_service) tellReserved(state, host, now);
  writeStart(host, host.agent.started_at!);
  writeAgentStart(host, host.agent.started_at! + 3 * SECOND);
  const since = now - FAULT_AGE;
  switch (fault) {
    case 'agent-stopped':
      host.agent = { ...host.agent, started_at: null, stopped_at: since, unit_active: false, last_report: since };
      return writeStop(host, since);
    case 'agent-restarted':
      writeStop(host, since);
      writeStart(host, since + SECOND);
      host.agent.started_at = since + SECOND;
      return writeAgentStart(host, since + 4 * SECOND);
    case 'file-changed':
      writeStop(host, since);
      stopAgent(host, since);
      writeStart(host, since + SECOND);
      return startAgent(state, host, since + SECOND);
    case 'agent-cut-off': {
      host.agent = { ...host.agent, connected: false, last_report: since };
      const id = stableId(`${host.name} rabbit`);
      const unreachable = (at: number, reason: string, wait: number) =>
        writeLog(
          host,
          at,
          'ERROR',
          'oslo.messaging._drivers.impl_rabbit',
          `[${id}] AMQP server on 192.0.2.5:5672 is unreachable: ${reason}. Trying again in ${wait} seconds.`,
          periodic(host, 'report'),
        );
      unreachable(since, '[Errno 104] Connection reset by peer', 1);
      unreachable(since + 2 * SECOND, '[Errno 111] Connection refused', 2);
      unreachable(since + 5 * SECOND, '[Errno 111] Connection refused', 4);
      if (host.role === 'network') {
        const lost = `oslo_messaging.exceptions.MessagingTimeout: Timed out waiting for a reply to message ID ${stableId(`${host.name} lost`).replaceAll('-', '')}`;
        writeLog(host, since + 60 * SECOND, 'ERROR', 'neutron.agent.dhcp.agent', `Failed reporting state!: ${lost}`, periodic(host, 'report'));
        return;
      }
      const text = 'Lost connection to nova-conductor for reporting service status.';
      writeLog(host, since + 70 * SECOND, 'WARNING', 'nova.servicegroup.drivers.db', text, periodic(host, 'report'));
      return;
    }
    case 'metadata-stopped':
      return operateHelper(host, METADATA_AGENT, 'unit-stop', since);
    case 'switch-stopped':
      return operateHelper(host, OVS_SWITCH, 'unit-stop', since);
    case 'network-agent-stopped':
      return operateHelper(host, OVS_AGENT, 'unit-stop', since);
    case 'rebooted':
      cutPower(state, host, since);
      return powerOn(state, host, since);
    case 'turned-off-and-on': {
      // One after the other, in the evening. All of them again in the morning.
      const evening = now - 11 * 60 * MINUTE + state.hosts.indexOf(host) * 2 * MINUTE;
      cutPower(state, host, evening);
      return powerOn(state, host, since);
    }
    case 'no-power':
      host.crashed = true;
      cutPower(state, host, since);
      host.power = 'broken';
  }
}

// ---------------------------------------------------------------- acting

function stopAgent(host: Host, now: number): void {
  const { agent } = host;
  agent.last_report = lastReport(host, now);
  if (agentRuns(host, now)) agent.stopped_at = now;
  agent.started_at = null;
  agent.returning = false;
}

function startAgent(state: CloudState, host: Host, at: number): void {
  if (!loadFiles(state, host, agentOf(host).container, at)) return;
  // A new process opens a new connection.
  const wrong = wrongQueue(state, host);
  Object.assign(host.agent, { started_at: at, connected: !wrong, returning: true });
  if (!wrong) return;
  const id = stableId(`${host.name} rabbit`);
  for (const [after, wait] of [[4, 1], [8, 2], [13, 4], [20, 6]] as const) {
    const text = `[${id}] AMQP server on ${wrong} is unreachable: [Errno 113] EHOSTUNREACH. Trying again in ${wait} seconds.`;
    writeLog(host, at + after * SECOND, 'ERROR', 'oslo.messaging._drivers.impl_rabbit', text, periodic(host, 'report'));
  }
}

/** The address of RabbitMQ in the file that the agent runs with, when nobody answers there. */
function wrongQueue(state: CloudState, host: Host): string | undefined {
  if (!state.deployment?.in_service) return undefined;
  const { hosts } = state.deployment;
  const given = setting(runningNova(state.deployment, host.name, agentOf(host).container), 'DEFAULT', 'transport_url');
  const [, address, port] = /@([^@:]+):(\d+)\/*$/.exec(given ?? '') ?? [];
  const right = state.hosts.some((h) => hostAddress(state, h) === address && 'rabbitmq' in hosts[h.name]!.containers);
  return right && port === '5672' ? undefined : `${address}:${port}`;
}

/** `nova-compute` tells Placement how much memory it keeps for the host. When it cannot, Placement keeps the last amount. */
function tellReserved(state: CloudState, host: Host, at: number): void {
  if (!state.deployment || host.role !== 'compute') return;
  const asked = setting(runningNova(state.deployment, host.name), 'DEFAULT', RESERVED) || String(RESERVED_RAM);
  const failed = (reason: string): void => {
    writeLog(host, at, 'ERROR', 'nova.compute.manager', `Error updating resources for node ${host.name}.${reason}`, periodic(host, 'init'));
  };
  if (!/^[+-]?\d+$/.test(asked) || Number(asked) < 0) {
    const why = /^-\d+$/.test(asked) ? 'Should be greater than or equal to 0' : `invalid literal for int() with base 10: '${asked}'`;
    return failed(`: oslo_config.cfg.ConfigFileValueError: Value for option ${RESERVED} from LocationInfo(location=<Locations.user: (4, True)>, detail='/etc/nova/nova.conf') is not valid: ${why}`);
  }
  // Placement refuses an inventory that keeps more than there is.
  if (Number(asked) > host.ram) return failed('');
  host.reserved_ram = Number(asked);
}

export function cutPower(state: CloudState, host: Host, now: number): void {
  const found = domains(state, host);
  host.clean_restart = !found.length && !host.enabled;
  const running = found.filter((d) => d.running);
  for (const { id } of running) {
    const server = state.servers.find((s) => s.id === id);
    if (server?.host === host.name) server.interrupted = true;
  }
  host.cut_off_vms.push(...running.map((d) => d.id).filter((id) => !host.leftovers.some((l) => l.id === id)));
  for (const left of host.leftovers) left.running = false;
  stopAgent(host, now);
  for (const helper of Object.values(host.helpers)) Object.assign(helper, { started_at: null, stopped_at: now, stops_at: null });
  host.power = 'off';
  host.off_since = now;
}

/** The unit of one of the other containers. */
function operateHelper(host: Host, name: string, action: HostAction, now: number): void {
  const helper = host.helpers[name]!;
  const runs = helperRuns(helper, now);
  const end = runs ? now + stopTime(name) : now;
  if (action !== 'unit-start' && runs) writeHelperStop(helper, name, now, end);
  if (action === 'unit-stop') {
    if (runs) Object.assign(helper, { started_at: null, stopped_at: end, stops_at: null });
    return;
  }
  if (action === 'unit-start' && runs) return;
  const { started_at } = helper;
  Object.assign(helper, { started_at: end, stops_at: runs ? end : null, before: runs ? started_at : null, restarted: true });
  systemd(helper, end, `Started ${describe(unitOf(name))}.`);
  if (name === OVS_AGENT && host.drops_flows) helper.drops_at = end;
  // The Open vSwitch agent sees that the switch is new, and writes the flows again.
  if (name === OVS_SWITCH) host.flows_back_at = end + REWIRE;
}

/** `container`: which one, when it is not the main agent of the host. */
export function operate(cloud: Cloud, name: string, action: HostAction, container?: string): void {
  act(cloud, name, action, container);
  // What the other control hosts make of it.
  settleCluster(cloud);
}

function act(cloud: Cloud, name: string, action: HostAction, container?: string): void {
  cloud.settle();
  const now = cloud.now();
  const { state } = cloud;
  if (action === 'calendar-next') return nextEvent(cloud);
  if (action === 'storage') return operateStorage(cloud, JSON.parse(container!));
  const host = state.hosts.find((h) => h.name === name)!;
  if (action === 'node') return actOnNode(cloud, host, JSON.parse(container!));
  if (/^(hands|events|key)-/.test(action)) return handle(cloud, host, action as HandsAction, container);
  if (action === 'queues-forget' || action === 'queues-grow' || action === 'queues-shrink') return changeQueues(state, action, container!);
  if (action === 'lvm-pv' || action === 'lvm-vg') return changeDisk(state.deployment!, name, action, container!, now);
  if (container === TIME_SERVICE) {
    state.deployment!.hosts[name]!.clock = action === 'unit-stop' ? 'stopped' : 'running';
    return;
  }
  if (action === 'card-unplug') return unplugCard(state, name, container!);
  if (action === 'container-remove') {
    delete state.deployment!.hosts[name]!.containers[container!];
    return;
  }
  const kept = state.deployment?.hosts[name]?.containers[container ?? agentOf(host).container];
  if (kept && /-(re)?start$/.test(action)) {
    kept.started_at = now;
    delete kept.stopped_at;
  }
  if (kept && action === 'unit-stop') {
    if (container === DATABASE) databaseStopped(kept, now);
    kept.stopped_at = now;
  }
  if (container && container !== agentOf(host).container) {
    if (container === OVS_SWITCH && action !== 'unit-start' && helperRuns(host.helpers[container]!, now)) cutNetwork(state, host);
    if (action !== 'unit-stop') loadFiles(state, host, container, now);
    if (action !== 'unit-stop' && container === DATABASE) {
      databaseStarted(state.deployment!, kept!, now);
      databaseRestarted(state, name, false, now);
    }
    // The others are there or not: their work is not simulated.
    if (host.helpers[container]) operateHelper(host, container, action, now);
    if (action !== 'unit-stop' && container === OVS_AGENT) switchAgentStarted(state, host, now);
    return;
  }
  const { agent } = host;
  const runs = agentRuns(host, now);
  switch (action) {
    case 'unit-start':
      if (agent.unit_active) return;
      agent.unit_active = true;
      writeStart(host, now);
      if (!runs) startAgent(state, host, now);
      return;
    case 'unit-stop':
      if (agent.unit_active) writeStop(host, now);
      agent.unit_active = false;
      return stopAgent(host, now);
    case 'unit-restart':
      if (agent.unit_active) writeStop(host, now);
      stopAgent(host, now);
      agent.unit_active = true;
      writeStart(host, now + SECOND);
      return startAgent(state, host, now + SECOND);
    case 'container-start':
      if (!runs) startAgent(state, host, now);
      return;
    case 'container-stop':
      if (!runs) return;
      stopAgent(host, now);
      // The unit has `Restart=always`: a container stopped behind its back comes back.
      if (agent.unit_active) {
        systemd(host, now, `${unitOfAgent(host)}: Deactivated successfully.`);
        systemd(host, now + UNIT_RESTART, `${unitOfAgent(host)}: Scheduled restart job, restart counter is at 1.`, `Started ${described(host)}.`);
        startAgent(state, host, now + UNIT_RESTART);
      }
      return;
    case 'container-restart':
      stopAgent(host, now);
      return startAgent(state, host, now);
    case 'power-cut':
    case 'power-off':
      if (host.power === 'on') host.crashed = action === 'power-cut';
      if (host.power === 'on') cutPower(state, host, now);
      return;
    case 'power-reset':
    case 'reboot':
    case 'power-on':
      if (action !== 'power-on' && host.power === 'on') {
        host.crashed = action === 'power-reset';
        cutPower(state, host, now);
        settleCluster(cloud);
      }
      if (host.power !== 'off') return;
      return powerOn(state, host, now);
  }
}

export function powerOn(state: CloudState, host: Host, now: number): void {
  host.power = 'on';
  host.booted_at = now + BOOT;
  delete host.crashed;
  host.off_since ??= now;
  // A new system, where Kolla-Ansible has not come back yet.
  if (state.deployment?.in_service && !(agentOf(host).container in state.deployment.hosts[host.name]!.containers)) return;
  host.agent.unit_active = true;
  for (const [name, kept] of Object.entries(state.deployment?.hosts[host.name]?.containers ?? {})) {
    loadFiles(state, host, name, now);
    // The units of all the containers are enabled: what someone stopped starts again with the server.
    if (host.role === 'control' && state.cluster && !kept.failing_since) delete kept.stopped_at;
    if (kept.waiting) for (const field of ['waiting', 'failing_since', 'stopped_at'] as const) delete kept[field];
  }
  for (const [name, helper] of Object.entries(host.helpers)) {
    Object.assign(helper, { started_at: host.booted_at, restarted: true });
    systemd(helper, host.booted_at, `Started ${describe(unitOf(name))}.`);
  }
  writeStart(host, host.booted_at);
  startAgent(state, host, host.booted_at);
}

const cutNetwork = (state: CloudState, host: Host) => {
  for (const s of state.servers) if (s.host === host.name && isRunning(state, s)) s.interrupted = true;
};

/** An agent that comes back looks at the VMs of its host and puts them in agreement with Nova. */
export function settleHosts(cloud: Pick<Cloud, 'state' | 'now'>): void {
  const now = cloud.now();
  for (const host of cloud.state.hosts) {
    const switching = host.helpers[OVS_AGENT];
    if (switching?.drops_at && switching.drops_at <= now) {
      // `drop_flows_on_start`: no VM of this host has a network until its flows are written again.
      host.flows_back_at = switching.drops_at + REWIRE;
      delete switching.drops_at;
      cutNetwork(cloud.state, host);
    }
    const ready = readyAt(host);
    if (ready === null || ready > now) continue;
    if (host.agent.returning) {
      host.agent.returning = false;
      delete host.unknown_to_nova;
      writeAgentStart(host, ready - 2 * SECOND);
      tellReserved(cloud.state, host, ready);
      for (const left of host.leftovers.filter((l) => l.reason === 'evacuated')) {
        const text = 'Destroying instance as it has been evacuated from this host but still exists in the hypervisor';
        writeLog(host, ready, 'INFO', 'nova.compute.manager', `[instance: ${left.id}] ${text}`, periodic(host, 'init'));
      }
      host.leftovers = host.leftovers.filter((l) => l.reason !== 'evacuated');
      for (const m of cloud.state.migrations) {
        if (m.type !== 'evacuation' || m.source !== host.name || m.status !== 'done') continue;
        Object.assign(m, { status: 'completed', updated_at: ready });
      }
      for (const server of cloud.state.servers) {
        if (!host.cut_off_vms.includes(server.id) || server.host !== host.name || server.vm_state !== 'active') continue;
        const text =
          'Instance shutdown by itself. Calling the stop API. Current vm_state: active, current task_state: None, ' +
          'original DB power_state: 1, current VM power_state: 4';
        writeLog(host, ready, 'WARNING', 'nova.compute.manager', `[instance: ${server.id}] ${text}`, periodic(host, 'sync'));
        server.vm_state = 'stopped';
        server.updated_at = ready;
        const request_id = `req-${stableId(`${server.id} shutdown ${ready}`)}`;
        server.actions.push({ request_id, action: 'stop', start_time: ready, updated_at: ready, message: null });
        for (const port of cloud.state.ports) if (port.device_id === server.id) port.status = 'DOWN';
      }
      host.cut_off_vms = [];
      for (const server of cloud.state.servers) {
        if (server.host !== host.name || server.task?.name !== 'delete' || server.task.started_at >= ready) continue;
        const text = 'Service started deleting the instance during the previous run, but did not finish. Restarting the deletion now.';
        writeLog(host, ready, 'INFO', 'nova.compute.manager', `[instance: ${server.id}] ${text}`, periodic(host, 'init'));
      }
    }
    const round = ready + REAP_DELETED;
    if (round > now) continue;
    for (const { id } of host.leftovers.filter((l) => l.reason === 'deleted')) {
      const text = `Destroying instance with name label '${instanceName(id)}' which is marked as DELETED but still present on host.`;
      writeLog(host, round, 'INFO', 'nova.compute.manager', `[instance: ${id}] ${text}`, periodic(host, 'reap'));
    }
    host.leftovers = host.leftovers.filter((l) => l.reason !== 'deleted');
  }
}

/** Nova takes a VM away from a host whose agent does not answer: the VM may well go on running there. */
export function leaveBehind(state: CloudState, host: Host, server: Server, reason: 'evacuated' | 'deleted'): void {
  const running = runsOn(state, host, server.id);
  host.leftovers.push({ id: server.id, name: server.name, reason, running });
  host.cut_off_vms = host.cut_off_vms.filter((id) => id !== server.id);
  if (running && reason === 'evacuated') host.ran_twice = true;
}
