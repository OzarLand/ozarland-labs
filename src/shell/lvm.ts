/** LVM on a server that has a second disk, and `lsblk`. The outputs are rebuilt by hand. */
import { defineCommand } from 'just-bash';
import { VOLUME_GROUP } from '../engine/hosts.ts';
import { diskOf } from '../engine/lvm.ts';
import type { Disk } from '../engine/types.ts';
import type { Machine } from './host-tools.ts';
import { fail, out } from './network-tools.ts';
import type { ToolResult } from './network-tools.ts';

const absent = (what: string) => fail(`${what}: not simulated in this lab.`, 1);
const disksOf = ({ state, host }: Machine): Disk[] => state.deployment?.hosts[host.name]?.disks ?? [];

export function lsblk(args: string[], m: Machine): ToolResult {
  if (args.length) return absent(`lsblk ${args.join(' ')}`);
  const size = (gb: number) => `${gb}G`.padStart(5);
  const { disk } = m.host;
  const others = disksOf(m).map((d, i) => `${d.name.padEnd(7)}  8:${String(16 * (i + 1)).padEnd(3)}  0 ${size(d.size_gb)}  0 disk \n`);
  const hidden = disksOf(m).filter((d) => usage(m, d).count).map((d) => `lsblk: what LVM has made on ${d.name} is not simulated here. "vgs" counts it.\n`);
  const text = `NAME   MAJ:MIN RM  SIZE RO TYPE MOUNTPOINTS
sda      8:0    0 ${size(disk)}  0 disk 
├─sda1   8:1    0 ${size(disk - 1)}  0 part /
└─sda2   8:2    0    1G  0 part /boot/efi
${others.join('')}`;
  return { ...out(text), stderr: hidden.join('') };
}

/** Why a device cannot be used. Nothing when it can. */
function refusal(m: Machine, device: string): string | undefined {
  if (/^\/dev\/sda\d?$/.test(device)) return `  Cannot use ${device}: device is partitioned`;
  return diskOf(m.state.deployment!, m.host.name, device) ? undefined : `  No device found for ${device}.`;
}

const made = (device: string) => `  Physical volume "${device}" successfully created.\n`;

async function pvcreate(args: string[], m: Machine): Promise<ToolResult> {
  const [device = '', ...more] = args;
  if (!args.length) return fail('  No command with matching syntax recognised.  Run \'pvcreate --help\' for more information.', 3);
  if (more.length || device.startsWith('-')) return absent(`pvcreate ${args.join(' ')}`);
  const why = refusal(m, device);
  if (why) return fail(why, 5);
  const { group } = diskOf(m.state.deployment!, m.host.name, device)!;
  if (group) return fail(`  Can't initialize physical volume "${device}" of volume group "${group}" without -ff\n  ${device}: physical volume not initialized.`, 5);
  await m.act('lvm-pv', device);
  return out(made(device));
}

async function vgcreate(args: string[], m: Machine): Promise<ToolResult> {
  const [group = '', device = '', ...more] = args;
  if (args.length < 2) return fail('  No command with matching syntax recognised.  Run \'vgcreate --help\' for more information.', 3);
  if (more.length || args.some((a) => a.startsWith('-'))) return absent(`vgcreate ${args.join(' ')}`);
  if (group.startsWith('/dev/')) return absent(`vgcreate ${args.join(' ')} (the name of the group comes first, then the disk)`);
  if (disksOf(m).some((d) => d.group === group)) return fail(`  A volume group called ${group} already exists.`, 5);
  const why = refusal(m, device);
  if (why) return fail(why, 5);
  const disk = diskOf(m.state.deployment!, m.host.name, device)!;
  if (disk.group) return fail(`  Physical volume '${device}' is already in volume group '${disk.group}'\n  Unable to add physical volume '${device}' to volume group '${group}'`, 5);
  const first = disk.pv ? '' : made(device);
  await m.act('lvm-vg', `${device} ${group}`);
  return out(`${first}  Volume group "${group}" successfully created\n`);
}

const table = (rows: string[][]) => {
  const widths = rows[0]!.map((_, i) => Math.max(...rows.map((r) => r[i]!.length)));
  return rows.map((r) => `  ${r.map((v, i) => (/^#|^\d+$/.test(v) ? v.padStart(widths[i]!) : v.padEnd(widths[i]!))).join(' ')}\n`).join('');
};

/** A little of the disk is for LVM itself. */
const whole = (gb: number) => `<${gb.toFixed(2)}g`;

/** Cinder makes a pool of 95 % of an empty group when it starts there, and puts the volumes inside (`lvm_type = auto`). */
function usage(m: Machine, disk: Disk): { count: number; free: string } {
  const container = m.state.deployment!.hosts[m.host.name]!.containers.cinder_volume;
  if (disk.group !== VOLUME_GROUP || !container) return { count: 0, free: whole(disk.size_gb) };
  return { count: 1 + m.state.volumes.filter((v) => v.status !== 'error' && v.status !== 'creating').length, free: whole(disk.size_gb * 0.05) };
}

function vgs(args: string[], m: Machine): ToolResult {
  if (args.length > 1 || args[0]?.startsWith('-')) return absent(`vgs ${args.join(' ')}`);
  const found = disksOf(m).filter((d) => d.group && (!args[0] || d.group === args[0]));
  if (args[0] && !found.length) return fail(`  Volume group "${args[0]}" not found\n  Cannot process volume group ${args[0]}`, 5);
  if (!found.length) return out('');
  const row = (d: Disk) => [d.group!, '1', String(usage(m, d).count), '0', 'wz--n-', whole(d.size_gb), usage(m, d).free];
  return out(table([['VG', '#PV', '#LV', '#SN', 'Attr', 'VSize', 'VFree'], ...found.map(row)]));
}

function pvs(args: string[], m: Machine): ToolResult {
  if (args.length) return absent(`pvs ${args.join(' ')}`);
  const found = disksOf(m).filter((d) => d.pv);
  if (!found.length) return out('');
  const row = (d: Disk) => [`/dev/${d.name}`, d.group ?? '', 'lvm2', d.group ? 'a--' : '---', d.group ? whole(d.size_gb) : `${d.size_gb.toFixed(2)}g`, d.group ? usage(m, d).free : `${d.size_gb.toFixed(2)}g`];
  return out(table([['PV', 'VG', 'Fmt', 'Attr', 'PSize', 'PFree'], ...found.map(row)]));
}

const TOOLS = { pvcreate, vgcreate, vgs, pvs };

export const lvmCommands = (machine: () => Machine) => [
  defineCommand('lsblk', async (args) => lsblk(args, machine())),
  ...Object.entries(TOOLS).map(([name, run]) => defineCommand(name, async (args) => run(args, machine()))),
  ...['lvs', 'lvcreate', 'pvremove', 'vgremove', 'pvdisplay', 'vgdisplay', 'fdisk', 'mkfs.ext4', 'mount'].map((name) => defineCommand(name, async () => absent(name))),
];
