/** The shell of the learner: a simulated bash where `openstack` is the real client. */
import { Bash, defineCommand } from 'just-bash';
import type { RunRequest, RunResult } from '../client/runtime.ts';
import { reach } from '../engine/path.ts';
import type { CloudState } from '../engine/types.ts';
import { nc, ping, ssh } from './network-tools.ts';
import type { NetworkHost } from './network-tools.ts';

export const HOME = '/home/learner';
/** What the learner's files may weigh when they travel to the client and to the saved progress. */
const FILES_LIMIT = 256 * 1024;

export interface ShellHost {
  runClient(request: RunRequest): Promise<RunResult>;
  /** Moves the simulated clock forward. */
  advance(seconds: number): Promise<void>;
  /** The cloud after the last command. */
  state(): CloudState;
}

export interface ShellResult {
  stdout: string;
  stderr: string;
  code: number;
}

export class Shell {
  private readonly bash: Bash;
  private env: Record<string, string>;
  private cwd = HOME;
  private screen = { terminal: true, columns: 80 };

  constructor(host: ShellHost, env: Record<string, string>, files: Record<string, string> = {}) {
    this.env = { ...env, HOME, USER: 'learner' };
    const outside: NetworkHost = {
      async reach(address, protocol, port) {
        // A VM may have finished its start since the last command.
        await host.advance(0);
        return reach(host.state(), address, protocol, port);
      },
      advance: (seconds) => host.advance(seconds),
    };
    const absent = (name: string) =>
      defineCommand(name, async () => ({
        stdout: '',
        stderr: `${name}: not simulated. This terminal is on your computer, outside the cloud, and the VMs have no system inside.\n`,
        exitCode: 1,
      }));
    this.bash = new Bash({
      cwd: HOME,
      env: this.env,
      files: { [`${HOME}/.keep`]: '', '/tmp/.keep': '', ...files },
      customCommands: [
        defineCommand('openstack', async (args, ctx) => {
          const env = Object.fromEntries(ctx.env);
          const files = await this.files();
          const stdin = typeof ctx.stdin === 'string' ? ctx.stdin : '';
          const result = await host.runClient({ args, env, cwd: ctx.cwd, home: HOME, stdin, files, ...this.screen });
          await this.apply(files, result.files);
          return { stdout: result.stdout, stderr: result.stderr, exitCode: result.code };
        }),
        defineCommand('sleep', async (args) => {
          const seconds = Number.parseFloat(args[0] ?? '');
          if (!(seconds >= 0)) return { stdout: '', stderr: 'sleep: give a number of seconds\n', exitCode: 1 };
          await host.advance(seconds);
          return { stdout: '', stderr: '', exitCode: 0 };
        }),
        defineCommand('ping', (args) => ping(args, outside)),
        defineCommand('ssh', (args) => ssh(args, outside)),
        defineCommand('nc', (args) => nc(args, outside)),
        ...['scp', 'nova', 'neutron', 'glance', 'virsh', 'docker', 'kubectl', 'systemctl'].map(absent),
      ],
    });
  }

  /** The place shown in the prompt. */
  get place(): string {
    return this.cwd === HOME ? '~' : this.cwd.replace(`${HOME}/`, '~/');
  }

  /** The OpenStack account that the next command uses. */
  get account(): string {
    return this.env.OS_USERNAME ?? '';
  }

  async run(line: string, columns: number, signal?: AbortSignal): Promise<ShellResult> {
    // The simulated bash does not say where an output goes: a pipe, a file or `$( )` in the line is the sign.
    this.screen = { terminal: !/[|>`]|\$\(/.test(line), columns };
    const env = { ...this.env, COLUMNS: String(columns) };
    const result = await this.bash.exec(line, { env, cwd: this.cwd, ...(signal ? { signal } : {}) });
    this.env = result.env;
    this.cwd = result.env.PWD ?? this.cwd;
    return { stdout: result.stdout, stderr: result.stderr, code: result.exitCode };
  }

  /** The learner's files, by full path. */
  async files(): Promise<Record<string, string>> {
    const files: Record<string, string> = {};
    let size = 0;
    const walk = async (folder: string): Promise<void> => {
      for (const name of (await this.bash.fs.readdir(folder)).sort()) {
        const path = `${folder}/${name}`;
        const stat = await this.bash.fs.stat(path);
        if (stat.isDirectory) await walk(path);
        else if (name !== '.keep' && size + stat.size <= FILES_LIMIT) {
          size += stat.size;
          files[path] = await this.bash.fs.readFile(path);
        }
      }
    };
    await walk(HOME);
    return files;
  }

  private async apply(before: Record<string, string>, after: Record<string, string>): Promise<void> {
    for (const path of Object.keys(before)) if (!(path in after)) await this.bash.fs.rm(path, { force: true });
    for (const [path, text] of Object.entries(after)) {
      if (before[path] === text) continue;
      await this.bash.fs.mkdir(path.slice(0, path.lastIndexOf('/')), { recursive: true });
      await this.bash.fs.writeFile(path, text);
    }
  }
}
