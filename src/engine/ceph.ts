/**
 * A Ceph cluster beside the cloud: servers full of disks, that keep three copies of everything. Kolla-Ansible does not deploy it.
 *
 * The rules, the texts and the default values are those of Ceph 20.2.4 (Tentacle), managed by cephadm. Two things are simpler
 * than the real ones, and the labs say so: where each copy goes (the real CRUSH is not played), and how fast a disk is copied.
 */
import type { Cloud } from './cloud.ts';
import { setting, textOf } from './deployed.ts';
import { stableHex, stableId } from './ids.ts';
import type { CloudState, Image, Server } from './types.ts';

const GIB = 1024 ** 3;
const MIB = 1024 ** 2;
const SECOND = 1000;

export const CEPH_VERSION = '20.2.4';
/** `mon_osd_down_out_interval`: a disk that is silent for ten minutes is left out, and its data copied elsewhere. */
export const OUT_AFTER = 600 * SECOND;
/** Long enough to open a server and close it again. */
const LONG_OFF = 1200 * SECOND;
/** `osd_heartbeat_grace`: the others say that a disk is down after that. */
const GRACE = 20 * SECOND;
/** `mon_osd_nearfull_ratio`, `mon_osd_backfillfull_ratio`, `mon_osd_full_ratio`. */
export const RATIOS = { nearfull: 0.85, backfillfull: 0.9, full: 0.95 };
/** Invented: every real cluster has its own pace. */
const COPY_BYTES_PER_SECOND = 2 * GIB;
const BOOT = 40 * SECOND;
/** What an empty disk already holds: its database and its journal. */
const OVERHEAD = 1.2 * GIB;
export const SIZE = 3;
export const MIN_SIZE = 2;

export interface CephDisk {
  /** `sdb`, as the system names it. */
  name: string;
  size_gb: number;
  /** Which OSD lives there. A new disk has none until the orchestrator takes it. */
  osd?: number;
  /** It no longer answers. */
  dead?: true;
  serial: string;
}

export interface CephServer {
  name: string;
  address: string;
  power: 'on' | 'off';
  booted_at: number;
  off_since: number | null;
  disks: CephDisk[];
}

export interface Osd {
  id: number;
  host: string;
  size_gb: number;
  /** Someone stopped its service. */
  stopped?: true;
  /** Since when nobody hears it; `null` when it runs. */
  silent_since: number | null;
  /** Its data goes elsewhere: Ceph, or someone, left it out. */
  out: boolean;
  /** Ceph did it, and takes it back alone. */
  auto_out?: true;
  /** `orch osd rm --replace`: its number waits for a new disk. */
  destroyed?: true;
  /** Someone asked to remove it, and its data leaves first. */
  removing?: { replace: boolean; zap: boolean; since: number };
}

export interface CephPool {
  id: number;
  name: string;
  /** Without it, Ceph warns: nobody said what the pool is for. */
  application: string;
  pgs: number;
  /** Bytes that the simulation does not detail: what others wrote there long ago. */
  other_bytes: number;
  created_at: number;
}

export interface CephUser {
  name: string;
  key: string;
  caps: Record<string, string>;
}

/** A disk image in a pool. */
export interface RbdImage {
  pool: string;
  name: string;
  size: number;
  /** What is written in it. The rest takes no place. */
  used: number;
  /** `images/ID@snap`: a layer on top of another image, which it shares. */
  parent?: string;
  /** The protected snapshot that Glance makes. */
  snap?: string;
  created_at: number;
}

export interface Ceph {
  fsid: string;
  servers: CephServer[];
  osds: Osd[];
  pools: CephPool[];
  last_pool: number;
  users: CephUser[];
  flags: string[];
  images: RbdImage[];
  objects: { pool: string; name: string; size: number }[];
  /** `1.a`: the OSDs that hold a whole copy of this group of objects. */
  copies: Record<string, number[]>;
  /** Until when the copies in progress are counted. */
  copied_to: number;
  /** What happened since the start of the lab, for the checks. */
  history: { moved_bytes: number; worst_copies: number; stopped_writes: boolean; long_off: string[] };
}

// ---------------------------------------------------------------- its description

export interface CephDescription {
  servers?: { name: string; disks?: number }[];
  disk_gb?: number;
  /** `true`: the four pools of OpenStack and their three users are there. */
  prepared?: boolean;
  /** What others wrote, in GiB before the three copies. */
  used_gb?: Record<string, number>;
  /** What went wrong before the learner came. */
  faults?: CephFault[];
  objects?: { pool: string; name: string; size: number }[];
}

export interface CephFault {
  /**
   * `disk-dead`: a disk no longer answers. `server-off`: a server lost its power. `new-key`: someone gave a user another key.
   * `caps`: someone changed what a user may do. `flag`: someone left a flag. `osd-stopped`: someone stopped the service of a disk.
   */
  kind: 'disk-dead' | 'server-off' | 'new-key' | 'caps' | 'flag' | 'osd-stopped';
  server?: string;
  osd?: number;
  user?: string;
  caps?: Record<string, string>;
  flag?: string;
  minutes_ago?: number;
}

/** A key of the usual shape: its type, its date, its length, then sixteen bytes. It opens nothing but the simulation. */
export const cephKey = (seed: string) => btoa(String.fromCharCode(1, 0, ...(`5c1a2b69${'00000000'}1000${stableHex(`key ${seed}`).slice(0, 32)}`.match(/../g)!.map((h) => Number.parseInt(h, 16)))));

/** What the guide of Ceph gives to each service of OpenStack (`doc/rbd/rbd-openstack.rst`). */
export const USUAL_CAPS: Record<string, Record<string, string>> = {
  'client.glance': { mgr: 'profile rbd pool=images', mon: 'profile rbd', osd: 'profile rbd pool=images' },
  'client.cinder': {
    mgr: 'profile rbd pool=volumes, profile rbd pool=vms',
    mon: 'profile rbd',
    osd: 'profile rbd pool=volumes, profile rbd pool=vms, profile rbd-read-only pool=images',
  },
  'client.cinder-backup': { mgr: 'profile rbd pool=backups', mon: 'profile rbd', osd: 'profile rbd pool=backups' },
};

export function buildCeph(d: CephDescription, now: number): Ceph {
  const servers = d.servers ?? [{ name: 'ceph-1' }, { name: 'ceph-2' }, { name: 'ceph-3' }];
  const size_gb = d.disk_gb ?? 500;
  const long = now - 90 * 86_400_000;
  const ceph: Ceph = {
    fsid: stableId('the Ceph cluster of the island'),
    servers: [],
    osds: [],
    pools: [],
    last_pool: 0,
    users: [{ name: 'client.admin', key: cephKey('client.admin'), caps: { mds: 'allow *', mgr: 'allow *', mon: 'allow *', osd: 'allow *' } }],
    flags: [],
    images: [],
    objects: [],
    copies: {},
    copied_to: now,
    history: { moved_bytes: 0, worst_copies: SIZE, stopped_writes: false, long_off: [] },
  };
  servers.forEach(({ name, disks = 3 }, i) => {
    const server: CephServer = { name, address: `192.0.2.${31 + i}`, power: 'on', booted_at: long, off_since: null, disks: [] };
    for (let n = 0; n < disks; n++) {
      const id = ceph.osds.length;
      const letter = 'bcdefgh'[n]!;
      server.disks.push({ name: `sd${letter}`, size_gb, osd: id, serial: `HD${stableHex(`${name} ${letter}`).slice(0, 6).toUpperCase()}` });
      ceph.osds.push({ id, host: name, size_gb, silent_since: null, out: false });
    }
    ceph.servers.push(server);
  });
  addPool(ceph, '.mgr', long, 1).application = 'mgr';
  if (d.prepared) {
    for (const name of ['images', 'volumes', 'backups', 'vms']) addPool(ceph, name, long).application = 'rbd';
    for (const [name, caps] of Object.entries(USUAL_CAPS)) ceph.users.push({ name, key: cephKey(name), caps });
  }
  for (const [name, gb] of Object.entries(d.used_gb ?? {})) {
    const pool = ceph.pools.find((p) => p.name === name) ?? Object.assign(addPool(ceph, name, long), { application: 'rbd' });
    pool.other_bytes = gb * GIB;
  }
  for (const object of d.objects ?? []) ceph.objects.push(object);
  return ceph;
}

/** Applies the faults, once the VMs are there. */
export function breakCeph(ceph: Ceph, faults: CephFault[], now: number): void {
  for (const f of faults) {
    const at = now - (f.minutes_ago ?? 30) * 60_000;
    const osd = ceph.osds.find((o) => o.id === f.osd);
    const user = ceph.users.find((u) => u.name === f.user);
    if (f.kind === 'disk-dead') {
      diskOf(ceph, osd!)!.dead = true;
      osd!.silent_since = at;
    } else if (f.kind === 'osd-stopped') Object.assign(osd!, { stopped: true, silent_since: at });
    else if (f.kind === 'server-off') cutPower(ceph, ceph.servers.find((s) => s.name === f.server)!, at);
    else if (f.kind === 'new-key') user!.key = cephKey(`${user!.name} again`);
    else if (f.kind === 'caps') user!.caps = f.caps!;
    else if (f.kind === 'flag') ceph.flags.push(f.flag!);
    ceph.copied_to = Math.min(ceph.copied_to, at);
  }
  settleCluster(ceph, now);
  ceph.history = { moved_bytes: 0, worst_copies: SIZE, stopped_writes: false, long_off: [] };
}

// ---------------------------------------------------------------- who is there

export const serverOf = (ceph: Ceph, name: string) => ceph.servers.find((s) => s.name === name);
export const diskOf = (ceph: Ceph, osd: Osd): CephDisk | undefined => serverOf(ceph, osd.host)?.disks.find((d) => d.osd === osd.id);
export const cephServerUp = (server: CephServer, now: number) => server.power === 'on' && server.booted_at <= now;

/** The first three servers hold a monitor. Two of them must answer. */
export const monitors = (ceph: Ceph) => ceph.servers.slice(0, 3);
export const quorum = (ceph: Ceph, now: number) => {
  const alive = monitors(ceph).filter((s) => cephServerUp(s, now));
  return alive.length * 2 > monitors(ceph).length ? alive : [];
};

/** The others have noticed that it is silent. */
export const osdDown = (osd: Osd, now: number) => osd.silent_since !== null && now - osd.silent_since >= GRACE;
const alive = (osd: Osd) => osd.silent_since === null && !osd.destroyed;

export function cutPower(ceph: Ceph, server: CephServer, at: number): void {
  Object.assign(server, { power: 'off', off_since: at });
  for (const osd of ceph.osds) if (osd.host === server.name) osd.silent_since ??= at;
}

export function givePower(ceph: Ceph, server: CephServer, at: number): void {
  if (server.power === 'on') return;
  if (server.off_since !== null && at - server.off_since >= LONG_OFF && !ceph.history.long_off.includes(server.name)) ceph.history.long_off.push(server.name);
  Object.assign(server, { power: 'on', booted_at: at + BOOT, off_since: null });
}

/** `reboot`: off, then on again. */
export function restartServer(ceph: Ceph, server: CephServer, at: number): void {
  cutPower(ceph, server, at);
  givePower(ceph, server, at);
}

// ---------------------------------------------------------------- pools and what they hold

export function addPool(ceph: Ceph, name: string, at: number, pgs = 32): CephPool {
  const pool: CephPool = { id: ++ceph.last_pool, name, application: '', pgs, other_bytes: 0, created_at: at };
  ceph.pools.push(pool);
  for (let i = 0; i < pgs; i++) ceph.copies[pgName(pool, i)] = wantedCopies(ceph, pool, i);
  return pool;
}

/** Bytes that people wrote in a pool, before the copies. */
export function stored(ceph: Ceph, pool: CephPool): number {
  const images = ceph.images.filter((i) => i.pool === pool.name).reduce((sum, i) => sum + i.used, 0);
  const objects = ceph.objects.filter((o) => o.pool === pool.name).reduce((sum, o) => sum + o.size, 0);
  return images + objects + pool.other_bytes + (pool.name === '.mgr' ? 577 * 1024 : 0);
}
export const objectsIn = (ceph: Ceph, pool: CephPool) => {
  const images = ceph.images.filter((i) => i.pool === pool.name);
  const own = ceph.objects.filter((o) => o.pool === pool.name).length + images.length * 3 + (pool.name === '.mgr' ? 2 : 0);
  return own + Math.ceil((images.reduce((sum, i) => sum + i.used, 0) + pool.other_bytes) / (4 * MIB));
};

export const pgName = (pool: CephPool, i: number) => `${pool.id}.${i.toString(16)}`;
export const pgBytes = (ceph: Ceph, pool: CephPool) => stored(ceph, pool) / pool.pgs;

/** The group of an object: a hash of its name, always the same. */
export const pgOf = (pool: CephPool, object: string) => Number.parseInt(stableHex(`object ${object}`).slice(0, 6), 16) % pool.pgs;
export const hashOf = (object: string) => stableHex(`object ${object}`).slice(0, 8);

/** The items in the order in which this group prefers them. One more item at the end only takes its own share. */
function preference<T>(items: T[], i: number): T[] {
  const first = items.slice(0, 3);
  const order: T[] = [];
  for (let k = i; first.length; k = Math.floor(k / (first.length + 1))) order.push(...first.splice(k % first.length, 1));
  items.slice(3).forEach((item, n) => order.splice(i % (n + 4), 0, item));
  return order;
}

/** Where the copies of a group must be: one per server, never two in the same one. */
export function wantedCopies(ceph: Ceph, pool: CephPool, i: number): number[] {
  const seed = i + pool.id * 7;
  const found: number[] = [];
  for (const { name } of preference(ceph.servers, seed)) {
    const osds = ceph.osds.filter((o) => o.host === name && !o.destroyed);
    const one = preference(osds, Math.floor(seed / 3) + seed).find((o) => !o.out);
    if (one) found.push(one.id);
    if (found.length === SIZE) break;
  }
  return found;
}

export interface Pg {
  pool: CephPool;
  name: string;
  /** Where the copies must be, and those that answer with a whole copy. */
  up: number[];
  acting: number[];
  state: string;
  /** Disks that wait for their copy, and copies that are in a place that is no longer theirs. */
  missing: number[];
  misplaced: number;
  active: boolean;
}

/** The state of each group, in the words of Ceph. */
export function groups(ceph: Ceph): Pg[] {
  const full = overFull(ceph);
  return ceph.pools.flatMap((pool) =>
    Array.from({ length: pool.pgs }, (_, i): Pg => {
      const name = pgName(pool, i);
      const answers = (id: number) => ceph.osds.some((o) => o.id === id && alive(o));
      const up = wantedCopies(ceph, pool, i).filter(answers);
      const holders = (ceph.copies[name] ?? []).filter(answers);
      const missing = up.filter((id) => !holders.includes(id));
      const acting = [...up.filter((id) => holders.includes(id)), ...holders.filter((id) => !up.includes(id))].slice(0, SIZE);
      const degraded = acting.length < SIZE;
      const active = acting.length >= MIN_SIZE;
      const words = !acting.length
        ? ['down']
        : [
            active ? 'active' : '',
            acting.length + missing.length < SIZE || up.length < SIZE ? 'undersized' : '',
            degraded ? 'degraded' : '',
            missing.length ? 'remapped' : '',
            missing.length ? (missing.some((id) => full.backfill.includes(id)) ? 'backfill_toofull' : isPaused(ceph) ? 'backfill_wait' : 'backfilling') : '',
            active ? '' : 'peered',
            active && !degraded && !missing.length ? 'clean' : '',
          ].filter(Boolean);
      return { pool, name, up, acting, state: words.join('+'), missing, misplaced: degraded ? 0 : missing.length, active };
    }),
  );
}

const isPaused = (ceph: Ceph) => ceph.flags.some((f) => ['nobackfill', 'norecover', 'norebalance'].includes(f));

/** Bytes on a disk: every copy that it holds. */
export function usedOn(ceph: Ceph, id: number): number {
  const osd = ceph.osds.find((o) => o.id === id)!;
  if (osd.destroyed) return 0;
  let used = OVERHEAD;
  for (const pool of ceph.pools) {
    const bytes = pgBytes(ceph, pool);
    for (let i = 0; i < pool.pgs; i++) if (ceph.copies[pgName(pool, i)]?.includes(id)) used += bytes;
  }
  return Math.min(used, osd.size_gb * GIB);
}
export const shareOf = (ceph: Ceph, osd: Osd) => usedOn(ceph, osd.id) / (osd.size_gb * GIB);

/** The disks that pass each limit. A disk that is left out does not count. */
export function overFull(ceph: Ceph) {
  const list = ceph.osds.filter((o) => !o.out && !o.destroyed).map((o) => ({ id: o.id, share: shareOf(ceph, o) }));
  const over = (from: number, to = Infinity) => list.filter(({ share }) => share >= from && share < to).map(({ id }) => id);
  return { near: over(RATIOS.nearfull, RATIOS.backfillfull), backfill: over(RATIOS.backfillfull), backfillOnly: over(RATIOS.backfillfull, RATIOS.full), full: over(RATIOS.full) };
}

/** Nobody can write in a pool: a group has too few copies, or a disk is full. Reads need a group that is active. */
export function poolStops(ceph: Ceph, name: string, now: number): '' | 'inactive' | 'full' {
  if (!quorum(ceph, now).length) return 'inactive';
  if (groups(ceph).some((g) => g.pool.name === name && !g.active)) return 'inactive';
  return overFull(ceph).full.length ? 'full' : '';
}

/** What people can still write in a pool: the fullest disk decides, and each byte is written three times. */
export function available(ceph: Ceph): number {
  const osds = ceph.osds.filter((o) => !o.out && !o.destroyed);
  if (!osds.length) return 0;
  const total = osds.reduce((sum, o) => sum + o.size_gb * GIB, 0);
  return Math.max(0, Math.min(...osds.map((o) => ((o.size_gb * GIB * RATIOS.full - usedOn(ceph, o.id)) * total) / (o.size_gb * GIB) / SIZE)));
}

// ---------------------------------------------------------------- time

/** One by one, in the order of the clock: a silent disk is left out, a copy ends, a disk is free to leave. */
function settleCluster(ceph: Ceph, now: number): void {
  for (const server of ceph.servers) {
    if (!cephServerUp(server, now)) continue;
    for (const osd of ceph.osds.filter((o) => o.host === server.name && o.silent_since !== null && !o.stopped && !o.destroyed)) {
      const disk = diskOf(ceph, osd);
      if (!disk || disk.dead) continue;
      // Up to now, the copies of the others went on without it.
      osd.silent_since = null;
      if (osd.auto_out) {
        osd.out = false;
        delete osd.auto_out;
      }
    }
  }
  for (let guard = 0; guard < 5000; guard++) {
    note(ceph, ceph.copied_to);
    const leaves = ceph.flags.includes('noout') || !quorum(ceph, now).length
      ? undefined
      : ceph.osds
          .filter((o) => o.silent_since !== null && !o.out && !o.destroyed)
          .map((osd) => ({ osd, at: Math.max(osd.silent_since! + OUT_AFTER, ceph.copied_to) }))
          .sort((a, b) => a.at - b.at)[0];
    const copy = isPaused(ceph) ? undefined : nextCopy(ceph);
    const done = copy ? ceph.copied_to + copy.duration : Infinity;
    const next = Math.min(done, leaves?.at ?? Infinity);
    if (next > now) break;
    if (leaves && leaves.at <= done) {
      Object.assign(leaves.osd, { out: true, auto_out: true });
      ceph.copied_to = leaves.at;
      continue;
    }
    ceph.copied_to = done;
    const { group, target } = copy!;
    const holders = [...ceph.copies[group.name]!, target];
    ceph.history.moved_bytes += pgBytes(ceph, group.pool);
    // The old copies go away once all the new ones are there.
    const wanted = wantedCopies(ceph, group.pool, Number.parseInt(group.name.split('.')[1]!, 16));
    ceph.copies[group.name] = wanted.every((id) => holders.includes(id)) && wanted.length === SIZE ? wanted : holders;
  }
  // A long copy that is not over keeps its start.
  if (isPaused(ceph) || !nextCopy(ceph)) ceph.copied_to = now;
  for (const osd of ceph.osds.filter((o) => o.removing)) {
    const holds = Object.values(ceph.copies).some((ids) => ids.includes(osd.id));
    const lost = osd.silent_since !== null && groups(ceph).every((g) => g.state.includes('clean'));
    if (holds && !lost) continue;
    removeOsd(ceph, osd);
  }
  useNewDisks(ceph, now);
}

function note(ceph: Ceph, _at: number): void {
  const worst = Math.min(SIZE, ...groups(ceph).map((g) => g.acting.length));
  ceph.history.worst_copies = Math.min(ceph.history.worst_copies, worst);
  if (worst < MIN_SIZE || overFull(ceph).full.length) ceph.history.stopped_writes = true;
}

function nextCopy(ceph: Ceph): { group: Pg; target: number; duration: number } | undefined {
  const refused = overFull(ceph).backfill;
  // Those with the fewest copies come first, as in the real one.
  for (const group of groups(ceph).filter((g) => g.missing.length && g.acting.length).sort((a, b) => a.acting.length - b.acting.length)) {
    const target = group.missing.find((id) => !refused.includes(id));
    if (target !== undefined) return { group, target, duration: Math.max(200, (pgBytes(ceph, group.pool) / COPY_BYTES_PER_SECOND) * SECOND) };
  }
  return undefined;
}

export function removeOsd(ceph: Ceph, osd: Osd): void {
  const { replace, zap } = osd.removing!;
  for (const [group, ids] of Object.entries(ceph.copies)) ceph.copies[group] = ids.filter((id) => id !== osd.id);
  const disk = diskOf(ceph, osd);
  // Without `--zap`, the old data stays on the disk, and the orchestrator leaves it alone.
  if (disk && zap && !disk.dead) delete disk.osd;
  delete osd.removing;
  if (replace) Object.assign(osd, { destroyed: true, out: true, silent_since: osd.silent_since ?? 0 });
  else ceph.osds = ceph.osds.filter((o) => o !== osd);
}

/** `orch apply osd --all-available-devices`: an empty disk becomes an OSD, and takes a number that waits on its server first. */
function useNewDisks(ceph: Ceph, now: number): void {
  if (!quorum(ceph, now).length) return;
  for (const server of ceph.servers.filter((s) => cephServerUp(s, now))) {
    for (const disk of server.disks.filter((d) => d.osd === undefined && !d.dead)) {
      const waiting = ceph.osds.find((o) => o.host === server.name && o.destroyed);
      const free = Array.from({ length: ceph.osds.length + 1 }, (_, i) => i).find((i) => !ceph.osds.some((o) => o.id === i))!;
      if (waiting) {
        delete waiting.destroyed;
        delete waiting.auto_out;
        delete waiting.stopped;
        Object.assign(waiting, { out: false, silent_since: null, size_gb: disk.size_gb });
      } else ceph.osds.push({ id: free, host: server.name, size_gb: disk.size_gb, silent_since: null, out: false });
      disk.osd = waiting?.id ?? free;
      ceph.osds.sort((a, b) => a.id - b.id);
    }
  }
}

export function settleCeph(cloud: Pick<Cloud, 'state' | 'now'>): void {
  if (cloud.state.ceph) settleCluster(cloud.state.ceph, cloud.now());
}

/** Someone changed something: the copies that were running until now are counted first. */
export function changeCeph(state: CloudState, now: number, change: (ceph: Ceph) => void): void {
  settleCluster(state.ceph!, now);
  change(state.ceph!);
  settleCluster(state.ceph!, now);
}

// ---------------------------------------------------------------- what a user may do

interface Grant {
  pool: string | undefined;
  write: boolean;
}

/** What the caps give on the data. Only the profiles for disks, and `allow`, are known here. Nothing when it cannot be read. */
export function grants(caps: string | undefined): Grant[] | undefined {
  const list: Grant[] = [];
  for (const part of (caps ?? '').split(',').map((p) => p.trim()).filter(Boolean)) {
    const [, profile, access, pool] = /^(?:profile (rbd|rbd-read-only)|allow (\*|r|rw|rwx))(?:(?: |, )?pool[ =]([\w.-]+))?$/.exec(part) ?? [];
    if (!profile && !access) return undefined;
    list.push({ pool, write: profile === 'rbd' || Boolean(access && access !== 'r') });
  }
  return list;
}

export const mayUse = (user: CephUser, pool: string, write: boolean) =>
  (grants(user.caps.osd) ?? []).some((g) => (g.pool === undefined || g.pool === pool) && (g.write || !write));

const errno = (kind: string, number: number, text: string) => `rados.${kind}: [errno ${number}] ${text}`;
export const TIMED_OUT = 'RADOS timed out (error connecting to the cluster)';

/** The key of a user in the text of a keyring. */
export function keyIn(keyring: string | undefined, user: string): string | undefined {
  let here = '';
  for (const line of (keyring ?? '').split('\n')) {
    const title = /^\s*\[(.+)\]\s*$/.exec(line);
    if (title) here = title[1]!;
    const key = /^\s*key\s*=\s*(\S+)\s*$/.exec(line)?.[1];
    if (key && here === user) return key;
  }
  return undefined;
}

export interface CephClient {
  conf: string | undefined;
  /** `client.glance`. */
  user: string;
  key: string | undefined;
  pool: string;
  write?: boolean;
}

/** Why a client cannot connect and use a pool, in the words of the library. Nothing when all is well. */
export function refusal(state: CloudState, { conf, user, key, pool, write = true }: CephClient, now: number): string | undefined {
  const { ceph } = state;
  const text = (conf ?? '').replace(/^\s+/gm, '');
  const asked = setting(text, 'global', 'mon_host') ?? '';
  const reached = ceph && monitors(ceph).filter((s) => asked.includes(s.address) && cephServerUp(s, now)).length > 0;
  if (!ceph || !reached || !quorum(ceph, now).length) return errno('TimedOut', 110, TIMED_OUT);
  if (key === undefined) return errno('ObjectNotFound', 2, 'RADOS object not found (error connecting to the cluster)');
  const known = ceph.users.find((u) => u.name === user);
  if (!known || known.key !== key || !/^(profile rbd|allow)/.test(known.caps.mon ?? '')) return errno('PermissionError', 13, 'RADOS permission denied (error connecting to the cluster)');
  if (!ceph.pools.some((p) => p.name === pool)) return errno('ObjectNotFound', 2, `error opening pool '${pool}'`);
  if (!mayUse(known, pool, write)) return `rbd.PermissionError: [errno 1] RBD permission error (error opening image in pool '${pool}')`;
  return undefined;
}

// ---------------------------------------------------------------- the services of OpenStack that use it

const loadedText = (state: CloudState, host: string, container: string, path: string) => textOf(state.deployment!, state.deployment?.hosts[host]?.containers[container]?.loaded[path]);
const hostWith = (state: CloudState, container: string) => Object.entries(state.deployment?.hosts ?? {}).find(([, h]) => container in h.containers)?.[0];

/** The files under `/etc/ceph` of a container, as one client. */
function clientOf(state: CloudState, host: string, container: string, user: string, pool: string): CephClient {
  const read = (name: string) => loadedText(state, host, container, `/etc/ceph/${name}`);
  return { conf: read('ceph.conf'), user: `client.${user}`, key: keyIn(read(`ceph.client.${user}.keyring`), `client.${user}`), pool };
}

export interface Stores {
  /** `file`, `rbd`. */
  names: string[];
  default: string;
  shows_url: boolean;
}

/** The stores that Glance runs with. */
export function glanceStores(state: CloudState): Stores {
  const conf = loadedText(state, hostWith(state, 'glance_api') ?? '', 'glance_api', '/etc/glance/glance-api.conf') ?? '';
  const names = (setting(conf, 'DEFAULT', 'enabled_backends') ?? 'file:file').split(',').map((s) => s.trim().split(':')[0]!);
  return { names, default: (setting(conf, 'glance_store', 'default_backend') ?? 'file').replaceAll('"', ''), shows_url: /^true$/i.test(setting(conf, 'DEFAULT', 'show_image_direct_url') ?? '') };
}

function glanceClient(state: CloudState): CephClient {
  const host = hostWith(state, 'glance_api') ?? '';
  const conf = loadedText(state, host, 'glance_api', '/etc/glance/glance-api.conf') ?? '';
  return clientOf(state, host, 'glance_api', setting(conf, 'rbd', 'rbd_store_user') ?? 'glance', setting(conf, 'rbd', 'rbd_store_pool') ?? 'images');
}

/** Why Glance cannot read or write in Ceph. */
export const glanceRefusal = (state: CloudState, now: number, write = true) => refusal(state, { ...glanceClient(state), write }, now);

export interface CinderBackend {
  name: string;
  user: string;
  pool: string;
  secret: string;
}

/** A backend of Cinder that is in Ceph, with the file that `cinder-volume` runs with. */
export function cinderBackend(state: CloudState, name: string): CinderBackend | undefined {
  const host = hostWith(state, 'cinder_volume');
  const conf = host && loadedText(state, host, 'cinder_volume', '/etc/cinder/cinder.conf');
  if (!conf) return undefined;
  const read = (key: string) => setting(conf, name, key) ?? '';
  return { name, user: read('rbd_user'), pool: read('rbd_pool'), secret: read('rbd_secret_uuid') };
}
export function cinderRefusal(state: CloudState, now: number, name: string): string | undefined {
  const backend = cinderBackend(state, name);
  return backend && refusal(state, clientOf(state, hostWith(state, 'cinder_volume')!, 'cinder_volume', backend.user, backend.pool), now);
}

/** Where `nova-compute` puts the disks of the new VMs of a host. */
export function computeDisks(state: CloudState, host: string): 'local' | 'ceph' {
  const conf = loadedText(state, host, 'nova_compute', '/etc/nova/nova.conf') ?? '';
  return setting(conf, 'libvirt', 'images_type') === 'rbd' ? 'ceph' : 'local';
}

/** Nova makes the disk with its own keyring; then libvirt opens it with the secret that it knows. */
export function computeRefusal(state: CloudState, host: string, now: number): string | undefined {
  const conf = loadedText(state, host, 'nova_compute', '/etc/nova/nova.conf') ?? '';
  const user = setting(conf, 'libvirt', 'rbd_user') ?? '';
  const pool = setting(conf, 'libvirt', 'images_rbd_pool') ?? '';
  return refusal(state, clientOf(state, host, 'nova_compute', user, pool), now) ?? secretRefusal(state, host, setting(conf, 'libvirt', 'rbd_secret_uuid') ?? '', user, pool, now);
}

/** What the hypervisor says when it opens a disk of Ceph with the secret of this number. */
export function secretRefusal(state: CloudState, host: string, uuid: string, user: string, pool: string, now: number): string | undefined {
  const secret = loadedText(state, host, 'nova_libvirt', `/etc/libvirt/secrets/${uuid}.base64`)?.trim();
  if (secret === undefined) return `libvirt.libvirtError: Secret not found: no secret with matching uuid '${uuid}'`;
  const no = refusal(state, { conf: `[global]\nmon_host = ${state.ceph ? monitors(state.ceph).map((s) => s.address) : ''}\n`, user: `client.${user}`, key: secret, pool }, now);
  if (!no) return undefined;
  const why = no.includes('110') ? 'error connecting: Connection timed out' : no.startsWith('rados.PermissionError') ? 'error connecting: Permission denied' : 'error reading header: Operation not permitted';
  return `libvirt.libvirtError: internal error: unable to execute QEMU command 'blockdev-add': ${why}`;
}

export const vmDisk = (id: string) => `${id}_disk`;
export const volumeName = (id: string) => `volume-${id}`;

export function addRbd(state: CloudState, image: RbdImage): void {
  state.ceph!.images.push(image);
}
export function removeRbd(state: CloudState, pool: string, name: string): void {
  if (state.ceph) state.ceph.images = state.ceph.images.filter((i) => i.pool !== pool || i.name !== name);
}

/** The disk of a new VM in Ceph: a layer on the image when Ceph has it raw and Glance says where, else a whole copy. */
export function makeVmDisk(state: CloudState, server: Server, image: Image | undefined, size_gb: number, at: number): void {
  const clones = image?.store === 'rbd' && image.disk_format === 'raw' && glanceStores(state).shows_url;
  addRbd(state, {
    pool: 'vms',
    name: vmDisk(server.id),
    size: Math.max(size_gb * GIB, image?.virtual_size ?? 0),
    used: clones ? 24 * MIB : (image?.virtual_size ?? 0) + 24 * MIB,
    ...(clones ? { parent: `images/${image.id}@snap` } : {}),
    created_at: at,
  });
}

/** Nova finds the file of an image: Glance gives it, or this host kept it for a VM that it already has. */
export function imageReadable(state: CloudState, image: Image, host: string | undefined, now: number): boolean {
  if (!state.ceph || !state.deployment) return true;
  const store = image.store ?? 'file';
  if (host && computeDisks(state, host) === 'local' && state.servers.some((s) => s.host === host && s.image_id === image.id && s.launched_at !== null)) return true;
  if (!glanceStores(state).names.includes(store)) return false;
  return store !== 'rbd' || (!glanceRefusal(state, now, false) && !poolStops(state.ceph, 'images', now).startsWith('i'));
}

/** Its disk is a file of its host, and `nova-compute` there now looks for it in Ceph: its next start fails. */
export const isStranded = (state: CloudState, server: Server) => server.disk === 'local' && Boolean(server.host) && computeDisks(state, server.host!) === 'ceph';

/** Puts in Ceph what the cloud already keeps there when the lab starts. */
export function fillCeph(state: CloudState, now: number): void {
  const { ceph } = state;
  if (!ceph) return;
  const longAgo = now - 60 * 86_400_000;
  const stores = glanceStores(state);
  for (const image of state.images) {
    image.store = stores.default as Image['store'];
    if (image.store === 'rbd') addRbd(state, { pool: 'images', name: image.id, size: image.size, used: image.size, snap: 'snap', created_at: longAgo });
  }
  for (const server of state.servers.filter((s) => s.host)) {
    server.disk = computeDisks(state, server.host!);
    if (server.disk === 'ceph') makeVmDisk(state, server, state.images.find((i) => i.id === server.image_id), state.flavors.find((f) => f.id === server.flavor_id)!.disk, longAgo);
  }
}
