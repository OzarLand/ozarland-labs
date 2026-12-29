/** What tells about the machines themselves: `dmidecode`, the log of the BMC, and two programs that only exist in these labs. */
import { hostAddress } from '../engine/hosts.ts';
import { day, objection, pastEvents } from '../engine/hardware.ts';
import type { HandsAction } from '../engine/hardware.ts';
import type { CloudState } from '../engine/types.ts';
import type { Machine } from './host-tools.ts';
import { changeDisk } from './storage-shell.ts';
import type { Storage } from './storage-shell.ts';
import { fail, out } from './network-tools.ts';
import type { ToolResult } from './network-tools.ts';

const absent = (what: string) => fail(`${what}: not simulated in this lab.`, 1);

/** `dmidecode` reads what the maker wrote in the machine. */
export function dmidecode(args: string[], { host }: Machine): ToolResult {
  const { hardware: h } = host;
  if (!h) return absent('dmidecode');
  const line = args.join(' ');
  const [, keyword] = /^(?:-s|--string)[ =](\S+)$/.exec(line) ?? [];
  if (keyword === 'system-serial-number') return out(`${h.serial}\n`);
  if (keyword === 'system-product-name') return out(`${h.model}\n`);
  if (/^(-t|--type)[ =](memory|17)$/.test(line)) {
    const one = (m: (typeof h.memory)[number], i: number) => `Handle 0x${(0x1100 + i).toString(16)}, DMI type 17, 92 bytes\nMemory Device\n\tSize: ${m.size_gb} GB\n\tLocator: ${m.slot}\n\tType: DDR5\n`;
    return out(`# dmidecode 3.5\nGetting SMBIOS data from sysfs.\nSMBIOS 3.3.0 present.\n\n${h.memory.map(one).join('\n')}\n`);
  }
  return fail(`dmidecode ${line}`.trimEnd() + ': not simulated. Try "dmidecode -s system-serial-number", "dmidecode -s system-product-name" or "dmidecode -t memory".', 1);
}

/** The log of the BMC and the label of the machine. They answer even when the server is dead. */
export async function askBmc(words: string[], m: Machine): Promise<ToolResult> {
  const { hardware: h } = m.host;
  const [subject, order = ''] = words;
  if (!h) return absent(`ipmitool ${words.join(' ')}`);
  if (subject === 'fru') {
    const rows = [['Product Name', h.model], ['Product Serial', h.serial]];
    return out(`FRU Device Description : Builtin FRU Device (ID 0)\n${rows.map(([k, v]) => ` ${k!.padEnd(22)}: ${v}\n`).join('')}`);
  }
  if (order === 'clear') {
    await m.act('events-clear');
    return out('Clearing SEL.  Please allow a few seconds to erase.\n');
  }
  if (!/^e?list$/.test(order)) return absent(`ipmitool ${words.join(' ')}`);
  const lines = h.events.filter((e) => e.at <= m.now).map(({ at, sensor, text }, i) => {
    const [date, time] = new Date(at).toISOString().split('T') as [string, string];
    const [year, month, number] = date.split('-');
    return `${(i + 1).toString(16).padStart(4)} | ${month}/${number}/${year} | ${time.slice(0, 8)} UTC | ${sensor} | ${text} | Asserted\n`;
  });
  return lines.length ? out(lines.join('')) : out('SEL has no entries\n');
}

const HANDS = `remote-hands calls the person in the server room. This program only exists in these labs:
in real life, it is a ticket, a phone call, or you with a screwdriver.

  remote-hands memory SERVER SLOT   put a new memory module in this slot
  remote-hands reinstall SERVER     put a new system disk, and install Ubuntu 24.04 with the same name and address
  remote-hands replace SERVER       put the server of the shelf in its place, with Ubuntu 24.04, the same name and address
  remote-hands retire SERVER        erase the disks and take the server out of the rack
  remote-hands disk SERVER DISK     change a dead disk of a server of Ceph, such as: disk ceph-2 sdc
  remote-hands shelf                say what waits on the shelf

Nobody opens a server that is on.
`;

export async function remoteHands(args: string[], state: () => CloudState, machine: (name: string) => Machine | undefined, storage: Storage): Promise<ToolResult> {
  const [order = '', name = '', slot, ...more] = args;
  if (!order || /^(-h|--help|help)$/.test(order)) return out(HANDS);
  if (order === 'shelf') {
    const { spares = [] } = state();
    return out(spares.length ? spares.map((s) => `${s.model}, serial ${s.serial}, ${s.vcpus} processors, ${s.ram_mb / 1024} GB\n`).join('') : 'The shelf is empty.\n');
  }
  if (order === 'disk' && slot && !more.length) return changeDisk(storage, name, slot);
  if (!/^(memory|reinstall|replace|retire)$/.test(order) || more.length || (order === 'memory') !== Boolean(slot)) return fail(HANDS.trimEnd(), 2);
  const m = machine(name);
  if (!m) return fail(`There is no server "${name}" in the rack.`, 1);
  if (!(m.host.role === 'compute' || m.state.cluster) || !m.host.hardware || !m.state.deployment) return absent(`remote-hands on ${name}`);
  const action = `hands-${order}` as HandsAction;
  const no = objection(m.state, m.host, action, slot, m.now);
  if (no) return fail(no, 1);
  const before = m.host.hardware;
  const worn = before.memory.find((module) => module.slot === slot)?.failing_since !== undefined;
  await m.act(action, slot);
  const after = machine(name)?.host.hardware;
  switch (order) {
    case 'memory':
      return out(`Done. ${name} has a new module in ${slot}. ${worn ? 'The old one goes back to the maker.' : 'The old one looked fine to me, but you asked.'}\nThe server is closed, and still off. Turn it on when you are ready.\n`);
    case 'reinstall':
      return out(`Done. ${name} has a new disk and a new Ubuntu 24.04. It is on.\nSame name, same address (${hostAddress(m.state, m.host)}). Nothing else is on it: no Docker, no OpenStack.\n`);
    case 'replace':
      return out(`Done. The old server is out, with its serial number ${before.serial}.\nThe new one is in its place: ${after!.model}, serial number ${after!.serial}. It is on.\nSame name, same address (${hostAddress(m.state, m.host)}), an Ubuntu 24.04, and nothing else.\n`);
  }
  return out(`Done. The disks of ${name} are erased, and the server is out of the rack.\nWrite it in your register: ${before.model}, serial number ${before.serial}, left on ${day(m.now)}.\n`);
}

const wrapped = (text: string) => text.trim().split('\n').map((line) => `  ${line}\n`).join('');

export async function calendar(args: string[], state: () => CloudState, now: () => number, next: () => Promise<void>): Promise<ToolResult> {
  const { timeline } = state();
  if (!timeline) return fail('calendar: this lab takes one day.', 1);
  const [order, ...more] = args;
  if (more.length || (order && order !== 'next')) return fail('Usage: calendar          the events so far\n       calendar next     go to the day of the next event', 2);
  if (order === 'next') {
    if (timeline.done === timeline.events.length) return out('The calendar is empty. No other event is planned.\n');
    await next();
  }
  const past = pastEvents(state());
  const shown = order ? past.slice(-1) : past;
  const left = state().timeline!.events.length - past.length;
  const text = shown.map((e) => `${day(e.at!)}  ${e.title}\n${wrapped(e.text)}\n`).join('');
  const rest = left ? `${left} more ${left > 1 ? 'events' : 'event'} to come. When the work of today is over: calendar next` : 'This is the last event.';
  return out(`${order ? '' : `Today is ${day(now())}.\n\n`}${text}${rest}\n`);
}
