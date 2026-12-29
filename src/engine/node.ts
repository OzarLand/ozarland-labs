/**
 * The system of a server, under OpenStack: its cards, its bond, its VLANs, the settings of its kernel, its clock.
 * Only in the labs whose cloud has `nodes`. The other labs have servers with two cards and nothing to set.
 *
 * Real: what `netplan` accepts (`netplan.ts`), a bond without `miimon` that does not see a dead cable, networkd that leaves an
 * existing bond as it was made, a VLAN that cannot be bigger than its link, a clock that timesyncd takes from the server that
 * its file names. Invented: the times, and a switch that carries three networks.
 */
import type { Cloud } from './cloud.ts';
import { ETC, setting, textOf } from './deployed.ts';
import { hostAddress, isUp, powerOn } from './hosts.ts';
import { stableHex } from './ids.ts';
import { parseCidr, toNumber } from './ipv4.ts';
import { NETPLAN, readNetplan } from './netplan.ts';
import type { Definitions } from './netplan.ts';
import type { CloudState, Host } from './types.ts';

/** What a file of `clouds/` says of a server. */
export interface NodeDescription {
  name: string;
  /** `plug`: the switch of the servers, or the outside. `broken`: its cable is dead. */
  cards: { name: string; plug: 'servers' | 'outside'; broken?: boolean }[];
  /** Files of `/etc`, by their full path. The network of the server is in those of `/etc/netplan`. */
  files: Record<string, string>;
  /** `false`: the firmware keeps the virtualization of the processor switched off. */
  virtualization?: boolean;
  /** How far its clock is when it follows another time server than the one of the island, in seconds. */
  drift?: number;
}

export interface Card {
  name: string;
  plug: 'servers' | 'outside';
  cable: boolean;
}

export interface Node {
  cards: Card[];
  /** What is on its disk. */
  files: Record<string, string>;
  /** What `netplan` applied last. */
  applied: Definitions;
  /** Bonds and VLANs keep what they were made with, until someone deletes them or restarts the server. */
  made: Record<string, { mode?: string; miimon?: number; primary?: string; id?: number; link?: string; mtu?: number }>;
  /** The card that carries the packets of each bond. */
  active: Record<string, string>;
  /** Interfaces that someone switched off by hand. */
  down: string[];
  /** Settings of the kernel that are not the usual ones. */
  sysctl: Record<string, string>;
  /** What the kernel received at its start, and what `update-grub` prepared for the next one. */
  cmdline: string;
  grub: string;
  booted_at: number;
  virtualization: boolean;
  drift: number;
  clock: { server: string; synced: boolean; ahead: number };
  /** Cables that someone pulled out while the server went on answering. */
  survived: string[];
}

export const TIMESYNCD = '/etc/systemd/timesyncd.conf';
export const GRUB = '/etc/default/grub';
export const SYSCTL = '/etc/sysctl.conf';
/** The files that a learner may change on such a server. */
export const isManaged = (path: string) => /^\/etc\/(netplan\/|sysctl\.d\/|systemd\/timesyncd\.conf|sysctl\.conf$|default\/grub$)/.test(path);
export const MANAGED = ['/etc/netplan', '/etc/sysctl.d', '/etc/systemd', '/etc/default'];

/** The time server of the island: its router. */
export const TIME_SERVER = '192.0.2.1';
const ROUTER = '192.0.2.1';
/** The computer of the learner. */
const DEPLOY = '192.0.2.10';
/** The VLANs that the switch of the servers carries, besides the packets without a number. */
export const SWITCH_VLANS = [20, 30];
const KERNEL = 'BOOT_IMAGE=/boot/vmlinuz-6.8.0-90-generic root=UUID=5f1c2a7e-6d0b-4b52-9d6e-0f8f4f1f2a11 ro';

export const nodeOf = (state: CloudState, host: string): Node | undefined => state.nodes?.[host];

// ---------------------------------------------------------------- the kernel

/** The settings of the kernel that this simulation knows, with their usual values. */
export const USUAL: Record<string, string> = {
  'fs.file-max': '9223372036854775807',
  'kernel.pid_max': '4194304',
  'net.core.somaxconn': '4096',
  'net.ipv4.ip_forward': '0',
  'net.ipv4.ip_nonlocal_bind': '0',
  'net.ipv4.neigh.default.gc_thresh1': '128',
  'net.ipv4.neigh.default.gc_thresh2': '512',
  'net.ipv4.neigh.default.gc_thresh3': '1024',
  'vm.max_map_count': '1048576',
  'vm.nr_hugepages': '0',
  'vm.swappiness': '60',
};

/** `name = value` lines, the last one wins. */
export function sysctlLines(text: string): Record<string, string> {
  return Object.fromEntries(text.split('\n').flatMap((l) => {
    const [, name, value] = /^\s*-?([\w./-]+)\s*=\s*(.*?)\s*$/.exec(l) ?? [];
    return name && !/^\s*[#;]/.test(l) ? [[name.replaceAll('/', '.'), value!]] : [];
  }));
}

/** What the files ask for at each start. `/etc/sysctl.conf` comes last. */
export function savedSettings(files: Record<string, string>): Record<string, string> {
  const paths = Object.keys(files).filter((p) => /^\/etc\/sysctl\.d\/[^/]+\.conf$/.test(p)).sort();
  return Object.assign({}, ...[...paths, SYSCTL].map((p) => sysctlLines(files[p] ?? '')));
}

/** The options for the kernel that `/etc/default/grub` holds. */
export function grubOptions(text = ''): string {
  const value = (name: string) => text.split('\n').map((l) => new RegExp(`^${name}=(["']?)(.*?)\\1\\s*$`).exec(l)?.[2]).findLast((v) => v !== undefined) ?? '';
  return `${value('GRUB_CMDLINE_LINUX')} ${value('GRUB_CMDLINE_LINUX_DEFAULT')}`.trim().replace(/\s+/g, ' ');
}
export const commandLine = (options: string) => `${KERNEL} ${options}`.trimEnd();

const MB: Record<string, number> = { '2M': 2, '1G': 1024 };

/** The memory that the kernel sets aside in huge pages: how many of each size. It never takes all the memory. */
export function hugePages(node: Pick<Node, 'cmdline' | 'sysctl'>, ram: number): { size: '2M' | '1G'; count: Record<'2M' | '1G', number> } {
  const count = { '2M': 0, '1G': 0 };
  let size: '2M' | '1G' = '2M';
  let here: '2M' | '1G' | undefined;
  for (const word of node.cmdline.split(' ')) {
    const [name, value = ''] = word.split('=');
    const known = value === '2M' || value === '1G' ? value : undefined;
    if (name === 'default_hugepagesz' && known) size = known;
    if (name === 'hugepagesz') here = known;
    if (name === 'hugepages' && /^\d+$/.test(value)) count[here ?? size] = Number(value);
  }
  const asked = node.sysctl['vm.nr_hugepages'];
  if (asked !== undefined && /^\d+$/.test(asked)) count[size] = Number(asked);
  let left = ram - 2048;
  for (const s of ['1G', '2M'] as const) {
    count[s] = Math.min(count[s], Math.max(0, Math.floor(left / MB[s]!)));
    left -= count[s] * MB[s]!;
  }
  return { size, count };
}

export const hugeMemory = (state: CloudState, host: Host): number => {
  const node = nodeOf(state, host.name);
  const { count } = node ? hugePages(node, host.ram) : { count: { '2M': 0, '1G': 0 } };
  return count['2M'] * 2 + count['1G'] * 1024;
};

// ---------------------------------------------------------------- the network

export interface Interface {
  name: string;
  kind: 'loopback' | 'card' | 'bond' | 'vlan';
  mac: string;
  mtu: number;
  /** With their prefix. */
  addresses: string[];
  /** Switched on, and its cable, or the one of what is under it, is alive. */
  up: boolean;
  carrier: boolean;
  /** The bond that has this card. */
  master?: string;
  members?: string[];
  mode?: string;
  miimon?: number;
  primary?: string;
  active?: string;
  id?: number;
  link?: string;
  /** Where its packets go, and with which number. Nothing when they go nowhere. */
  wire?: { plug: Card['plug']; tag: number };
}

const mac = (host: string, card: string) => `0c:42:a1:${stableHex(`${host} ${card}`).slice(0, 6).match(/../g)!.join(':')}`;

const membersOf = (node: Node, bond: string): string[] => (node.applied[bond]?.interfaces ?? []).filter((m) => node.cards.some((c) => c.name === m));
const isAlive = (node: Node, card: string) => node.cards.some((c) => c.name === card && c.cable) && !node.down.includes(card);

/** All that `ip address` shows, in its order. */
export function interfacesOf(node: Node, host: string): Interface[] {
  const { applied, made } = node;
  const bonds = Object.keys(made).filter((n) => applied[n]?.kind === 'bonds');
  const vlans = Object.keys(made).filter((n) => applied[n]?.kind === 'vlans');
  const result: Interface[] = [{ name: 'lo', kind: 'loopback', mac: '00:00:00:00:00:00', mtu: 65536, addresses: ['127.0.0.1/8'], up: true, carrier: true }];
  for (const { name, plug, cable } of node.cards) {
    const master = bonds.find((b) => membersOf(node, b).includes(name));
    const up = (name in applied || master !== undefined) && !node.down.includes(name);
    result.push({
      name, kind: 'card', up, carrier: up && cable,
      mac: master ? mac(host, membersOf(node, master)[0]!) : mac(host, name),
      // A bond gives its size to its cards.
      mtu: (master ? applied[master]!.mtu : applied[name]?.mtu) ?? 1500,
      // An address on a card that a bond has taken is of no use.
      addresses: applied[name]?.addresses ?? [],
      ...(master ? { master } : up && cable ? { wire: { plug, tag: 0 } } : {}),
    });
  }
  for (const name of bonds) {
    const { addresses, mtu = 1500 } = applied[name]!;
    const members = membersOf(node, name);
    const { mode = 'balance-rr', miimon = 0, primary } = made[name]!;
    const active = node.active[name];
    const up = !node.down.includes(name);
    // It believes its cards when nothing watches the cables.
    const carrier = up && members.some((m) => miimon === 0 ? !node.down.includes(m) : isAlive(node, m));
    const card = node.cards.find((c) => c.name === active);
    result.push({
      name, kind: 'bond', mac: mac(host, members[0] ?? name), mtu, addresses, up, carrier, members, mode, miimon,
      ...(primary ? { primary } : {}),
      ...(active ? { active } : {}),
      ...(carrier && card && isAlive(node, card.name) ? { wire: { plug: card.plug, tag: 0 } } : {}),
    });
  }
  for (const name of vlans) {
    const { id = 0, link = '', mtu } = made[name]!;
    const under = result.find((i) => i.name === link);
    if (!under) continue;
    const up = !node.down.includes(name) && under.up;
    result.push({
      name, kind: 'vlan', mac: under.mac, id, link, up, carrier: up && under.carrier,
      mtu: Math.min(under.mtu, applied[name]!.mtu ?? mtu ?? under.mtu),
      addresses: applied[name]!.addresses,
      ...(up && under.wire ? { wire: { plug: under.wire.plug, tag: id } } : {}),
    });
  }
  return result;
}

export const gatewayOf = (node: Node): { via: string; name: string } | undefined =>
  Object.entries(node.applied).flatMap(([name, d]) => (d.gateway && d.addresses.some((a) => holds(a, d.gateway!)) ? [{ via: d.gateway, name }] : []))[0];

/** Each bond chooses the card that works. Without `miimon`, it never learns that a cable died, and keeps the one that it has. */
function elect(node: Node): void {
  for (const [name, { miimon = 0, primary }] of Object.entries(node.made)) {
    if (node.applied[name]?.kind !== 'bonds') continue;
    const members = membersOf(node, name);
    const usable = miimon ? members.filter((m) => isAlive(node, m)) : members;
    const now = node.active[name];
    const next = primary && usable.includes(primary) ? primary : now && usable.includes(now) ? now : usable[0];
    if (next) node.active[name] = next;
    else delete node.active[name];
  }
}

/** Gives the definitions to the kernel. What exists keeps what it was made with: `networkd` changes only addresses and sizes. */
function apply(node: Node, definitions: Definitions): void {
  const before = Object.fromEntries(Object.entries(node.made).map(([name, m]) => [name, m]));
  node.applied = definitions;
  node.down = [];
  node.made = {};
  for (const kind of ['bonds', 'vlans']) {
    for (const [name, d] of Object.entries(definitions)) {
      if (d.kind !== kind) continue;
      const { mode, miimon, primary, id, link } = d;
      // A new VLAN takes the size of what is under it.
      const under = definitions[link ?? '']?.mtu ?? 1500;
      node.made[name] = before[name] ?? JSON.parse(JSON.stringify({ mode, miimon, primary, id, link, ...(kind === 'vlans' ? { mtu: under } : {}) }));
    }
  }
  for (const name of Object.keys(node.active)) if (!(name in node.made)) delete node.active[name];
  elect(node);
}

const holds = (cidr: string, address: string) => {
  const range = parseCidr(cidr);
  const n = toNumber(address);
  return range !== null && n >= range.first && n <= range.last;
};
const bare = (address: string) => address.split('/')[0]!;
const onSwitch = (i: Interface) => i.wire?.plug === 'servers' && (i.wire.tag === 0 || SWITCH_VLANS.includes(i.wire.tag));

/** The interface through which a server is reached at its usual address. */
const front = (state: CloudState, host: Host): Interface | undefined => {
  const node = nodeOf(state, host.name);
  const address = hostAddress(state, host);
  return node && interfacesOf(node, host.name).find((i) => onSwitch(i) && i.wire!.tag === 0 && i.addresses.some((a) => bare(a) === address && holds(a, DEPLOY)));
};

/** Its network lets the deploy host in. Always true for a server without a `Node`. */
export const isReachable = (state: CloudState, host: Host): boolean => !nodeOf(state, host.name) || front(state, host) !== undefined;

/** A packet of this size, from a server to an address. `refused`: the server itself knows that it cannot send it. */
export function sends(state: CloudState, from: Host, to: string, size: number, now: number): 'arrives' | 'lost' | 'no-way' | { limit: number } {
  const node = nodeOf(state, from.name)!;
  const own = interfacesOf(node, from.name);
  if (own.some((i) => i.addresses.some((a) => bare(a) === to))) return 'arrives';
  const way = own.find((i) => i.up && i.addresses.some((a) => holds(a, to)) && !i.master) ?? own.find((i) => i.name === gatewayOf(node)?.name);
  if (!way) return 'no-way';
  if (size > way.mtu) return { limit: way.mtu };
  if (!onSwitch(way) || !way.addresses.some((a) => holds(a, to))) return 'lost';
  if (to === ROUTER || to === DEPLOY) return way.wire!.tag === 0 && size <= 1500 ? 'arrives' : 'lost';
  for (const host of state.hosts) {
    const other = nodeOf(state, host.name);
    if (!other || !isUp(host, now)) continue;
    const there = interfacesOf(other, host.name).find((i) => i.addresses.some((a) => bare(a) === to));
    // The other side throws away, without a word, what is bigger than its own size.
    if (there) return onSwitch(there) && there.wire!.tag === way.wire!.tag && size <= there.mtu ? 'arrives' : 'lost';
  }
  return 'lost';
}

/** The facts that Ansible gathers about the interfaces. */
export function networkFacts(state: CloudState, host: Host): Record<string, unknown> | undefined {
  const node = nodeOf(state, host.name);
  if (!node) return undefined;
  const all = interfacesOf(node, host.name);
  const main = all.find((i) => i.addresses.some((a) => bare(a) === hostAddress(state, host)));
  const ipv4 = (i: Interface) => {
    const [first] = i.addresses;
    if (!first) return {};
    const { prefix } = parseCidr(first)!;
    return { ipv4: { address: bare(first), prefix: String(prefix) } };
  };
  const type = { loopback: 'loopback', card: 'ether', bond: 'bonding', vlan: 'ether' };
  return {
    default_ipv4: { interface: main?.name, address: hostAddress(state, host) },
    interfaces: all.map((i) => i.name),
    ...Object.fromEntries(all.map((i) => [i.name.replaceAll('-', '_'), { device: i.name, active: i.carrier, mtu: i.mtu, type: type[i.kind], ...ipv4(i) }])),
  };
}

// ---------------------------------------------------------------- the clock

/** The last `NTP=` of the files. A folder of small files comes after the big one. */
export function timeServer(files: Record<string, string>): string {
  const paths = Object.keys(files).filter((p) => p.startsWith(`${TIMESYNCD}.d/`) && p.endsWith('.conf')).sort();
  const lines = [TIMESYNCD, ...paths].flatMap((p) => (files[p] ?? '').split('\n'));
  return lines.map((l) => /^\s*NTP\s*=\s*(\S*)/.exec(l)?.[1]).findLast((v) => v !== undefined) ?? '';
}

/** `timesyncd` starts. Far from the right time, it jumps there at once. */
function followTime(node: Node, first: boolean): void {
  const server = timeServer(node.files);
  const strange = first && node.drift !== 0 && server !== TIME_SERVER ? server : node.clock?.server;
  const synced = server === TIME_SERVER || (node.drift !== 0 && server === strange);
  node.clock = { server, synced, ahead: server === TIME_SERVER ? 0 : synced ? node.drift : (node.clock?.ahead ?? 0) };
}

/** What the clock of a server shows. */
export const clockOf = (state: CloudState, host: string, now: number): number => now + (nodeOf(state, host)?.clock.ahead ?? 0) * 1000;

// ---------------------------------------------------------------- the life of a server

/** Everything that a start reads again. */
function boot(node: Node, booted_at: number): void {
  const read = readNetplan(node.files);
  node.made = {};
  node.active = {};
  // With files that netplan refuses, the server starts without a network.
  apply(node, 'definitions' in read ? read.definitions : {});
  node.sysctl = savedSettings(node.files);
  node.cmdline = node.grub;
  node.booted_at = booted_at;
}

export function newNode({ cards, files, virtualization = true, drift = 0 }: NodeDescription, booted_at: number): Node {
  const node = {
    cards: cards.map(({ name, plug }) => ({ name, plug, cable: true })),
    files: { ...DEFAULTS, ...files }, applied: {}, made: {}, active: {}, down: [], sysctl: {}, virtualization, drift, survived: [], booted_at,
  } as unknown as Node;
  node.grub = commandLine(grubOptions(node.files[GRUB]));
  boot(node, booted_at);
  followTime(node, true);
  // These cables died after the start.
  for (const { name, broken } of cards) if (broken) node.cards.find((c) => c.name === name)!.cable = false;
  elect(node);
  return node;
}

const DEFAULTS: Record<string, string> = {
  [SYSCTL]: '# Settings of the kernel, read at each start. One in each line:\n#net.ipv4.ip_forward=1\n',
  [GRUB]: `# If you change this file, run 'update-grub' afterwards to update
# /boot/grub/grub.cfg.

GRUB_DEFAULT=0
GRUB_TIMEOUT_STYLE=hidden
GRUB_TIMEOUT=0
GRUB_CMDLINE_LINUX_DEFAULT=""
GRUB_CMDLINE_LINUX=""
`,
  [TIMESYNCD]: `# The time server of this machine. "systemctl restart systemd-timesyncd" reads this file again.
[Time]
NTP=${TIME_SERVER}
`,
};

/** A server that started since the last time reads its files again. */
export function settleNodes(cloud: Pick<Cloud, 'state' | 'now'>): void {
  const { state } = cloud;
  for (const host of state.hosts) {
    const node = nodeOf(state, host.name);
    if (node && node.booted_at !== host.booted_at && isUp(host, cloud.now())) {
      boot(node, host.booted_at);
      followTime(node, false);
    }
  }
}

/** What a program of a server, or a person beside it, does to it. */
export type NodeAction =
  | { do: 'files'; files: Record<string, string> }
  | { do: 'apply'; files: Record<string, string> }
  /** Two minutes with a new network, then back to the one before when nobody can confirm. */
  | { do: 'try'; files: Record<string, string> }
  | { do: 'link'; name: string; up?: boolean; gone?: boolean }
  | { do: 'sysctl'; values: Record<string, string> }
  | { do: 'grub'; files: Record<string, string> }
  | { do: 'time'; files: Record<string, string> }
  | { do: 'cable'; card: string; plugged: boolean }
  | { do: 'virtualization' };

export function actOnNode(cloud: Cloud, host: Host, action: NodeAction): void {
  const { state } = cloud;
  const node = nodeOf(state, host.name);
  if (!node) return;
  if ('files' in action) node.files = action.files;
  switch (action.do) {
    case 'apply':
    case 'try': {
      const read = readNetplan(node.files);
      if ('error' in read) return;
      const before = structuredClone({ applied: node.applied, made: node.made, active: node.active, down: node.down });
      apply(node, read.definitions);
      if (action.do === 'apply' || isReachable(state, host)) return;
      Object.assign(node, before);
      return cloud.advance(120);
    }
    case 'link':
      if (action.gone) {
        // What stands on it goes away with it.
        for (const [name, m] of Object.entries(node.made)) if (name === action.name || m.link === action.name) delete node.made[name];
        delete node.active[action.name];
      } else node.down = action.up ? node.down.filter((n) => n !== action.name) : [...new Set([...node.down, action.name])];
      return elect(node);
    case 'sysctl':
      return void Object.assign(node.sysctl, action.values);
    case 'grub':
      node.grub = commandLine(grubOptions(node.files[GRUB]));
      return;
    case 'time':
      return followTime(node, false);
    case 'cable': {
      node.cards.find((c) => c.name === action.card)!.cable = action.plugged;
      elect(node);
      if (!action.plugged && isUp(host, cloud.now()) && isReachable(state, host)) node.survived = [...new Set([...node.survived, action.card])];
      return cloud.advance(60);
    }
    case 'virtualization':
      node.virtualization = true;
      cloud.advance(300);
      return powerOn(state, host, cloud.now());
  }
}

// ---------------------------------------------------------------- what the checks of a lab ask

export interface NodeView {
  /** The deploy host reaches it. */
  answers: boolean;
  /** The processor lets KVM work. */
  kvm: boolean;
  /** Seconds between its clock and the right time. */
  clock_ahead: number;
  time_server: string;
  /** Addresses that work, with their interface: `bond0.20 10.20.0.12/24`. */
  holds: string[];
  /** The size of each interface: `bond0 9000`. */
  sizes: string[];
  /** Its bond: the cards, how it uses them, and whether it watches the cables. */
  bond: string;
  bond_mode: string;
  bond_watches: boolean;
  /** All the cables of its bond are alive. */
  cables_ok: boolean;
  survived: string[];
  /** Packets of 9000 bytes go to all the other servers and come back, in the network of the tunnels. */
  jumbo: boolean;
  /** The addresses that the files of Kolla-Ansible give there to the tunnels and to the VMs that move. */
  tunnels_by: string;
  moves_by: string;
  /** Huge pages of 1 GB. */
  huge_gb: number;
  /** A restart changes nothing: the files say the same as the kernel. */
  lasting: boolean;
}

const TUNNELS = '10.20.0.0/24';

export function nodeView(state: CloudState, host: Host, now: number): NodeView {
  const node = nodeOf(state, host.name);
  if (!node) return { answers: true, kvm: true, clock_ahead: 0, time_server: '', holds: [], sizes: [], bond: '', bond_mode: '', bond_watches: false, cables_ok: true, survived: [], jumbo: false, tunnels_by: '', moves_by: '', huge_gb: 0, lasting: true };
  const all = interfacesOf(node, host.name);
  const bond = all.find((i) => i.kind === 'bond');
  const tunnelOf = (h: Host) => {
    const other = nodeOf(state, h.name);
    return other && interfacesOf(other, h.name).flatMap((i) => i.addresses).find((a) => holds(TUNNELS, bare(a)));
  };
  const others = state.hosts.filter((h) => h !== host);
  const big = (from: Host, to: Host) => sends(state, from, bare(tunnelOf(to) ?? '0.0.0.0'), 9000, now) === 'arrives';
  const { deployment: d } = state;
  const written = (file: string, section: string, name: string) => (d && setting(textOf(d, d.hosts[host.name]?.files[`${ETC}/${file}`]) ?? '', section, name)) ?? '';
  const next = structuredClone(node);
  boot(next, node.booted_at);
  const shape = (n: Node) => JSON.stringify([interfacesOf(n, host.name).map(({ active, wire, up, carrier, ...i }) => i), hugePages(n, host.ram), Object.entries(n.sysctl).sort()]);
  return {
    answers: isUp(host, now) && isReachable(state, host),
    kvm: node.virtualization,
    clock_ahead: node.clock.ahead,
    time_server: node.clock.server,
    holds: all.filter(onSwitch).flatMap((i) => i.addresses.map((a) => `${i.name} ${a}`)),
    sizes: all.map((i) => `${i.name} ${i.mtu}`),
    bond: bond ? `${bond.name}: ${[...bond.members!].sort().join(' ')}` : '',
    bond_mode: bond?.mode ?? '',
    bond_watches: (bond?.miimon ?? 0) > 0,
    cables_ok: (bond?.members ?? []).every((m) => isAlive(node, m)),
    survived: node.survived,
    jumbo: others.every((o) => big(host, o) && big(o, host)),
    tunnels_by: written('neutron-openvswitch-agent/openvswitch_agent.ini', 'ovs', 'local_ip'),
    moves_by: written('nova-compute/nova.conf', 'libvirt', 'live_migration_inbound_addr'),
    huge_gb: hugePages(node, host.ram).count['1G'],
    lasting: 'definitions' in readNetplan(node.files) && timeServer(node.files) === node.clock.server && shape(next) === shape(node),
  };
}

export const netplanFiles = (files: Record<string, string>) => Object.keys(files).filter((p) => p.startsWith(NETPLAN) && p.endsWith('.yaml'));
