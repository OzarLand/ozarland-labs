/** `openssl`, for the two questions of a lab: which certificate does a server send, and what is written in it? */
import type { CommandContext } from 'just-bash';
import { certificate, inHttps, readPem, served } from '../engine/certificates.ts';
import { endpoints } from '../engine/services.ts';
import type { Certificate, CloudState } from '../engine/types.ts';
import { fail, out } from './network-tools.ts';
import type { ToolResult } from './network-tools.ts';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const HELP = 'Here, openssl only knows:\n  openssl s_client -connect ADDRESS:PORT </dev/null\n  openssl x509 -noout -enddate -subject -issuer [-in FILE]\n';

const date = (ms: number) => {
  const d = new Date(ms);
  return `${MONTHS[d.getUTCMonth()]} ${String(d.getUTCDate()).padStart(2)} ${d.toISOString().slice(11, 19)} ${d.getUTCFullYear()} GMT`;
};

const FIELDS: Record<string, (c: Certificate) => string> = {
  '-enddate': (c) => `notAfter=${date(c.to)}\n`,
  '-startdate': (c) => `notBefore=${date(c.from)}\n`,
  '-dates': (c) => `notBefore=${date(c.from)}\nnotAfter=${date(c.to)}\n`,
  '-subject': (c) => `subject=${c.subject}\n`,
  '-issuer': (c) => `issuer=${c.issuer}\n`,
};

export async function openssl([command = '', ...args]: string[], { fs, cwd, stdin }: CommandContext, state: CloudState): Promise<ToolResult> {
  if (command === 's_client') return client(args, state);
  if (command !== 'x509') return fail(`openssl ${command}: not simulated. ${HELP}`.trimEnd(), 1);
  let given = typeof stdin === 'string' ? stdin : '';
  const asked: string[] = [];
  let silent = false;
  for (let i = 0; i < args.length; i++) {
    const option = args[i]!;
    if (option === '-in') {
      const path = args[++i] ?? '';
      if (!(await fs.exists(fs.resolvePath(cwd, path)))) return fail(`Could not open file or uri for loading certificate from ${path}: No such file or directory`, 1);
      given = await fs.readFile(fs.resolvePath(cwd, path));
    } else if (option === '-noout') silent = true;
    else if (option in FIELDS) asked.push(option);
    else return fail(`openssl x509 ${option}: not simulated. ${HELP}`.trimEnd(), 1);
  }
  const [name = ''] = readPem(given).certificates;
  const known = state.deployment?.certificates?.[name];
  if (!known) return fail('Could not read certificate'.concat(` from ${args.includes('-in') ? args[args.indexOf('-in') + 1] : '<stdin>'}\nUnable to load certificate`), 1);
  const text = /-----BEGIN CERTIFICATE-----[^]*?-----END CERTIFICATE-----\n/.exec(given)![0];
  return out(asked.map((option) => FIELDS[option]!(known)).join('') + (silent ? '' : text));
}

/** The answer of HAProxy, shortened: the certificate is there, and not the details of the connection. */
function client(args: string[], state: CloudState): ToolResult {
  const rest = args.filter((a, i) => !['-connect', '-servername'].includes(a) && !['-connect', '-servername'].includes(args[i - 1] ?? '') && a !== '-showcerts');
  const place = args[args.indexOf('-connect') + 1] ?? '';
  if (rest.length || !args.includes('-connect') || !/^[\w.-]+:\d+$/.test(place)) return fail(HELP.trimEnd(), 1);
  const known = Object.values(endpoints(state) ?? {}).map((url) => new URL(url).host);
  if (!known.includes(place)) {
    return fail(`connect:errno=111\n(In this lab, only the services behind the address of the cloud answer to openssl, such as port 5000 for Keystone.)`, 1);
  }
  const name = served(state);
  const known_as = name ? state.deployment!.certificates?.[name] : undefined;
  if (!inHttps(state) || !known_as) return fail('error:0A00010B:SSL routines:ssl3_get_record:wrong version number', 1);
  return {
    stdout: `CONNECTED(00000003)
---
Certificate chain
 0 s:${known_as.subject}
   i:${known_as.issuer}
   v:NotBefore: ${date(known_as.from)}; NotAfter: ${date(known_as.to)}
---
Server certificate
${certificate(name!)}subject=${known_as.subject}
issuer=${known_as.issuer}
---
DONE
`,
    stderr: '',
    exitCode: 0,
  };
}
