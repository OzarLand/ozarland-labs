/**
 * Moving a VM to another host: live migration, cold migration, evacuation, and their records.
 *
 * The rules are those of Nova 33.0.2 with libvirt and shared storage. A cold migration and an evacuation are scheduled
 * after the answer of the API: when no host is suitable, the command says nothing and the record of the move is in
 * `error`. A live migration too since the version 2.34 of the API, but the client asks for it with the version 2.30, and
 * so gets the reason.
 */
import { writeChoice } from './scheduler.ts';
import type { Cloud } from './cloud.ts';
import { bad, conflict, micro, missing, policy, startTask, taskState, unknown } from './compute.ts';
import type { Context } from './compute.ts';
import { askAddress } from './dhcp.ts';
import { bindsPorts, hostAddress, leaveBehind, runsOn, serviceUp } from './hosts.ts';
import { ApiError, json } from './http.ts';
import type { ApiRequest, ApiResponse } from './http.ts';
import { newId } from './ids.ts';
import { page } from './lists.ts';
import { chooseHost, computes, flavorOf, noValidHost } from './placement.ts';
import type { Host, Migration, Server, Task, VmState } from './types.ts';
import { hasStorage, reopen } from './backends.ts';
import { computeDisks, computeRefusal, imageReadable } from './ceph.ts';
import { INSIST, moveVolumes } from './volumes.ts';

export type Move = 'evacuate' | 'live-migrate' | 'migrate' | 'confirm' | 'revert';

/** `duration` is invented. Without a `status`, the VM shows the one of its state. */
export const MOVES: Record<Move, { action: string; status?: string; task_state: string; duration: number }> = {
  evacuate: { action: 'evacuate', status: 'REBUILD', task_state: 'rebuilding', duration: 10_000 },
  'live-migrate': { action: 'live-migration', status: 'MIGRATING', task_state: 'migrating', duration: 12_000 },
  migrate: { action: 'migrate', status: 'RESIZE', task_state: 'resize_migrating', duration: 10_000 },
  confirm: { action: 'confirmResize', task_state: '', duration: 3_000 },
  revert: { action: 'revertResize', status: 'REVERT_RESIZE', task_state: 'resize_reverting', duration: 8_000 },
};
const SCHEDULE = 1_000;
/** A disk that is a file of its host is copied whole through the network. */
const COPY_DISK = 40_000;

const RUNNING = { evacuate: 'pre-migrating', 'live-migrate': 'running', migrate: 'migrating' };
const TYPES = { evacuate: 'evacuation', 'live-migrate': 'live-migration', migrate: 'migration' } as const;

const hostNamed = (cloud: Cloud, name: string | null) => computes(cloud.state).find((h) => h.name === name);

// ---------------------------------------------------------------- the steps of a move

/** One step of a move is due. `finish` ends the task and gives the VM its new state. */
export function applyMove(
  cloud: Cloud,
  server: Server,
  task: Task & { name: Move },
  at: number,
  finish: (state: VmState) => void,
): void {
  const { state } = cloud;
  const record = state.migrations.find((m) => m.id === task.migration_id)!;
  const note = (status: string, dest = record.dest) => Object.assign(record, { status, dest, updated_at: at });
  const ports = (status: 'ACTIVE' | 'DOWN') => {
    for (const port of state.ports) if (port.device_id === server.id) port.status = status;
  };
  const source = hostNamed(cloud, server.host)!;
  /** The move does not happen. Only an evacuation puts the VM in error. */
  const giveUp = (message: string, status = 'error') => {
    note(status);
    record.reason = message;
    server.actions.at(-1)!.message = 'Error';
    if (task.name !== 'evacuate') return finish(server.vm_state);
    server.fault = { code: 500, message, created: new Date(at).toISOString().replace(/\.\d+Z$/, 'Z') };
    finish('error');
  };

  if (task.step === 'schedule') {
    const name = task.name as keyof typeof RUNNING;
    // Nova looks at the source first, then at the storage of the host it chose.
    if (name === 'live-migrate' && !serviceUp(source, at)) return giveUp(`Compute service of ${source.name} is unavailable at this time.`);
    // A host that cannot plug the VM is left out, as for a new one.
    const usable = (h: Host) => serviceUp(h, at) && bindsPorts(h, at) && h !== source && (!task.host || h.name === task.host);
    writeChoice(state, server, usable, at);
    const host = chooseHost(state, flavorOf(state, server), usable);
    if (!host) return giveUp(noValidHost(state, flavorOf(state, server)));
    const local = hasStorage(state) && server.disk === 'local';
    if (task.block === false && local) return giveUp(`${source.name} is not on shared storage: Shared storage live-migration requires either shared storage or boot-from-volume with no local disks.`);
    if (task.block && !local) return giveUp(`${source.name} is not on local storage: Block migration can not be used with shared storage.`);
    note(RUNNING[name], host.name);
    const next_at = task.started_at + MOVES[name].duration + (local && name !== 'evacuate' ? COPY_DISK : 0);
    server.task = { ...task, step: 'finish', host: host.name, next_at };
    if (name === 'evacuate' && server.mappings.length) server.task.deadline = next_at + INSIST;
    return;
  }

  const forget = (host: string) => {
    const kept = hostNamed(cloud, host)!;
    kept.leftovers = kept.leftovers.filter((l) => l.id !== server.id || l.reason !== 'migrated');
  };
  switch (task.name) {
    case 'evacuate': {
      const failed = server.vm_state === 'error';
      if (hasStorage(state)) {
        const image = state.images.find((i) => i.id === server.image_id);
        const why = server.disk === 'ceph' ? computeRefusal(state, task.host!, at) : image && !imageReadable(state, image, task.host!, at) ? 'The image cannot be read.' : undefined;
        if (why) return giveUp(why, 'failed');
        // Its host had the only copy: Nova makes a new disk from the image.
        if (server.disk === 'local') server.disk_lost = true;
      }
      // Nova shows the name of an error that is not its own.
      if (!moveVolumes(state, server, hostNamed(cloud, task.host!)!, at)) return giveUp('ClientException', 'failed');
      leaveBehind(state, source, server, 'evacuated');
      server.interrupted = true;
      server.host = task.host!;
      server.launched_at = at;
      note('done');
      server.fault = null;
      // Since the version 2.95 of the API, an evacuated VM waits, stopped, for someone to start it.
      // Not a VM in error: Nova forgets what was asked for, and it runs (`_do_rebuild_instance`).
      ports(failed ? 'ACTIVE' : 'DOWN');
      if (failed) askAddress(state, server, at);
      return finish(failed ? 'active' : 'stopped');
    }
    case 'live-migrate':
      // The host lost its power on the way: there is nothing left to copy.
      if (!runsOn(state, source, server.id)) return giveUp('The host of the VM went away.');
      server.host = task.host!;
      reopen(state, server, server.host, at);
      note('completed');
      return finish('active');
    case 'migrate': {
      const from = server.vm_state as 'active' | 'stopped';
      if (from === 'active') server.interrupted = true;
      source.leftovers.push({ id: server.id, name: server.name, reason: 'migrated', running: false });
      source.cut_off_vms = source.cut_off_vms.filter((id) => id !== server.id);
      server.resized_from = from;
      if (from === 'active') askAddress(state, server, at);
      server.host = task.host!;
      reopen(state, server, server.host, at);
      server.launched_at = at;
      note('finished');
      return finish('resized');
    }
    case 'confirm':
    case 'revert': {
      const before = server.resized_from!;
      forget(record.source);
      if (task.name === 'revert') {
        server.host = record.source;
        reopen(state, server, server.host, at);
        if (before === 'active') askAddress(state, server, at);
      }
      server.resized_from = null;
      note(task.name === 'confirm' ? 'confirmed' : 'reverted');
      ports(before === 'active' ? 'ACTIVE' : 'DOWN');
      return finish(before);
    }
  }
}

// ---------------------------------------------------------------- what the API accepts

function refuseUnless(server: Server, label: string, allowed: VmState[]): void {
  const refuse = (attr: string, value: string | null) =>
    conflict(`Cannot '${label}' instance ${server.id} while it is in ${attr} ${value}`);
  if (!allowed.includes(server.vm_state)) throw refuse('vm_state', server.vm_state);
  if (server.task) throw refuse('task_state', taskState(server));
}

/** Where the disks of the VMs are must be the same at both ends. */
function sameDisks({ state, cloud }: Context, server: Server, host: string | undefined): void {
  if (!hasStorage(state)) return;
  const other = computes(state).find((h) => (host ? h.name === host : h.name !== server.host && h.enabled && serviceUp(h, cloud.now())) && computeDisks(state, h.name) !== server.disk);
  if (!other) return;
  const [mine, there] = server.disk === 'ceph' ? ['is in Ceph', 'puts its disks in files of its own'] : [`is a file of ${server.host}`, 'looks for its disks in Ceph'];
  throw unknown(`The disk of ${server.name} ${mine}, and ${other.name} ${there}. What this move does to the disk is not simulated.${host ? '' : ' Name a server that keeps its disks in the same way.'}`);
}

function begin({ cloud, state, caller }: Context, server: Server, name: keyof typeof TYPES, more: Partial<Task>): void {
  const now = cloud.now();
  const record: Migration = {
    id: state.migrations.length + 1,
    uuid: newId(),
    server_id: server.id,
    type: TYPES[name],
    status: name === 'migrate' ? 'pre-migrating' : 'accepted',
    source: server.host!,
    dest: null,
    flavor_id: server.flavor_id,
    user_id: caller.user.id,
    project_id: caller.project.id,
    created_at: now,
    updated_at: now,
  };
  state.migrations.push(record);
  startTask(cloud, server, name, SCHEDULE, MOVES[name].action);
  server.task = { ...server.task!, step: 'schedule', migration_id: record.id, ...more };
}

/** Moves a VM that runs, and that goes on running. */
export function liveMigrate(c: Context, server: Server, asked: any, version: number): ApiResponse {
  if (!c.caller.admin) throw policy('os_compute_api:os-migrate-server:migrate_live');
  if (version < 30 || asked.force) {
    throw unknown('This simulated cloud migrates live from the version 2.30 of the API, and lets the scheduler check the host.');
  }
  const { host, block_migration } = asked;
  refuseUnless(server, 'os-migrateLive', ['active']);
  if (host && !hostNamed(c.cloud, host)) throw bad(`Compute host ${host} could not be found.`);
  // The disks are in shared storage: `auto` copies none, and a block migration is refused by the host.
  sameDisks(c, server, host);
  const asks = /^(true|1)$/i.test(String(block_migration)) ? true : /^(false|0)$/i.test(String(block_migration)) ? false : undefined;
  begin(c, server, 'live-migrate', { ...(host ? { host } : {}), ...(asks === undefined ? {} : { block: asks }) });
  if (version < 34) {
    // This version answers once the host is chosen.
    c.cloud.advance(SCHEDULE / 1000);
    const { status, reason } = c.state.migrations.at(-1)!;
    if (status === 'error') throw bad(reason!);
  }
  return json(202, null);
}

/** Moves a VM that is off, or that Nova turns off. It then waits for a confirmation. */
export function coldMigrate(c: Context, server: Server, asked: any, version: number): ApiResponse {
  if (!c.caller.admin) throw policy('os_compute_api:os-migrate-server:migrate');
  const host = version >= 56 ? asked.host : undefined;
  refuseUnless(server, 'migrate', ['active', 'stopped']);
  if (!serviceUp(hostNamed(c.cloud, server.host)!, c.cloud.now())) throw conflict('Service is unavailable at this time.');
  if (host && host === server.host) throw bad('Cannot migrate to the host where the server exists.');
  if (host && !hostNamed(c.cloud, host)) throw bad(`Compute host ${host} could not be found.`);
  sameDisks(c, server, host);
  begin(c, server, 'migrate', host ? { host } : {});
  return json(202, null);
}

/** The end of a cold migration: the VM stays where it is, or goes back. */
export function closeMove({ cloud, state }: Context, server: Server, label: 'confirmResize' | 'revertResize'): ApiResponse {
  // Nova only knows that a confirmation is in progress by the record of the move.
  if (server.task?.name === 'confirm') throw bad('Instance has not been resized.');
  refuseUnless(server, label, ['resized']);
  const record = state.migrations.findLast((m) => m.server_id === server.id && m.status === 'finished');
  if (!record) throw bad('Instance has not been resized.');
  const confirms = label === 'confirmResize';
  if (confirms && !serviceUp(hostNamed(cloud, record.source)!, cloud.now())) {
    throw conflict('Service is unavailable at this time.');
  }
  Object.assign(record, { status: confirms ? 'confirming' : 'reverting', updated_at: cloud.now() });
  const name = confirms ? 'confirm' : 'revert';
  startTask(cloud, server, name, MOVES[name].duration, label);
  // The old host does the work: it cleans up, or takes the VM back.
  server.task = { ...server.task!, host: record.source, migration_id: record.id };
  return json(confirms ? 204 : 202, null);
}

/** Builds a VM again on another host, because its own is lost. Nova only checks that the service is down. */
export function evacuate(c: Context, server: Server, asked: any, version: number): ApiResponse {
  const { cloud, state, caller } = c;
  if (!caller.admin) throw policy('os_compute_api:os-evacuate');
  if (version < 95) throw unknown('This simulated cloud evacuates a VM from the version 2.95 of the API, the default of this client.');
  const { host } = asked;
  if (host && !hostNamed(cloud, host)) throw missing(`Compute host ${host} not found.`);
  if (host && host === server.host) throw bad("The target host can't be the same one.");
  refuseUnless(server, 'evacuate', ['active', 'stopped', 'error']);
  const source = state.hosts.find((h) => h.name === server.host);
  if (!source) throw unknown('This simulated cloud only evacuates a VM that has a host.');
  if (serviceUp(source, cloud.now())) throw bad(`Compute service of ${source.name} is still in use.`);
  if (server.mappings.some((m) => state.volumes.find((v) => v.id === m.volume_id)?.status !== 'in-use')) {
    throw unknown('This simulated cloud only evacuates a VM whose volumes are in-use.');
  }
  sameDisks(c, server, host);
  begin(c, server, 'evacuate', host ? { host } : {});
  return json(200, null);
}

// ---------------------------------------------------------------- the records

const FILTERS = new Set(['host', 'status', 'instance_uuid', 'migration_type', 'source_compute', 'user_id', 'project_id']);

export function listMigrations({ cloud, state, caller }: Context, req: ApiRequest, version: number): ApiResponse {
  if (!caller.admin) throw policy('os_compute_api:os-migrations:index');
  for (const name of req.query.keys()) {
    if (!FILTERS.has(name) && !['limit', 'marker'].includes(name)) {
      throw new ApiError(501, 'notImplemented', `This simulated cloud does not filter migrations by "${name}" yet.`);
    }
  }
  const wanted = (name: string, ...values: (string | null)[]) => {
    const value = req.query.get(name);
    return value === null || values.includes(value);
  };
  const found = state.migrations
    .filter(
      (m) =>
        wanted('host', m.source, m.dest) &&
        wanted('source_compute', m.source) &&
        wanted('status', m.status) &&
        wanted('instance_uuid', m.server_id) &&
        wanted('migration_type', m.type) &&
        wanted('user_id', m.user_id) &&
        wanted('project_id', m.project_id),
    )
    .reverse();
  const shown = version >= 59 ? page(found, req.query, 'uuid') : found.reverse();
  const flavor = (id: string) => state.flavors.findIndex((f) => f.id === id) + 1;
  return json(200, {
    migrations: shown.map((m) => ({
      id: m.id,
      ...(version >= 59 ? { uuid: m.uuid } : {}),
      source_compute: m.source,
      source_node: m.source,
      dest_compute: m.dest,
      dest_node: m.dest,
      dest_host: m.dest && m.type !== 'live-migration' ? hostAddress(state, hostNamed(cloud, m.dest)!) : null,
      old_instance_type_id: flavor(m.flavor_id),
      new_instance_type_id: flavor(m.flavor_id),
      instance_uuid: m.server_id,
      status: m.status,
      ...(version >= 23 ? { migration_type: m.type } : {}),
      ...(version >= 80 ? { user_id: m.user_id, project_id: m.project_id } : {}),
      created_at: micro(m.created_at),
      updated_at: micro(m.updated_at),
    })),
  });
}
