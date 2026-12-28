/** `docker`, `systemctl`, `journalctl` and `virsh` on a host of the cloud, as Kolla-Ansible leaves it. */
import { dhcpNetworks } from '../engine/dhcp.ts';
import { LIBVIRT, OVS_AGENT, agentOf, agentReady, agentRuns, domains, helperReady, helperRuns, hostAddress, instanceName, stopTime, unitOf } from '../engine/hosts.ts';
import type { HostAction } from '../engine/hosts.ts';
import type { CloudState, Host, JournalLine, LogLine } from '../engine/types.ts';
import { fail, out } from './network-tools.ts';
import type { ToolResult } from './network-tools.ts';
import { stableHex } from '../engine/ids.ts';

export interface Machine {
  host: Host;
  state: CloudState;
  /** Simulated time. */
  now: number;
  /** Without a container, on the main agent of the host. */
  act(action: HostAction, container?: string): Promise<void>;
  wait(seconds: number): Promise<void>;
  /** Gives the host its files of `/etc/kolla`, as they are now. */
  edit(files: Record<string, string>): Promise<void>;
}

/** What only this simulation says. */
const absent = (what: string) => fail(`${what}: not simulated in this lab.`, 1);

const pad = (n: number, width = 2) => String(n).padStart(width, '0');
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const clock = (d: Date) => `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}`;
const day = (d: Date) => d.toISOString().slice(0, 10);

/** The way the journal writes a line. */
const journalText = (host: Host, { at, from, text }: JournalLine) => {
  const d = new Date(at);
  return `${MONTHS[d.getUTCMonth()]} ${pad(d.getUTCDate())} ${clock(d)} ${host.name} ${from}: ${text}`;
};

/** The format of the logs of OpenStack: date, process, level, module, request, message. */
export const logText = ({ at, level, logger, context, text }: LogLine) => {
  const d = new Date(at);
  return `${day(d)} ${clock(d)}.${pad(d.getUTCMilliseconds(), 3)} 7 ${level} ${logger} [${context}] ${text}`;
};

/** Text in columns, each as wide as its longest value. */
function columns(rows: string[][], gap: number): string {
  const widths = rows[0]!.map((_, i) => Math.max(...rows.map((r) => r[i]!.length)));
  return rows.map((r) => r.map((v, i) => v.padEnd(widths[i]! + gap)).join('').trimEnd()).join('\n') + '\n';
}

// ---------------------------------------------------------------- files

const OVS_FILE = 'openvswitch_agent.ini';
/** The template of Kolla-Ansible 22.2.0, with its default values. */
const ovsFile = ({ host, state }: Machine) => `[agent]
tunnel_types = vxlan
l2_population = true
arp_responder = true
${host.drops_flows ? 'drop_flows_on_start = True\n' : ''}
[securitygroup]
firewall_driver = neutron.agent.linux.iptables_firewall.OVSHybridIptablesFirewallDriver

[ovs]
${host.role === 'network' || host.role === 'control' ? 'bridge_mappings = physnet1:br-ex\n' : ''}datapath_type = system
ovsdb_connection = tcp:127.0.0.1:6640
ovsdb_timeout = 10
local_ip = ${hostAddress(state, host)}
`;

const NO_LOG = 'This lab does not write this log.\n';
/** Files of a host besides the log of its main agent. */
export const extraFiles = (m: Machine): Record<string, string> => ({
  ...(m.host.role === 'storage' ? {} : { [`/etc/kolla/neutron-openvswitch-agent/${OVS_FILE}`]: ovsFile(m), '/var/log/kolla/neutron/neutron-openvswitch-agent.log': NO_LOG, '/var/log/kolla/openvswitch/ovs-vswitchd.log': NO_LOG }),
  ...(m.host.role === 'compute' ? { '/var/log/kolla/libvirt/libvirtd.log': NO_LOG } : {}),
  ...(m.host.role === 'network' || m.host.role === 'control' ? { '/var/log/kolla/neutron/neutron-metadata-agent.log': NO_LOG } : {}),
});

/** `grep` and `cat` inside the container of the Open vSwitch agent, which has a copy of the file. */
function readInside(program: string, args: string[], m: Machine): ToolResult {
  const path = `/etc/neutron/plugins/ml2/${OVS_FILE}`;
  const words = args.filter((a) => !a.startsWith('-'));
  const options = args.filter((a) => a.startsWith('-')).join('');
  if (program === 'cat' && words.length === 1 && words[0] === path) return out(ovsFile(m));
  const [wanted = '', place = ''] = words;
  const everywhere = /r/i.test(options) && /^\/etc\/neutron\/?$/.test(place);
  if (program !== 'grep' || !/^\w*drop_flows\w*$/.test(wanted) || !(everywhere || place === path)) {
    return absent(`"${[program, ...args].join(' ')}" inside the container ${OVS_AGENT}`);
  }
  const lines = ovsFile(m).split('\n').flatMap((line, i) => (line.includes(wanted) ? [`${everywhere ? `${path}:` : ''}${options.includes('n') ? `${i + 1}:` : ''}${line}\n`] : []));
  return { stdout: lines.join(''), stderr: '', exitCode: lines.length ? 0 : 1 };
}

/** `cat` and `grep` on the files that a container copied when it started. */
function readCopies(name: string, program: string, args: string[], m: Machine): ToolResult | undefined {
  const { deployment } = m.state;
  const loaded = deployment?.hosts[m.host.name]?.containers[name]?.loaded;
  const options = args.filter((a) => a.startsWith('-')).join('').replaceAll('-', '');
  const words = args.filter((a) => !a.startsWith('-'));
  const wanted = program === 'grep' ? words.shift() : '';
  const known = program === 'cat' ? !options : program === 'grep' && /^[inEF]*$/.test(options);
  if (!loaded || !known || wanted === undefined || words.length !== 1) return undefined;
  const text = deployment.texts[loaded[words[0]!] ?? ''];
  if (text === undefined) return undefined;
  if (program === 'cat') return out(text);
  const pattern = options.includes('F') ? wanted.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') : wanted;
  const match = new RegExp(pattern, options.includes('i') ? 'i' : '');
  const lines = text.split('\n').flatMap((line, i) => (line && match.test(line) ? [`${options.includes('n') ? `${i + 1}:` : ''}${line}\n`] : []));
  return { stdout: lines.join(''), stderr: '', exitCode: lines.length ? 0 : 1 };
}

// ---------------------------------------------------------------- docker

type Known = [name: string, image: string, checked: boolean];
const COMMON: Known[] = [
  ['openvswitch_vswitchd', 'openvswitch-vswitchd', true],
  ['openvswitch_db', 'openvswitch-db-server', true],
  ['kolla_toolbox', 'kolla-toolbox', false],
  ['fluentd', 'fluentd', false],
  ['cron', 'cron', false],
];
/** Containers with ML2/OVS, and whether they have a health check. */
/** The agents of Neutron on the host of the routers. */
const NETWORK: Known[] = [
  ['neutron_metadata_agent', 'neutron-metadata-agent', true],
  ['neutron_l3_agent', 'neutron-l3-agent', true],
  ['neutron_dhcp_agent', 'neutron-dhcp-agent', true],
  ['neutron_openvswitch_agent', 'neutron-openvswitch-agent', true],
];
const CONTAINERS: Record<Host['role'], Known[]> = {
  compute: [
    ['neutron_openvswitch_agent', 'neutron-openvswitch-agent', true],
    ['nova_compute', 'nova-compute', true],
    ['nova_libvirt', 'nova-libvirt', true],
    ['nova_ssh', 'nova-ssh', true],
    ...COMMON,
  ],
  network: [...NETWORK, ...COMMON],
  // What `enable_openstack_core` brings, with the groups `control`, `network` and `monitoring` on the same host.
  control: [
    ['horizon', 'horizon', true],
    ['heat_engine', 'heat-engine', true],
    ['heat_api_cfn', 'heat-api-cfn', true],
    ['heat_api', 'heat-api', true],
    ...NETWORK,
    ['neutron_periodic_worker', 'neutron-server', true],
    ['neutron_rpc_server', 'neutron-server', true],
    ['neutron_server', 'neutron-server', true],
    ['nova_novncproxy', 'nova-novncproxy', true],
    ['nova_conductor', 'nova-conductor', true],
    ['nova_metadata', 'nova-api', true],
    ['nova_api', 'nova-api', true],
    ['nova_scheduler', 'nova-scheduler', true],
    ['placement_api', 'placement-api', true],
    ['glance_api', 'glance-api', true],
    ['keystone', 'keystone', true],
    ['keystone_fernet', 'keystone-fernet', true],
    ['keystone_ssh', 'keystone-ssh', true],
    ['rabbitmq', 'rabbitmq', true],
    ['memcached', 'memcached', true],
    ['mariadb', 'mariadb-server', true],
    ['keepalived', 'keepalived', false],
    ['proxysql', 'proxysql', true],
    ['haproxy', 'haproxy', true],
    ...COMMON,
  ],
  storage: [
    ['cinder_backup', 'cinder-backup', true],
    ['cinder_volume', 'cinder-volume', true],
    ['iscsid', 'iscsid', false],
    ['tgtd', 'tgtd', false],
    ...COMMON.filter(([name]) => !name.startsWith('openvswitch')),
  ],
};
/** The DHCP agent runs one dnsmasq for each network, in a container of its own that outlives it. */
const containersOf = ({ host, state }: Machine): Known[] => [
  ...(host.role === 'network' || host.role === 'control'
    ? dhcpNetworks(state).map((id): Known => [`neutron_dhcp_agent_dnsmasq_qdhcp-${id}`, 'neutron-dhcp-agent', false])
    : []),
  ...CONTAINERS[host.role],
];

/** A length of time as Docker says it. */
function ago(ms: number): string {
  const s = Math.floor(ms / 1000);
  if (s < 1) return 'Less than a second';
  if (s === 1) return '1 second';
  if (s < 60) return `${s} seconds`;
  const m = Math.floor(s / 60);
  if (m === 1) return 'About a minute';
  if (m < 60) return `${m} minutes`;
  const h = Math.floor(m / 60 + 0.5);
  if (h === 1) return 'About an hour';
  if (h < 48) return `${h} hours`;
  if (h < 24 * 14) return `${Math.floor(h / 24)} days`;
  if (h < 24 * 60) return `${Math.floor(h / 24 / 7)} weeks`;
  return `${Math.floor(h / 24 / 30)} months`;
}

const HEALTH_CHECK = 30_000;

function container(m: Machine, name: string) {
  const { host, now } = m;
  const [, image, checked] = containersOf(m).find(([n]) => n === name)!;
  const isAgent = name === agentOf(host).container;
  const helper = host.helpers[name];
  const running = isAgent ? agentRuns(host, now) : !helper || helperRuns(helper, now);
  const stopped = isAgent ? host.agent.stopped_at : (helper?.stopped_at ?? null);
  // Some containers restart alone; the other containers started with the host, or long ago.
  const ends = helper?.stops_at ?? 0;
  const started = isAgent ? host.agent.started_at : helper ? (now < ends ? helper.before : helper.started_at) : Math.max(host.booted_at, m.state.deployment?.hosts[host.name]?.containers[name]?.started_at ?? now - 15 * 86_400_000);
  let health = '';
  if (running && checked) {
    if (now - started! < HEALTH_CHECK) health = 'starting';
    else health = (isAgent ? agentReady(host, now) : now < ends || !helper || helperReady(host, name, now)) ? 'healthy' : 'unhealthy';
  }
  const shown = health === 'starting' ? 'health: starting' : health;
  return {
    name,
    id: stableHex(`${host.name} ${name}`).slice(0, 12),
    image: `quay.io/openstack.kolla/${image}:2026.1-ubuntu-noble`,
    running,
    started,
    stopped,
    health,
    status: running
      ? `Up ${ago(now - started!)}${shown ? ` (${shown})` : ''}`
      : `Exited (0) ${ago(now - (stopped ?? now))} ago`,
  };
}
type Container = ReturnType<typeof container>;

const date = (ms: number | null) => (ms === null ? '0001-01-01T00:00:00Z' : new Date(ms).toISOString());

/** Fills a `--format` of Docker. Returns the first field it does not know instead, when there is one. */
function fill(format: string, fields: Record<string, string>): { text: string } | { unknown: string } {
  let unknown = '';
  const text = format.replaceAll('\\t', '\t').replaceAll('\\n', '\n').replace(/\{\{\s*(.*?)\s*\}\}/g, (_, field: string) => {
    if (!Object.hasOwn(fields, field)) unknown ||= field;
    return fields[field] ?? '';
  });
  return unknown ? { unknown } : { text };
}

function dockerPs(m: Machine, args: string[]): ToolResult {
  let all = false;
  let quiet = false;
  let format = '';
  const filters: string[] = [];
  for (let i = 0; i < args.length; i++) {
    const [option, inline] = args[i]!.split(/=(.*)/s) as [string, string | undefined];
    const value = () => inline ?? args[++i] ?? '';
    if (option === '--filter' || option === '-f') filters.push(value());
    else if (option === '--format') format = value();
    else if (option === '--all') all = true;
    else if (option === '--quiet') quiet = true;
    else if (option === '--no-trunc') continue;
    else if (/^-[aq]+$/.test(option)) {
      all ||= option.includes('a');
      quiet ||= option.includes('q');
    } else return absent(`docker ps ${option}`);
  }
  let found = containersOf(m).map(([name]) => container(m, name));
  for (const filter of filters) {
    const [key, value = ''] = filter.split(/=(.*)/s);
    if (key === 'status') all = true;
    if (key === 'name') found = found.filter((c) => new RegExp(value).test(c.name));
    else if (key === 'status') found = found.filter((c) => (c.running ? 'running' : 'exited') === value);
    else if (key === 'health') found = found.filter((c) => (c.health || 'none') === value);
    else return absent(`docker ps --filter ${key}`);
  }
  found = found.filter((c) => all || c.running);
  if (quiet) return out(found.map((c) => `${c.id}\n`).join(''));
  const fields = (c: Container) => ({ '.Names': c.name, '.Status': c.status, '.Image': c.image, '.ID': c.id });
  if (format) {
    const table = format.startsWith('table ');
    const pattern = table ? format.slice(6) : format;
    const lines: string[] = table
      ? [pattern.replaceAll('\\t', '\t').replace(/\{\{\s*\.(.*?)\s*\}\}/g, (_, f: string) => (f === 'ID' ? 'CONTAINER ID' : f.toUpperCase()))]
      : [];
    for (const c of found) {
      const line = fill(pattern, fields(c));
      if ('unknown' in line) return absent(`docker ps: the field ${line.unknown}`);
      lines.push(line.text);
    }
    return out(table ? columns(lines.map((l) => l.split('\t')), 3) : lines.map((l) => `${l}\n`).join(''));
  }
  const rows = found.map((c) => [c.id, c.image, '"dumb-init --single-…"', '2 months ago', c.status, '', c.name]);
  return out(columns([['CONTAINER ID', 'IMAGE', 'COMMAND', 'CREATED', 'STATUS', 'PORTS', 'NAMES'], ...rows], 3));
}

export async function docker(args: string[], m: Machine): Promise<ToolResult> {
  const [command = '', ...rest] = args[0] === 'container' ? args.slice(1) : args;
  if (command === 'ps' || command === 'ls') return dockerPs(m, rest);
  const known = (name: string) => containersOf(m).some(([n]) => n === name);
  const noSuch = (name: string) => fail(`Error response from daemon: No such container: ${name}`, 1);

  if (command === 'exec') {
    const at = rest.findIndex((a) => !a.startsWith('-'));
    const [name = '', program = '', ...programArgs] = rest.slice(at);
    if (!known(name)) return noSuch(name);
    const { id, running } = container(m, name);
    if (!running) return fail(`Error response from daemon: container ${id} is not running`, 1);
    if (name === 'nova_libvirt' && program === 'virsh') return virsh(programArgs, m);
    if (name === OVS_AGENT) return readInside(program, programArgs, m);
    return readCopies(name, program, programArgs, m) ?? absent(`"${[program, ...programArgs].join(' ')}" inside the container ${name}`);
  }
  if (command === 'inspect') {
    let format = '';
    const names: string[] = [];
    for (let i = 0; i < rest.length; i++) {
      if (/^(-f|--format)$/.test(rest[i]!)) format = rest[++i] ?? '';
      else if (rest[i]!.startsWith('--format=')) format = rest[i]!.slice(9);
      else names.push(rest[i]!);
    }
    if (!format) return absent("docker inspect without a format. Try -f '{{.State.Status}}': this");
    const lines: string[] = [];
    for (const name of names) {
      if (!known(name)) return fail(`Error: No such object: ${name}`, 1);
      const c = container(m, name);
      const line = fill(format, {
        '.Name': `/${c.name}`,
        '.State.Status': c.running ? 'running' : 'exited',
        '.State.Running': String(c.running),
        '.State.ExitCode': '0',
        '.State.OOMKilled': 'false',
        '.State.StartedAt': date(c.running ? c.started : (c.stopped ?? m.now) - 15 * 86_400_000),
        '.State.FinishedAt': date(c.running ? null : c.stopped),
        ...(c.health ? { '.State.Health.Status': c.health } : {}),
        // `pid_mode` and `cgroupns_mode` of nova-libvirt, in Kolla-Ansible.
        ...(name === LIBVIRT ? { '.HostConfig.PidMode': 'host', '.HostConfig.CgroupnsMode': 'host' } : {}),
      });
      if ('unknown' in line) return absent(`docker inspect: the field ${line.unknown}`);
      lines.push(line.text);
    }
    return out(lines.map((l) => `${l}\n`).join(''));
  }
  if (command === 'logs') {
    const name = rest.findLast((a) => !a.startsWith('-') && !/^\d+$/.test(a)) ?? '';
    if (!known(name)) return noSuch(name);
    return out(`This lab keeps no output of the containers. The main agent writes to ${agentOf(m.host).log}\n`);
  }
  if (command === 'start' || command === 'stop' || command === 'restart') {
    const names = rest.filter((a, i) => !a.startsWith('-') && !/^(-t|--time|--timeout)$/.test(rest[i - 1] ?? ''));
    if (!names.length) return fail(`"docker ${command}" requires at least 1 argument.`, 1);
    for (const name of names) {
      if (!known(name)) return noSuch(name);
      if (m.host.helpers[name]) return absent(`docker ${command} ${name} (its unit is, with systemctl ${command} ${unitOf(name)})`);
      if (name !== agentOf(m.host).container) return absent(`docker ${command} ${name}`);
      await m.act(`container-${command}`);
    }
    return out(names.map((n) => `${n}\n`).join(''));
  }
  return absent(`docker ${command}`);
}

// ---------------------------------------------------------------- systemctl, journalctl

export async function systemctl(args: string[], m: Machine): Promise<ToolResult> {
  const words = args.filter((a) => !a.startsWith('-'));
  const [command = '', ...names] = words;
  const { host, now } = m;
  if (args.length === 1 && (command === 'reboot' || command === 'poweroff')) return restart(command, [], m);
  if (!['status', 'start', 'stop', 'restart', 'is-active', 'is-enabled'].includes(command) || !names.length) {
    return absent(`systemctl ${args.join(' ')}`);
  }
  let text = '';
  let code = 0;
  for (const given of names) {
    const unit = given.endsWith('.service') ? given : `${given}.service`;
    const name = CONTAINERS[host.role].map(([n]) => n).find((n) => unitOf(n) === unit);
    if (!name) {
      const what = `${unit}: this lab only knows the units of the containers, such as ${unitOf(agentOf(host).container)}.\n`;
      return { stdout: text, stderr: what, exitCode: command === 'status' ? 4 : 5 };
    }
    const isAgent = name === agentOf(host).container;
    const helper = host.helpers[name];
    const active = isAgent ? host.agent.unit_active : !helper || helperRuns(helper, now);
    const stopping = helper?.stops_at && now < helper.stops_at;
    const waiting = active && isAgent && !agentRuns(host, now);
    const word = stopping ? 'deactivating' : waiting ? 'activating' : active ? 'active' : 'inactive';
    if (command === 'is-enabled') text += 'enabled\n';
    else if (command === 'is-active') {
      text += `${word}\n`;
      if (word !== 'active') code = 3;
    } else if (command === 'status') {
      const { started, stopped } = container(m, name);
      const since = stopping ? helper.stops_at! - stopTime(name) : active ? (waiting ? (stopped ?? now) : started!) : (stopped ?? now);
      const d = new Date(since);
      const lines = [
        `${active ? '●' : '○'} ${unit} - docker ${unit}`,
        `     Loaded: loaded (/etc/systemd/system/${unit}; enabled; preset: enabled)`,
        `     Active: ${stopping ? 'deactivating (stop)' : waiting ? 'activating (auto-restart)' : active ? 'active (running)' : 'inactive (dead)'} since ` +
          `${DAYS[d.getUTCDay()]} ${day(d)} ${clock(d)} UTC; ${ago(now - since).replace(/^About an? /, '1 ')} ago`,
      ];
      const last = (isAgent ? host.journal : (helper?.journal ?? [])).filter((l) => l.at <= now).slice(-6);
      text += `${lines.join('\n')}\n${last.length ? '\n' : ''}${last.map((l) => `${journalText(host, l)}\n`).join('')}`;
      if (word !== 'active') code = 3;
    } else {
      if (!isAgent && (!helper || (command === 'stop' && name === LIBVIRT))) return absent(`systemctl ${command} ${unit}`);
      await m.act(`unit-${command as 'start' | 'stop' | 'restart'}`, isAgent ? undefined : name);
      // It gives the prompt back when the work is over.
      if (helper && command === 'restart' && active && !args.includes('--no-block')) await m.wait(Math.ceil(stopTime(name) / 1000));
    }
  }
  return { stdout: text, stderr: '', exitCode: code };
}

const UNITS: Record<string, number> = { s: 1, sec: 1, second: 1, m: 60, min: 60, minute: 60, h: 3600, hour: 3600, d: 86400, day: 86400 };

export function journalctl(args: string[], { host, now }: Machine): ToolResult {
  let unit = '';
  let count = Infinity;
  let since = -Infinity;
  for (let i = 0; i < args.length; i++) {
    const [option, inline] = args[i]!.split(/=(.*)/s) as [string, string | undefined];
    const value = () => inline ?? args[++i] ?? '';
    if (option === '-u' || option === '--unit') unit = value();
    else if (/^-n\d+$/.test(option)) count = Number(option.slice(2));
    else if (option === '-n' || option === '--lines') count = Number(value());
    else if (option === '--since' || option === '-S') {
      const text = value();
      const [, number, word = ''] = /^-?\s*(\d+)\s*([a-z]+?)s?(?: ago)?$/.exec(text) ?? [];
      if (!number || !UNITS[word || 's']) return absent(`journalctl --since "${text}". Write it like "-2h": this`);
      since = now - Number(number) * UNITS[word || 's']! * 1000;
    } else if (['--no-pager', '-e', '-x', '-xe', '-ex', '--pager-end', '-b', '--boot'].includes(option)) continue;
    else if (option === '-k' || option === '--dmesg') return absent('The kernel log');
    else return absent(`journalctl ${option}`);
  }
  if (!unit) return absent('The whole journal. Ask for one unit with -u: this');
  if (!unit.endsWith('.service')) unit += '.service';
  // What will happen in a few seconds is already in the list.
  const helper = Object.entries(host.helpers).find(([name]) => unitOf(name) === unit)?.[1];
  const journal = unit === unitOf(agentOf(host).container) ? host.journal : (helper?.journal ?? []);
  const lines = journal.filter((l) => l.at <= now && l.at >= since);
  const kept = count === Infinity ? lines : lines.slice(-count || lines.length);
  if (!kept.length) return out('-- No entries --\n');
  return out(kept.map((l) => `${journalText(host, l)}\n`).join(''));
}

// ---------------------------------------------------------------- the machine itself

/** `reboot`, `shutdown` and `poweroff`. Nobody asks if a VM still runs here. */
export async function restart(command: 'reboot' | 'shutdown' | 'poweroff', args: string[], m: Machine): Promise<ToolResult> {
  const words = args.filter((a) => a !== 'now' && a !== '+0');
  const known = command === 'shutdown' ? ['-r', '-h', '-P', '--reboot', '--poweroff'] : [];
  if (words.some((a) => !known.includes(a)) || (command === 'shutdown' && words.length === args.length)) {
    return absent(`${command} ${args.join(' ')}`.trim());
  }
  const again = command === 'reboot' || words.some((a) => a === '-r' || a === '--reboot');
  await m.act(again ? 'reboot' : 'power-off');
  return out('');
}

export function uptime(args: string[], { host, now }: Machine): ToolResult {
  const minutes = Math.floor((now - host.booted_at) / 60_000);
  const days = Math.floor(minutes / 1440);
  const hours = Math.floor(minutes / 60) % 24;
  const rest = minutes % 60;
  const many = (n: number, word: string) => (n ? [`${n} ${word}${n > 1 ? 's' : ''}`] : []);
  if (args.length === 1 && /^(-p|--pretty)$/.test(args[0]!)) {
    const parts = [...many(days, 'day'), ...many(hours, 'hour'), ...many(rest, 'minute')];
    return out(`up ${parts.join(', ') || '0 minutes'}\n`);
  }
  if (args.length) return absent(`uptime ${args.join(' ')}`);
  const long = hours ? `${String(hours).padStart(2)}:${pad(rest)}` : `${rest} min`;
  return out(` ${clock(new Date(now))} up ${days ? `${many(days, 'day')[0]}, ` : ''}${long},  1 user\n`);
}

/** The network namespaces, on the network host. */
export function ip(args: string[], { host, state }: Machine): ToolResult {
  const list = args[0] === 'netns' && (args.length === 1 || (args.length === 2 && /^(list|ls|show)$/.test(args[1]!)));
  if (!list || (host.role !== 'network' && host.role !== 'control')) return absent(`ip ${args.join(' ')}`);
  const names = [...state.routers.map((r) => `qrouter-${r.id}`), ...dhcpNetworks(state).map((id) => `qdhcp-${id}`)];
  return out(names.map((n, i) => `${n} (id: ${i})\n`).join(''));
}

// ---------------------------------------------------------------- virsh

export function virsh(args: string[], { host, state }: Machine): ToolResult {
  const [command = '', ...rest] = args;
  const known = domains(state, host).map((d) => ({ ...d, name: instanceName(d.id) }));
  if (command === 'list') {
    if (rest.some((a) => a !== '--all')) return absent(`virsh ${args.join(' ')}`);
    const shown = known.filter((d) => d.running || rest.includes('--all')).sort((a, b) => Number(b.running) - Number(a.running));
    const rows = shown.map((d, i) => [d.running ? String(i + 1) : '-', d.name, d.running ? 'running' : 'shut off']);
    const lines = columns([['Id', 'Name', 'State'], ...rows], 3).trimEnd().split('\n');
    const width = Math.max(...lines.map((l) => l.length)) + 3;
    return out(` ${lines[0]}\n${'-'.repeat(width)}\n${lines.slice(1).map((l) => ` ${l}\n`).join('')}\n`);
  }
  const wanted = rest[0] ?? '';
  const domain = known.find((d) => d.name === wanted || d.id === wanted);
  if (!['domuuid', 'domname', 'domstate', 'domblklist'].includes(command)) return absent(`virsh ${command}`);
  if (!domain) return fail(`error: failed to get domain '${wanted}'`, 1);
  if (command === 'domblklist') {
    if (rest.length > 1) return absent(`virsh ${args.join(' ')}`);
    // With iSCSI, a volume is a disk of the host.
    const plugged = state.servers.find((s) => s.id === domain.id && s.host === host.name)?.disks ?? [];
    const disks = [['vda', `/var/lib/nova/instances/${domain.id}/disk`], ...plugged.map((d, i) => [d.device.replace('/dev/', ''), `/dev/sd${'bcdefghijklmnopqrstuvwxyz'[i]}`])];
    const lines = columns([['Target', 'Source'], ...disks], 3).trimEnd().split('\n');
    const width = Math.max(...lines.map((l) => l.length)) + 2;
    return out(` ${lines[0]}\n${'-'.repeat(width)}\n${lines.slice(1).map((l) => ` ${l}\n`).join('')}\n`);
  }
  if (command === 'domuuid') return out(`${domain.id}\n\n`);
  if (command === 'domname') return out(`${domain.name}\n\n`);
  return out(`${domain.running ? 'running' : 'shut off'}\n\n`);
}

// ---------------------------------------------------------------- ipmitool

/** The power of a host, asked to the small computer that manages it. It answers even when the host is off. */
export async function ipmitool(
  args: string[],
  machine: (name: string) => Machine | undefined,
): Promise<ToolResult> {
  const words: string[] = [];
  let target = '';
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '-H') target = args[++i] ?? '';
    else if (/^-[IUPfpL]$/.test(args[i]!)) i++;
    else if (!args[i]!.startsWith('-')) words.push(args[i]!);
  }
  if (!target) return fail('ipmitool: give the address of the BMC, such as -H compute-1-bmc', 1);
  const m = machine(target.replace(/-bmc$/, ''));
  if (!m || !target.endsWith('-bmc')) return fail(`Address lookup for ${target} failed\nError: Unable to establish IPMI v2 / RMCP+ session`, 1);
  const [subject, noun, order] = words[0] === 'power' ? ['chassis', ...words] : words;
  if (subject !== 'chassis' || noun !== 'power') return absent(`ipmitool ${words.join(' ')}`);
  switch (order) {
    case 'status':
      return out(`Chassis Power is ${m.host.power === 'on' ? 'on' : 'off'}\n`);
    case 'on':
      await m.act('power-on');
      return out('Chassis Power Control: Up/On\n');
    case 'off':
      await m.act('power-off');
      return out('Chassis Power Control: Down/Off\n');
    case 'cycle':
    case 'reset':
      if (m.host.power !== 'on') return fail('Set Chassis Power Control to Cycle failed: Command not supported in present state', 1);
      await m.act('reboot');
      return out(`Chassis Power Control: ${order === 'cycle' ? 'Cycle' : 'Reset'}\n`);
  }
  return absent(`ipmitool chassis power ${order ?? ''}`);
}
