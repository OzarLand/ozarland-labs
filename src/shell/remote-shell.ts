/** A shell on another machine than the learner's computer: a host of the cloud, or a VM. */
import { Bash, defineCommand } from 'just-bash';
import type { CustomCommand } from 'just-bash';
import type { ToolResult } from './network-tools.ts';

export interface Place {
  /** Name of the machine. */
  name: string;
  user: string;
  home: string;
  files: Record<string, string>;
  commands: CustomCommand[];
  /** Commands that a learner may try there, and that the simulation does not have. */
  elsewhere: string[];
  /** What to do instead. */
  advice: string;
}

export abstract class RemoteShell {
  readonly name: string;
  readonly user: string;
  protected readonly bash: Bash;
  private readonly home: string;
  private env: Record<string, string>;
  private cwd: string;

  constructor({ name, user, home, files, commands, elsewhere, advice }: Place, sleep: (seconds: number) => Promise<void>) {
    this.name = name;
    this.user = user;
    this.home = home;
    this.cwd = home;
    this.env = { HOME: home, USER: user, LOGNAME: user };
    const say = (command: string, text: string) => defineCommand(command, async () => ({ stdout: `${text}\n`, stderr: '', exitCode: 0 }));
    this.bash = new Bash({
      cwd: home,
      env: this.env,
      files: { [`${home}/.keep`]: '', '/etc/hostname': `${name}\n`, ...files },
      customCommands: [
        say('hostname', name),
        say('whoami', user),
        // Nobody asks for a password.
        defineCommand('sudo', async (args, ctx) => {
          const line = args.map((a) => `'${a.replaceAll("'", "'\\''")}'`).join(' ');
          return ctx.exec!(line, { cwd: ctx.cwd });
        }),
        defineCommand('sleep', async (args) => {
          await sleep(Number.parseFloat(args[0] ?? '') || 0);
          return { stdout: '', stderr: '', exitCode: 0 };
        }),
        ...elsewhere.map((command) =>
          defineCommand(command, async () => ({ stdout: '', stderr: `${command}: not simulated ${advice}\n`, exitCode: 1 })),
        ),
        ...commands,
      ],
    });
  }

  /** The place shown in the prompt. */
  get place(): string {
    return this.cwd === this.home ? '~' : this.cwd.replace(`${this.home}/`, '~/');
  }

  /** False once the machine went down: the session is lost. */
  abstract get connected(): boolean;

  /** Brings the files up to date, before a command. */
  protected async refresh(): Promise<void> {}

  async run(line: string, columns: number, signal?: AbortSignal): Promise<ToolResult> {
    await this.refresh();
    const env = { ...this.env, COLUMNS: String(columns) };
    const result = await this.bash.exec(line, { env, cwd: this.cwd, ...(signal ? { signal } : {}) });
    this.env = result.env;
    this.cwd = result.env.PWD ?? this.cwd;
    return result;
  }
}
