/** The ports that HAProxy opens on the address of the cloud: those of the files that it has read when it started. */
import { textOf } from './deployed.ts';
import type { CloudState } from './types.ts';

/** The frontend behind a port, such as `horizon_front`. */
export function frontendAt({ deployment }: Pick<CloudState, 'deployment'>, address: string, port: number): string | undefined {
  return frontends(deployment).find((f) => f.address === address && f.port === port)?.name;
}

/** The port of a frontend, on the address of the cloud. */
export const portOf = ({ deployment }: Pick<CloudState, 'deployment'>, name: string): number | undefined => frontends(deployment).find((f) => f.name === name)?.port;

function frontends(deployment: CloudState['deployment']): { name: string; address: string; port: number }[] {
  const found = [];
  for (const { containers } of Object.values(deployment?.hosts ?? {})) {
    const { haproxy, keepalived } = containers;
    if (!haproxy || haproxy.stopped_at || !keepalived || keepalived.stopped_at) continue;
    for (const [path, sum] of Object.entries(haproxy.loaded)) {
      if (!path.startsWith('/etc/haproxy/services.d/')) continue;
      let name = '';
      for (const line of (textOf(deployment!, sum) ?? '').split('\n')) {
        name = /^(?:frontend|listen) (\S+)/.exec(line)?.[1] ?? name;
        const [, address, port] = /^\s+bind ([\d.]+):(\d+)/.exec(line) ?? [];
        if (address) found.push({ name, address, port: Number(port) });
      }
    }
  }
  return found;
}
