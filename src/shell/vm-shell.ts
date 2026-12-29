/** The shell of `ubuntu` inside a VM: only what it takes to look at its network. */
import { defineCommand } from 'just-bash';
import { isRunning } from '../engine/hosts.ts';
import { parseCidr } from '../engine/ipv4.ts';
import type { CloudState, Server } from '../engine/types.ts';
import { fail, nc, out, ping, ssh } from './network-tools.ts';
import type { NetworkHost, ToolResult } from './network-tools.ts';
import { RemoteShell } from './remote-shell.ts';

/** What the simulation cannot say. A command that meets it stops with this text. */
export class NotSimulated extends Error {}

export interface Guest {
  /** Nothing once the VM is deleted. */
  server: Server | undefined;
  state: CloudState;
}

export const VM_USER = 'ubuntu';
const CARD = 'ens3';
const RESOLV = `# This is /run/systemd/resolve/stub-resolv.conf managed by man:systemd-resolved(8).
# Do not edit.
#
# Run "resolvectl status" to see details about the uplink DNS servers
# currently in use.

nameserver 127.0.0.53
options edns0 trust-ad
`;

export const isOpen = ({ server, state }: Guest): boolean =>
  server !== undefined && server.open && server.online && isRunning(state, server) && server.task?.name !== 'reboot';

export class VmShell extends RemoteShell {
  private readonly guest: () => Guest;

  constructor(name: string, guest: () => Guest, network: NetworkHost, sleep: (seconds: number) => Promise<void>) {
    const tool = (command: string, run: (args: string[]) => ToolResult | Promise<ToolResult>) =>
      defineCommand(command, async (args) => {
        try {
          return await run(args);
        } catch (error) {
          if (error instanceof NotSimulated) return fail(`${command}: ${error.message}`, 1);
          throw error;
        }
      });
    super(
      {
        name,
        user: VM_USER,
        home: `/home/${VM_USER}`,
        files: { '/etc/resolv.conf': RESOLV },
        commands: [
          tool('ping', (args) => ping(args, network)),
          tool('nc', (args) => nc(args, network)),
          tool('ssh', (args) => ssh(args, network)),
          tool('curl', (args) => curl(args, network)),
          tool('getent', (args) => getent(args, network)),
          tool('resolvectl', (args) => resolvectl(args, guest())),
          tool('ip', (args) => ip(args, guest())),
        ],
        elsewhere: [
          ...['openstack', 'docker', 'systemctl', 'journalctl', 'networkctl', 'netplan', 'reboot', 'shutdown', 'poweroff'],
          ...['apt', 'apt-get', 'wget', 'dig', 'nslookup', 'host', 'traceroute', 'tracepath', 'iptables', 'nft', 'ss', 'ps', 'top', 'uname'],
        ],
        advice: 'in this VM. It has ping, nc, curl, getent hosts, resolvectl dns, ip addr and ip route. "exit" leaves it.',
      },
      sleep,
    );
    this.guest = guest;
  }

  get connected(): boolean {
    return isOpen(this.guest());
  }
}

const absent = (what: string) => fail(`${what}: not simulated in this VM.`, 1);

function resolvectl(args: string[], { server }: Guest): ToolResult {
  if (args.length !== 1 || !['dns', 'status'].includes(args[0]!)) return absent(`resolvectl ${args.join(' ')}`.trim());
  const dns = server!.dns;
  if (args[0] === 'dns') return out(`Global:\nLink 2 (${CARD}):${dns.map((d) => ` ${d}`).join('')}\n`);
  return out(`Link 2 (${CARD})\n    Current Scopes: ${dns.length ? 'DNS' : 'none'}\n${dns.length ? `       DNS Servers: ${dns.join(' ')}\n` : ''}`);
}

function ip(args: string[], { server, state }: Guest): ToolResult {
  const words = args.filter((a) => !/^-(4|br|brief)$/.test(a));
  const [what = '', order = 'show'] = words;
  const port = state.ports.find((p) => p.device_id === server!.id)!;
  const { ip_address, subnet_id } = port.fixed_ips[0]!;
  const subnet = state.subnets.find((s) => s.id === subnet_id)!;
  const size = subnet.cidr.split('/')[1];
  if (words.length > 2 || !['show', 'list', 'ls'].includes(order)) return absent(`ip ${args.join(' ')}`);
  if (/^r(oute)?$/.test(what)) {
    const way = `dev ${CARD} proto`;
    const local = `${subnet.cidr} ${way} kernel scope link src ${ip_address} metric 100\n`;
    return out(`${subnet.gateway_ip ? `default via ${subnet.gateway_ip} ${way} dhcp src ${ip_address} metric 100\n` : ''}${local}`);
  }
  if (/^a(ddr|ddress)?$/.test(what)) {
    return out(`lo               UNKNOWN        127.0.0.1/8\n${CARD.padEnd(16)} UP             ${ip_address}/${size}\n`);
  }
  return absent(`ip ${args.join(' ')}`);
}

function getent(args: string[], network: NetworkHost): ToolResult {
  const [base, name] = args;
  if (!/^a?hosts(v4)?$/.test(base ?? '') || !name || args.length > 2) return absent(`getent ${args.join(' ')}`);
  const found = network.resolve(name);
  return 'failure' in found ? { stdout: '', stderr: '', exitCode: 2 } : out(`${found.address.padEnd(15)} ${name}\n`);
}

async function curl(args: string[], network: NetworkHost): Promise<ToolResult> {
  let head = false;
  let silent = false;
  let limit = 0;
  const urls: string[] = [];
  for (let i = 0; i < args.length; i++) {
    const arg = args[i]!;
    if (/^(-m|--max-time|--connect-timeout)$/.test(arg)) limit = Number(args[++i]) || 0;
    else if (arg === '--head') head = true;
    else if (arg === '--silent') silent = true;
    else if (/^-[IsSfLv4]+$/.test(arg)) {
      head ||= arg.includes('I');
      silent ||= arg.includes('s') && !arg.includes('S');
    } else if (arg.startsWith('-')) return absent(`curl ${arg}`);
    else urls.push(arg);
  }
  const [, scheme = 'http', name = '', given] = /^(?:(https?):\/\/)?([^/:]+)(?::(\d+))?(?:\/.*)?$/.exec(urls[0] ?? '') ?? [];
  if (urls.length !== 1 || !name) return fail('curl: give one address, such as https://mirror.example.com/', 2);
  const wrong = (code: number, text: string) => ({ stdout: '', stderr: silent ? '' : `curl: (${code}) ${text}\n`, exitCode: code });
  const port = Number(given ?? (scheme === 'https' ? 443 : 80));
  const found = parseCidr(`${name}/32`) ? { address: name } : network.resolve(name);
  if ('failure' in found) return wrong(6, `Could not resolve host: ${name}`);
  const outcome = await network.reach(found.address, 'tcp', port);
  if (outcome === 'refused') return wrong(7, `Failed to connect to ${name} port ${port}: Connection refused`);
  if (outcome === 'lost') {
    // Without a limit, Linux gives up after about two minutes.
    const seconds = limit || 134;
    await network.advance(seconds);
    return wrong(28, limit ? `Connection timed out after ${seconds}000 milliseconds` : `Failed to connect to ${name} port ${port} after ${seconds}000 ms: Connection timed out`);
  }
  if (scheme === 'https' && network.whole && !network.whole(found.address)) return absent('curl, when the certificate of the other side is too big for the road,');
  return out(head ? (scheme === 'https' ? 'HTTP/2 200 \n\n' : 'HTTP/1.1 200 OK\n\n') : `This is ${name}, a machine of the simulated Internet.\n`);
}
