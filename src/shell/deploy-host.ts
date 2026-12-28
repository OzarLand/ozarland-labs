/** Two programs of the deploy host that `init-runonce`, the script of Kolla-Ansible, needs. */
import type { CommandContext } from 'just-bash';
import { CIRROS } from '../engine/image.ts';
import { fail, out } from './network-tools.ts';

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
