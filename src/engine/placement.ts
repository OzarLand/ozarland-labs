/**
 * Where a VM can go. The scheduler asks Placement, which only knows what it wrote down: the allocations.
 *
 * Nova writes them, so they follow the VMs. `state.allocations` holds those that someone changed by hand, or that a fault
 * left behind: they are kept until Nova writes new ones for the same consumer.
 */
import type { CloudState, Flavor, Host, Resources, Server } from './types.ts';

export const computes = (state: CloudState) => state.hosts.filter((h) => h.role === 'compute');

/** Nova keeps some memory for the host itself. */
export const RESERVED_RAM = 512;

/** What a VM asks for. A flavor without a disk has no `DISK_GB`. */
export function resourcesOf({ vcpus, ram, disk }: Pick<Flavor, 'vcpus' | 'ram' | 'disk'>): Resources {
  return { VCPU: vcpus, MEMORY_MB: ram, ...(disk ? { DISK_GB: disk } : {}) };
}

/** What a host offers. Nova counts more virtual processors than there are real ones. */
export const inventoryOf = (host: Host) => ({
  VCPU: { total: host.vcpus, reserved: 0, allocation_ratio: 4 },
  MEMORY_MB: { total: host.ram, reserved: RESERVED_RAM, allocation_ratio: 1 },
  DISK_GB: { total: host.disk, reserved: 0, allocation_ratio: 1 },
});
type Class = keyof ReturnType<typeof inventoryOf>;

// ---------------------------------------------------------------- what Nova wrote

/** For each consumer, a VM or a move, what it holds on each host. */
type Allocations = Map<string, Record<string, Resources>>;

function written(state: CloudState): Allocations {
  const result: Allocations = new Map();
  const hold = (consumer: string, host: string, server: Server) => {
    result.set(consumer, { ...result.get(consumer), [host]: resourcesOf(flavorOf(state, server)) });
  };
  for (const server of state.servers) {
    const { host, task } = server;
    const move = state.migrations.findLast((m) => m.server_id === server.id)?.uuid ?? server.id;
    // During a move, the VM holds the new host, and the record of the move holds the old one. Not in an evacuation.
    const leaves = task?.host && task.host !== host && (task.name === 'live-migrate' || task.name === 'migrate');
    if (host) hold(leaves ? move : server.id, host, server);
    if (task?.host && ['evacuate', 'live-migrate', 'migrate'].includes(task.name)) hold(server.id, task.host, server);
    for (const old of state.hosts) {
      const left = old.leftovers.find((l) => l.id === server.id);
      // After a cold migration, the old host keeps the room of the VM until someone confirms. After an evacuation, until
      // its own agent is back.
      if (left?.reason === 'migrated') hold(move, old.name, server);
      if (left?.reason === 'evacuated') hold(server.id, old.name, server);
    }
  }
  return result;
}

const signature = (held: Record<string, Resources> | undefined) => JSON.stringify(held ?? {});

/** What Placement has. */
export function allocations(state: CloudState): Allocations {
  const result = written(state);
  for (const { consumer, base, held } of state.allocations) {
    if (base !== signature(result.get(consumer))) continue;
    if (Object.keys(held).length) result.set(consumer, held);
    else result.delete(consumer);
  }
  return result;
}

/** Someone changes the allocations of a consumer behind the back of Nova. */
export function allocate(state: CloudState, consumer: string, held: Record<string, Resources>): void {
  const base = signature(written(state).get(consumer));
  state.allocations = state.allocations.filter((a) => a.consumer !== consumer);
  state.allocations.push({ consumer, base, held });
  state.placement_generation += 1;
}

/** Placement counts on this host what Nova wrote, no more and no less. */
export function countsRight(state: CloudState, host: Host): boolean {
  const on = (all: Allocations) => JSON.stringify([...all].flatMap(([id, held]) => (held[host.name] ? [[id, held[host.name]]] : [])).sort());
  return on(allocations(state)) === on(written(state));
}

export function usageOf(state: CloudState, host: Host, except?: string): Required<Resources> {
  const total = { VCPU: 0, MEMORY_MB: 0, DISK_GB: 0 };
  for (const [consumer, held] of allocations(state)) {
    if (consumer === except) continue;
    for (const [name, amount] of Object.entries(held[host.name] ?? {})) total[name as Class] += amount;
  }
  return total;
}

/** The first resource that the host cannot give, or nothing when it has room for all. */
export function lacks(state: CloudState, host: Host, wanted: Resources, except?: string): string | undefined {
  const used = usageOf(state, host, except);
  const offer = inventoryOf(host);
  return Object.entries(wanted).find(([name, amount]) => {
    const { total, reserved, allocation_ratio } = offer[name as Class];
    return amount > total || used[name as Class] + amount > (total - reserved) * allocation_ratio;
  })?.[0];
}

// ---------------------------------------------------------------- what the scheduler does with it

/** What the VMs of a host use, as its own `nova-compute` counts it. */
export function usedOn(state: CloudState, host: Host) {
  const kept = (s: Server) => host.leftovers.some((l) => l.id === s.id && l.reason === 'migrated');
  const guests = state.servers
    .filter((s) => s.host === host.name || s.task?.host === host.name || kept(s))
    .map((s) => flavorOf(state, s));
  const sum = (key: 'vcpus' | 'ram' | 'disk') => guests.reduce((total, f) => total + f[key], 0);
  return { vms: guests.length, vcpus: sum('vcpus'), ram: sum('ram'), disk: sum('disk') };
}

/** Placement proposes it: it has room, and it is not disabled. */
const proposed = (state: CloudState, wanted: Flavor, host: Host) => host.enabled && !lacks(state, host, resourcesOf(wanted));

/** The enabled host with the most free memory among those that are usable and have room for the flavor. */
export function chooseHost(state: CloudState, wanted: Flavor, usable: (host: Host) => boolean): Host | null {
  const free = (host: Host) => host.ram - usedOn(state, host).ram;
  const fits = computes(state).filter((host) => usable(host) && proposed(state, wanted, host));
  return fits.sort((a, b) => free(b) - free(a))[0] ?? null;
}

/** What Nova says when it finds no host. It gives a reason only when Placement had proposed one. */
export function noValidHost(state: CloudState, wanted: Flavor): string {
  const some = computes(state).some((h) => proposed(state, wanted, h));
  return `No valid host was found. ${some ? 'There are not enough hosts available.' : ''}`;
}

export function flavorOf(state: CloudState, server: Server): Flavor {
  return state.flavors.find((f) => f.id === server.flavor_id)!;
}
