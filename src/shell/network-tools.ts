/** `ping`, `ssh` and `nc`, from the learner's computer or from a VM. They say if a packet arrives; the times are invented. */
import type { Outcome } from '../engine/path.ts';

export interface ToolResult {
  stdout: string;
  stderr: string;
  exitCode: number;
}

export interface NetworkHost {
  /** The address of a name, or why there is none, in the words of the system. */
  resolve(name: string): { address: string } | { failure: string };
  /** What is behind an address that answers to `ssh`. Nothing when nobody can log in there. */
  at(address: string): Destination | undefined;
  reach(address: string, protocol: 'icmp' | 'tcp', port?: number): Promise<Outcome>;
  advance(seconds: number): Promise<void>;
}

/** A machine where the learner may log in. */
export interface Destination {
  /** Opens a session, or runs one command. */
  login(command: string): Promise<ToolResult>;
  /** The ways to log in that it tried, when it accepts none. */
  refused?: string;
  /** The network seen from there. A compute host has no way to go further. */
  network?: NetworkHost;
}

export const out = (stdout: string): ToolResult => ({ stdout, stderr: '', exitCode: 0 });
export const fail = (stderr: string, exitCode: number): ToolResult => ({ stdout: '', stderr: `${stderr}\n`, exitCode });
export const NO_NAME = 'Name or service not known';
const isAddress = (text: string) => /^\d{1,3}(\.\d{1,3}){3}$/.test(text);
const find = (name: string, host: NetworkHost) => (isAddress(name) ? { address: name } : host.resolve(name));

/** Splits options from the rest. `valued` lists the letters that take a value. After `most` words, all is taken as it is. */
function parse(args: string[], valued: string, most = Infinity): { options: Record<string, string>; rest: string[] } {
  const options: Record<string, string> = {};
  const rest: string[] = [];
  for (let i = 0; i < args.length; i++) {
    const arg = args[i]!;
    if (rest.length >= most || !/^-[A-Za-z]/.test(arg)) {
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
  const [name] = rest;
  if (!name) return fail('usage: ping [-c count] address', 2);
  const found = find(name, host);
  if ('failure' in found) return fail(`ping: ${name}: ${found.failure}`, 2);
  const { address } = found;
  const count = Math.min(20, Number.parseInt(options.c ?? '4', 10) || 4);
  const answers = (await host.reach(address, 'icmp')) === 'answer';
  await host.advance(count);
  const time = (i: number) => (0.9 + ((i * 7) % 5) / 10).toFixed(2);
  const lines = Array.from({ length: count }, (_, i) => `64 bytes from ${address}: icmp_seq=${i + 1} ttl=63 time=${time(i)} ms`);
  const stdout = [
    `PING ${name} (${address}) 56(84) bytes of data.`,
    ...(answers ? lines : []),
    '',
    `--- ${name} ping statistics ---`,
    `${count} packets transmitted, ${answers ? count : 0} received, ${answers ? 0 : 100}% packet loss`,
    '',
  ].join('\n');
  return { stdout, stderr: '', exitCode: answers ? 0 : 1 };
}

export async function ssh(args: string[], host: NetworkHost): Promise<ToolResult> {
  const { options, rest } = parse(args, 'BbcDEeFIiJLlmOopQRSWw', 2);
  const target = rest[0];
  if (!target) return fail('usage: ssh [-i key] [-p port] user@address', 255);
  // The first machine of the way opens the connection to the second one.
  if (options.J) {
    let next: NetworkHost | undefined;
    const door = await ssh([options.J], { ...host, at: (address) => (next = host.at(address)?.network) && { login: async () => out('') } });
    if (next) return ssh([...Object.entries(options).flatMap(([k, v]) => (k === 'J' ? [] : [`-${k}`, ...(v ? [v] : [])])), ...rest], next);
    return door.exitCode ? { ...door, stderr: `${door.stderr}Connection closed by UNKNOWN port 65535\n` } : door;
  }
  const name = target.slice(target.lastIndexOf('@') + 1);
  const found = find(name, host);
  if ('failure' in found) return fail(`ssh: Could not resolve hostname ${name}: ${found.failure}`, 255);
  const { address } = found;
  const port = Number(options.p ?? 22);
  const outcome = await host.reach(address, 'tcp', port);
  if (outcome === 'answer') {
    const there = host.at(address);
    if (there?.refused) return fail(`${target.includes('@') ? target : `learner@${target}`}: Permission denied (${there.refused}).`, 255);
    if (there) return there.login(rest.slice(1).join(' '));
    return out(
      `Port ${port} of ${address} answers: the way in is open.\n` +
        'The lab stops here. There is no system inside this VM, so nobody can log in.\n',
    );
  }
  await host.advance(outcome === 'lost' ? 10 : 0);
  const reason = outcome === 'lost' ? 'Connection timed out' : 'Connection refused';
  return fail(`ssh: connect to host ${name} port ${port}: ${reason}`, 255);
}

export async function nc(args: string[], host: NetworkHost): Promise<ToolResult> {
  const { options, rest } = parse(args, 'wips');
  const [name = '', port = ''] = rest;
  if (!('z' in options) || !/^\d+$/.test(port)) return fail('nc: only a port check is simulated: nc -zv address port', 1);
  const found = find(name, host);
  if ('failure' in found) return fail(`nc: getaddrinfo for host "${name}" port ${port}: ${found.failure}`, 1);
  const { address } = found;
  const outcome = await host.reach(address, 'tcp', Number(port));
  // nc speaks on the error output even when all is well.
  const service = ({ 22: 'ssh', 53: 'domain', 80: 'http', 443: 'https' } as Record<string, string>)[port] ?? '*';
  if (outcome === 'answer') {
    return { stdout: '', stderr: `Connection to ${name} ${port} port [tcp/${service}] succeeded!\n`, exitCode: 0 };
  }
  if (outcome === 'refused') return fail(`nc: connect to ${name} port ${port} (tcp) failed: Connection refused`, 1);
  await host.advance(Number(options.w ?? 10) || 10);
  return fail(`nc: connect to ${name} port ${port} (tcp) timed out: Operation now in progress`, 1);
}
