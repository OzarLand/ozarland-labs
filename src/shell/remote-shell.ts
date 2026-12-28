/** A shell on another machine than the learner's computer: a host of the cloud, or a VM. */
import { Bash, defineCommand } from 'just-bash';
import type { CustomCommand } from 'just-bash';
import { Files } from './files.ts';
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

/** Words, as a line of the shell that gives them back unchanged. */
export const quoted = (args: string[]) => args.map((a) => `'${a.replaceAll("'", "'\\''")}'`).join(' ');

/** The files of a folder, by full path. The empty `.keep` files only make their folder exist. */
export async function filesUnder(fs: Bash['fs'], root: string, limit = Infinity): Promise<Record<string, string>> {
  const files: Record<string, string> = {};
  let size = 0;
  const walk = async (folder: string): Promise<void> => {
    for (const name of (await fs.readdir(folder)).sort()) {
      const path = `${folder}/${name}`;
      const stat = await fs.stat(path);
      if (stat.isDirectory) await walk(path);
      else if (name !== '.keep' && size + stat.size <= limit) {
        size += stat.size;
        files[path] = await fs.readFile(path);
      }
    }
  };
  if (await fs.exists(root)) await walk(root);
  return files;
}

/** Brings a folder from one list of files to another. */
export async function replaceFiles(fs: Bash['fs'], before: Record<string, string>, after: Record<string, string>): Promise<void> {
  for (const path of Object.keys(before)) if (!(path in after)) await fs.rm(path, { force: true });
  for (const [path, text] of Object.entries(after)) {
    if (before[path] === text) continue;
    await fs.mkdir(path.slice(0, path.lastIndexOf('/')), { recursive: true });
    await fs.writeFile(path, text);
  }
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
      fs: new Files({ [`${home}/.keep`]: '', '/tmp/.keep': '', '/etc/hostname': `${name}\n`, ...files }),
      customCommands: [
        say('hostname', name),
        say('whoami', user),
        // Nobody asks for a password.
        defineCommand('sudo', async (args, ctx) => {
          return ctx.exec!(quoted(args), { cwd: ctx.cwd });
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

  /** Tells the cloud what the command changed in the files. */
  protected async report(): Promise<void> {}

  async run(line: string, columns: number, signal?: AbortSignal): Promise<ToolResult> {
    await this.refresh();
    const env = { ...this.env, COLUMNS: String(columns) };
    const result = await this.bash.exec(line, { env, cwd: this.cwd, ...(signal ? { signal } : {}) });
    this.env = result.env;
    this.cwd = result.env.PWD ?? this.cwd;
    await this.report();
    return result;
  }
}
