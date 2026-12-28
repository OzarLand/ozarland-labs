/** The files of a simulated machine. As on a real one, nothing is written in a folder that does not exist. */
import { InMemoryFs } from 'just-bash';
import type { InitialFiles } from 'just-bash';

type Write = Parameters<InMemoryFs['writeFile']>;
type Copy = Parameters<InMemoryFs['cp']>;

export class Files extends InMemoryFs {
  constructor(files: InitialFiles) {
    super(files);
  }

  private async needFolder(path: string): Promise<void> {
    const folder = path.replace(/\/+[^/]*\/*$/, '') || '/';
    if (!(await this.exists(folder))) throw new Error(`ENOENT: no such file or directory, open '${path}'`);
  }

  override async writeFile(...args: Write): Promise<void> {
    await this.needFolder(args[0]);
    return super.writeFile(...args);
  }

  override async appendFile(...args: Write): Promise<void> {
    await this.needFolder(args[0]);
    return super.appendFile(...args);
  }

  override async cp(...args: Copy): Promise<void> {
    await this.needFolder(args[1]);
    return super.cp(...args);
  }

  override async mv(from: string, to: string): Promise<void> {
    await this.needFolder(to);
    return super.mv(from, to);
  }
}
