/** Reads the files of the deploy host, as Kolla-Ansible will: its inventory, its settings, its passwords. */
import { parse } from 'yaml';
import { BACKUP_TEXT, ETC, setting } from '../engine/deployed.ts';
import { CURRENT, RENEWED, usable } from '../engine/certificates.ts';
import { strangeSetting } from '../engine/database.ts';
import { hostAddress } from '../engine/hosts.ts';
import type { CloudState } from '../engine/types.ts';

export type Files = Record<string, string>;

type Pem = '' | 'current' | 'renewed' | 'broken';
const pem = (text: string | undefined): Pem => {
  if (text === undefined) return '';
  const name = usable(text);
  return name === CURRENT ? 'current' : name === RENEWED ? 'renewed' : 'broken';
};

export interface DeployView {
  /** The checks name each thing by its name; there is one deploy host. */
  name: 'deploy';
  /** A virtual environment has `kolla-ansible`. */
  installed: boolean;
  /** `kolla-ansible install-deps` ran. */
  collections: boolean;
  /** The file is in its place. */
  globals: boolean;
  passwords: boolean;
  inventory: boolean;
  /** The hosts of each group that a new inventory must fill, in alphabetical order. */
  control: string;
  network: string;
  compute: string;
  monitoring: string;
  storage: string;
  /** Hosts of the inventory that do not exist. */
  strangers: number;
  /** Kolla-Ansible can read `globals.yml`. A space missing after a colon is enough to stop it. */
  readable: boolean;
  /** `globals.yml` with the default values of Kolla-Ansible. */
  base_distro: string;
  network_interface: string;
  external_interface: string;
  /** The internal address: is it in the network of the servers, and free? */
  internal_address: 'missing' | 'outside' | 'taken' | 'free';
  /** Commands of `kolla-ansible` that went well on all the hosts, the last time. */
  passed: string[];
  /** The settings remove some of the checks of `prechecks`. */
  checks_off: boolean;
  /** Cinder, on a volume group of a server, and without its backups. */
  cinder_lvm: boolean;
  /** The two files of HAProxy. `current`: the certificate that ends soon. `renewed`: the next one. `broken`: HAProxy cannot start with it. */
  external_pem: Pem;
  internal_pem: Pem;
  /** The settings for MariaDB, when there are some, are among those that it knows. */
  database_settings_ok: boolean;
  /** The files of `/etc/kolla/config/`, which go to the servers with the next runs. */
  custom: string[];
  /** One of them switches the debug messages of every service on. */
  global_debug: boolean;
  /** Where the DHCP service of Neutron will send the questions about names, after the next run. */
  network_dns: string[];
  /** The build that the settings ask for: of everything, and of Glance. Empty: the usual one. */
  openstack_tag: string;
  glance_tag: string;
  /** The next run puts Heat on the servers, as it does by default. */
  heat: boolean;
  /** Keystone still announces it. */
  heat_announced: boolean;
  /** A full backup of the database is on this computer. */
  backup: boolean;
  /** `ansible-vault` has encrypted `passwords.yml`. */
  passwords_locked: boolean;
  /** A run ended well with this encrypted file. */
  ran_locked: boolean;
  /** Files where anyone can read the passwords of `passwords.yml`: the file itself, or a copy. */
  clear_passwords: number;
  /** Passwords that `prechecks` refuses because they are empty. */
  empty_passwords: number;
  /** `servers.csv` has one line for each server of the rack, with its right serial number, and none for those that left. */
  register_right: boolean;
}

export const INVENTORY = 'multinode';
const GROUPS = ['control', 'network', 'compute', 'monitoring', 'storage'] as const;

/** `compute-[1:3]` stands for three hosts. */
function names(entry: string): string[] {
  const [, before, from, to, after] = /^(.*)\[(\d+):(\d+)\](.*)$/.exec(entry) ?? [];
  if (from === undefined) return [entry];
  const count = Math.min(100, Number(to) - Number(from) + 1);
  return Array.from({ length: Math.max(0, count) }, (_, i) => `${before}${String(Number(from) + i).padStart(from.length, '0')}${after}`);
}

/** The hosts written in each group of an inventory. The groups made of other groups are left out. */
export function groupsOf(inventory: string): Record<string, string[]> {
  const groups: Record<string, string[]> = {};
  let here: string[] | undefined;
  for (const line of inventory.split('\n').map((l) => l.replace(/\s+[#;].*$/, '').trim())) {
    if (!line || /^[#;]/.test(line)) continue;
    const title = /^\[(.+)\]$/.exec(line)?.[1];
    if (title) here = title.includes(':') ? undefined : (groups[title] ??= []);
    else here?.push(...names(line.split(/\s+/)[0]!));
  }
  return groups;
}

/** Nothing when the file cannot be read. */
function settings(text: string): Record<string, unknown> | undefined {
  try {
    // Ansible keeps the last one of two lines with the same name.
    const read: unknown = parse(text, { uniqueKeys: false });
    if (read === null) return {};
    return typeof read === 'object' ? (read as Record<string, unknown>) : undefined;
  } catch {
    return undefined;
  }
}

/** What the filter `bool` of Ansible takes for true. */
const yes = (value: unknown) => /^(true|yes|on|1|t|y)$/i.test(String(value));

/** The address of the gateway, and those of the services outside the cloud, in the network of the servers. */
const TAKEN = ['192.0.2.0', '192.0.2.1', '192.0.2.53', '192.0.2.255'];

function internalAddress(state: CloudState, value: unknown): DeployView['internal_address'] {
  if (typeof value !== 'string' || !value) return 'missing';
  const last = /^192\.0\.2\.(\d{1,3})$/.exec(value)?.[1];
  if (last === undefined || Number(last) > 255) return 'outside';
  return TAKEN.includes(value) || state.deployment?.strangers.includes(value) || state.hosts.some((h) => hostAddress(state, h) === value) ? 'taken' : 'free';
}

function registerRight({ hosts }: CloudState, register = ''): boolean {
  const lines = register.split('\n').map((l) => l.split(/[,;]/).map((cell) => cell.trim()));
  const real = hosts.filter((h) => h.hardware);
  return real.length > 0 && real.every(({ name, away, hardware }) => {
    const mine = lines.filter(([first]) => first === name);
    return away ? !mine.length : mine.length === 1 && mine[0]!.includes(hardware!.serial);
  });
}

export function deployView(state: CloudState, files: Files, home = '/home/learner'): DeployView {
  const paths = Object.keys(files);
  const inventory = files[`${home}/${INVENTORY}`];
  const groups = groupsOf(inventory ?? '');
  const members = (group: string) => [...new Set(groups[group] ?? [])].sort();
  const read = settings(files[`${ETC}/globals.yml`] ?? '');
  const given = read ?? {};
  const value = (name: string, usual: string) => String(given[name] ?? usual);
  const known = [...state.hosts.map((h) => h.name), 'localhost'];
  return {
    name: 'deploy',
    installed: paths.some((p) => p.endsWith('/bin/kolla-ansible')),
    collections: paths.some((p) => p.includes('/ansible_collections/openstack/kolla/')),
    globals: `${ETC}/globals.yml` in files,
    passwords: `${ETC}/passwords.yml` in files,
    inventory: inventory !== undefined,
    ...(Object.fromEntries(GROUPS.map((g) => [g, members(g).join(' ')])) as Record<(typeof GROUPS)[number], string>),
    strangers: new Set(Object.values(groups).flat().filter((h) => !known.includes(h))).size,
    readable: read !== undefined,
    // The default values are those of `ansible/group_vars/all` in Kolla-Ansible 22.2.0.
    base_distro: value('kolla_base_distro', 'rocky'),
    network_interface: value('network_interface', 'eth0'),
    external_interface: value('neutron_external_interface', 'eth1'),
    internal_address: internalAddress(state, given.kolla_internal_vip_address),
    passed: state.deployment?.passed ?? [],
    checks_off: Object.entries(given).some(([name, v]) => name.startsWith('prechecks_enable_') && /^(false|no|off|0)$/i.test(String(v))),
    cinder_lvm: yes(given.enable_cinder) && yes(given.enable_cinder_backend_lvm) && given.enable_cinder_backup !== undefined && !yes(given.enable_cinder_backup),
    external_pem: pem(files[`${ETC}/certificates/haproxy.pem`]),
    internal_pem: pem(files[`${ETC}/certificates/haproxy-internal.pem`]),
    database_settings_ok: !strangeSetting(files[`${ETC}/config/galera.cnf`] ?? ''),
    custom: paths.filter((p) => p.startsWith(`${ETC}/config/`)).map((p) => p.slice(`${ETC}/config/`.length)),
    global_debug: yes(setting(files[`${ETC}/config/global.conf`] ?? '', 'DEFAULT', 'debug')),
    // The file wins over the variable: Kolla-Ansible merges it after its own template.
    network_dns: (setting(files[`${ETC}/config/neutron/dhcp_agent.ini`] ?? '', 'DEFAULT', 'dnsmasq_dns_servers') ?? value('neutron_dnsmasq_dns_servers', '1.1.1.1,8.8.8.8,8.8.4.4')).split(',').map((a) => a.trim()),
    openstack_tag: value('openstack_tag', ''),
    glance_tag: value('glance_tag', value('openstack_tag', '')),
    heat: yes(given.enable_heat ?? true),
    heat_announced: ['heat', 'heat-cfn'].some((n) => !state.removed_services?.includes(n)),
    backup: paths.some((p) => p.endsWith('.gz') && files[p] === BACKUP_TEXT),
    passwords_locked: /^\$ANSIBLE_VAULT;/.test(files[`${ETC}/passwords.yml`] ?? ''),
    ran_locked: state.deployment?.ran_locked ?? false,
    clear_passwords: Object.values(files).filter((text) => /^database_password: *\S/m.test(text)).length,
    // The same search as the task "Checking empty passwords" of the role prechecks.
    empty_passwords: (files[`${ETC}/passwords.yml`] ?? '').split('\n').filter((l) => /^[^#].*:\s*$/.test(l) && !l.includes('ssh_key')).length,
    register_right: registerRight(state, files[`${home}/servers.csv`]),
  };
}
