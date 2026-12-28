/** The files of a simulated machine. As on a real one, nothing is written in a folder that does not exist. */
import { InMemoryFs } from 'just-bash';
import type { InitialFiles } from 'just-bash';

type Write = Parameters<InMemoryFs['writeFile']>;
type Copy = Parameters<InMemoryFs['cp']>;

/** The programs of a virtual environment, and the script of Kolla-Ansible. The list of files that is saved has no modes: the place says it. */
const isProgram = (path: string) => (/\/bin\/[^/]+$/.test(path) && !path.endsWith('/activate')) || path.endsWith('/share/kolla-ansible/init-runonce');

/** The files of the administrator, which `post-deploy` writes for its owner alone. */
const isSecret = (path: string) => /^\/etc\/kolla\/([\w-]+-openrc[\w-]*\.sh|clouds\.yaml)$/.test(path);
const modeOf = (path: string) => (isProgram(path) ? 0o755 : isSecret(path) ? 0o600 : undefined);

export class Files extends InMemoryFs {
  /** `sudo` runs a command in the name of the administrator. */
  root = false;
  /** Folders of `/etc` that are the learner's. Undefined: nobody asks, as for `root` on a server. */
  readonly mine: Set<string> | undefined;

  /** With `guarded`, the learner writes in `/etc` only where a folder is theirs: those that the files already have. */
  constructor(files: Record<string, string>, guarded = false) {
    const known = Object.entries(files).map(([path, content]) => [path, modeOf(path) ? { content, mode: modeOf(path) } : content]);
    super(Object.fromEntries(known) as InitialFiles);
    const folders = Object.keys(files).map((path) => /^\/etc\/[^/]+(?=\/)/.exec(path)?.[0]);
    this.mine = guarded ? new Set(folders.filter((f) => f !== undefined)) : undefined;
  }

  /** Does this path belong to the administrator? */
  isForeign(path: string): boolean {
    if (!this.mine || !path.startsWith('/etc')) return false;
    return ![...this.mine].some((folder) => path === folder || path.startsWith(`${folder}/`));
  }

  private mayChange(path: string): void {
    if (!this.root && this.isForeign(path)) throw new Error(`EACCES: permission denied, open '${path}'`);
  }

  private async needFolder(path: string): Promise<void> {
    this.mayChange(path);
    const folder = path.replace(/\/+[^/]*\/*$/, '') || '/';
    if (!(await this.exists(folder))) throw new Error(`ENOENT: no such file or directory, open '${path}'`);
  }

  override async writeFile(...args: Write): Promise<void> {
    await this.needFolder(args[0]);
    await super.writeFile(...args);
    const mode = modeOf(args[0]);
    if (mode) await this.chmod(args[0], mode);
  }

  override async appendFile(...args: Write): Promise<void> {
    await this.needFolder(args[0]);
    return super.appendFile(...args);
  }

  override async cp(...args: Copy): Promise<void> {
    await this.needFolder(args[1]);
    return super.cp(...args);
  }

  override async mkdir(...args: Parameters<InMemoryFs['mkdir']>): Promise<void> {
    if (!(await this.exists(args[0]))) this.mayChange(args[0]);
    return super.mkdir(...args);
  }

  override async rm(...args: Parameters<InMemoryFs['rm']>): Promise<void> {
    this.mayChange(args[0]);
    return super.rm(...args);
  }

  override async mv(from: string, to: string): Promise<void> {
    this.mayChange(from);
    await this.needFolder(to);
    return super.mv(from, to);
  }
}
