/** Where a VM can go: what the scheduler and Placement decide, in short. */
import type { CloudState, Flavor, Host, Server } from './types.ts';

export const computes = (state: CloudState) => state.hosts.filter((h) => h.role === 'compute');

/** Nova counts more virtual processors than there are real ones, and keeps some memory for the host itself. */
const CPU_RATIO = 4;
export const RESERVED_RAM = 512;

export function usedOn(state: CloudState, host: Host) {
  /** After a cold migration, the old host keeps the room of the VM until someone confirms. */
  const kept = (s: Server) => host.leftovers.some((l) => l.id === s.id && l.reason === 'migrated');
  const guests = state.servers
    .filter((s) => s.host === host.name || s.task?.host === host.name || kept(s))
    .map((s) => flavorOf(state, s));
  const sum = (key: 'vcpus' | 'ram' | 'disk') => guests.reduce((total, f) => total + f[key], 0);
  return { vms: guests.length, vcpus: sum('vcpus'), ram: sum('ram'), disk: sum('disk') };
}

/** The free memory of a host for the scheduler, or nothing when the flavor does not fit or the host is disabled. */
function roomFor(state: CloudState, wanted: Flavor, host: Host): number | null {
  const used = usedOn(state, host);
  const free = host.ram - RESERVED_RAM - used.ram;
  const fits =
    host.enabled &&
    wanted.vcpus <= host.vcpus &&
    used.vcpus + wanted.vcpus <= host.vcpus * CPU_RATIO &&
    wanted.ram <= free &&
    used.disk + wanted.disk <= host.disk;
  return fits ? free : null;
}

/** The enabled host with the most free memory among those that are usable and have room for the flavor. */
export function chooseHost(state: CloudState, wanted: Flavor, usable: (host: Host) => boolean): Host | null {
  const fits = computes(state).flatMap((host) => {
    const free = usable(host) ? roomFor(state, wanted, host) : null;
    return free === null ? [] : [{ host, free }];
  });
  return fits.sort((a, b) => b.free - a.free)[0]?.host ?? null;
}

/** What Nova says when it finds no host. It gives a reason only when Placement had proposed one. */
export function noValidHost(state: CloudState, wanted: Flavor): string {
  const proposed = computes(state).some((h) => roomFor(state, wanted, h) !== null);
  return `No valid host was found. ${proposed ? 'There are not enough hosts available.' : ''}`;
}

export function flavorOf(state: CloudState, server: Server): Flavor {
  return state.flavors.find((f) => f.id === server.flavor_id)!;
}
