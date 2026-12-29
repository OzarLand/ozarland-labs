/** The machines of the storage: `root` on a server of Ceph, and the administrator of the array. */
import { defineCommand } from 'just-bash';
import type { CustomCommand } from 'just-bash';
import { arrayVolumeName, controllerUp, usedInArray } from '../engine/array.ts';
import type { ArrayOrder } from '../engine/array.ts';
import { bytes, keyringOf, minimalConf, runCeph, table } from '../engine/ceph-commands.ts';
import type { CephProgram } from '../engine/ceph-commands.ts';
import { cephServerUp, changeCeph, serverOf } from '../engine/ceph.ts';
import type { StorageOrder } from '../engine/storage-orders.ts';
import type { CloudState, Host } from '../engine/types.ts';
import { restart, uptime } from './host-tools.ts';
import type { Machine } from './host-tools.ts';
import { fail, out } from './network-tools.ts';
import type { ToolResult } from './network-tools.ts';
import { RemoteShell } from './remote-shell.ts';

/** The way from a shell to the storage. */
export interface Storage {
  state(): CloudState;
  now(): number;
  act(order: StorageOrder): Promise<void>;
  wait(seconds: number): Promise<void>;
}

/** The names of the machines of the storage, with their addresses. */
export const storageMachines = ({ ceph, array }: CloudState): { name: string; address: string }[] => [
  ...(ceph?.servers ?? []).map(({ name, address }) => ({ name, address })),
  ...(array ? [{ name: array.name, address: array.address }] : []),
];

export const answersThere = (state: CloudState, name: string, now: number): boolean => {
  const server = state.ceph && serverOf(state.ceph, name);
  return server ? cephServerUp(server, now) : state.array?.name === name && state.array.controllers.some((c) => controllerUp(c, now));
};

/** A server of Ceph has a power button too: the tools that know the hosts of the cloud work with it. */
export function cephMachine(storage: Storage, name: string): Machine | undefined {
  const server = storage.state().ceph?.servers.find((s) => s.name === name);
  if (!server) return undefined;
  return {
    host: { name, power: server.power, booted_at: server.booted_at } as Host,
    state: storage.state(),
    now: storage.now(),
    act: (action) => storage.act({ kind: 'ceph-power', server: name, to: action === 'power-on' ? 'on' : action === 'power-off' ? 'off' : 'restart' }),
    wait: storage.wait,
    edit: async () => {},
  };
}

/** Runs a program of Ceph on a copy, for its answer, then on the cluster when it changes something. */
async function run(storage: Storage, program: CephProgram, args: string[], content?: string): Promise<ToolResult> {
  const now = storage.now();
  const before = structuredClone(storage.state());
  changeCeph(before, now, () => {});
  const after = structuredClone(before);
  const { wait, ...answer } = runCeph(after, now, program, args, content);
  if (JSON.stringify(before.ceph) !== JSON.stringify(after.ceph)) await storage.act({ kind: 'ceph', program, args, ...(content === undefined ? {} : { content }) });
  if (wait) await storage.wait(wait);
  return answer;
}

function lsblk(args: string[], state: CloudState, name: string): ToolResult {
  if (args.length) return fail(`lsblk ${args.join(' ')}: not simulated in this lab.`, 1);
  const row = (disk: string, n: number, gb: number, type = 'disk', mount = '') => `${disk.padEnd(7)}  8:${String(n).padEnd(3)}  0 ${`${gb}G`.padStart(5)}  0 ${type} ${mount}\n`;
  const disks = serverOf(state.ceph!, name)!.disks;
  // A dead disk leaves the list: the system no longer sees it.
  const seen = disks.flatMap((d, i) => (d.dead ? [] : [row(d.name, 16 * (i + 1), d.size_gb)]));
  return out(`NAME   MAJ:MIN RM  SIZE RO TYPE MOUNTPOINTS\n${row('sda', 0, 240)}${row('└─sda1', 1, 240, 'part', '/')}${seen.join('')}`);
}

export class CephShell extends RemoteShell {
  private readonly storage: Storage;

  constructor(name: string, storage: Storage) {
    const ceph = storage.state().ceph!;
    const program = (which: CephProgram): CustomCommand =>
      defineCommand(which, async (args, { fs, cwd }) => {
        const file = which === 'rados' && args.includes('put') ? args.at(-1)! : undefined;
        if (file && !(await fs.exists(fs.resolvePath(cwd, file)))) return fail(`error reading input file ${file}: (2) No such file or directory`, 1);
        return run(storage, which, args, file ? await fs.readFile(fs.resolvePath(cwd, file)) : undefined);
      });
    const machine = () => cephMachine(storage, name)!;
    super(
      {
        name,
        user: 'root',
        home: '/root',
        files: { '/etc/hosts': `127.0.0.1 localhost\n${ceph.servers.map((s) => `${s.address} ${s.name}\n`).join('')}`, '/etc/ceph/ceph.conf': minimalConf(ceph), '/etc/ceph/ceph.client.admin.keyring': keyringOf(ceph.users[0]!, true) },
        commands: [
          ...(['ceph', 'rbd', 'rados'] as const).map(program),
          defineCommand('lsblk', async (args) => lsblk(args, storage.state(), name)),
          defineCommand('uptime', async (args) => uptime(args, machine())),
          ...(['reboot', 'shutdown', 'poweroff'] as const).map((c) => defineCommand(c, (args) => restart(c, args, machine()))),
        ],
        elsewhere: ['cephadm', 'ceph-volume', 'systemctl', 'journalctl', 'podman', 'docker', 'smartctl', 'dmesg', 'apt', 'apt-get', 'nano', 'vi', 'vim', 'ssh', 'openstack', 'kolla-ansible', 'ip', 'ping'],
        advice: 'on a server of Ceph. "ceph --help" says what is.',
      },
      storage.wait,
    );
    this.storage = storage;
  }

  get connected(): boolean {
    return answersThere(this.storage.state(), this.name, this.storage.now());
  }
}

const ARRAY_HELP = `array is the program of this storage array. It only exists in these labs:
each maker has its own, with other words for the same things.

  array status                       its room, its two controllers, its software
  array volumes                      the volumes, and the servers that may open them
  array hosts                        the servers that it knows
  array paths                        the ways that each volume in use has, one for each controller
  array token list                   who may give orders to the array
  array token create NAME            a new token for NAME. The one before no longer works
  array token revoke NAME
  array controller restart CT0       restart a controller. It is away for five minutes
  array eradicate                    erase for good the volumes that were deleted
`;

const day = (ms: number) => new Date(ms).toISOString().slice(0, 16).replace('T', ' ');

async function array(args: string[], storage: Storage): Promise<ToolResult> {
  const state = storage.state();
  const now = storage.now();
  const a = state.array!;
  const line = args.join(' ');
  const order = (asked: ArrayOrder) => storage.act({ kind: 'array', ...asked });
  if (!line || /^(-h|--help|help)$/.test(line)) return out(ARRAY_HELP);
  if (line === 'status') {
    const used = usedInArray(a);
    const rows = a.controllers.map((c) => [c.name, c.address, controllerUp(c, now) ? 'ready' : 'restarting', a.update ? (a.update.done.includes(c.name) ? a.update.version : a.version) : a.version]);
    const waits = a.update ? `Software ${a.update.version} is loaded. Each controller takes it when it restarts.\n` : '';
    return out(`${a.name}, ${a.model}, management ${a.address}\n${bytes(used)} given to volumes, ${bytes(a.size - used)} free / ${bytes(a.size)}\n${waits}\n${table(['CONTROLLER', 'ISCSI ADDRESS', 'STATE', 'SOFTWARE'], rows)}`);
  }
  if (line === 'volumes') {
    const rows = a.volumes.map((v) => [v.name, bytes(v.size), v.hosts.join(' ') || '-', v.destroyed_at ? `deleted ${day(v.destroyed_at)}` : 'ready']);
    return out(rows.length ? table(['NAME', '>SIZE', 'SERVERS', 'STATE'], rows) : 'No volume.\n');
  }
  if (line === 'hosts') return out(a.hosts.length ? table(['NAME', 'IQN'], a.hosts.map((h) => [h.name, h.iqn])) : 'No server.\n');
  if (line === 'paths') {
    const rows = state.servers.flatMap((s) => s.disks.filter((d) => d.paths).map((d) => [arrayVolumeName(d.volume_id), s.host ?? '', ...a.controllers.map((c) => (!d.paths!.includes(c.name) ? '-' : controllerUp(c, now) ? 'active' : 'lost'))]));
    return out(rows.length ? table(['VOLUME', 'SERVER', ...a.controllers.map((c) => c.name)], rows) : 'No volume is in use.\n');
  }
  if (line === 'token list') return out(a.users.length ? table(['NAME', 'TOKEN', 'SINCE'], a.users.map((u) => [u.name, `${u.token.slice(0, 8)}-****`, day(u.since)])) : 'No token.\n');
  const [, what, name = ''] = /^token (create|revoke) ([\w-]+)$/.exec(line) ?? [];
  if (what === 'create') {
    await order({ order: 'token', user: name });
    return out(`${storage.state().array!.users.find((u) => u.name === name)!.token}\n`);
  }
  if (what === 'revoke') {
    if (!a.users.some((u) => u.name === name)) return fail(`array: nobody is named ${name}.`, 1);
    await order({ order: 'revoke', user: name });
    return out('');
  }
  const controller = /^controller restart (\S+)$/.exec(line)?.[1];
  if (controller) {
    const mine = a.controllers.find((c) => c.name === controller.toUpperCase());
    if (!mine) return fail(`array: there is no controller ${controller}. There are ${a.controllers.map((c) => c.name).join(' and ')}.`, 1);
    if (!controllerUp(mine, now)) return fail(`array: ${mine.name} is already restarting.`, 1);
    if (!a.controllers.some((c) => c !== mine && controllerUp(c, now))) return fail(`array: refused. The other controller is not ready: this would stop every volume.`, 1);
    await order({ order: 'restart', controller: mine.name });
    return out(`${mine.name} restarts. It is back in five minutes.\n`);
  }
  if (line === 'eradicate') {
    await order({ order: 'eradicate' });
    return out('');
  }
  return fail(`array ${line}: unknown order. "array --help" gives the list.`, 1);
}

export class ArrayShell extends RemoteShell {
  private readonly storage: Storage;

  constructor(name: string, storage: Storage) {
    super({ name, user: 'admin', home: '/home/admin', files: {}, commands: [defineCommand('array', (args) => array(args, storage))], elsewhere: ['openstack', 'ssh', 'lsblk', 'ip', 'reboot', 'poweroff'], advice: 'on the array. "array --help" says what is.' }, storage.wait);
    this.storage = storage;
  }

  get connected(): boolean {
    return answersThere(this.storage.state(), this.name, this.storage.now());
  }
}

/** `remote-hands disk ceph-2 sdc`: the person in the server room changes a disk while the server runs, as these servers allow. */
export async function changeDisk(storage: Storage, name: string, disk: string): Promise<ToolResult> {
  const server = storage.state().ceph && serverOf(storage.state().ceph!, name);
  if (!server) return fail(`I only change the disks of the servers of Ceph. There is no "${name}" among them.`, 1);
  const old = server.disks.find((d) => d.name === disk);
  if (!old) return fail(`${name} has no disk "${disk}" for Ceph. I see ${server.disks.map((d) => d.name).join(', ')}.`, 1);
  if (!old.dead) return fail(`Wait. The light of ${disk} on ${name} is green: this disk works. I only take out a disk whose light is red.`, 1);
  await storage.act({ kind: 'ceph-disk', server: name, disk });
  const fresh = serverOf(storage.state().ceph!, name)!.disks.find((d) => d.name === disk)!;
  return out(`Done. The disk ${old.serial} is out of ${name}. A new one of ${fresh.size_gb} GB is in its place: ${fresh.serial}, ${disk} for the system.\n`);
}
