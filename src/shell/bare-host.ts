/** What a new server says about itself: an Ubuntu 24.04, and nothing of OpenStack. The outputs are rebuilt by hand. */
import { defineCommand } from 'just-bash';
import { TIME_SERVICE, allCards } from '../engine/deployed.ts';
import { imageId, shortName, usualImage } from '../engine/containers.ts';
import { hostAddress } from '../engine/hosts.ts';
import { internalAddress } from '../engine/services.ts';
import { stableHex } from '../engine/ids.ts';
import { hugeMemory } from '../engine/node.ts';
import { DOCKER_VERSION, clockStatus } from '../engine/system.ts';
import { docker as containers, ip as namespaces, journalctl, systemctl as ofContainers } from './host-tools.ts';
import { lvmCommands } from './lvm.ts';
import { fail, out } from './network-tools.ts';
import type { ToolResult } from './network-tools.ts';
import type { Machine } from './host-tools.ts';

export const bareFiles = {
  '/etc/os-release': `PRETTY_NAME="Ubuntu 24.04.3 LTS"
NAME="Ubuntu"
VERSION_ID="24.04"
VERSION="24.04.3 LTS (Noble Numbat)"
VERSION_CODENAME=noble
ID=ubuntu
ID_LIKE=debian
`,
};

const absent = (what: string) => fail(`${what}: not simulated in this lab.`, 1);

const mac = (seed: string) => `0c:42:a1:${stableHex(seed).slice(0, 6).match(/../g)!.join(':')}`;

/** The addresses of the machine: all of them, or those of one interface. */
function ip(args: string[], { host, state }: Machine): ToolResult {
  const brief = args.some((a) => /^-br(ief)?$/.test(a));
  const [object = '', ...rest] = args.filter((a) => !/^-(br(ief)?|4|c(olor)?)$/.test(a));
  const words = rest.filter((w) => !/^(s|sh|show|ls|list|dev)$/.test(w));
  const links = /^l(ink)?$/.test(object);
  if (object === 'netns' && state.deployment!.in_service && host.role === 'control') return namespaces(args, { host, state } as Machine);
  if (!(links || /^a(d(dr?(ess)?)?)?$/.test(object)) || words.length > 1) return absent(`ip ${args.join(' ')}`);
  const [first = '', ...others] = allCards(state.deployment!, host.name);
  const address = hostAddress(state, host);
  // The address of the cloud, on the control host that has it.
  const shared = state.cluster?.address === host.name ? `${internalAddress({ deployment: state.deployment! })}/32` : '';
  const known: { name: string; mac: string; address: string; state: string; shared?: string }[] = [
    { name: 'lo', mac: '00:00:00:00:00:00', address: '127.0.0.1/8', state: 'UNKNOWN' },
    { name: first, mac: mac(`${host.name} ${first}`), address: `${address}/24`, state: 'UP', shared },
    ...others.map((name) => ({ name, mac: mac(`${host.name} ${name}`), address: '', state: 'UP' })),
  ];
  const shown = words[0] ? known.filter((i) => i.name === words[0]) : known;
  if (!shown.length) return fail(`Device "${words[0]}" does not exist.`, 1);
  if (brief) return out(shown.map((i) => `${i.name.padEnd(16)} ${i.state.padEnd(14)} ${links ? i.mac : [i.address, i.shared].filter(Boolean).join(' ')} \n`).join(''));
  return out(
    shown
      .map((i) => {
        const lo = i.name === 'lo';
        const lines = [
          `${known.indexOf(i) + 1}: ${i.name}: <${lo ? 'LOOPBACK' : 'BROADCAST,MULTICAST'},UP,LOWER_UP> mtu ${lo ? 65536 : 1500} qdisc ${lo ? 'noqueue' : 'fq_codel'} state ${i.state} group default qlen 1000`,
          `    link/${lo ? 'loopback' : 'ether'} ${i.mac} brd ${lo ? '00:00:00:00:00:00' : 'ff:ff:ff:ff:ff:ff'}`,
          ...(i.address && !links
            ? [`    inet ${i.address} ${lo ? '' : 'brd 192.0.2.255 '}scope ${lo ? 'host' : 'global'} ${i.name}`, '       valid_lft forever preferred_lft forever']
            : []),
          ...(i.shared && !links ? [`    inet ${i.shared} scope global ${i.name}`, '       valid_lft forever preferred_lft forever'] : []),
        ];
        return `${lines.join('\n')}\n`;
      })
      .join(''),
  );
}

/** A size as `free -h` writes it: one digit after the point below ten. */
function human(mib: number): string {
  const [value, unit] = mib >= 1024 ? [mib / 1024, 'Gi'] : [mib, 'Mi'];
  return `${value < 10 ? (Math.floor(value * 10) / 10).toFixed(1) : Math.floor(value)}${unit}`;
}

function free(args: string[], { host, state }: Machine): ToolResult {
  if (args.length > 1 || (args[0] && !/^(-h|--human|-m|--mebi)$/.test(args[0]))) return absent(`free ${args.join(' ')}`);
  // The kernel keeps a little of it.
  const total = host.ram - 400;
  // The kernel counts the huge pages as used, whoever uses them.
  const used = 540 + hugeMemory(state, host);
  const cache = 780;
  const write = !args[0] ? (n: number) => String(n * 1024) : args[0].includes('m') && args[0] !== '--human' ? String : human;
  const row = (title: string, values: string[]) => `${title.padEnd(8)}${values.map((v) => v.padStart(12)).join('')}\n`;
  return out(
    row('', ['total', 'used', 'free', 'shared', 'buff/cache', 'available']) +
      row('Mem:', [total, used, total - used - cache, 1, cache, total - used - 200].map(write)) +
      row('Swap:', args[0]?.includes('h') ? ['0B', '0B', '0B'] : ['0', '0', '0']),
  );
}

const placeOf = ({ host, state }: Machine) => state.deployment!.hosts[host.name]!;

const hasContainers = (m: Machine) => m.state.deployment!.in_service || Object.keys(placeOf(m).containers).length > 0;

/** Docker, once `bootstrap-servers` has installed it: its images, and the containers of a deployment. */
async function docker(args: string[], m: Machine): Promise<ToolResult> {
  const line = args.join(' ');
  if (line === '--version' || line === '-v') return out(`${DOCKER_VERSION}\n`);
  if (/^(images|image ls)$/.test(line)) {
    const { images, rebuilt, containers: running } = placeOf(m);
    const rows = images.map((image) => [...(/^(.*):([^:]+)$/.exec(image)!.slice(1) as [string, string]), imageId(image, rebuilt.includes(shortName(image)))]);
    // The build that lost its tag stays there as long as nobody removes it.
    for (const image of rebuilt) if (Object.values(running).some((c) => c.image === image && !c.rebuilt)) rows.push([usualImage(image).replace(/:[^:]+$/, ''), '<none>', imageId(image)]);
    const width = Math.max(13, ...rows.map(([name]) => name!.length + 3));
    const tags = Math.max(25, ...rows.map(([, tag]) => tag!.length + 3));
    const text = ([name, tag]: string[], id: string) => `${name!.padEnd(width)}${tag!.padEnd(tags)}${id}\n`;
    return out(text(['REPOSITORY', 'TAG'], 'IMAGE ID') + rows.map((r) => text(r, r[2]!.slice(7, 19))).join(''));
  }
  if (hasContainers(m) || /^(container )?(ps|ls|inspect)\b/.test(line)) return containers(args, m);
  return absent(`docker ${line}`);
}

const UNITS: Record<string, string> = { docker: 'Docker Application Container Engine', [TIME_SERVICE]: 'Network Time Synchronization' };

/** Two units: Docker, and the one that keeps the clock right. */
async function systemctl(args: string[], m: Machine): Promise<ToolResult> {
  const [command = '', ...names] = args.filter((a) => !['--no-pager', '--now', '-l'].includes(a));
  const unit = (names[0] ?? '').replace(/\.service$/, '');
  const starts = ['start', 'restart'].includes(command) || (command === 'enable' && args.includes('--now'));
  if (hasContainers(m) && names.length && names.every((n) => n.startsWith('kolla-'))) return ofContainers(args, m);
  if (names.length !== 1 || !(unit in UNITS) || !(starts || ['status', 'is-active', 'is-enabled'].includes(command))) return absent(`systemctl ${args.join(' ')}`);
  const clock = unit === TIME_SERVICE;
  if (!clock && !placeOf(m).docker) return fail(`Unit ${unit}.service could not be found.`, command === 'status' ? 4 : 5);
  if (starts) {
    if (clock) await m.act('unit-start', TIME_SERVICE);
    return out('');
  }
  const active = !clock || placeOf(m).clock === 'running';
  if (command === 'is-enabled') return out('enabled\n');
  const code = active ? 0 : 3;
  if (command === 'is-active') return { ...out(active ? 'active\n' : 'inactive\n'), exitCode: code };
  return {
    ...out(`${active ? '●' : '○'} ${unit}.service - ${UNITS[unit]}
     Loaded: loaded (/usr/lib/systemd/system/${unit}.service; enabled; preset: enabled)
     Active: ${active ? 'active (running)' : 'inactive (dead)'}
`),
    exitCode: code,
  };
}

/** The clock of the machine, and the switch that keeps it right. */
async function timedatectl(args: string[], m: Machine): Promise<ToolResult> {
  const line = args.join(' ');
  if (!line || line === 'status') return out(clockStatus(m.now, placeOf(m).clock === 'running'));
  const [, value = ''] = /^set-ntp (\S+)$/.exec(line) ?? [];
  if (!/^(true|yes|1|on|false|no|0|off)$/.test(value)) return absent(`timedatectl ${line}`);
  await m.act(/^(true|yes|1|on)$/.test(value) ? 'unit-start' : 'unit-stop', TIME_SERVICE);
  return out('');
}

/** Before it is installed, `docker` is not among them: the shell itself says that it does not know it. */
export const bareCommands = (machine: () => Machine) => [
  ...(placeOf(machine()).docker ? [defineCommand('docker', (args) => docker(args, machine()))] : []),
  defineCommand('systemctl', (args) => systemctl(args, machine())),
  ...(machine().state.deployment!.in_service ? [defineCommand('journalctl', async (args) => journalctl(args, machine()))] : []),
  defineCommand('timedatectl', (args) => timedatectl(args, machine())),
  defineCommand('ip', async (args) => ip(args, machine())),
  defineCommand('free', async (args) => free(args, machine())),
  ...lvmCommands(machine),
  defineCommand('nproc', async (args) => (args.length ? absent(`nproc ${args.join(' ')}`) : out(`${machine().host.vcpus}\n`))),
];
