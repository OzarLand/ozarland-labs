/** The drawing of the cloud next to the terminal: its networks, and the VMs plugged into them. */
import type { CloudView } from '../checker/view.ts';
import { make } from './dom.ts';

export function drawMap(target: HTMLElement, view: CloudView): void {
  const vm = (server: CloudView['server'][number]) => {
    const box = make(
      'li',
      `vm vm-${server.status.toLowerCase()}`,
      make('span', 'vm-name', server.name),
      make('span', 'vm-status', server.status),
    );
    if (server.addresses.length) box.append(make('span', 'vm-address', server.addresses.join(', ')));
    return box;
  };
  const zone = (title: string, detail: string, servers: CloudView['server'], empty: string) =>
    make(
      'section',
      'zone',
      make('h3', '', title, ' ', make('small', '', detail)),
      servers.length ? make('ul', '', ...servers.map(vm)) : make('p', 'empty', empty),
    );
  const loose = view.server.filter((s) => s.networks.length === 0);
  const zones = view.network.map((n) =>
    zone(
      n.name,
      n.external ? 'external network' : (n.subnets.join(', ') || 'no subnet'),
      view.server.filter((s) => s.networks.includes(n.name)),
      n.external ? 'The way out. VMs do not plug in here.' : 'No VM yet.',
    ),
  );
  if (loose.length) zones.push(zone('Not plugged in', '', loose, ''));
  const keys = view.keypair.map((k) => k.name).join(', ') || 'none';
  target.replaceChildren(...zones, make('p', 'keys', 'Key pairs: ', make('strong', '', keys)));
}
