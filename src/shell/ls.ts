/** `ls -l` of the shell gives every file the same rights. This one shows the real ones, such as those of a file with a password. */
import { Bash, defineCommand } from 'just-bash';
import type { Command } from 'just-bash';
import { quoted } from './remote-shell.ts';

const LINE = /^-rw-r--r--( +\d+ \S+ \S+ +\S+ \S+ +\d+ +\S+ )(.+)$/;

const rights = (mode: number) => [...'rwxrwxrwx'].map((letter, i) => (mode & (0o400 >> i) ? letter : '-')).join('');

export const ls = (): Command =>
  defineCommand('ls', async (args, { fs, cwd }) => {
    const result = await new Bash({ fs }).exec(quoted(['ls', ...args]), { cwd });
    const given = args.filter((a) => !a.startsWith('-'));
    let folder = cwd;
    if (given.length === 1 && (await fs.exists(fs.resolvePath(cwd, given[0]!))) && (await fs.stat(fs.resolvePath(cwd, given[0]!))).isDirectory) {
      folder = fs.resolvePath(cwd, given[0]!);
    }
    const lines = [];
    for (const line of result.stdout.split('\n')) {
      const [, middle = '', name = ''] = LINE.exec(line) ?? [];
      if (line.endsWith(':')) folder = fs.resolvePath(cwd, line.slice(0, -1));
      const path = fs.resolvePath(folder, name);
      lines.push(name && (await fs.exists(path)) ? `-${rights((await fs.stat(path)).mode)}${middle}${name}` : line);
    }
    return { stdout: lines.join('\n'), stderr: result.stderr, exitCode: result.exitCode };
  });
