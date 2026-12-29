/** `ceph`, `rbd` and `rados`: what the administrator of the cluster types on one of its servers. The texts are those of Ceph 20.2.4. */
import {
  CEPH_VERSION, MIN_SIZE, SIZE, TIMED_OUT, addPool, available, cephKey, cephServerUp, changeCeph, diskOf, grants, groups, hashOf, monitors,
  objectsIn, osdDown, overFull, pgName, pgOf, poolStops, quorum, removeOsd, serverOf, stored, usedOn,
} from './ceph.ts';
import type { Ceph, CephUser, Osd, Pg, RbdImage } from './ceph.ts';
import { stableHex, stableId } from './ids.ts';
import type { CloudState } from './types.ts';

export interface CephAnswer {
  stdout: string;
  stderr: string;
  exitCode: number;
  /** Seconds that this takes. */
  wait?: number;
}

const out = (stdout: string): CephAnswer => ({ stdout, stderr: '', exitCode: 0 });
/** Ceph speaks on the error output even when all is well. */
const said = (stderr: string): CephAnswer => ({ stdout: '', stderr: `${stderr}\n`, exitCode: 0 });
const no = (stderr: string, exitCode: number): CephAnswer => ({ stdout: '', stderr: `${stderr}\n`, exitCode });
const einval = (text: string) => no(`Error EINVAL: ${text}`, 22);
const enoent = (text: string) => no(`Error ENOENT: ${text}`, 2);
const unknown = (what: string) => no(`${what}: not simulated in this lab. "ceph --help" says what is.`, 1);

const UNITS = ['B', 'KiB', 'MiB', 'GiB', 'TiB', 'PiB'];
/** As Ceph writes a size: seven characters at most. */
export function bytes(n: number): string {
  let value = Math.floor(n);
  let unit = 0;
  while (value >= 1024 && unit < 5) {
    value /= 1024;
    unit++;
  }
  if (Number.isInteger(value)) return `${value} ${UNITS[unit]}`;
  for (const digits of [2, 1]) if (`${value.toFixed(digits)} ${UNITS[unit]}`.length <= 7) return `${value.toFixed(digits)} ${UNITS[unit]}`;
  return `${value.toFixed(0)} ${UNITS[unit]}`;
}
const count = (n: number) => (n < 1000 ? String(n) : `${(n / 1000).toFixed(n < 10_000 ? 2 : n < 100_000 ? 1 : 0)}k`);

/** `4m`, `2h`, `3M`: how long, as Ceph shortens it. */
function age(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  const steps: [number, string][] = [[120, 's'], [7200, 'm'], [172_800, 'h'], [1_209_600, 'd'], [7_776_000, 'w']];
  const size = { s: 1, m: 60, h: 3600, d: 86_400, w: 604_800 } as Record<string, number>;
  for (const [below, unit] of steps) if (s < below) return `${Math.floor(s / size[unit]!)}${unit}`;
  return `${Math.floor(s / 2_592_000)}M`;
}

const some = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** Columns separated by two spaces, as `TextTable` does it. `>`: to the right. */
export function table(heads: string[], rows: string[][]): string {
  const right = heads.map((h) => h.startsWith('>'));
  const all = [heads.map((h) => h.replace('>', '')), ...rows];
  const widths = heads.map((_, i) => Math.max(...all.map((r) => (r[i] ?? '').length)));
  return all.map((r) => `${r.map((cell, i) => (right[i] ? cell.padStart(widths[i]!) : cell.padEnd(widths[i]!))).join('  ')}\n`).join('');
}

// ---------------------------------------------------------------- health

interface Problem {
  code: string;
  level: 'WRN' | 'ERR';
  text: string;
  detail: string[];
}

function problems(ceph: Ceph, now: number): Problem[] {
  const list: Problem[] = [];
  const add = (code: string, text: string, detail: string[] = [], level: Problem['level'] = 'WRN') => list.push({ code, level, text, detail });
  const silent = monitors(ceph).filter((s) => !cephServerUp(s, now));
  if (silent.length) {
    const alive = quorum(ceph, now).map((s) => s.name).join(',');
    add('MON_DOWN', `${silent.length}/${monitors(ceph).length} mons down, quorum ${alive}`, silent.map((s) => `mon.${s.name} (rank ${monitors(ceph).indexOf(s)}) addr [v2:${s.address}:3300/0,v1:${s.address}:6789/0] is down (out of quorum)`));
  }
  const broken = ceph.osds.filter((o) => !o.destroyed && !o.stopped && diskOf(ceph, o)?.dead && cephServerUp(serverOf(ceph, o.host)!, now));
  if (broken.length) add('CEPHADM_FAILED_DAEMON', `${broken.length} failed cephadm daemon(s)`, broken.map((o) => `daemon osd.${o.id} on ${o.host} is in error state`));
  const full = overFull(ceph);
  const say = (ids: number[], word: string) => ids.map((id) => `osd.${id} is ${word}`);
  if (full.full.length) add('OSD_FULL', `${full.full.length} full osd(s)`, say(full.full, 'full'), 'ERR');
  if (full.backfillOnly.length) add('OSD_BACKFILLFULL', `${full.backfillOnly.length} backfillfull osd(s)`, say(full.backfillOnly, 'backfill full'));
  if (full.near.length) add('OSD_NEARFULL', `${full.near.length} nearfull osd(s)`, say(full.near, 'near full'));
  const flags = ceph.flags;
  if (flags.length) add('OSDMAP_FLAGS', `${flags.join(',')} flag(s) set`);
  // A disk that is left out no longer counts here.
  const down = ceph.osds.filter((o) => osdDown(o, now) && !o.out && !o.destroyed);
  if (down.length) {
    add('OSD_DOWN', `${down.length} osds down`, down.map((o) => `osd.${o.id} (root=default,host=${o.host}) is down`));
    const whole = [...new Set(down.map((o) => o.host))].filter((host) => ceph.osds.filter((o) => o.host === host && !o.destroyed && !o.out).every((o) => down.includes(o)));
    if (whole.length) add('OSD_HOST_DOWN', `${some(whole.length, 'host')} (${down.filter((o) => whole.includes(o.host)).length} osds) down`, whole.map((h) => `host ${h} (root=default) (${down.filter((o) => o.host === h).length} osds) is down`));
  }
  const all = groups(ceph);
  const line = (g: Pg) => `pg ${g.name} is ${g.state}, acting ${acting(g)}`;
  const inactive = all.filter((g) => !g.active);
  if (inactive.length) add('PG_AVAILABILITY', `Reduced data availability: ${some(inactive.length, 'pg')} inactive`, inactive.map((g) => `pg ${g.name} is stuck inactive for ${age(now - ceph.copied_to + 60_000)}, current state ${g.state}, last acting ${acting(g)}`));
  const low = all.filter((g) => g.acting.length < SIZE);
  if (low.length) {
    const { missing, total } = tally(ceph, all);
    add('PG_DEGRADED', `Degraded data redundancy: ${missing}/${total} objects degraded (${((100 * missing) / total).toFixed(3)}%), ${some(low.length, 'pg')} degraded${low.some((g) => g.state.includes('undersized')) ? `, ${some(low.filter((g) => g.state.includes('undersized')).length, 'pg')} undersized` : ''}`, low.map(line));
  }
  const stuck = all.filter((g) => g.state.includes('toofull'));
  if (stuck.length) add('PG_BACKFILL_FULL', `Low space hindering backfill (add storage if this doesn't resolve itself): ${some(stuck.length, 'pg')} backfill_toofull`, stuck.map(line));
  if (full.full.length) add('POOL_FULL', `${ceph.pools.length} pool(s) full`, ceph.pools.map((p) => `pool '${p.name}' is full (no space)`));
  else if (full.near.length || full.backfill.length) add('POOL_NEARFULL', `${ceph.pools.length} pool(s) nearfull`, ceph.pools.map((p) => `pool '${p.name}' is nearfull`));
  const idle = ceph.pools.filter((p) => !p.application && stored(ceph, p) > 0);
  if (idle.length) {
    add('POOL_APP_NOT_ENABLED', `${idle.length} pool(s) do not have an application enabled`, [
      ...idle.map((p) => `application not enabled on pool '${p.name}'`),
      "use 'ceph osd pool application enable <pool-name> <app-name>', where <app-name> is 'cephfs', 'rbd', 'rgw', or freeform for custom applications.",
    ]);
  }
  return list;
}
const acting = (g: Pg) => `[${g.acting.join(',') || 'NONE'}]`;
/** In one word. */
export const health = (ceph: Ceph, now: number) => {
  const list = problems(ceph, now);
  return !list.length ? 'HEALTH_OK' : list.some((p) => p.level === 'ERR') ? 'HEALTH_ERR' : 'HEALTH_WARN';
};

function tally(ceph: Ceph, all: Pg[]) {
  let missing = 0;
  let misplaced = 0;
  let total = 0;
  for (const g of all) {
    const each = objectsIn(ceph, g.pool) / g.pool.pgs;
    total += each * SIZE;
    missing += each * (SIZE - g.acting.length);
    misplaced += each * g.misplaced;
  }
  return { missing: Math.round(missing), misplaced: Math.round(misplaced), total: Math.max(1, Math.round(total)) };
}

function status(ceph: Ceph, now: number): string {
  const list = problems(ceph, now);
  const alive = quorum(ceph, now);
  const mons = monitors(ceph);
  const lost = mons.filter((s) => !alive.includes(s)).map((s) => s.name);
  const since = Math.min(...alive.map((s) => now - s.booted_at));
  const known = ceph.osds.filter((o) => !o.destroyed);
  const up = known.filter((o) => !osdDown(o, now));
  const inside = ceph.osds.filter((o) => !o.out && !o.destroyed);
  const all = groups(ceph);
  const { missing, misplaced, total } = tally(ceph, all);
  const waiting = all.filter((g) => g.missing.length).length;
  const objects = ceph.pools.reduce((sum, p) => sum + objectsIn(ceph, p), 0);
  const data = ceph.pools.reduce((sum, p) => sum + stored(ceph, p), 0);
  const raw = space(ceph);
  const states = new Map<string, number>();
  for (const g of all) states.set(g.state, (states.get(g.state) ?? 0) + 1);
  const inactive = all.filter((g) => !g.active).length;
  const lines = [
    ...(inactive ? [`${((100 * inactive) / all.length).toFixed(3)}% pgs not active`] : []),
    ...(missing ? [`${missing}/${total} objects degraded (${((100 * missing) / total).toFixed(3)}%)`] : []),
    ...(misplaced ? [`${misplaced}/${total} objects misplaced (${((100 * misplaced) / total).toFixed(3)}%)`] : []),
    ...[...states].sort((a, b) => b[1] - a[1]).map(([state, n]) => `${String(n).padEnd(3)} ${state}`),
  ];
  const copying = all.some((g) => g.state.includes('backfilling'));
  return `  cluster:
    id:     ${ceph.fsid}
    health: ${health(ceph, now)}
${list.map((p) => `            ${p.text}\n`).join('')} 
  services:
    mon: ${mons.length} daemons, quorum ${alive.map((s) => s.name).join(',')} (age ${age(since)}) [leader: ${alive[0]!.name}]${lost.length ? `, out of quorum: ${lost.join(', ')}` : ''}
    mgr: ${alive[0]!.name}(active, since ${age(now - alive[0]!.booted_at)})${alive[1] ? `, standbys: ${alive[1].name}` : ''}
    osd: ${ceph.osds.length} osds: ${up.length} up (since ${age(lastChange(ceph, now))}), ${inside.length} in (since ${age(lastChange(ceph, now))})${waiting ? `; ${waiting} remapped pgs` : ''}
${ceph.flags.length ? `         flags ${ceph.flags.join(',')}\n` : ''} 
  data:
    pools:   ${ceph.pools.length} pools, ${all.length} pgs
    objects: ${count(objects)} objects, ${bytes(data)}
    usage:   ${bytes(raw.used)} used, ${bytes(raw.total - raw.used)} / ${bytes(raw.total)} avail
    pgs:     ${lines.join('\n             ')}
${copying ? ' \n  io:\n    recovery: 2.0 GiB/s, 512 objects/s\n' : ''} 
`;
}
const lastChange = (ceph: Ceph, now: number) =>
  Math.min(90 * 86_400_000, ...ceph.osds.filter((o) => o.silent_since).map((o) => now - o.silent_since!), ...ceph.servers.map((s) => Math.max(0, now - s.booted_at)));

const space = (ceph: Ceph) => {
  const osds = ceph.osds.filter((o) => !o.out && !o.destroyed);
  return { total: osds.reduce((s, o) => s + o.size_gb * 1024 ** 3, 0), used: osds.reduce((s, o) => s + usedOn(ceph, o.id), 0) };
};

// ---------------------------------------------------------------- lists

function df(ceph: Ceph): string {
  const { total, used } = space(ceph);
  const free = available(ceph);
  const row = (title: string) => [title, bytes(total), bytes(total - used), bytes(used), bytes(used), ((100 * used) / total).toFixed(2)];
  const pools = ceph.pools.map((p) => {
    const inside = stored(ceph, p);
    const each = inside * SIZE;
    return [p.name, String(p.id), String(p.pgs), bytes(inside), count(objectsIn(ceph, p)), bytes(each), each ? ((100 * inside) / (inside + free)).toFixed(2) : '0', bytes(free)];
  });
  return `--- RAW STORAGE ---\n${table(['CLASS', '>SIZE', '>AVAIL', '>USED', '>RAW USED', '>%RAW USED'], [row('hdd'), row('TOTAL')])} \n--- POOLS ---\n${table(['POOL', '>ID', '>PGS', '>STORED', '>OBJECTS', '>USED', '>%USED', '>MAX AVAIL'], pools)}`;
}

const weight = (gb: number) => (gb / 1024).toFixed(5);
const word = (osd: Osd, now: number) => (osd.destroyed ? 'destroyed' : osdDown(osd, now) ? 'down' : 'up');

function tree(ceph: Ceph, now: number): string {
  const whole = ceph.osds.reduce((s, o) => s + o.size_gb, 0);
  const rows = [['-1', '', weight(whole), 'root default', '', '', '']];
  ceph.servers.forEach(({ name }, i) => {
    const own = ceph.osds.filter((o) => o.host === name);
    rows.push([String(-3 - 2 * i), '', weight(own.reduce((s, o) => s + o.size_gb, 0)), `    host ${name}`, '', '', '']);
    for (const o of own) rows.push([String(o.id), 'hdd', weight(o.size_gb), `        osd.${o.id}`, word(o, now), o.out ? '0' : '1.00000', '1.00000']);
  });
  return table(['>ID', '>CLASS', '>WEIGHT', 'TYPE NAME', '>STATUS', '>REWEIGHT', '>PRI-AFF'], rows);
}

function osdDf(ceph: Ceph, now: number): string {
  const { total, used } = space(ceph);
  const mean = used / total;
  const rows = ceph.osds.map((o) => {
    const size = o.size_gb * 1024 ** 3;
    const mine = o.out ? 0 : usedOn(ceph, o.id);
    const pgs = Object.values(ceph.copies).filter((ids) => ids.includes(o.id)).length;
    return [String(o.id), 'hdd', weight(o.size_gb), o.out ? '0' : '1.00000', bytes(o.out ? 0 : size), bytes(mine), bytes(o.out ? 0 : size - mine), o.out ? '0' : ((100 * mine) / size).toFixed(2), o.out ? '0' : (mine / size / mean).toFixed(2), String(o.out ? 0 : pgs), word(o, now)];
  });
  return `${table(['>ID', '>CLASS', '>WEIGHT', '>REWEIGHT', '>SIZE', '>RAW USE', '>AVAIL', '>%USE', '>VAR', '>PGS', '>STATUS'], rows)}${' '.repeat(20)}TOTAL  ${bytes(total)}  ${bytes(used)}  ${bytes(total - used)}  ${(100 * mean).toFixed(2)}\n`;
}

export const keyringOf = (user: CephUser, caps: boolean) =>
  `[${user.name}]\n\tkey = ${user.key}\n${caps ? Object.entries(user.caps).sort(([a], [b]) => a.localeCompare(b)).map(([on, text]) => `\tcaps ${on} = "${text}"\n`).join('') : ''}`;

export const minimalConf = (ceph: Ceph) =>
  `# minimal ceph.conf for ${ceph.fsid}\n[global]\n\tfsid = ${ceph.fsid}\n\tmon_host = ${monitors(ceph).map((s) => `[v2:${s.address}:3300/0,v1:${s.address}:6789/0]`).join(' ')}\n`;

// ---------------------------------------------------------------- the command line

const HELP = `ceph talks to the cluster. This lab has:

  ceph -s                              how the cluster is
  ceph health detail                   what is wrong, one line for each thing
  ceph df                              what is used, and what is left, pool by pool
  ceph osd tree | osd df               the servers, their disks, and how full each one is
  ceph osd map POOL OBJECT             where the copies of an object are
  ceph osd pool ls [detail] | create POOL | rm POOL
  ceph osd pool application enable POOL rbd
  ceph osd ok-to-stop N...             may I stop these disks now?
  ceph osd set | unset noout           do not, or do, move the data of a silent disk
  ceph osd out N | in N
  ceph auth ls | get USER | get-key USER | get-or-create USER CAPS... | caps USER CAPS... | rm USER
  ceph config generate-minimal-conf    the ceph.conf that a client needs
  ceph orch host ls | ps | device ls   the servers, their services, their disks
  ceph orch osd rm N [--replace] [--zap] | orch osd rm status
  ceph orch daemon start | stop | restart osd.N
  ceph versions | fsid
`;

const FLAGS = ['noout', 'nobackfill', 'norecover', 'norebalance'];

/** `mon 'profile rbd' osd '...'`: pairs of words. */
function readCaps(words: string[]): Record<string, string> | CephAnswer {
  if (words.length % 2) return einval('bad capabilities request; odd number of arguments');
  const caps: Record<string, string> = {};
  for (let i = 0; i < words.length; i += 2) {
    const [on, text] = [words[i]!, words[i + 1]!];
    if (!['mon', 'mgr', 'osd', 'mds'].includes(on)) return einval(`unknown cap type '${on}'`);
    const known = on === 'osd' || on === 'mgr' ? grants(text) : /^(profile rbd|allow (\*|r|rw|rwx))$/.test(text.trim());
    if (!known) return no(`ceph: the ${on} cap "${text}" is not simulated. This lab reads "profile rbd", "profile rbd-read-only" and "allow", with or without "pool=NAME".`, 1);
    caps[on] = text;
  }
  return caps;
}

function auth([order, name = '', ...rest]: string[], state: CloudState, now: number): CephAnswer {
  const ceph = state.ceph!;
  if (order === 'ls' || order === 'list') return out(ceph.users.map((u) => `${u.name}\n${keyringOf(u, true).split('\n').slice(1).join('\n').replace('key =', 'key:').replaceAll(/caps (\w+) = "(.*)"/g, 'caps: [$1] $2')}`).join(''));
  if (!/^(client|osd|mon|mgr|mds)\.\S+$/.test(name)) return name ? einval('bad entity name') : unknown(`ceph auth ${order ?? ''}`.trimEnd());
  const user = ceph.users.find((u) => u.name === name);
  const missing = enoent(`failed to find ${name} in keyring`);
  switch (order) {
    case 'get':
      return user ? out(keyringOf(user, true)) : missing;
    case 'get-key':
    case 'print-key':
      return user ? out(user.key) : enoent(`no key for ${name}`);
    case 'rm':
    case 'del':
      if (name === 'client.admin') return unknown('ceph auth rm client.admin, your own account,');
      ceph.users = ceph.users.filter((u) => u !== user);
      return said('');
    case 'caps': {
      if (!user) return enoent(`couldn't find entry ${name}`);
      const caps = readCaps(rest);
      if ('exitCode' in caps) return caps as CephAnswer;
      user.caps = caps as Record<string, string>;
      return said(`updated caps for ${name}`);
    }
    case 'get-or-create': {
      const caps = readCaps(rest);
      if ('exitCode' in caps) return caps as CephAnswer;
      if (user) {
        const same = !rest.length || JSON.stringify(Object.entries(caps).sort()) === JSON.stringify(Object.entries(user.caps).sort());
        return same ? out(keyringOf(user, false)) : einval(`key for ${name} exists but cap ${Object.keys(caps).find((on) => (caps as Record<string, string>)[on] !== user.caps[on]) ?? 'mon'} does not match`);
      }
      const made = { name, key: cephKey(name), caps: caps as Record<string, string> };
      ceph.users.push(made);
      return out(keyringOf(made, false));
    }
  }
  return unknown(`ceph auth ${order}`);
}

function pools([order = '', name = '', ...rest]: string[], state: CloudState, now: number): CephAnswer {
  const ceph = state.ceph!;
  const pool = ceph.pools.find((p) => p.name === name);
  const missing = enoent(`unrecognized pool '${name}'`);
  switch (order) {
    case 'ls':
      if (!name) return out(ceph.pools.map((p) => `${p.name}\n`).join(''));
      if (name !== 'detail') break;
      return out(ceph.pools.map((p) => `pool ${p.id} '${p.name}' replicated size ${SIZE} min_size ${MIN_SIZE} crush_rule 0 object_hash rjenkins pg_num ${p.pgs} pgp_num ${p.pgs} autoscale_mode on${p.application ? ` application ${p.application}` : ''}\n`).join('') + '\n');
    case 'create': {
      if (!name) return einval('missing required parameter pool(<poolname>)');
      if (rest.length && !(rest.length <= 2 && rest.every((r) => r === '32'))) return no('ceph: a pool of this lab has 32 groups. Ceph changes this number by itself later, so give none: ceph osd pool create NAME', 1);
      if (pool) return said(`pool '${name}' already exists`);
      addPool(ceph, name, now);
      return said(`pool '${name}' created`);
    }
    case 'rm':
    case 'delete': {
      const sure = '--yes-i-really-really-mean-it';
      if (rest[0] !== name || rest[1] !== sure) {
        return no(`Error EPERM: WARNING: this will *PERMANENTLY DESTROY* all data stored in pool ${name}.  If you are *ABSOLUTELY CERTAIN* that is what you want, pass the pool name *twice*, followed by ${sure}.`, 1);
      }
      return no('Error EPERM: pool deletion is disabled; you must first set the mon_allow_pool_delete config option to true before you can destroy a pool', 1);
    }
    case 'application': {
      const [given = '', application = ''] = rest;
      const wanted = ceph.pools.find((p) => p.name === given);
      if (name === 'get' && wanted) return out(`{\n    ${wanted.application ? `"${wanted.application}": {}` : ''}\n}\n`);
      if (name !== 'enable') break;
      if (!wanted) return enoent(`unrecognized pool '${given}'`);
      if (!application) return einval('missing required parameter app(<string(goodchars [A-Za-z0-9-_.])>)');
      if (wanted.application && wanted.application !== application) return no(`Error EPERM: Are you SURE? Pool '${given}' already has an enabled application; pass --yes-i-really-mean-it to proceed anyway`, 1);
      wanted.application = application;
      return said(`enabled application '${application}' on pool '${given}'`);
    }
    case 'get':
      if (!pool) return missing;
      if (rest[0] === 'size') return out(`size: ${SIZE}\n`);
      if (rest[0] === 'min_size') return out(`min_size: ${MIN_SIZE}\n`);
      if (rest[0] === 'pg_num') return out(`pg_num: ${pool.pgs}\n`);
      break;
    case 'set':
      if (!pool) return missing;
      return no(`ceph: the pools of this lab keep three copies, and stop with less than two. On a real cluster, "size 2" or "min_size 1" is how people lose data.`, 1);
    case 'stats':
      break;
  }
  return unknown(`ceph osd pool ${[order, name, ...rest].join(' ')}`.trimEnd());
}

const idsOf = (words: string[]) => words.map((w) => (/^(osd\.)?\d+$/.test(w) ? Number(w.replace('osd.', '')) : NaN));

function osd([order = '', ...rest]: string[], state: CloudState, now: number): CephAnswer {
  const ceph = state.ceph!;
  const ids = idsOf(rest.filter((r) => !r.startsWith('-')));
  switch (order) {
    case 'tree':
      if (!rest.length) return out(tree(ceph, now));
      break;
    case 'df':
      if (!rest.length) return out(osdDf(ceph, now));
      break;
    case 'stat':
      return out(`${ceph.osds.length} osds: ${ceph.osds.filter((o) => !osdDown(o, now) && !o.destroyed).length} up, ${ceph.osds.filter((o) => !o.out && !o.destroyed).length} in\n`);
    case 'pool':
      return pools(rest, state, now);
    case 'map': {
      const [name = '', object = ''] = rest;
      const pool = ceph.pools.find((p) => p.name === name);
      if (!pool) return enoent(`pool ${name} does not exist`);
      if (!object) return einval('missing required parameter object(<objectname>)');
      const i = pgOf(pool, object);
      const g = groups(ceph).find((x) => x.name === pgName(pool, i))!;
      const list = (set: number[]) => `([${set.join(',')}], p${set[0] ?? -1})`;
      return out(`osdmap e${120 + ceph.last_pool} pool '${name}' (${pool.id}) object '${object}' -> pg ${pool.id}.${hashOf(object)} (${g.name}) -> up ${list(g.up)} acting ${list(g.acting)}\n`);
    }
    case 'set':
    case 'unset': {
      const [flag = ''] = rest;
      if (!FLAGS.includes(flag)) return no(`ceph: here, the flags are ${FLAGS.join(', ')}.`, 22);
      ceph.flags = [...ceph.flags.filter((f) => f !== flag), ...(order === 'set' ? [flag] : [])];
      return said(`${flag} is ${order}`);
    }
    case 'out':
    case 'in': {
      if (!ids.length || ids.some(Number.isNaN)) return einval('invalid osd id');
      const text = ids.map((id) => {
        const one = ceph.osds.find((o) => o.id === id);
        if (!one) return `osd.${id} does not exist. `;
        if (one.out === (order === 'out')) return `osd.${id} is already ${order}. `;
        one.out = order === 'out';
        delete one.auto_out;
        return `marked ${order} osd.${id}. `;
      });
      return said(text.join(''));
    }
    case 'ok-to-stop': {
      if (!ids.length || ids.some(Number.isNaN)) return einval('invalid osd id');
      const hurt = groups(ceph).filter((g) => g.acting.filter((id) => !ids.includes(id)).length < MIN_SIZE);
      const [first] = hurt;
      if (first) return no(`Error EBUSY: unsafe to stop osd(s) at this time (${hurt.length} PGs are or would become offline)`, 16);
      const lower = groups(ceph).filter((g) => g.acting.some((id) => ids.includes(id))).length;
      return out(`${JSON.stringify({ ok_to_stop: true, osds: ids, num_ok_pgs: lower, num_not_ok_pgs: 0 })}\n`);
    }
    case 'safe-to-destroy': {
      const held = ids.filter((id) => Object.values(ceph.copies).some((c) => c.includes(id)));
      return held.length ? no(`Error EBUSY: OSD(s) ${held.join(',')} have ${groups(ceph).filter((g) => g.acting.some((id) => held.includes(id))).length} pgs currently mapped to them.`, 16) : said(`OSD(s) ${ids.join(',')} are safe to destroy without reducing data durability.`);
    }
  }
  return unknown(`ceph osd ${[order, ...rest].join(' ')}`.trimEnd());
}

function orch(words: string[], state: CloudState, now: number): CephAnswer {
  const ceph = state.ceph!;
  const line = words.join(' ');
  if (/^host ls$/.test(line)) {
    const rows = ceph.servers.map((s, i) => [s.name, s.address, `_admin${i < 3 ? ',mon' : ''}${i < 2 ? ',mgr' : ''},osd`, cephServerUp(s, now) ? '' : 'Offline']);
    return out(`${table(['HOST', 'ADDR', 'LABELS', 'STATUS'], rows)}${ceph.servers.length} hosts in cluster\n`);
  }
  if (/^ps\b/.test(line)) {
    const only = /osd/.test(line);
    const rows = [
      ...(only ? [] : monitors(ceph).map((s) => [`mon.${s.name}`, s.name, cephServerUp(s, now) ? 'running' : 'host is offline', CEPH_VERSION])),
      ...(only ? [] : monitors(ceph).slice(0, 2).map((s) => [`mgr.${s.name}`, s.name, cephServerUp(s, now) ? 'running' : 'host is offline', CEPH_VERSION])),
      ...ceph.osds.filter((o) => !o.destroyed).map((o) => [`osd.${o.id}`, o.host, !cephServerUp(serverOf(ceph, o.host)!, now) ? 'host is offline' : o.stopped ? 'stopped' : diskOf(ceph, o)?.dead ? 'error' : o.silent_since === null ? 'running' : 'starting', CEPH_VERSION]),
    ];
    return out(table(['NAME', 'HOST', 'STATUS', 'VERSION'], rows));
  }
  if (/^device ls\b/.test(line)) {
    const rows = ceph.servers.filter((s) => cephServerUp(s, now)).flatMap((s) => s.disks.filter((d) => !d.dead).map((d) => [s.name, `/dev/${d.name}`, 'hdd', `HARBOUR_${d.serial}`, `${d.size_gb}G`, d.osd === undefined ? 'Yes' : 'No', d.osd === undefined ? '' : 'Has a FileSystem, Insufficient space (<10 extents) on vgs, LVM detected']));
    return out(table(['HOST', 'PATH', 'TYPE', 'DEVICE ID', 'SIZE', 'AVAILABLE', 'REJECT REASONS'], rows));
  }
  if (/^osd rm status$/.test(line)) {
    const rows = ceph.osds.filter((o) => o.removing).map((o) => [String(o.id), o.host, 'draining', String(Object.values(ceph.copies).filter((c) => c.includes(o.id)).length), o.removing!.replace ? 'True' : 'False', 'False', o.removing!.zap ? 'True' : 'False', new Date(o.removing!.since).toISOString().slice(0, 19).replace('T', ' ')]);
    return out(rows.length ? table(['OSD', 'HOST', 'STATE', '>PGS', 'REPLACE', 'FORCE', 'ZAP', 'DRAIN STARTED AT'], rows) : 'No OSD remove/replace operations reported\n');
  }
  const [, daemon, id] = /^daemon (start|stop|restart) osd\.(\d+)$/.exec(line) ?? [];
  if (daemon) {
    const one = ceph.osds.find((o) => o.id === Number(id) && !o.destroyed);
    if (!one) return einval(`Unable to find osd.${id} daemon(s)`);
    if (daemon === 'stop') Object.assign(one, { stopped: true, silent_since: one.silent_since ?? now });
    else delete one.stopped;
    return out(`Scheduled to ${daemon} osd.${id} on host '${one.host}'\n`);
  }
  if (words[0] === 'osd' && words[1] === 'rm') {
    const options = words.slice(2).filter((w) => w.startsWith('--'));
    const ids = idsOf(words.slice(2).filter((w) => !w.startsWith('--')));
    if (!ids.length || ids.some(Number.isNaN) || options.some((o) => !['--replace', '--zap'].includes(o))) return unknown(`ceph orch ${line}`);
    const strange = ids.filter((id) => !ceph.osds.some((o) => o.id === id));
    if (strange.length) return einval(`Unable to find OSDs: ${JSON.stringify(strange.map(String)).replaceAll('"', "'").replaceAll(',', ', ')}`);
    for (const one of ceph.osds.filter((o) => ids.includes(o.id))) {
      one.out = true;
      delete one.auto_out;
      one.removing = { replace: options.includes('--replace'), zap: options.includes('--zap'), since: now };
      // With `--replace`, nobody waits for its data to leave when it is already silent.
      if (one.silent_since !== null && one.removing.replace && groups(ceph).every((g) => g.acting.length >= MIN_SIZE)) removeOsd(ceph, one);
    }
    const note = options.includes('--zap') ? '' : 'VG/LV for the OSDs won\'t be zapped (--zap wasn\'t passed).\nRun the `ceph-volume lvm zap` command with `--destroy` against the VG/LV if you want them to be destroyed.\n';
    return out(`Scheduled OSD(s) for removal.\n${note}`);
  }
  return unknown(`ceph orch ${line}`);
}

export function cephCommand(args: string[], state: CloudState, now: number): CephAnswer {
  const ceph = state.ceph!;
  const line = args.join(' ');
  if (!line || /^(-h|--help|help)$/.test(line)) return out(HELP);
  if (/^(-v|--version|version)$/.test(line)) return out(`ceph version ${CEPH_VERSION} tentacle (stable)\n`);
  if (!quorum(ceph, now).length) return { ...no(`[errno 110] ${TIMED_OUT}`, 1), wait: 300 };
  if (/^(-s|status)$/.test(line)) return out(status(ceph, now));
  if (/^health( detail)?$/.test(line)) {
    const list = problems(ceph, now);
    const first = [health(ceph, now), list.map((p) => p.text).join('; ')].filter(Boolean).join(' ');
    return out(`${first}\n${args[1] ? list.map((p) => `[${p.level}] ${p.code}: ${p.text}\n${p.detail.map((d) => `    ${d}\n`).join('')}`).join('') : ''}`);
  }
  if (line === 'df') return out(df(ceph));
  if (line === 'fsid') return out(`${ceph.fsid}\n`);
  if (line === 'versions') return out(`{\n    "overall": {\n        "ceph version ${CEPH_VERSION} tentacle (stable)": ${ceph.osds.length + monitors(ceph).length + 2}\n    }\n}\n`);
  if (line === 'pg stat') return out(`${groups(ceph).length} pgs: ${[...new Set(groups(ceph).map((g) => g.state))].map((s) => `${groups(ceph).filter((g) => g.state === s).length} ${s}`).join(', ')}\n`);
  if (line === 'config generate-minimal-conf') return out(minimalConf(ceph));
  if (args[0] === 'auth') return auth(args.slice(1), state, now);
  if (args[0] === 'osd') return osd(args.slice(1), state, now);
  if (args[0] === 'orch') return orch(args.slice(1), state, now);
  return unknown(`ceph ${line}`);
}

// ---------------------------------------------------------------- rbd

/** `pool/image`, or `-p pool image`. */
function target(args: string[]): { pool: string; name: string; rest: string[] } {
  const rest = [...args];
  const at = rest.findIndex((a) => a === '-p' || a === '--pool');
  const given = at >= 0 ? rest.splice(at, 2)[1]! : undefined;
  const word = rest.find((a) => !a.startsWith('-')) ?? '';
  const others = rest.filter((a) => a !== word);
  if (given !== undefined) return { pool: given, name: word, rest: others };
  const [pool = '', name = ''] = word.includes('/') ? word.split('/') : [word, ''];
  return { pool, name, rest: others };
}

const RBD_HELP = `rbd looks at the disks that live in a pool. This lab has:

  rbd ls POOL | ls -l POOL     the disks of a pool
  rbd info POOL/DISK           its size, and its parent when it is a layer on another disk
  rbd du POOL                  what each disk can hold, and what is written in it
  rbd status POOL/DISK         who has it open
  rbd snap ls POOL/DISK
  rbd pool init POOL           make a pool ready for disks
  rbd rm POOL/DISK
`;

export function rbdCommand(args: string[], state: CloudState, now: number): CephAnswer {
  const ceph = state.ceph!;
  const [order = '', ...rest] = args;
  if (!order || /^(-h|--help|help)$/.test(order)) return out(RBD_HELP);
  if (!quorum(ceph, now).length) return { ...no(`rbd: couldn't connect to the cluster!`, 1), wait: 300 };
  const failed = (what: string) => no(`rbd: ${what}: (2) No such file or directory`, 2);
  if (order === 'pool' && rest[0] === 'init') {
    const { pool: name } = target(rest.slice(1));
    const pool = ceph.pools.find((p) => p.name === name);
    if (!pool) return failed(`error opening pool '${name}'`);
    if (pool.application && pool.application !== 'rbd') return no('rbd: pool already registered to a different application.', 1);
    pool.application = 'rbd';
    return out('');
  }
  if (order === 'snap' && rest[0] !== 'ls') return unknown(`rbd ${args.join(' ')}`);
  const long = rest.includes('-l') || rest.includes('--long');
  const { pool, name, rest: more } = target((order === 'snap' ? rest.slice(1) : rest).filter((r) => r !== '-l' && r !== '--long'));
  if (more.length) return unknown(`rbd ${args.join(' ')}`);
  if (!ceph.pools.some((p) => p.name === pool)) return failed(`error opening pool '${pool}'`);
  const inside = ceph.images.filter((i) => i.pool === pool);
  const image = inside.find((i) => i.name === name);
  if (order === 'ls' || order === 'list') {
    if (!long) return out(inside.map((i) => `${i.name}\n`).sort().join(''));
    const rows = inside.flatMap((i) => [[i.name, bytes(i.size), i.parent ?? '', '2', '', isOpen(state, i) ? 'excl' : ''], ...(i.snap ? [[`${i.name}@${i.snap}`, bytes(i.size), '', '2', 'yes', '']] : [])]);
    return out(rows.length ? table(['NAME', '>SIZE', 'PARENT', '>FMT', 'PROT', 'LOCK'], rows) : '');
  }
  if (order === 'du' || order === 'disk-usage') {
    const wanted = name ? inside.filter((i) => i === image) : inside;
    if (name && !image) return no(`specified image ${name} is not found.`, 2);
    const rows = wanted.map((i) => [i.name, bytes(i.size), bytes(i.used)]);
    const sum = (key: 'size' | 'used') => bytes(wanted.reduce((s, i) => s + i[key], 0));
    return out(table(['NAME', '>PROVISIONED', '>USED'], rows.length > 1 ? [...rows, ['<TOTAL>', sum('size'), sum('used')]] : rows));
  }
  if (!name) return no('rbd: image name was not specified', 22);
  if (!image) return failed(`error opening image ${name}`);
  const id = stableHex(`rbd ${name}`).slice(0, 12);
  if (order === 'info') {
    const parent = image.parent ? `\tparent: ${image.parent}\n\toverlap: ${bytes(ceph.images.find((i) => image.parent === `${i.pool}/${i.name}@${i.snap}`)?.size ?? 0)}\n` : '';
    const made = new Date(image.created_at).toUTCString().replace(/^(\w+), (\d+) (\w+) (\d+) ([\d:]+) GMT$/, (_, day, d, month, year, time) => `${day} ${month} ${String(Number(d)).padStart(2)} ${time} ${year}`);
    return out(`rbd image '${name}':\n\tsize ${bytes(image.size)} in ${Math.ceil(image.size / (4 * 1024 ** 2))} objects\n\torder 22 (4 MiB objects)\n\tsnapshot_count: ${image.snap ? 1 : 0}\n\tid: ${id}\n\tblock_name_prefix: rbd_data.${id}\n\tformat: 2\n\tfeatures: layering, exclusive-lock, object-map, fast-diff, deep-flatten\n\top_features: \n\tflags: \n\tcreate_timestamp: ${made}\n${parent}`);
  }
  if (order === 'status') {
    const host = isOpen(state, image);
    return out(host ? `Watchers:\n\twatcher=${host}:0/${Number.parseInt(id.slice(0, 7), 16)} client.${24_100 + (Number.parseInt(id.slice(0, 2), 16) % 90)} cookie=${stableId(name).replace(/\D/g, '').slice(0, 15)}\n` : 'Watchers: none\n');
  }
  if (order === 'snap') return out(image.snap ? table(['>SNAPID', 'NAME', '>SIZE', 'PROTECTED', 'TIMESTAMP'], [['4', image.snap, bytes(image.size), 'yes', new Date(image.created_at).toUTCString().replace(' GMT', '')]]) : '');
  if (order === 'rm' || order === 'remove') {
    if (image.snap) return no(`rbd: image has snapshots - these must be deleted with 'rbd snap purge' before the image can be removed.`, 39);
    if (isOpen(state, image)) return no('rbd: error: image still has watchers\nThis means the image is still open or the client using it crashed. Try again after closing/unmapping it or waiting 30s for the crashed client to timeout.', 16);
    if (state.servers.some((s) => image.name === `${s.id}_disk`) || state.volumes.some((v) => image.name === `volume-${v.id}`)) return no(`rbd: ${name} belongs to OpenStack, which still has it in its lists. This lab does not let you pull it away. Use the openstack client.`, 1);
    ceph.images = ceph.images.filter((i) => i !== image);
    return out('Removing image: 100% complete...done.\n');
  }
  return unknown(`rbd ${args.join(' ')}`);
}

/** The address of the server that has a disk open: the one of the VM that uses it. */
function isOpen(state: CloudState, image: RbdImage): string | undefined {
  const vm = state.servers.find((s) => image.name === `${s.id}_disk` || s.disks.some((d) => image.name === `volume-${d.volume_id}`));
  const host = vm && ['active', 'resized'].includes(vm.vm_state) ? state.hosts.findIndex((h) => h.name === vm.host && h.power === 'on') : -1;
  return host < 0 ? undefined : `192.0.2.${11 + host}`;
}

// ---------------------------------------------------------------- rados

export function radosCommand(args: string[], state: CloudState, now: number, content?: string): CephAnswer {
  const ceph = state.ceph!;
  const words = [...args];
  const at = words.findIndex((a) => a === '-p' || a === '--pool');
  const pool = at >= 0 ? (words.splice(at, 2)[1] ?? '') : '';
  const [order = '', object = ''] = words;
  if (!quorum(ceph, now).length) return { ...no("couldn't connect to cluster: (110) Connection timed out", 1), wait: 300 };
  if (order === 'df' || order === 'lspools') return order === 'df' ? unknown('rados df') : out(ceph.pools.map((p) => `${p.name}\n`).join(''));
  if (!['ls', 'put', 'rm', 'stat'].includes(order)) return no('rados: this lab has: rados -p POOL ls | put OBJECT FILE | stat OBJECT | rm OBJECT', 1);
  if (!ceph.pools.some((p) => p.name === pool)) return no(`error opening pool ${pool}: (2) No such file or directory`, 1);
  const known = ceph.objects.find((o) => o.pool === pool && o.name === object);
  if (((order === 'rm' && known && !args.includes('--force-full')) || order === 'put') && poolStops(ceph, pool, now) === 'full') {
    return no(`rados: no answer. The cluster is full, and it holds every change, this one too.${order === 'rm' ? ' "--force-full" lets a removal pass.' : ''}\nOn a real cluster, you wait here until you press Ctrl+C.`, 130);
  }
  if (order === 'ls') return out(ceph.objects.filter((o) => o.pool === pool).map((o) => `${o.name}\n`).join(''));
  if (order === 'put') {
    if (known) known.size = (content ?? '').length;
    else ceph.objects.push({ pool, name: object, size: Math.max(1, (content ?? '').length) });
    return out('');
  }
  if (!known) return no(` error ${order === 'rm' ? 'removing' : 'stat-ing'} ${pool}${order === 'rm' ? '>' : '/'}${object}: (2) No such file or directory`, 1);
  if (order === 'rm') {
    ceph.objects = ceph.objects.filter((o) => o !== known);
    return out('');
  }
  return out(`${pool}/${object} mtime ${new Date(now).toISOString().replace('Z', '000+0000')}, size ${known.size}\n`);
}

export type CephProgram = 'ceph' | 'rbd' | 'rados';

/** Runs one of the three programs, and leaves the cluster as it must be afterwards. */
export function runCeph(state: CloudState, now: number, program: CephProgram, args: string[], content?: string): CephAnswer {
  let answer: CephAnswer = out('');
  changeCeph(state, now, () => {
    answer = program === 'ceph' ? cephCommand(args, state, now) : program === 'rbd' ? rbdCommand(args, state, now) : radosCommand(args, state, now, content);
  });
  return answer;
}
