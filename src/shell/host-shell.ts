/** The shell of `root` on a host of the cloud, reached with `ssh`. */
import { defineCommand } from 'just-bash';
import { agentOf, isUp } from '../engine/hosts.ts';
import { docker, extraFiles, ip, journalctl, logText, restart, systemctl, uptime } from './host-tools.ts';
import type { Machine } from './host-tools.ts';
import { RemoteShell } from './remote-shell.ts';

export class HostShell extends RemoteShell {
  private readonly log: string;
  private readonly machine: () => Machine;
  private written = 0;

  constructor(name: string, machine: () => Machine, sleep: (seconds: number) => Promise<void>) {
    const log = agentOf(machine().host).log;
    super(
      {
        name,
        user: 'root',
        home: '/root',
        files: { [log]: '', ...extraFiles(machine()) },
        commands: [
          defineCommand('docker', (args) => docker(args, machine())),
          defineCommand('systemctl', (args) => systemctl(args, machine())),
          defineCommand('journalctl', async (args) => journalctl(args, machine())),
          defineCommand('ip', async (args) => ip(args, machine())),
          defineCommand('uptime', async (args) => uptime(args, machine())),
          defineCommand('reboot', (args) => restart('reboot', args, machine())),
          defineCommand('shutdown', (args) => restart('shutdown', args, machine())),
          defineCommand('poweroff', (args) => restart('poweroff', args, machine())),
        ],
        elsewhere: ['openstack', 'ssh', 'ping', 'nc', 'ipmitool', 'virsh', 'dmesg', 'top', 'free', 'ps', 'pgrep', 'ss', 'uname', 'dnf', 'apt'],
        advice: 'on a compute host. Go back to your computer with "exit".',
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
    const { host, now } = this.machine();
    const lines = host.log.filter((l) => l.at <= now);
    // Only what is new, so that the file stays as the learner left it.
    for (const entry of lines.slice(this.written)) await this.bash.fs.appendFile(this.log, `${logText(entry)}\n`);
    this.written = lines.length;
  }
}
