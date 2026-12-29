/** What `nova-scheduler` writes when it chooses a host and `debug` is on: the texts of Nova 33.0.2. */
import { runningNova, setting } from './deployed.ts';
import { controls } from './cluster.ts';
import { agentOf, agentReady, writeLog } from './hosts.ts';
import { stableId } from './ids.ts';
import { computes, flavorOf, proposed } from './placement.ts';
import type { CloudState, Host, Server } from './types.ts';

/** Those of Nova when nobody chooses others. In the simulation, only the first one refuses hosts. */
const FILTERS = ['ComputeFilter', 'ComputeCapabilitiesFilter', 'ImagePropertiesFilter', 'ServerGroupAntiAffinityFilter', 'ServerGroupAffinityFilter'];
const CODE = '/var/lib/kolla/venv/lib/python3.12/site-packages/nova';

export function writeChoice(state: CloudState, server: Server, usable: (host: Host) => boolean, at: number): void {
  const control = controls(state).find((h) => agentReady(h, at)) ?? controls(state)[0];
  if (!control || !state.deployment) return;
  const running = (name: string, section = 'DEFAULT') => setting(runningNova(state.deployment!, control.name, agentOf(control).container), section, name);
  if (!/^(true|1|yes|on)$/i.test(running('debug') ?? '')) return;
  const context = `None req-${stableId(`${server.id} ${at}`)} ${server.user_id} ${server.project_id} - - default default`;
  const write = (module: string, where: string, text: string) => writeLog(control, at, 'DEBUG', module, `${text} ${where}`, context);
  write('nova.scheduler.manager', `select_destinations ${CODE}/scheduler/manager.py:210`, `Starting to schedule for instances: ['${server.id}']`);
  let left = computes(state).filter((h) => proposed(state, flavorOf(state, server), h));
  // Without a proposal of Placement, the filters do not run.
  if (!left.length) return;
  write('nova.filters', `get_filtered_objects ${CODE}/filters.py:70`, `Starting with ${left.length} host(s)`);
  for (const filter of running('enabled_filters', 'filter_scheduler')?.split(',') ?? FILTERS) {
    if (filter === 'ComputeFilter') left = left.filter(usable);
    if (!left.length) {
      writeLog(control, at, 'INFO', 'nova.filters', `Filter ${filter} returned 0 hosts`, context);
      return;
    }
    write('nova.filters', `get_filtered_objects ${CODE}/filters.py:102`, `Filter ${filter} returned ${left.length} host(s)`);
  }
}
