/**
 * A storage array: one big box with disks and two controllers, that gives volumes through the network (iSCSI).
 *
 * Kolla-Ansible and Cinder see it as a Pure Storage FlashArray, the only array whose settings Kolla-Ansible has ready: the
 * texts of the driver are those of Cinder 28.3.0. The box itself is invented, with its size, its times and its program `array`.
 */
import { stableHex } from './ids.ts';
import type { CloudState } from './types.ts';

const GIB = 1024 ** 3;
/** How long a controller takes to come back. Invented. */
export const CONTROLLER_BOOT = 300_000;
/** `node.session.timeo.replacement_timeout`: without another path, a server waits this long, then its disk gives errors. */
export const PATH_TIMEOUT = 120_000;

export interface Controller {
  name: string;
  /** Of its port for the servers. */
  address: string;
  /** It carries the volumes from then on. */
  ready_at: number;
}

export interface ArrayVolume {
  name: string;
  size: number;
  /** The servers that may open it. */
  hosts: string[];
  /** Deleted: the array keeps it for a day, in case someone regrets it. */
  destroyed_at?: number;
}

export interface StorageArray {
  name: string;
  /** Of its management: where Cinder asks. */
  address: string;
  model: string;
  size: number;
  controllers: Controller[];
  users: { name: string; token: string; since: number }[];
  hosts: { name: string; iqn: string }[];
  volumes: ArrayVolume[];
  /** The tag of the image `cinder-volume` that holds the Python library of the array. */
  image_tag: string;
  /** Its new software, which a restart of each controller installs. */
  update?: { version: string; done: string[] };
  version: string;
}

export interface ArrayDescription {
  size_gb?: number;
  /** Someone made an account for Cinder already, with this token. */
  token?: string;
  /** A new version waits. */
  update?: string;
}

export const arrayToken = (seed: string) => stableHex(`token ${seed}`).slice(0, 32).replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5');

export function buildArray(d: ArrayDescription, now: number): StorageArray {
  return {
    name: 'array-1',
    address: '192.0.2.40',
    model: 'Harbour A20',
    size: (d.size_gb ?? 10_240) * GIB,
    controllers: ['CT0', 'CT1'].map((name, i) => ({ name, address: `192.0.2.${41 + i}`, ready_at: now - 200 * 86_400_000 })),
    users: d.token ? [{ name: 'cinder', token: d.token, since: now - 60 * 86_400_000 }] : [],
    hosts: [],
    volumes: [],
    image_tag: '2026.1-ubuntu-noble-array',
    version: '6.6.10',
    ...(d.update ? { update: { version: d.update, done: [] } } : {}),
  };
}

export const controllerUp = (c: Controller, now: number) => c.ready_at <= now;
export const arrayVolumeName = (id: string) => `volume-${id}-cinder`;
export const arrayHostName = (host: string) => `${host}-${stableHex(`host ${host}`).slice(0, 32)}-cinder`;
export const iqnOf = (host: string) => `iqn.2004-10.com.ubuntu:01:${stableHex(`initiator ${host}`).slice(0, 12)}`;
export const usedInArray = (a: StorageArray) => a.volumes.reduce((sum, v) => sum + v.size, 0);

/** The orders of the program `array` that change something. */
export type ArrayOrder = { order: 'token'; user: string } | { order: 'revoke'; user: string } | { order: 'restart'; controller: string } | { order: 'eradicate' };

export function orderArray(state: CloudState, now: number, asked: ArrayOrder): void {
  const a = state.array!;
  if (asked.order === 'token') {
    a.users = a.users.filter((u) => u.name !== asked.user);
    a.users.push({ name: asked.user, token: arrayToken(`${asked.user} ${Math.floor(now / 60_000)}`), since: now });
  } else if (asked.order === 'revoke') a.users = a.users.filter((u) => u.name !== asked.user);
  else if (asked.order === 'eradicate') a.volumes = a.volumes.filter((v) => v.destroyed_at === undefined);
  else {
    const c = a.controllers.find((x) => x.name === asked.controller)!;
    c.ready_at = now + CONTROLLER_BOOT;
    if (a.update && !a.update.done.includes(c.name)) a.update.done.push(c.name);
    if (a.update?.done.length === a.controllers.length) {
      a.version = a.update.version;
      delete a.update;
    }
  }
}

/** Since when nobody carries these paths. `null`: at least one works. */
export function pathsLostSince(a: StorageArray, paths: string[], now: number): number | null {
  const mine = a.controllers.filter((c) => paths.includes(c.name));
  return mine.some((c) => controllerUp(c, now)) ? null : Math.max(...mine.map((c) => c.ready_at - CONTROLLER_BOOT));
}
