/** The shell of `root` on a host of the cloud, reached with `ssh`. */
import { defineCommand } from 'just-bash';
import { agentOf, hostAddress, isUp } from '../engine/hosts.ts';
import { fail, ping } from './network-tools.ts';
import type { NetworkHost } from './network-tools.ts';
import { DATABASE, DATABASE_LOG, databaseLog } from '../engine/database.ts';
import { bareFiles, bareCommands } from './bare-host.ts';
import { docker, extraFiles, ip, journalctl, logText, otherLogs, restart, systemctl, uptime } from './host-tools.ts';
import type { Machine } from './host-tools.ts';
import { dmidecode } from './hardware-tools.ts';
import { AGENT, agentErrors } from '../engine/switches.ts';
import { stableId } from '../engine/ids.ts';
import { ETC, hasAgents } from '../engine/deployed.ts';
import type { CustomCommand } from 'just-bash';
import { isReachable, nodeOf } from '../engine/node.ts';
import { NodeSystem } from './node-tools.ts';
import { RemoteShell, filesUnder, replaceFiles } from './remote-shell.ts';

/** On a real host, a link to a volume of Docker. Here, the folder itself. */
const LOGS = '/var/log/kolla';

const AGENT_LOG = `${LOGS}/neutron/neutron-openvswitch-agent.log`;
/** What these two say of their storage when they start. */
const STORAGE_LOGS = [['cinder_volume', `${LOGS}/cinder/cinder-volume.log`], ['glance_api', `${LOGS}/glance/glance-api.log`]] as const;
const AGENT_LOGGER = 'neutron.plugins.ml2.drivers.openvswitch.agent.ovs_neutron_agent';

export class HostShell extends RemoteShell {
  private readonly log: string;
  private readonly machine: () => Machine;
  private written = 0;
  /** What the cloud has in `/etc/kolla` on this host. */
  private config: Record<string, string> = {};

  /** Only in the labs about the system of the servers. */
  private readonly system: NodeSystem | undefined;
  /** It came by the BMC, and needs no network. */
  readonly console: boolean;

  constructor(name: string, machine: () => Machine, sleep: (seconds: number) => Promise<void>, network: NetworkHost, { console = false, editors = [] }: { console?: boolean; editors?: CustomCommand[] } = {}) {
    const { state } = machine();
    const system = nodeOf(state, name) ? new NodeSystem(machine) : undefined;
    const withSystem = (commands: CustomCommand[]) => (system ? system.commands([...commands, ...editors]) : commands);
    const bare = state.deployment?.hosts[name]?.bare ?? false;
    const serves = state.deployment?.in_service ?? false;
    const log = agentOf(machine().host).log;
    super(
      {
        name,
        user: 'root',
        home: '/root',
        files: bare ? { ...bareFiles, ...(serves ? { [log]: '', ...otherLogs(machine()) } : {}) } : { [log]: '', ...extraFiles(machine()) },
        commands: withSystem([
          ...(bare
            ? bareCommands(machine)
            : [
                defineCommand('docker', (args) => docker(args, machine())),
                defineCommand('systemctl', (args) => systemctl(args, machine())),
                defineCommand('journalctl', async (args) => journalctl(args, machine())),
                defineCommand('ip', async (args) => ip(args, machine())),
              ]),
          defineCommand('ping', async (args) => {
            const address = args.at(-1) ?? '';
            const known = machine().state.hosts.some((h) => h.name === address || hostAddress(machine().state, h) === address);
            return known ? ping(args, network) : fail('ping: from a server, only the other servers are simulated, such as: ping -c 2 compute-1', 1);
          }),
          ...(machine().host.hardware ? [defineCommand('dmidecode', async (args) => dmidecode(args, machine()))] : []),
          defineCommand('uptime', async (args) => uptime(args, machine())),
          defineCommand('reboot', (args) => restart('reboot', args, machine())),
          defineCommand('shutdown', (args) => restart('shutdown', args, machine())),
          defineCommand('poweroff', (args) => restart('poweroff', args, machine())),
        ]),
        elsewhere: [...(bare ? ['apt-get', ...(serves ? [] : ['journalctl']), 'df', 'lscpu'] : ['free']), 'nano', 'vi', 'vim', 'openstack', 'kolla-ansible', 'ssh', 'nc', 'ipmitool', 'virsh', 'dmesg', 'top', 'ps', 'pgrep', 'ss', 'uname', 'dnf', 'apt'],
        advice: 'on a host of the cloud. Go back to your computer with "exit".',
      },
      sleep,
    );
    this.machine = machine;
    this.log = log;
    this.system = system;
    this.console = console;
  }

  get connected(): boolean {
    const { host, now, state } = this.machine();
    return isUp(host, now) && (this.console || isReachable(state, host));
  }

  /** It runs, and its network is gone. */
  get cutOff(): boolean {
    const { host, now, state } = this.machine();
    return isUp(host, now) && !this.console && !isReachable(state, host);
  }

  protected override async refresh(): Promise<void> {
    await this.system?.refresh(this.bash.fs);
    const { host, now, state } = this.machine();
    const bare = state.deployment?.hosts[host.name]?.bare ?? false;
    const lines = bare && !state.deployment!.in_service ? [] : host.log.filter((l) => l.at <= now);
    // Only what is new, so that the file stays as the learner left it.
    for (const entry of lines.slice(this.written)) await this.bash.fs.appendFile(this.log, `${logText(entry)}\n`);
    this.written = lines.length;
    const { deployment } = state;
    if (!deployment) return;
    const database = deployment.in_service && deployment.hosts[host.name]!.containers[DATABASE];
    if (database) {
      await this.bash.fs.mkdir(DATABASE_LOG.replace(/\/[^/]+$/, ''), { recursive: true });
      await this.bash.fs.writeFile(DATABASE_LOG, databaseLog(deployment, database, now));
    }
    const server = deployment.in_service && deployment.hosts[host.name]!.containers.neutron_server;
    if (server && server.log) {
      const lines = server.log.map(({ at, text }) => logText({ at, level: 'ERROR', logger: 'neutron.plugins.ml2.managers', context: `None req-${stableId(text)}`, text }));
      await this.bash.fs.writeFile(`${LOGS}/neutron/neutron-server.log`, lines.map((l) => `${l}\n`).join(''));
    }
    for (const [name, path] of STORAGE_LOGS) {
      const container = deployment.hosts[host.name]!.containers[name];
      const lines = container?.log?.filter((l) => l.at <= now) ?? [];
      if (lines.length) await this.bash.fs.mkdir(path.replace(/\/[^/]+$/, ''), { recursive: true });
      if (lines.length) await this.bash.fs.writeFile(path, lines.map(({ at, text }) => {
        const [, level = 'INFO', logger = '', rest = ''] = /^(\S+) (\S+) (.*)$/s.exec(text) ?? [];
        return `${logText({ at, level: level as 'INFO', logger, context: '-', text: rest })}\n`;
      }).join(''));
    }
    const agent = deployment.in_service && deployment.hosts[host.name]!.containers[AGENT];
    if (agent && agent.log) {
      const lines = agentErrors(agent, now).map(({ at, text }) => logText({ at, level: 'ERROR', logger: AGENT_LOGGER, context: '-', text }));
      await this.bash.fs.writeFile(AGENT_LOG, lines.map((l) => `${l}\n`).join(''));
    }
    const files = Object.entries(deployment.hosts[host.name]!.files).filter(([path]) => (bare && path !== LOGS) || path.startsWith(`${ETC}/`));
    const now_there = Object.fromEntries(files.map(([path, sum]) => [path, deployment.texts[sum]!]));
    await replaceFiles(this.bash.fs, this.config, now_there);
    this.config = now_there;
  }

  protected override async report(): Promise<void> {
    await this.system?.report(this.bash.fs);
    const { state, host } = this.machine();
    if (!state.deployment || !hasAgents(state.deployment, host.name)) return;
    // The files of the other services are only there to be read.
    const files = await filesUnder(this.bash.fs, ETC);
    if (!state.deployment.hosts[host.name]!.bare) for (const path of Object.keys(extraFiles(this.machine()))) delete files[path];
    // The learner changes the files of Kolla-Ansible only: the simulation forgets what they do to the others.
    const before = Object.entries(this.config).filter(([path]) => path.startsWith(`${ETC}/`));
    if (JSON.stringify(Object.entries(files).sort()) === JSON.stringify(before.sort())) return;
    this.config = { ...this.config, ...files };
    for (const [path] of before) if (!(path in files)) delete this.config[path];
    await this.machine().edit(files);
  }
}
