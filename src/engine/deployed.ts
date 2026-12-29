/** The files that Kolla-Ansible puts under `/etc/kolla` on a host, and the copies that the containers make of them. */
import { md5 } from 'js-md5';
import { noteOpened } from './backends.ts';
import type { CloudState, DeployedContainer, Deployment, Host } from './types.ts';

export const HOME = '/home/learner';
export const ETC = '/etc/kolla';
/** Where the learner puts settings for Kolla-Ansible to add (`node_custom_config`). */
export const SOURCES = `${ETC}/config`;
/** Where Kolla-Ansible keeps the files of a container on its host. */
export const folderOf = (container: string) => `${ETC}/${container.replaceAll('_', '-')}`;

export const newDeployment = (hosts: string[], over: Partial<Pick<Deployment, 'tools' | 'interfaces' | 'commands'>> = {}): Deployment => ({
  tools: 'system',
  commands: ['genconfig', 'reconfigure', 'deploy'],
  passed: [],
  strangers: [],
  in_service: false,
  new_builds: [],
  interfaces: ['eth0', 'eth1'],
  ...over,
  texts: {},
  hosts: Object.fromEntries(hosts.map((name) => [name, { bare: false, reached: false, docker: true, packages: [], clock: 'running', images: [], rebuilt: [], volumes: [], files: {}, folders: [], containers: {} }])),
  created: [],
  cells: [],
});

/** The learner deploys this cloud with Kolla-Ansible, from empty servers. Everything in it is then to make. */
export const isDeployed = (state: CloudState) => Object.values(state.deployment?.hosts ?? {}).some((h) => h.bare);

/** The main agent of a host and its helpers have a life of their own there (`hosts.ts`). A container is otherwise there or not. */
export const hasAgents = (d: Deployment, host: string) => d.in_service || !d.hosts[host]!.bare;

/** A server where nothing was done yet: an Ubuntu 24.04. */
export function emptyHost(d: Deployment, name: string): void {
  Object.assign(d.hosts[name]!, { bare: true, docker: false, packages: ['ufw', 'tzdata', 'git', 'open-iscsi'] });
  writeFile(d, name, '/etc/hosts', `127.0.0.1 localhost\n127.0.1.1 ${name}\n\n# The following lines are desirable for IPv6 capable hosts\n::1     ip6-localhost ip6-loopback\n`);
  writeFile(d, name, '/etc/localtime', 'UTC\n');
  // It keeps `pip` away from the packages of the system.
  writeFile(d, name, '/usr/lib/python3.12/EXTERNALLY-MANAGED', '[externally-managed]\n');
}

/** What the simulation knows of the life of a cloud in service. */
export const DAILY = ['prechecks', 'pull', 'genconfig', 'reconfigure', 'deploy', 'deploy-containers', 'check', 'bootstrap-servers', 'post-deploy', 'mariadb-backup', 'mariadb-recovery', 'stop'];

export const TIME_SERVICE = 'systemd-timesyncd';

/** The volume `mariadb_backup` of Docker, on the control host. */
export const BACKUPS = '/var/lib/docker/volumes/mariadb_backup/_data';
export const BACKUP_TEXT = 'A real file holds the whole database here, compressed. This one is a stand-in: the lab has no database.\n';

/** All the network interfaces of a host. The first one has its address. */
export const allCards = (d: Deployment, host: string): string[] => [...cardsOf(d, host), ...(d.hosts[host]?.more_cards ?? [])];

/** The two network interfaces that each host has. */
export const cardsOf = (d: Deployment, host: string): [string, string] => d.hosts[host]?.interfaces ?? d.interfaces;

export const textOf = (d: Deployment, sum: string | undefined): string | undefined => (sum === undefined ? undefined : d.texts[sum]);

/** Puts a text in a file of a host. */
export function writeFile(d: Deployment, host: string, path: string, text: string): void {
  const sum = md5(text);
  d.texts[sum] = text;
  d.hosts[host]!.files[path] = sum;
}

/** Someone edits the files of a host by hand: `files` are all those under `/etc/kolla`, as they are now. */
export function editFiles({ deployment }: CloudState, host: string, files: Record<string, string>): void {
  if (!deployment) return;
  const place = deployment.hosts[host]!;
  for (const path of Object.keys(place.files)) if (path.startsWith(`${ETC}/`) && !(path in files)) delete place.files[path];
  for (const [path, text] of Object.entries(files)) writeFile(deployment, host, path, text);
  tidy(deployment);
}

/** Forgets the texts that no file holds any more. */
export function tidy(d: Deployment): void {
  const used = new Set(Object.values(d.hosts).flatMap((h) => [h.files, ...Object.values(h.containers).map((c) => c.loaded)].flatMap((m) => Object.values(m))));
  for (const sum of Object.keys(d.texts)) if (!used.has(sum)) delete d.texts[sum];
}

/**
 * The container runs with the files that are on the server (`kolla_set_configs --check`). Like the real one, it looks for each
 * file of the server in the container, and not the other way: a file that somebody removed goes unnoticed.
 */
export function hasRead(d: Deployment, host: string, name: string, container: DeployedContainer): boolean {
  const wanted = filesToLoad(d, host, name);
  return wanted !== undefined && Object.entries(wanted).every(([path, sum]) => container.loaded[path] === sum);
}

/**
 * What a container copies when it starts (`kolla_set_configs`, with `COPY_ALWAYS`): the files listed in its `config.json`.
 * Nothing when a file is missing: the container then stops at once.
 */
export function filesToLoad(d: Deployment, host: string, container: string): Record<string, string> | undefined {
  const { files, folders, containers } = d.hosts[host]!;
  const folder = containers[container]?.folder ?? folderOf(container);
  const config = textOf(d, files[`${folder}/config.json`]);
  if (config === undefined) return undefined;
  const loaded: Record<string, string> = {};
  let list: { source: string; dest: string; optional?: boolean }[];
  try {
    list = JSON.parse(config).config_files ?? [];
  } catch {
    return undefined;
  }
  for (const { source, dest, optional } of list) {
    const path = source.replace('/var/lib/kolla/config_files', folder).replace(/\/$/, '');
    const sum = files[path];
    if (sum !== undefined) {
      loaded[dest.endsWith('/') ? dest + source.split('/').at(-1) : dest] = sum;
      continue;
    }
    // A folder, or a name with stars: all that is there.
    const [before, after = ''] = path.includes('*') ? path.split('*') : [`${path}/`];
    const found = Object.keys(files).filter((f) => f.startsWith(before!) && f.endsWith(after));
    for (const file of found) loaded[`${dest.replace(/\/$/, '')}/${file.slice(before!.lastIndexOf('/') + 1)}`] = files[file]!;
    if (!found.length && !folders.includes(path) && !optional) return undefined;
  }
  return loaded;
}

/** A container starts, and reads its files again. False when it cannot. Without `kolla-ansible` in the lab, all is well. */
export function loadFiles(state: CloudState, host: Host, container: string, now = 0): boolean {
  const { deployment } = state;
  const kept = deployment?.hosts[host.name]?.containers[container];
  if (!kept) return true;
  const loaded = filesToLoad(deployment!, host.name, container);
  if (loaded) kept.loaded = loaded;
  if (loaded) noteOpened(state, container, kept, now);
  return loaded !== undefined;
}

/** A setting of a file in the format of oslo.config. When it is there twice, the last one counts. */
export function setting(text: string, section: string, name: string): string | undefined {
  let here = '';
  let found: string | undefined;
  for (const line of text.split('\n')) {
    if (/^\s*[#;]/.test(line)) continue;
    const title = /^\[(.+)\]\s*$/.exec(line);
    if (title) here = title[1]!;
    const [, key, value] = /^([^\s=:][^=:]*?)\s*[=:]\s*(.*?)\s*$/.exec(line) ?? [];
    if (here === section && key === name) found = value;
  }
  return found;
}

const NOVA_CONF = '/etc/nova/nova.conf';
export const RESERVED = 'reserved_host_memory_mb';

/** The text of `nova.conf` that a container of Nova runs with. */
export const runningNova = (d: Deployment, host: string, container = 'nova_compute'): string => textOf(d, d.hosts[host]?.containers[container]?.loaded[NOVA_CONF]) ?? '';

/**
 * A setting that the files of the deploy host give to `nova-compute` on a host. The last file counts most, as in the task
 * "Copying over nova.conf" of the role nova-cell.
 */
export function wantedForCompute(sources: Record<string, string>, host: string, name: string): string | undefined {
  const files = ['global.conf', 'nova.conf', 'nova/nova-compute.conf', `nova/${host}/nova.conf`, `nova/${host}/nova-compute.conf`];
  return files.map((file) => setting(sources[`${SOURCES}/${file}`] ?? '', 'DEFAULT', name)).findLast((value) => value !== undefined);
}
