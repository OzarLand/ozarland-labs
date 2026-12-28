/** The drawing of the cloud next to the terminal: its networks, and what is plugged into them. */
import type { CloudView } from '../checker/view.ts';
import { make } from './dom.ts';

type Server = CloudView['server'][number];

function vm(server: Server): HTMLElement {
  const box = make(
    'li',
    `vm vm-${server.status.toLowerCase()}`,
    make('span', 'vm-name', server.name),
    make('span', 'vm-status', server.status),
  );
  if (server.addresses.length) box.append(make('span', 'vm-address', server.addresses.join(', ')));
  if (server.floating_ips.length) box.append(make('span', 'vm-address', `from outside: ${server.floating_ips.join(', ')}`));
  return box;
}

function zone(title: string, detail: string, boxes: HTMLElement[], empty: string, note = ''): HTMLElement {
  const section = make('section', 'zone', make('h3', '', title, ' ', make('small', '', detail)));
  section.append(boxes.length ? make('ul', '', ...boxes) : make('p', 'empty', empty));
  if (note) section.append(make('p', 'note', note));
  return section;
}

/** New servers: what they are, and what the files of the deploy host want to make of them. */
function drawServers(target: HTMLElement, { host, deploy }: CloudView): void {
  const [files] = deploy;
  const ready = files
    ? [
        ['kolla-ansible', files.installed],
        ['its collections', files.collections],
        ['globals.yml', files.globals],
        ['passwords.yml', files.passwords],
        ['the inventory', files.inventory],
      ].filter(([, there]) => there)
    : [];
  const roles = (name: string) =>
    (['control', 'network', 'compute', 'monitoring', 'storage'] as const).filter((group) => files?.[group].split(' ').includes(name)).join(', ');
  const box = (name: string, state: string, line: string) =>
    make('li', 'vm vm-shutoff', make('span', 'vm-name', name), make('span', 'vm-status', state), make('span', 'vm-address', line));
  const rank = { control: 0, network: 1, storage: 2, compute: 3 } as Record<string, number>;
  const servers = [...host].sort((a, b) => rank[a.role]! - rank[b.role]!);
  target.replaceChildren(
    zone('Deploy host', 'your terminal', ready.map(([name]) => make('li', 'vm vm-active', make('span', 'vm-name', String(name)))), 'Nothing about Kolla-Ansible yet.'),
    zone('Servers', 'Ubuntu 24.04', servers.map((h) => box(h.name, `${h.ram_mb / 1024} GB`, [roles(h.name) || 'no role yet', ...(h.containers ? [`${h.containers} containers`] : [])].join(' · '))), ''),
  );
}

export function drawMap(target: HTMLElement, view: CloudView): void {
  if (view.host.some((h) => h.bare) && !view.network.length) return drawServers(target, view);
  const zones = view.network.map((network) => {
    const { name } = network;
    if (network.external) {
      const routers = view.router
        .filter((r) => r.external === name)
        .map((r) =>
          make(
            'li',
            'vm vm-router',
            make('span', 'vm-name', r.name),
            make('span', 'vm-status', 'router'),
            make('span', 'vm-address', r.networks.length ? `leads to ${r.networks.join(', ')}` : 'leads nowhere yet'),
          ),
        );
      const free = view.floating_ip.filter((f) => f.network === name && !f.server).map((f) => f.name);
      return zone(name, 'external network', routers, 'No router yet.', free.length ? `Addresses not in use: ${free.join(', ')}` : '');
    }
    const servers = view.server.filter((s) => s.networks.includes(name)).map(vm);
    const router = view.router.find((r) => r.networks.includes(name));
    const wayOut = router ? `${router.name}${router.external ? ` → ${router.external}` : ', which has no gateway'}` : 'none';
    return zone(name, network.subnets.join(', ') || 'no subnet', servers, 'No VM yet.', `Way out: ${wayOut}`);
  });
  const lost = view.router.filter((r) => !r.external && !r.networks.length).map((r) => r.name);
  if (lost.length) zones.push(zone('Routers without a cable', '', lost.map((n) => make('li', 'vm vm-router', n)), ''));
  const loose = view.server.filter((s) => s.networks.length === 0).map(vm);
  if (loose.length) zones.push(zone('Not plugged in', '', loose, ''));
  const keys = view.keypair.map((k) => k.name).join(', ') || 'none';
  target.replaceChildren(...zones, make('p', 'keys', 'Key pairs: ', make('strong', '', keys)));
}
