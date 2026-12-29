/** What someone does to the storage beside the cloud: the commands of Ceph, the hands in its server room, the orders of the array. */
import { orderArray } from './array.ts';
import type { ArrayOrder } from './array.ts';
import { runCeph } from './ceph-commands.ts';
import type { CephProgram } from './ceph-commands.ts';
import { changeCeph, cutPower, diskOf, givePower, restartServer, serverOf } from './ceph.ts';
import type { Cloud } from './cloud.ts';
import { stableHex } from './ids.ts';

export type StorageOrder =
  | { kind: 'ceph'; program: CephProgram; args: string[]; content?: string }
  | { kind: 'ceph-power'; server: string; to: 'on' | 'off' | 'restart' }
  /** A new disk in the place of another one. */
  | { kind: 'ceph-disk'; server: string; disk: string }
  | ({ kind: 'array' } & ArrayOrder);

export function operateStorage(cloud: Cloud, asked: StorageOrder): void {
  const { state } = cloud;
  if (asked.kind === 'ceph') {
    runCeph(state, cloud.now(), asked.program, asked.args, asked.content);
  } else if (asked.kind === 'array') orderArray(state, cloud.now(), asked);
  else {
    if (asked.kind === 'ceph-disk') cloud.advance(600);
    changeCeph(state, cloud.now(), (ceph) => {
      const server = serverOf(ceph, asked.server)!;
      if (asked.kind === 'ceph-power') return (asked.to === 'on' ? givePower : asked.to === 'off' ? cutPower : restartServer)(ceph, server, cloud.now());
      const at = server.disks.findIndex((d) => d.name === asked.disk);
      const old = server.disks[at]!;
      const osd = ceph.osds.find((o) => diskOf(ceph, o) === old);
      if (osd) osd.silent_since ??= cloud.now();
      server.disks[at] = { name: old.name, size_gb: old.size_gb, serial: `HD${stableHex(`${old.serial} new`).slice(0, 6).toUpperCase()}` };
    });
  }
  cloud.settle();
}
