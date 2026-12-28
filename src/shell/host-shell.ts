/** The shell of `root` on a host of the cloud, reached with `ssh`. */
import { defineCommand } from 'just-bash';
import { agentOf, isUp } from '../engine/hosts.ts';
import { bareFiles, bareCommands } from './bare-host.ts';
import { docker, extraFiles, ip, journalctl, logText, restart, systemctl, uptime } from './host-tools.ts';
import type { Machine } from './host-tools.ts';
import { ETC } from '../engine/deployed.ts';
import { RemoteShell, filesUnder, replaceFiles } from './remote-shell.ts';

export class HostShell extends RemoteShell {
  private readonly log: string;
  private readonly machine: () => Machine;
  private written = 0;
  /** What the cloud has in `/etc/kolla` on this host. */
  private config: Record<string, string> = {};

  constructor(name: string, machine: () => Machine, sleep: (seconds: number) => Promise<void>) {
    const { state } = machine();
    const bare = state.deployment?.hosts[name]?.bare ?? false;
    const log = agentOf(machine().host).log;
    super(
      {
        name,
        user: 'root',
        home: '/root',
        files: bare ? bareFiles : { [log]: '', ...extraFiles(machine()) },
        commands: [
          ...(bare
            ? bareCommands(machine)
            : [
                defineCommand('docker', (args) => docker(args, machine())),
                defineCommand('systemctl', (args) => systemctl(args, machine())),
                defineCommand('journalctl', async (args) => journalctl(args, machine())),
                defineCommand('ip', async (args) => ip(args, machine())),
              ]),
          defineCommand('uptime', async (args) => uptime(args, machine())),
          defineCommand('reboot', (args) => restart('reboot', args, machine())),
          defineCommand('shutdown', (args) => restart('shutdown', args, machine())),
          defineCommand('poweroff', (args) => restart('poweroff', args, machine())),
        ],
        elsewhere: [...(bare ? ['apt-get', 'journalctl', 'df', 'lscpu'] : ['free']), 'nano', 'vi', 'vim', 'openstack', 'kolla-ansible', 'ssh', 'ping', 'nc', 'ipmitool', 'virsh', 'dmesg', 'top', 'ps', 'pgrep', 'ss', 'uname', 'dnf', 'apt'],
        advice: 'on a host of the cloud. Go back to your computer with "exit".',
      },
      sleep,
    );
    this.machine = machine;
    this.log = log;
  }

  get connected(): boolean {
    const { host, now } = this.machine();
    return isUp(host, now);
  }

  protected override async refresh(): Promise<void> {
    const { host, now, state } = this.machine();
    const bare = state.deployment?.hosts[host.name]?.bare ?? false;
    const lines = bare ? [] : host.log.filter((l) => l.at <= now);
    // Only what is new, so that the file stays as the learner left it.
    for (const entry of lines.slice(this.written)) await this.bash.fs.appendFile(this.log, `${logText(entry)}\n`);
    this.written = lines.length;
    const { deployment } = state;
    if (!deployment) return;
    const files = Object.entries(deployment.hosts[host.name]!.files).filter(([path]) => bare || path.startsWith(`${ETC}/`));
    const now_there = Object.fromEntries(files.map(([path, sum]) => [path, deployment.texts[sum]!]));
    await replaceFiles(this.bash.fs, this.config, now_there);
    this.config = now_there;
  }

  protected override async report(): Promise<void> {
    const { state, host } = this.machine();
    if (!state.deployment || state.deployment.hosts[host.name]!.bare) return;
    // The files of the other services are only there to be read.
    const files = await filesUnder(this.bash.fs, ETC);
    for (const path of Object.keys(extraFiles(this.machine()))) delete files[path];
    if (JSON.stringify(Object.entries(files).sort()) === JSON.stringify(Object.entries(this.config).sort())) return;
    this.config = files;
    await this.machine().edit(files);
  }
}
