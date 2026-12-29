/** How a container is, as Docker sees it: it runs or not, since when, and what its health check says. */
import { lastFailure } from './database.ts';
import { hasAgents } from './deployed.ts';
import { agentOf, agentReady, agentRuns, helperReady, helperRuns } from './hosts.ts';
import type { CloudState, Host } from './types.ts';

const HEALTH_CHECK = 30_000;
/** For how long the containers of a lab have been running, when nothing happened to them. */
export const ageOf = ({ deployment }: Pick<CloudState, 'deployment'>) => deployment?.age ?? 15 * 86_400_000;

export interface Health {
  running: boolean;
  started: number | null;
  stopped: number | null;
  /** Empty when nobody checks it, or when it does not run. */
  health: '' | 'starting' | 'healthy' | 'unhealthy';
}

export function healthOf(state: CloudState, host: Host, name: string, checked: boolean, now: number): Health {
  const alive = !state.deployment || hasAgents(state.deployment, host.name);
  const isAgent = alive && name === agentOf(host).container;
  const helper = alive ? host.helpers[name] : undefined;
  const kept = state.deployment?.hosts[host.name]?.containers[name];
  const running = isAgent ? agentRuns(host, now) : helper ? helperRuns(helper, now) : !kept?.stopped_at;
  const failing = kept?.failing_since;
  const stopped = failing !== undefined ? lastFailure(failing, now) : isAgent ? host.agent.stopped_at : (helper?.stopped_at ?? kept?.stopped_at ?? null);
  // Some containers restart alone; the other containers started with the host, or long ago.
  const ends = helper?.stops_at ?? 0;
  const restarted = kept?.started_at ?? now - ageOf(state);
  const started = isAgent ? host.agent.started_at : helper ? (now < ends ? helper.before : helper.started_at) : Math.max(host.booted_at, restarted);
  // The health check of an agent looks at its connection to the queues, and not at the answers.
  let health: Health['health'] = '';
  if (running && checked) {
    if (now - started! < HEALTH_CHECK) health = 'starting';
    else health = (isAgent ? agentReady({ ...host, silent_since: undefined }, now) : now < ends || !helper || helperReady(host, name, now)) ? 'healthy' : 'unhealthy';
  }
  return { running, started, stopped, health };
}
