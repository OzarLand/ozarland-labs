/** `ping`, `ssh` and `nc`, from the learner's computer. They say if a packet arrives; the times are invented. */
import type { Outcome } from '../engine/path.ts';

export interface ToolResult {
  stdout: string;
  stderr: string;
  exitCode: number;
}

export interface NetworkHost {
  reach(address: string, protocol: 'icmp' | 'tcp', port?: number): Promise<Outcome>;
  advance(seconds: number): Promise<void>;
}

const out = (stdout: string): ToolResult => ({ stdout, stderr: '', exitCode: 0 });
const fail = (stderr: string, exitCode: number): ToolResult => ({ stdout: '', stderr: `${stderr}\n`, exitCode });
const isAddress = (text: string) => /^\d{1,3}(\.\d{1,3}){3}$/.test(text);

/** Splits options from the rest. `valued` lists the letters that take a value. */
function parse(args: string[], valued: string): { options: Record<string, string>; rest: string[] } {
  const options: Record<string, string> = {};
  const rest: string[] = [];
  for (let i = 0; i < args.length; i++) {
    const arg = args[i]!;
    if (!/^-[A-Za-z]/.test(arg)) {
      rest.push(arg);
      continue;
    }
    for (let j = 1; j < arg.length; j++) {
      const letter = arg[j]!;
      if (!valued.includes(letter)) options[letter] = '';
      else {
        options[letter] = arg.slice(j + 1) || (args[++i] ?? '');
        break;
      }
    }
  }
  return { options, rest };
}

export async function ping(args: string[], host: NetworkHost): Promise<ToolResult> {
  const { options, rest } = parse(args, 'cwWist');
  const [address] = rest;
  if (!address) return fail('usage: ping [-c count] address', 2);
  if (!isAddress(address)) return fail(`ping: ${address}: Name or service not known`, 2);
  const count = Math.min(20, Number.parseInt(options.c ?? '4', 10) || 4);
  const answers = (await host.reach(address, 'icmp')) === 'answer';
  await host.advance(count);
  const time = (i: number) => (0.9 + ((i * 7) % 5) / 10).toFixed(2);
  const lines = Array.from({ length: count }, (_, i) => `64 bytes from ${address}: icmp_seq=${i + 1} ttl=63 time=${time(i)} ms`);
  const stdout = [
    `PING ${address} (${address}) 56(84) bytes of data.`,
    ...(answers ? lines : []),
    '',
    `--- ${address} ping statistics ---`,
    `${count} packets transmitted, ${answers ? count : 0} received, ${answers ? 0 : 100}% packet loss`,
    '',
  ].join('\n');
  return { stdout, stderr: '', exitCode: answers ? 0 : 1 };
}

export async function ssh(args: string[], host: NetworkHost): Promise<ToolResult> {
  const { options, rest } = parse(args, 'BbcDEeFIiJLlmOopQRSWw');
  const target = rest[0];
  if (!target) return fail('usage: ssh [-i key] [-p port] user@address', 255);
  const address = target.slice(target.lastIndexOf('@') + 1);
  if (!isAddress(address)) return fail(`ssh: Could not resolve hostname ${address}: Name or service not known`, 255);
  const port = Number(options.p ?? 22);
  const outcome = await host.reach(address, 'tcp', port);
  if (outcome === 'answer') {
    return out(
      `Port ${port} of ${address} answers: the way in is open.\n` +
        'The lab stops here. There is no system inside this VM, so nobody can log in.\n',
    );
  }
  await host.advance(outcome === 'lost' ? 10 : 0);
  const reason = outcome === 'lost' ? 'Connection timed out' : 'Connection refused';
  return fail(`ssh: connect to host ${address} port ${port}: ${reason}`, 255);
}

export async function nc(args: string[], host: NetworkHost): Promise<ToolResult> {
  const { options, rest } = parse(args, 'wips');
  const [address = '', port = ''] = rest;
  if (!('z' in options) || !/^\d+$/.test(port)) return fail('nc: only a port check is simulated: nc -zv address port', 1);
  if (!isAddress(address)) return fail(`nc: getaddrinfo for host "${address}" port ${port}: Name or service not known`, 1);
  const outcome = await host.reach(address, 'tcp', Number(port));
  // nc speaks on the error output even when all is well.
  const name = port === '22' ? 'ssh' : '*';
  if (outcome === 'answer') {
    return { stdout: '', stderr: `Connection to ${address} ${port} port [tcp/${name}] succeeded!\n`, exitCode: 0 };
  }
  if (outcome === 'refused') return fail(`nc: connect to ${address} port ${port} (tcp) failed: Connection refused`, 1);
  await host.advance(Number(options.w ?? 10) || 10);
  return fail(`nc: connect to ${address} port ${port} (tcp) timed out: Operation now in progress`, 1);
}
