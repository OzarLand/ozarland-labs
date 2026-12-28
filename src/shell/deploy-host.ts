/** Two programs of the deploy host that `init-runonce`, the script of Kolla-Ansible, needs. */
import type { CommandContext } from 'just-bash';
import { CIRROS } from '../engine/image.ts';
import { fail, out, ssh } from './network-tools.ts';
import type { NetworkHost } from './network-tools.ts';
import { quoted } from './remote-shell.ts';

/** The value of an option, and what is left without it. */
function take(args: string[], name: string): [string | undefined, string[]] {
  const at = args.indexOf(name);
  return at < 0 ? [undefined, args] : [args[at + 1], args.filter((_, i) => i !== at && i !== at + 1)];
}

/** Nothing leaves the page: only the image of CirrOS is there, as a stand-in. */
export async function curl(args: string[], { fs, cwd }: CommandContext) {
  const [name, others] = take(args, '-o');
  const address = others.find((a) => !a.startsWith('-')) ?? '';
  if (!CIRROS.address.test(address)) return fail('curl: this page reaches no other site. It only has the image of CirrOS 0.6.3 that init-runonce asks for.', 6);
  if (!name && !args.includes('-O')) return fail('curl: give a name to the file with -o', 23);
  await fs.writeFile(fs.resolvePath(cwd, name ?? address.split('/').at(-1)!), CIRROS.text);
  return out('');
}

const text = (value: string) => new TextEncoder().encode(value);
const base64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes));

/** A part of a public key: its length on four bytes, then itself. */
const part = (bytes: Uint8Array) => [0, 0, bytes.length >> 8, bytes.length & 255, ...bytes];

/** A real pair of keys, which opens nothing but the simulation. */
export async function sshKeygen(args: string[], { fs, cwd }: CommandContext) {
  const [type, a] = take(args, '-t');
  const [phrase, b] = take(a, '-N');
  const [name, rest] = take(b, '-f');
  if (type !== 'ecdsa' || phrase !== '' || !name || rest.some((r) => r !== '-q')) {
    return fail("ssh-keygen: here it only knows: ssh-keygen -t ecdsa -N '' -f FILE\nTo make another key, use: openstack keypair create --private-key FILE NAME", 1);
  }
  const path = fs.resolvePath(cwd, name);
  if (await fs.exists(path)) return fail(`${name} already exists.`, 1);
  const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  const point = new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey));
  const secret = new Uint8Array(await crypto.subtle.exportKey('pkcs8', pair.privateKey));
  const key = new Uint8Array([...part(text('ecdsa-sha2-nistp256')), ...part(text('nistp256')), ...part(point)]);
  await fs.mkdir(path.replace(/\/[^/]+$/, ''), { recursive: true });
  await fs.writeFile(path, `-----BEGIN PRIVATE KEY-----\n${base64(secret).replace(/.{64}/g, '$&\n').trimEnd()}\n-----END PRIVATE KEY-----\n`);
  await fs.writeFile(`${path}.pub`, `ecdsa-sha2-nistp256 ${base64(key)} learner@deploy\n`);
  return out(`Generating public/private ecdsa key pair.\nYour identification has been saved in ${name}\nYour public key has been saved in ${name}.pub\n`);
}

/** Copies files from a server to this computer. It asks the server with `ssh`, as the real one does. */
export async function scp(args: string[], { fs, cwd }: CommandContext, network: NetworkHost) {
  const words = args.filter((a) => !a.startsWith('-'));
  const options = args.filter((a) => a.startsWith('-')).join('').replaceAll('-', '');
  const target = words.at(-1) ?? '';
  const sources = words.slice(0, -1).map((w) => /^([^/:]+):(.*)$/.exec(w));
  if (!sources.length) return fail('usage: scp [-r] server:/path/of/the/file place', 1);
  if (/[^rpqC]/.test(options) || target.includes(':') || sources.some((s) => !s)) {
    return fail('scp: here it only copies from a server to this computer, such as: scp control-1:/etc/hostname .', 1);
  }
  const place = fs.resolvePath(cwd, target);
  const isFolder = (await fs.exists(place)) && (await fs.stat(place)).isDirectory;
  let stderr = '';
  const copy = async (server: string, from: string, to: string) => {
    const { stdout } = await ssh([server, quoted(['cat', from])], network);
    await fs.mkdir(to.replace(/\/[^/]+$/, ''), { recursive: true });
    await fs.writeFile(to, stdout);
  };
  for (const [, server = '', pattern = ''] of sources as RegExpExecArray[]) {
    const kind = 'if [ -d "$f" ]; then echo "folder $f"; elif [ -e "$f" ]; then echo "file $f"; else echo "nothing $f"; fi';
    const answer = await ssh([server, `for f in ${pattern || '.'}; do ${kind}; done`], network);
    if (answer.exitCode) return { ...answer, stderr: `${answer.stderr}scp: Connection closed\n` };
    const found = answer.stdout.trimEnd().split('\n').map((l) => l.split(/ (.*)/s) as [string, string]);
    if (found.length + sources.length > 2 && !isFolder) return fail(`scp: ${target}: Not a directory`, 1);
    for (const [what, path] of found) {
      const name = path.replace(/\/$/, '').split('/').at(-1)!;
      const to = isFolder ? `${place}/${name}` : place;
      if (what === 'nothing') stderr += `scp: ${path}: No such file or directory\n`;
      else if (what === 'file') await copy(server, path, to);
      else if (!options.includes('r')) stderr += `scp: ${path}: not a regular file\n`;
      else {
        const inside = await ssh([server, quoted(['find', path, '-type', 'f'])], network);
        await fs.mkdir(to, { recursive: true });
        for (const file of inside.stdout.split('\n').filter(Boolean)) await copy(server, file, `${to}/${file.slice(path.replace(/\/$/, '').length + 1)}`);
      }
    }
  }
  return { stdout: '', stderr, exitCode: stderr ? 1 : 0 };
}
