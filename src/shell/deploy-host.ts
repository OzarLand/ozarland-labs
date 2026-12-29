/** Two programs of the deploy host that `init-runonce`, the script of Kolla-Ansible, needs. */
import type { CommandContext } from 'just-bash';
import { frontendAt } from '../engine/frontends.ts';
import { CIRROS } from '../engine/image.ts';
import { cloudHolds } from '../engine/services.ts';
import type { CloudState } from '../engine/types.ts';
import { fail, out, ssh } from './network-tools.ts';
import type { NetworkHost } from './network-tools.ts';
import { quoted } from './remote-shell.ts';

/** The value of an option, and what is left without it. */
function take(args: string[], name: string): [string | undefined, string[]] {
  const at = args.indexOf(name);
  return at < 0 ? [undefined, args] : [args[at + 1], args.filter((_, i) => i !== at && i !== at + 1)];
}

/** The dashboard, on the address of the cloud: it sends everybody to its page of login. The other services have "openstack". */
function askCloud(args: string[], state: CloudState) {
  const [, scheme, host = '', given, path = ''] = /^(?:(https?):\/\/)?([\d.]+)(?::(\d+))?(\/.*)?$/.exec(args.at(-1) ?? '') ?? [];
  if (!cloudHolds(state, host)) return undefined;
  const options = args.slice(0, -1).join('').replaceAll('-', '');
  const silent = /s/.test(options) && !/S/.test(options);
  const port = Number(given ?? (scheme === 'https' ? 443 : 80));
  const name = frontendAt(state, host, port);
  if (!name) return { stdout: '', stderr: silent ? '' : `curl: (7) Failed to connect to ${host} port ${port} after 0 ms: Couldn't connect to server\n`, exitCode: 7 };
  if (name !== 'horizon_front' || scheme === 'https' || !/^[IisS]*$/.test(options) || !/^\/?$/.test(path)) {
    return fail(`curl: port ${port} answers, and this is all that is simulated. For the dashboard: curl -I http://${host}:PORT`, 1);
  }
  // An answer of this kind has no text: without -I or -i, curl shows nothing.
  return out(/i/i.test(options) ? 'HTTP/1.1 302 Found\nlocation: /auth/login/?next=/\n\n' : '');
}

/** Nothing leaves the page: only the image of CirrOS is there, as a stand-in. */
export async function curl(args: string[], { fs, cwd }: CommandContext, state: CloudState) {
  const answer = askCloud(args, state);
  if (answer) return answer;
  const [name, others] = take(args, '-o');
  const address = others.find((a) => !a.startsWith('-')) ?? '';
  if (!CIRROS.address.test(address)) return fail('curl: this page reaches no other site. It only has the image of CirrOS 0.6.3 that init-runonce asks for.', 6);
  if (!name && !args.some((a) => /^-[A-Za-z]*O/.test(a))) return fail('curl: give a name to the file with -o', 23);
  await fs.writeFile(fs.resolvePath(cwd, name ?? address.split('/').at(-1)!), CIRROS.text);
  return out('');
}

/** Changes the format of an image. It only knows the one that `curl` brings. */
export async function qemuImg(args: string[], { fs, cwd }: CommandContext) {
  const known = async (name: string) => {
    const path = fs.resolvePath(cwd, name);
    const text = (await fs.exists(path)) ? await fs.readFile(path) : undefined;
    return text === CIRROS.text ? 'qcow2' : text === CIRROS.raw ? 'raw' : text;
  };
  const words = args.filter((a) => !a.startsWith('-'));
  const lost = (name: string) => fail(`qemu-img: Could not open '${name}': Could not open '${name}': No such file or directory`, 1);
  if (args[0] === 'info' && args.length === 2) {
    const format = await known(args[1]!);
    if (format === undefined) return lost(args[1]!);
    if (format !== 'qcow2' && format !== 'raw') return fail('qemu-img: this lab only knows the image of CirrOS that curl brings.', 1);
    const size = format === 'raw' ? '112 MiB' : '20.7 MiB';
    return out(`image: ${args[1]}\nfile format: ${format}\nvirtual size: 112 MiB (${CIRROS.virtual_size} bytes)\ndisk size: ${size}\n`);
  }
  if (args[0] === 'convert') {
    const [from, a] = take(args.slice(1), '-f');
    const [to, b] = take(a, '-O');
    const [source, target, ...more] = b;
    if (!source || !target || more.length || words.length < 3 || to !== 'raw' || (from ?? 'qcow2') !== 'qcow2') return fail('qemu-img: this lab only has: qemu-img convert -f qcow2 -O raw FILE NEW_FILE', 1);
    const format = await known(source);
    if (format === undefined) return lost(source);
    if (format !== 'qcow2') return fail('qemu-img: this lab only knows the image of CirrOS that curl brings.', 1);
    await fs.writeFile(fs.resolvePath(cwd, target), CIRROS.raw);
    return out('');
  }
  return fail('qemu-img: this lab has "qemu-img info FILE" and "qemu-img convert -f qcow2 -O raw FILE NEW_FILE".', 1);
}

const text = (value: string) => new TextEncoder().encode(value);
const base64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes));

/** A part of a public key: its length on four bytes, then itself. */
const part = (bytes: Uint8Array) => [0, 0, bytes.length >> 8, bytes.length & 255, ...bytes];

/** A real pair of keys, which opens nothing but the simulation. */
export async function sshKeygen(args: string[], { fs, cwd }: CommandContext, forget: (host: string) => Promise<boolean>) {
  const file = '/home/learner/.ssh/known_hosts';
  if (args.length === 4 && args[0] === '-f' && args[1] === file) args = args.slice(2);
  if (args[0] === '-R' && args.length === 2) {
    if (!(await forget(args[1]!))) return fail(`Host ${args[1]} not found in ${file}`, 1);
    return out(`# Host ${args[1]} found\n${file} updated.\nOriginal contents retained as ${file}.old\n`);
  }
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
