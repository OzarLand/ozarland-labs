/** What a server says of its system and of its network, in the labs about them. The outputs are rebuilt by hand. */
import { defineCommand } from 'just-bash';
import type { Command, CustomCommand } from 'just-bash';
import { hostAddress } from '../engine/hosts.ts';
import { readNetplan } from '../engine/netplan.ts';
import { GRUB, MANAGED, SYSCTL, USUAL, clockOf, gatewayOf, hugePages, interfacesOf, isManaged, netplanFiles, nodeOf, savedSettings, sends, sysctlLines } from '../engine/node.ts';
import type { Interface, Node, NodeAction } from '../engine/node.ts';
import { toNumber } from '../engine/ipv4.ts';
import { clockStatus } from '../engine/system.ts';
import type { Machine } from './host-tools.ts';
import { NO_NAME, fail, out, ping as ask } from './network-tools.ts';
import type { ToolResult } from './network-tools.ts';
import { filesUnder, replaceFiles } from './remote-shell.ts';

type Disk = Parameters<Command['execute']>[1]['fs'];
type Files = Record<string, string>;

const absent = (what: string) => fail(`${what}: not simulated in this lab.`, 1);

export async function managedFiles(fs: Disk): Promise<Files> {
  const all = Object.assign({}, ...(await Promise.all(MANAGED.map((folder) => filesUnder(fs, folder))))) as Files;
  return Object.fromEntries(Object.entries(all).filter(([path]) => isManaged(path)));
}

/** What the kernel writes in `/proc` and `/sys`, and the device of KVM. */
function kernelFiles({ host }: Machine, node: Node): Files {
  const all = interfacesOf(node, host.name);
  const { size, count } = hugePages(node, host.ram);
  const kb = { '2M': 2048, '1G': 1048576 };
  const total = (host.ram - 400) * 1024;
  const huge = count['2M'] * kb['2M'] + count['1G'] * kb['1G'];
  const line = (name: string, value: number, unit = ' kB') => `${`${name}:`.padEnd(16)}${String(value).padStart(8)}${unit}\n`;
  return {
    ...Object.fromEntries(all.filter((i) => i.kind === 'bond').map((i) => [`/proc/net/bonding/${i.name}`, bondText(i, all, node)])),
    '/proc/cmdline': `${node.cmdline}\n`,
    '/proc/meminfo':
      line('MemTotal', total) + line('MemFree', total - huge - 1351680) + line('MemAvailable', total - huge - 757760) + line('SwapTotal', 0) + line('SwapFree', 0) +
      line('HugePages_Total', count[size], '') + line('HugePages_Free', count[size], '') + line('HugePages_Rsvd', 0, '') + line('HugePages_Surp', 0, '') +
      line('Hugepagesize', kb[size]) + line('Hugetlb', huge),
    '/sys/kernel/mm/hugepages/hugepages-2048kB/nr_hugepages': `${count['2M']}\n`,
    '/sys/kernel/mm/hugepages/hugepages-1048576kB/nr_hugepages': `${count['1G']}\n`,
    ...(node.virtualization ? { '/dev/kvm': '' } : {}),
  };
}

const MODE_NAMES: Record<string, string> = {
  'balance-rr': 'load balancing (round-robin)',
  'active-backup': 'fault-tolerance (active-backup)',
  'balance-xor': 'load balancing (xor)',
  broadcast: 'fault-tolerance (broadcast)',
  '802.3ad': 'IEEE 802.3ad Dynamic link aggregation',
  'balance-tlb': 'transmit load balancing',
  'balance-alb': 'adaptive load balancing',
};

function bondText(bond: Interface, all: Interface[], node: Node): string {
  const { mode = '', miimon = 0, members = [], primary, active } = bond;
  // Without `miimon`, nobody looks at the cables: all seem well.
  const status = (up: boolean) => (up || !miimon ? 'up' : 'down');
  const head = [
    'Ethernet Channel Bonding Driver: v6.8.0-90-generic',
    '',
    `Bonding Mode: ${MODE_NAMES[mode]}`,
    ...(mode === 'active-backup' ? [`Primary Slave: ${primary ? `${primary} (primary_reselect always)` : 'None'}`, `Currently Active Slave: ${active ?? 'None'}`] : []),
    `MII Status: ${status(bond.carrier)}`,
    `MII Polling Interval (ms): ${miimon}`,
    'Up Delay (ms): 0',
    'Down Delay (ms): 0',
  ];
  const cards = members.map((name) => {
    const card = all.find((i) => i.name === name)!;
    const alive = status(card.carrier) === 'up';
    const failures = miimon && !node.cards.find((c) => c.name === name)!.cable ? 1 : 0;
    return ['', `Slave Interface: ${name}`, `MII Status: ${alive ? 'up' : 'down'}`, `Speed: ${card.carrier ? '25000 Mbps' : 'Unknown'}`, `Duplex: ${card.carrier ? 'full' : 'Unknown'}`, `Link Failure Count: ${failures}`];
  });
  return `${[...head, ...cards.flat()].join('\n')}\n`;
}

// ---------------------------------------------------------------- the network

const shownName = (i: Interface) => (i.kind === 'vlan' ? `${i.name}@${i.link}` : i.name);
const stateOf = (i: Interface) => (i.kind === 'loopback' ? 'UNKNOWN' : !i.up || !i.carrier ? (i.kind === 'vlan' && i.up ? 'LOWERLAYERDOWN' : 'DOWN') : 'UP');

function showLinks(shown: Interface[], all: Interface[], { brief, links, details }: { brief: boolean; links: boolean; details: boolean }): ToolResult {
  if (brief) return out(shown.map((i) => `${shownName(i).padEnd(16)} ${stateOf(i).padEnd(14)} ${links ? `${i.mac} ` : `${i.addresses.join(' ')} `}\n`).join(''));
  const text = shown.map((i) => {
    const lo = i.kind === 'loopback';
    const flags = [...(i.up && !i.carrier ? ['NO-CARRIER'] : []), ...(lo ? ['LOOPBACK'] : ['BROADCAST', 'MULTICAST']), ...(i.master ? ['SLAVE'] : []), ...(i.kind === 'bond' ? ['MASTER'] : []), ...(i.up ? ['UP'] : []), ...(i.carrier ? ['LOWER_UP'] : [])];
    const lines = [
      `${all.indexOf(i) + 1}: ${shownName(i)}: <${flags.join(',')}> mtu ${i.mtu} qdisc ${i.kind === 'card' ? 'mq' : 'noqueue'} ${i.master ? `master ${i.master} ` : ''}state ${stateOf(i)} ${links ? 'mode DEFAULT ' : ''}group default qlen 1000`,
      `    link/${lo ? 'loopback' : 'ether'} ${i.mac} brd ${lo ? '00:00:00:00:00:00' : 'ff:ff:ff:ff:ff:ff'}`,
      ...(details && i.kind === 'vlan' ? [`    vlan protocol 802.1Q id ${i.id} <REORDER_HDR>`] : []),
      ...(details && i.kind === 'bond' ? [`    bond mode ${i.mode} ${i.active ? `active_slave ${i.active} ` : ''}miimon ${i.miimon}`] : []),
      ...(links ? [] : i.addresses.flatMap((a) => [`    inet ${a} ${lo ? '' : `brd ${broadcast(a)} `}scope ${lo ? 'host' : 'global'} ${i.name}`, '       valid_lft forever preferred_lft forever'])),
    ];
    return `${lines.join('\n')}\n`;
  });
  return out(text.join(''));
}

function edges(address: string): [string, string] {
  const [ip = '', prefix] = address.split('/');
  const size = 2 ** (32 - Number(prefix));
  const first = Math.floor(toNumber(ip) / size) * size;
  const text = (n: number) => [n / 2 ** 24, n / 2 ** 16, n / 2 ** 8, n].map((part) => Math.floor(part) % 256).join('.');
  return [`${text(first)}/${prefix}`, text(first + size - 1)];
}
const broadcast = (address: string) => edges(address)[1];

async function ip(args: string[], m: Machine, node: Node, act: Act): Promise<ToolResult> {
  const all = interfacesOf(node, m.host.name);
  const options = args.filter((a) => a.startsWith('-'));
  const [object = '', ...rest] = args.filter((a) => !a.startsWith('-'));
  const [verb = 'show', ...words] = /^(s|sh|show|ls|list|set|del|delete|add|dev|get)$/.test(rest[0] ?? 'show') ? (rest[0] === 'dev' ? ['show', ...rest.slice(1)] : rest) : ['show', ...rest];
  if (options.some((o) => !/^-(br|brief|d|details|4|c|color|o)$/.test(o)) || options.includes('-o')) return absent(`ip ${args.join(' ')}`);
  const links = /^l(ink?)?$|^li$/.test(object);
  const missing = (name: string) => fail(`Device "${name}" does not exist.`, 1);
  if (/^r(o(u(te?)?)?)?$/.test(object) && /^(s|sh|show|ls|list)$/.test(verb) && !words.length) {
    const gateway = gatewayOf(node);
    const near = all.filter((i) => i.kind !== 'loopback' && i.up).flatMap((i) => i.addresses.map((a) => `${edges(a)[0]} dev ${i.name} proto kernel scope link src ${a.split('/')[0]} ${i.carrier ? '' : 'linkdown '}\n`));
    return out(`${gateway ? `default via ${gateway.via} dev ${gateway.name} proto static \n` : ''}${near.join('')}`);
  }
  if (links && (verb === 'set' || /^del/.test(verb))) {
    const [name = '', ...change] = words.filter((w) => w !== 'dev');
    const known = all.find((i) => i.name === name);
    if (!known) return fail(`Cannot find device "${name}"`, 1);
    if (/^del/.test(verb) && !change.length) {
      if (known.kind === 'card' || known.kind === 'loopback') return fail('RTNETLINK answers: Operation not supported', 2);
      await act({ do: 'link', name, gone: true });
      return out('');
    }
    if (change.length !== 1 || !/^(up|down)$/.test(change[0]!)) return absent(`ip ${args.join(' ')}. Write what must last in /etc/netplan: this`);
    await act({ do: 'link', name, up: change[0] === 'up' });
    return out('');
  }
  if (!(links || /^a(d(dr?(ess)?)?)?$/.test(object)) || !/^(s|sh|show|ls|list)$/.test(verb)) return absent(`ip ${args.join(' ')}`);
  const [name, ...more] = words.filter((w) => w !== 'dev');
  if (more.length) return absent(`ip ${args.join(' ')}`);
  const shown = name ? all.filter((i) => i.name === name) : all;
  if (!shown.length) return missing(name!);
  return showLinks(shown, all, { brief: options.some((o) => /^-br/.test(o)), links, details: options.some((o) => /^-d/.test(o)) });
}

function ethtool(args: string[], m: Machine, node: Node): ToolResult {
  const [name = ''] = args;
  const known = interfacesOf(node, m.host.name).find((i) => i.name === name);
  if (args.length !== 1 || name.startsWith('-')) return absent(`ethtool ${args.join(' ')}`);
  if (!known) return fail(`netlink error: no device matches name (offset 24)\nnetlink error: No such device`, 75);
  return out(`Settings for ${name}:\n\tSpeed: ${known.carrier ? '25000Mb/s' : 'Unknown!'}\n\tDuplex: ${known.carrier ? 'Full' : 'Unknown! (255)'}\n\tLink detected: ${known.carrier ? 'yes' : 'no'}\n`);
}

const QUESTION = `Do you want to keep these settings?


Press ENTER before the timeout to accept the new configuration


`;

async function netplan(args: string[], m: Machine, files: Files, act: Act): Promise<ToolResult> {
  const [command = '', ...rest] = args;
  if (command === 'get' && !rest.length) return out(netplanFiles(files).sort().map((p) => files[p]!.split('\n').filter((l) => l.trim() && !/^\s*#/.test(l)).join('\n')).join('\n') + '\n');
  if (!['apply', 'try', 'generate'].includes(command) || rest.length) return absent(`netplan ${args.join(' ')}`);
  const read = readNetplan(files);
  if ('error' in read) return fail(read.error, command === 'generate' ? 1 : 78);
  if (command === 'generate') return out('');
  if (command === 'apply') {
    await act({ do: 'apply', files });
    return out('');
  }
  const special = Object.entries(read.definitions).filter(([, d]) => d.kind === 'bonds' && (d.mode || d.miimon !== undefined || d.primary));
  if (special.length) {
    return { ...out(`${special.map(([name]) => `${name}: reverting custom parameters for bridges and bonds is not supported\n`).join('')}\nPlease carefully review the configuration and use 'netplan apply' directly.\n`), exitCode: 78 };
  }
  // It shows the result: the page cannot press a key for a session that hangs.
  await act({ do: 'try', files });
  const now = act.machine();
  const kept = JSON.stringify(nodeOf(now.state, m.host.name)!.applied) === JSON.stringify(read.definitions);
  if (kept) return out(`${QUESTION}(You still see this, so the lab presses ENTER for you.)\n\nConfiguration accepted.\n`);
  return out(`${QUESTION}Changes will revert in   1 seconds\n\nReverting.\n(For two minutes, nobody could reach this server.)\n`);
}

/** `ping` from this server: to an address of another one, in any of its networks. */
async function ping(args: string[], m: Machine, node: Node, act: Act): Promise<ToolResult> {
  const at = args.indexOf('-I');
  const through = at < 0 ? undefined : args[at + 1];
  if (through && !interfacesOf(node, m.host.name).some((i) => i.name === through)) return fail(`ping: SO_BINDTODEVICE ${through}: No such device`, 2);
  const words = at < 0 ? args : args.filter((_, i) => i !== at && i !== at + 1);
  const way = (to: string, size: number) => {
    const now = act.machine();
    return sends(now.state, now.host, to, size, now.now);
  };
  const given = words.at(-1) ?? '';
  const { state } = m;
  const known = state.hosts.find((h) => h.name === given);
  if (way(known ? hostAddress(state, known) : given, 84) === 'no-way' && (known || /^[\d.]+$/.test(given))) return fail('ping: connect: Network is unreachable', 2);
  return ask(words, {
    at: () => undefined,
    advance: (seconds) => m.wait(seconds),
    resolve: (name) => {
      const host = state.hosts.find((h) => h.name === name);
      return host ? { address: hostAddress(state, host) } : { failure: NO_NAME };
    },
    // Whether it answers to small packets. The size comes after.
    reach: async (to) => (way(to, 84) === 'arrives' ? 'answer' : 'lost'),
    passage: (to, size) => {
      const answer = way(to, size);
      return answer === 'arrives' ? 'passes' : typeof answer === 'object' ? answer : 'lost';
    },
  });
}

// ---------------------------------------------------------------- the kernel

async function sysctl(args: string[], m: Machine, node: Node, files: Files, act: Act): Promise<ToolResult> {
  const values: Record<string, string> = { ...USUAL, ...node.sysctl };
  if (node.sysctl['vm.nr_hugepages'] === undefined) {
    const { size, count } = hugePages(node, m.host.ram);
    values['vm.nr_hugepages'] = String(count[size]);
  }
  const silent = args.some((a) => a === '-n');
  const words = args.filter((a) => a !== '-n');
  const unknown = (name: string) => `sysctl: cannot stat /proc/sys/${name.replaceAll('.', '/')}: No such file or directory\n`;
  const put = async (wanted: Record<string, string>) => {
    const known = Object.fromEntries(Object.entries(wanted).filter(([name]) => name in USUAL));
    const strange = Object.keys(wanted).filter((name) => !(name in USUAL));
    await act({ do: 'sysctl', values: known });
    return { stdout: Object.entries(known).map(([n, v]) => `${n} = ${v}\n`).join(''), stderr: strange.map(unknown).join(''), exitCode: strange.length ? 1 : 0 };
  };
  if (words[0] === '--system') return put(savedSettings(files));
  if (words[0] === '-p') {
    const path = words[1] ?? SYSCTL;
    if (!(path in files)) return fail(`sysctl: cannot open "${path}": No such file or directory`, 255);
    return put(sysctlLines(files[path]!));
  }
  if (words[0] === '-a') return out(Object.entries(values).map(([n, v]) => `${n} = ${v}\n`).join(''));
  const [option, ...rest] = words;
  const given = option === '-w' ? rest : words;
  if (!given.length || given.some((w) => w.startsWith('-'))) return absent(`sysctl ${args.join(' ')}`);
  if (given.every((w) => w.includes('='))) return put(Object.fromEntries(given.map((w) => w.split(/=(.*)/s).slice(0, 2) as [string, string])));
  const answers = given.map((name) => (name in values ? { text: silent ? `${values[name]}\n` : `${name} = ${values[name]}\n`, error: '' } : { text: '', error: unknown(name) }));
  return { stdout: answers.map((a) => a.text).join(''), stderr: answers.map((a) => a.error).join(''), exitCode: answers.some((a) => a.error) ? 1 : 0 };
}

const updateGrub = `Sourcing file \`/etc/default/grub'
Generating grub configuration file ...
Found linux image: /boot/vmlinuz-6.8.0-90-generic
Found initrd image: /boot/initrd.img-6.8.0-90-generic
Adding boot menu entry for UEFI Firmware Settings ...
done
`;

const lscpu = ({ host }: Machine, node: Node) => out(`Architecture:             x86_64
CPU(s):                   ${host.vcpus}
Vendor ID:                GenuineIntel
Thread(s) per core:       2
Core(s) per socket:       ${host.vcpus / 2}
Socket(s):                1
${node.virtualization ? 'Virtualization:           VT-x\n' : ''}NUMA node(s):             1
NUMA node0 CPU(s):        0-${host.vcpus - 1}
`);

const dmesg = (node: Node) => out(`[    0.000000] Linux version 6.8.0-90-generic (Ubuntu 24.04)
[    0.000000] Command line: ${node.cmdline}
${node.virtualization ? '' : '[    0.103412] x86/cpu: VMX (outside TXT) disabled by BIOS\n'}[    1.482210] systemd[1]: Detected architecture x86-64.
`);

const lsmod = (node: Node) => out(`Module                  Size  Used by
${node.virtualization ? 'kvm_intel             487424  0\nkvm                  1425408  1 kvm_intel\n' : ''}bonding               196608  0
8021q                  45056  0
`);

// ---------------------------------------------------------------- the clock

const two = (n: number) => String(n).padStart(2, '0');

/** `date`, with the clock of the server, and the usual letters of its format. */
function date(args: string[], m: Machine): ToolResult {
  const d = new Date(clockOf(m.state, m.host.name, m.now));
  const [day, , , year] = d.toUTCString().replace(',', '').split(' ') as [string, string, string, string];
  const month = d.toUTCString().split(' ')[2]!;
  const time = d.toISOString().slice(11, 19);
  const fields: Record<string, string> = {
    H: time.slice(0, 2), M: time.slice(3, 5), S: time.slice(6, 8), T: time, F: d.toISOString().slice(0, 10), s: String(Math.floor(d.getTime() / 1000)), Y: year,
    m: two(d.getUTCMonth() + 1), d: two(d.getUTCDate()), a: day, b: month, Z: 'UTC', z: '+0000', '%': '%', n: '\n',
  };
  const format = args.filter((a) => a !== '-u' && a !== '--utc');
  if (!format.length) return out(`${day} ${month} ${String(d.getUTCDate()).padStart(2)} ${time} UTC ${year}\n`);
  const [text = ''] = format;
  if (format.length > 1 || !text.startsWith('+') || [...text.matchAll(/%(.)/g)].some(([, letter]) => !(letter! in fields))) return absent(`date ${args.join(' ')}`);
  return out(`${text.slice(1).replace(/%(.)/g, (_, letter: string) => fields[letter]!)}\n`);
}

function timedatectl(args: string[], m: Machine, node: Node): ToolResult | undefined {
  const line = args.join(' ');
  const { server, synced, ahead } = node.clock;
  if (!line || line === 'status') return out(clockStatus(clockOf(m.state, m.host.name, m.now), synced).replace(/(NTP service: )\w+/, '$1active'));
  if (line !== 'timesync-status') return undefined;
  if (!synced) return out(`       Server: n/a (${server || 'n/a'})\nPoll interval: 0 (min: 32s; max 34min 8s)\n Packet count: 0\n`);
  // It is close to its own server, whatever this one says.
  return out(`       Server: ${server} (${server})
Poll interval: 34min 8s (min: 32s; max 34min 8s)
         Leap: normal
      Version: 4
      Stratum: ${ahead ? 5 : 2}
       Offset: +${ahead ? '612us' : '418us'}
        Delay: 391us
       Jitter: 207us
 Packet count: 1204
`);
}

// ---------------------------------------------------------------- all of them

interface Act {
  (action: NodeAction): Promise<void>;
  machine(): Machine;
}

/** The files and the programs of a server that has a `Node`. */
export class NodeSystem {
  /** What the simulation wrote on the disk last. */
  private written: Files = {};
  private readonly machine: () => Machine;

  constructor(machine: () => Machine) {
    this.machine = machine;
  }

  private node(): Node {
    const m = this.machine();
    return nodeOf(m.state, m.host.name)!;
  }

  private async do(action: NodeAction): Promise<void> {
    await this.machine().act('node', JSON.stringify(action));
  }

  /** Brings the disk up to date: the files of the learner, and those of the kernel. */
  async refresh(fs: Disk): Promise<void> {
    const node = this.node();
    const now = { ...kernelFiles(this.machine(), node), ...node.files };
    for (const folder of [...MANAGED, '/proc/net/bonding']) await fs.mkdir(folder, { recursive: true });
    // The learner may have changed or removed one of them since: what is on the disk counts, not what was written.
    const there: Files = {};
    for (const path of Object.keys({ ...this.written, ...now })) if (await fs.exists(path)) there[path] = await fs.readFile(path);
    await replaceFiles(fs, there, now);
    this.written = now;
  }

  /** Tells the cloud what a command changed in the files. */
  async report(fs: Disk): Promise<void> {
    const files = await managedFiles(fs);
    if (JSON.stringify(Object.entries(files).sort()) !== JSON.stringify(Object.entries(this.node().files).sort())) await this.do({ do: 'files', files });
  }

  commands(more: CustomCommand[]): CustomCommand[] {
    const tool = (name: string, run: (args: string[], m: Machine, node: Node, act: Act, files: Files) => ToolResult | Promise<ToolResult>) =>
      defineCommand(name, async (args, { fs }) => {
        const act = Object.assign(
          async (action: NodeAction) => {
            await this.do(action);
            // The next command of the same line reads the new state of the kernel.
            const kernel = kernelFiles(this.machine(), this.node());
            const old = Object.fromEntries(Object.entries(this.written).filter(([path]) => !isManaged(path)));
            await replaceFiles(fs, old, kernel);
            this.written = { ...Object.fromEntries(Object.entries(this.written).filter(([path]) => isManaged(path))), ...kernel };
          },
          { machine: this.machine },
        );
        return run(args, this.machine(), this.node(), act, await managedFiles(fs));
      });
    /** The usual program, for all that this one does not know. */
    const usual = (name: string) => more.find((c) => 'execute' in c && c.name === name) as Command | undefined;
    const [clock, units] = [usual('timedatectl'), usual('systemctl')];
    return [
      ...more,
      tool('ip', (args, m, node, act) => ip(args, m, node, act)),
      tool('ethtool', (args, m, node) => ethtool(args, m, node)),
      tool('netplan', (args, m, _, act, files) => netplan(args, m, files, act)),
      tool('ping', (args, m, node, act) => ping(args, m, node, act)),
      tool('sysctl', (args, m, node, act, files) => sysctl(args, m, node, files, act)),
      tool('update-grub', async (args, _, __, act, files) => {
        if (args.length) return absent(`update-grub ${args.join(' ')}`);
        if (!(GRUB in files)) return fail(`/usr/sbin/grub-mkconfig: ${GRUB}: No such file or directory`, 1);
        await act({ do: 'grub', files });
        return out(updateGrub);
      }),
      tool('lscpu', (args, m, node) => (args.length ? absent(`lscpu ${args.join(' ')}`) : lscpu(m, node))),
      tool('dmesg', (args, _, node) => (args.some((a) => !/^-[TH]$/.test(a)) ? absent(`dmesg ${args.join(' ')}`) : dmesg(node))),
      tool('lsmod', (_, __, node) => lsmod(node)),
      tool('uname', (args, m) => {
        if (args.join('') === '-r') return out('6.8.0-90-generic\n');
        return args.join('') === '-m' ? out('x86_64\n') : args.join('') === '-n' ? out(`${m.host.name}\n`) : args.length ? absent(`uname ${args.join(' ')}`) : out('Linux\n');
      }),
      tool('date', (args, m) => date(args, m)),
      defineCommand('timedatectl', async (args, ctx) => timedatectl(args, this.machine(), this.node()) ?? clock!.execute(args, ctx)),
      defineCommand('systemctl', async (args, ctx) => {
        const line = args.join(' ').replaceAll('.service', '');
        if (/^(re)?start systemd-timesyncd$/.test(line)) {
          await this.do({ do: 'time', files: await managedFiles(ctx.fs) });
          return out('');
        }
        if (/systemd-networkd$/.test(line)) return absent(`systemctl ${args.join(' ')}. Use "netplan apply": this`);
        return units!.execute(args, ctx);
      }),
    ];
  }
}

/** `remote-hands`, in a lab about the system: a person beside the servers, who does what no command can. */
const HANDS = `remote-hands calls the person in the server room. This program only exists in these labs:
in real life, it is a ticket, a phone call, or you in front of the rack.

  remote-hands unplug SERVER CARD        pull a network cable out
  remote-hands plug SERVER CARD          put a good cable in its place
  remote-hands virtualization SERVER     switch the virtualization of the processor on, in the firmware (the server must be off)
`;

export async function nodeHands(args: string[], machine: (name: string) => Machine | undefined): Promise<ToolResult> {
  const [order = '', name = '', card = '', ...more] = args;
  if (!order || /^(-h|--help|help)$/.test(order)) return out(HANDS);
  const m = machine(name);
  if (!/^(un)?plug$|^virtualization$/.test(order) || more.length || (order === 'virtualization') === Boolean(card)) return fail(HANDS.trimEnd(), 2);
  if (!m) return fail(`There is no server with the name ${name || '(none)'} in the rack.`, 1);
  const node = nodeOf(m.state, name)!;
  const act = (action: NodeAction) => m.act('node', JSON.stringify(action));
  if (order === 'virtualization') {
    if (m.host.power === 'on') return fail(`The light of ${name} is green: it is on. I can only open its firmware when it starts. Turn it off first, then call me again.`, 1);
    if (node.virtualization) return out(`It is already on. I changed nothing, and ${name} is still off.\n`);
    await act({ do: 'virtualization' });
    return out(`I opened the firmware of ${name}, and "Intel Virtualization Technology" was "Disabled". It is "Enabled" now, and the server starts.\n`);
  }
  const known = node.cards.find((c) => c.name === card);
  if (!known) return fail(`I see no card with the name ${card} on ${name}. I see ${node.cards.map((c) => c.name).join(', ')}.`, 1);
  const plugged = order === 'plug';
  if (!plugged && !known.cable) return out(`The light of ${card} was already off. There is nothing to pull.\n`);
  if (plugged && known.cable) return out(`${card} already has a good cable: its light is green.\n`);
  await act({ do: 'cable', card, plugged });
  return out(plugged ? `A new cable is in ${card} of ${name}. Its light is green.\n` : `The cable of ${card} is in my hand. Its light is off.\n`);
}
