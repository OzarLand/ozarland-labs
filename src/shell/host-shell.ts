/** The shell of `root` on a compute host, reached with `ssh`. */
import { Bash, defineCommand } from 'just-bash';
import { agentOf, isUp } from '../engine/hosts.ts';
import { docker, ip, journalctl, logText, restart, systemctl, uptime } from './host-tools.ts';
import type { Machine } from './host-tools.ts';
import type { ToolResult } from './network-tools.ts';

const ROOT = '/root';

export class HostShell {
  readonly name: string;
  private readonly bash: Bash;
  private readonly log: string;
  private readonly machine: () => Machine;
  private env: Record<string, string> = { HOME: ROOT, USER: 'root', LOGNAME: 'root' };
  private cwd = ROOT;
  private written = 0;

  constructor(name: string, machine: () => Machine, sleep: (seconds: number) => Promise<void>) {
    this.name = name;
    this.machine = machine;
    this.log = agentOf(machine().host).log;
    const elsewhere = (command: string) =>
      defineCommand(command, async () => ({
        stdout: '',
        stderr: `${command}: not simulated on a compute host. Go back to your computer with "exit".\n`,
        exitCode: 1,
      }));
    this.bash = new Bash({
      cwd: ROOT,
      env: this.env,
      files: { [`${ROOT}/.keep`]: '', '/etc/hostname': `${name}\n`, [this.log]: '' },
      customCommands: [
        defineCommand('docker', (args) => docker(args, machine())),
        defineCommand('systemctl', (args) => systemctl(args, machine())),
        defineCommand('journalctl', async (args) => journalctl(args, machine())),
        defineCommand('hostname', async () => ({ stdout: `${name}\n`, stderr: '', exitCode: 0 })),
        defineCommand('whoami', async () => ({ stdout: 'root\n', stderr: '', exitCode: 0 })),
        defineCommand('ip', async (args) => ip(args, machine())),
        defineCommand('uptime', async (args) => uptime(args, machine())),
        defineCommand('reboot', (args) => restart('reboot', args, machine())),
        defineCommand('shutdown', (args) => restart('shutdown', args, machine())),
        defineCommand('poweroff', (args) => restart('poweroff', args, machine())),
        // The session is already the one of root.
        defineCommand('sudo', async (args, ctx) => {
          const line = args.map((a) => `'${a.replaceAll("'", "'\\''")}'`).join(' ');
          return ctx.exec!(line, { cwd: ctx.cwd });
        }),
        defineCommand('sleep', async (args) => {
          await sleep(Number.parseFloat(args[0] ?? '') || 0);
          return { stdout: '', stderr: '', exitCode: 0 };
        }),
        ...['openstack', 'ssh', 'ping', 'nc', 'ipmitool', 'virsh', 'dmesg', 'top', 'free', 'ps', 'ss', 'uname', 'dnf', 'apt'].map(elsewhere),
      ],
    });
  }

  get place(): string {
    return this.cwd === ROOT ? '~' : this.cwd.replace(`${ROOT}/`, '~/');
  }

  /** False once the host went down: the session is lost. */
  get connected(): boolean {
    const { host, now } = this.machine();
    return isUp(host, now);
  }

  async run(line: string, columns: number, signal?: AbortSignal): Promise<ToolResult> {
    const { host, now } = this.machine();
    const lines = host.log.filter((l) => l.at <= now);
    // Only what is new, so that the file stays as the learner left it.
    for (const entry of lines.slice(this.written)) await this.bash.fs.appendFile(this.log, `${logText(entry)}\n`);
    this.written = lines.length;
    const env = { ...this.env, COLUMNS: String(columns) };
    const result = await this.bash.exec(line, { env, cwd: this.cwd, ...(signal ? { signal } : {}) });
    this.env = result.env;
    this.cwd = result.env.PWD ?? this.cwd;
    return result;
  }
}
