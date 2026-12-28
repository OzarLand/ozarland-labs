/** The second disk of a server, where LVM can keep the volumes of Cinder: `pvcreate`, `vgcreate`, and what `vgs` says of it. */
import type { Deployment, Disk } from './types.ts';

export type LvmAction = 'lvm-pv' | 'lvm-vg';

export const diskOf = (d: Deployment, host: string, device: string): Disk | undefined =>
  d.hosts[host]!.disks?.find((disk) => `/dev/${disk.name}` === device);

export const groupOf = (d: Deployment, host: string, group: string): Disk | undefined => d.hosts[host]!.disks?.find((disk) => disk.group === group);

/** `what` is a device, and the name of a group when there is one: the shell has checked both. */
export function changeDisk(d: Deployment, host: string, action: LvmAction, what: string, now: number): void {
  const [device = '', group] = what.split(' ');
  const disk = diskOf(d, host, device)!;
  disk.pv = true;
  if (action === 'lvm-vg') Object.assign(disk, { group, grouped_at: now });
}
