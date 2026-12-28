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
import type { CloudState, Host, LogLine, Server } from './types.ts';

/** What someone can do to a host without the API: on the host itself, or to its power. */
export type HostAction =
  | 'unit-start'
  | 'unit-stop'
  | 'unit-restart'
  | 'container-start'
  | 'container-stop'
  | 'container-restart'
  | 'power-on'
  | 'power-off'
  | 'reboot';

/** The fault a lab puts on a host. */
export type HostFault = 'agent-stopped' | 'agent-cut-off' | 'agent-restarted' | 'no-power';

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
} as const;
export const agentOf = (host: Host) => AGENTS[host.role];
export const unitOf = (container: string) => `kolla-${container}-container.service`;
const unitOfAgent = (host: Host) => unitOf(agentOf(host).container);
const SECOND = 1000;
const MINUTE = 60 * SECOND;
const DAY = 24 * 60 * MINUTE;
/** `service_down_time`, in Nova: silent for longer, a service is `down`. */
const DOWN_AFTER = 60 * SECOND;
/** From the start of the container to the first report. */
const AGENT_START = 5 * SECOND;
/** From the power button to a host that answers. */
const BOOT = 45 * SECOND;
/** `RestartSec` of the units of Kolla-Ansible: (client_timeout 120 // restart_retries 10) - 1. */
const UNIT_RESTART = 11 * SECOND;
/** `running_deleted_instance_poll_interval`, in Nova. */
const REAP_DELETED = 30 * MINUTE;

// ---------------------------------------------------------------- questions

export const hostAddress = (state: CloudState, host: Host) => `192.0.2.${11 + state.hosts.indexOf(host)}`;

/** The name of a VM for libvirt. */
export const instanceName = (id: string) => `instance-${md5(id).slice(0, 8)}`;

/** The operating system answers. */
export const isUp = (host: Host, now: number) => host.power === 'on' && host.booted_at <= now;

export const agentRuns = ({ agent }: Host, now: number) => agent.started_at !== null && agent.started_at <= now;

/** From when the agent takes orders; `null` as long as it cannot. */
export function readyAt({ agent }: Host): number | null {
  return agent.started_at !== null && agent.connected ? agent.started_at + AGENT_START : null;
}

export function agentReady(host: Host, now: number): boolean {
  const from = readyAt(host);
  return from !== null && from <= now;
}

export const lastReport = (host: Host, now: number) => (agentReady(host, now) ? now : host.agent.last_report);

/** The `State` of the service, for Nova: its last report is recent, and nobody says otherwise. */
export const serviceUp = (host: Host, now: number) => !host.forced_down && now - lastReport(host, now) <= DOWN_AFTER;

export const storageHost = (state: CloudState): Host | undefined => state.hosts.find((h) => h.role === 'storage');

/** From when `cinder-volume` takes orders. A cloud without a storage host has it, and nobody sees where. */
export const storageReadyAt = (state: CloudState): number => {
  const host = storageHost(state);
  return host ? (readyAt(host) ?? Infinity) : 0;
};

/** When the work in progress on a VM takes effect. It waits for the agent of its host. */
export function dueAt(state: CloudState, server: Server): number {
  const { task } = server;
  if (!task) return Infinity;
  const host = state.hosts.find((h) => h.name === (task.host ?? server.host));
  // The scheduler works on the control plane.
  if (!host || task.step === 'schedule') return task.next_at;
  const from = Math.max(task.next_at, readyAt(host) ?? Infinity);
  return task.deadline === undefined ? from : Math.max(from, Math.min(storageReadyAt(state), task.deadline));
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

/** The context of a periodic task: a request that nobody asked for. */
const periodic = (host: Host, seed: string) => `None req-${stableId(`${host.name} ${seed}`)} - - - - - -`;

function systemd(host: Host, at: number, ...lines: string[]): void {
  for (const text of lines) host.journal.push({ at, from: 'systemd[1]', text });
}
const described = (host: Host) => `${unitOfAgent(host)} - docker ${unitOfAgent(host)}`;

function writeStart(host: Host, at: number): void {
  systemd(host, at, `Started ${described(host)}.`);
}

function writeStop(host: Host, at: number): void {
  systemd(host, at, `Stopping ${described(host)}...`);
  host.journal.push({ at: at + SECOND, from: 'docker[48123]', text: agentOf(host).container });
  systemd(host, at + SECOND, `${unitOfAgent(host)}: Deactivated successfully.`, `Stopped ${described(host)}.`);
}

function writeAgentStart(host: Host, at: number): void {
  const [logger, text] = agentOf(host).started;
  writeLog(host, at, 'INFO', logger, text);
}

// ---------------------------------------------------------------- building

type Machine = Pick<Host, 'forced_down' | 'power' | 'booted_at' | 'off_since' | 'agent' | 'leftovers' | 'cut_off_vms' | 'ran_twice' | 'clean_restart' | 'journal' | 'log'>;

export const newMachine = (now: number): Machine => ({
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
  leftovers: [],
  cut_off_vms: [],
  ran_twice: false,
  clean_restart: false,
  journal: [],
  log: [],
});

/** How long ago the fault of a lab happened. */
export const FAULT_AGE = 25 * MINUTE;

/** Puts the host in the state a lab wants, a while before the learner arrives. */
export function prepareHost(state: CloudState, host: Host, now: number, fault?: HostFault): void {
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
    case 'no-power':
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

function startAgent(host: Host, at: number): void {
  // A new process opens a new connection.
  Object.assign(host.agent, { started_at: at, connected: true, returning: true });
}

function cutPower(state: CloudState, host: Host, now: number): void {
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
  host.power = 'off';
  host.off_since = now;
}

export function operate(cloud: Cloud, name: string, action: HostAction): void {
  cloud.settle();
  const now = cloud.now();
  const host = cloud.state.hosts.find((h) => h.name === name)!;
  const { agent } = host;
  const runs = agentRuns(host, now);
  switch (action) {
    case 'unit-start':
      if (agent.unit_active) return;
      agent.unit_active = true;
      writeStart(host, now);
      if (!runs) startAgent(host, now);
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
      return startAgent(host, now + SECOND);
    case 'container-start':
      if (!runs) startAgent(host, now);
      return;
    case 'container-stop':
      if (!runs) return;
      stopAgent(host, now);
      // The unit has `Restart=always`: a container stopped behind its back comes back.
      if (agent.unit_active) {
        systemd(host, now, `${unitOfAgent(host)}: Deactivated successfully.`);
        systemd(host, now + UNIT_RESTART, `${unitOfAgent(host)}: Scheduled restart job, restart counter is at 1.`, `Started ${described(host)}.`);
        startAgent(host, now + UNIT_RESTART);
      }
      return;
    case 'container-restart':
      stopAgent(host, now);
      return startAgent(host, now);
    case 'power-off':
      if (host.power === 'on') cutPower(cloud.state, host, now);
      return;
    case 'reboot':
    case 'power-on':
      if (action === 'reboot' && host.power === 'on') cutPower(cloud.state, host, now);
      if (host.power !== 'off') return;
      host.power = 'on';
      host.booted_at = now + BOOT;
      host.off_since ??= now;
      agent.unit_active = true;
      writeStart(host, host.booted_at);
      return startAgent(host, host.booted_at);
  }
}

/** An agent that comes back looks at the VMs of its host and puts them in agreement with Nova. */
export function settleHosts(cloud: Cloud): void {
  const now = cloud.now();
  for (const host of cloud.state.hosts) {
    const ready = readyAt(host);
    if (ready === null || ready > now) continue;
    if (host.agent.returning) {
      host.agent.returning = false;
      writeAgentStart(host, ready - 2 * SECOND);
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
        for (const port of cloud.state.ports) if (port.device_id === server.id) port.status = 'DOWN';
      }
      host.cut_off_vms = [];
    }
    if (ready + REAP_DELETED <= now) host.leftovers = host.leftovers.filter((l) => l.reason !== 'deleted');
  }
}

/** Nova takes a VM away from a host whose agent does not answer: the VM may well go on running there. */
export function leaveBehind(state: CloudState, host: Host, server: Server, reason: 'evacuated' | 'deleted'): void {
  const running = runsOn(state, host, server.id);
  host.leftovers.push({ id: server.id, name: server.name, reason, running });
  host.cut_off_vms = host.cut_off_vms.filter((id) => id !== server.id);
  if (running && reason === 'evacuated') host.ran_twice = true;
}
