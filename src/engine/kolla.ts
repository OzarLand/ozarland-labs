/**
 * What the hosts answer to `kolla-ansible`. Ansible itself runs in `client/kolla.py`; here is the other end of its SSH
 * connection: each module that it sends to a host.
 *
 * The rules are those of the modules of Kolla-Ansible 22.2.0 (`ansible/library`, `ansible/module_utils`) and of the
 * scripts of the images of Kolla 22.2.0. Only what the roles of Nova use is here; the rest is refused.
 */
import { md5 } from 'js-md5';
import { CLUSTER_ID, DATABASE, databaseStarted, logTime, strangeSetting } from './database.ts';
import { haproxyStarts } from './certificates.ts';
import type { Cloud } from './cloud.ts';
import { databaseRestarted, positionOf, settleCluster } from './cluster.ts';
import { imageId, shortName, usualImage } from './containers.ts';
import { AGENT, switchAgentStarted } from './switches.ts';
import { BACKUPS, BACKUP_TEXT, allCards, folderOf, hasAgents, hasRead, loadFiles, setting, textOf, tidy, writeFile } from './deployed.ts';
import { agentOf, agentRuns, helperRuns, hostAddress, isUp, operate, stopTime } from './hosts.ts';
import { stableId } from './ids.ts';
import { askContainers, askServices, firstSteps, inRegistry, keepImage, portAnswers, prepare } from './services.ts';
import { isReachable, networkFacts } from './node.ts';
import { SYSTEM, askSystem, getent, unit } from './system.ts';
import { computes } from './placement.ts';
import type { DeployedContainer, Deployment, Host } from './types.ts';

export type Args = Record<string, any>;
export type Answer = Record<string, unknown>;

export interface Call {
  cloud: Cloud;
  deployment: Deployment;
  host: Host;
  args: Args;
  /** The file that came with the module. */
  content: string | undefined;
  /** `--check`: say what would change, and change nothing. */
  dry: boolean;
}

export const failed = (msg: string): Answer => ({ failed: true, changed: false, msg });
export const absent = (what: string) => failed(`${what} is not simulated in this lab.`);

// ---------------------------------------------------------------- the command line

/** Options followed by a value. */
const VALUED = ['-t', '--tags', '-i', '--inventory', '-l', '--limit', '-e', '--extra', '--skip-tags', '--configdir', '--passwords', '--vault-id', '--vault-password-file', '--vault-pass-file'];

/** Why this lab cannot run a command of `kolla-ansible`, said before it starts. */
export function refuse(args: string[], deployment: Deployment): string | undefined {
  const { commands } = deployment;
  const bare = Object.values(deployment.hosts).some((h) => h.bare);
  if (bare && !args.length) return 'Give a command, such as: kolla-ansible install-deps';
  if (!args.length) return `Give a command. This lab runs ${commands.join(', ')}. For example: kolla-ansible reconfigure -i multinode -t nova`;
  if (args.some((a) => ['-h', '--help', '--version'].includes(a)) || ['help', 'install-deps'].includes(args[0]!)) return undefined;
  const values = (...names: string[]) =>
    args.flatMap((a, i) => {
      const [name, value] = a.split(/=(.*)/s);
      return names.includes(name!) ? [value ?? args[i + 1] ?? ''] : [];
    });
  const command = args.find((a, i) => !a.startsWith('-') && !VALUED.includes(args[i - 1] ?? ''));
  if (bare && !deployment.in_service && command && !commands.includes(command)) {
    return commands.length ? `This lab runs ${commands.join(' and ')}. "${command}" comes later in the path.` : `The servers of this lab are still empty, and they stay so. "${command}" comes later in the path.`;
  }
  if (command && !commands.includes(command)) return `This lab runs ${commands.join(', ')}. "${command}" is not simulated.`;
  const tags = values('-t', '--tags').flatMap((t) => t.split(','));
  if (command === 'stop' && (values('--skip-tags').length || tags.some((t) => t !== 'heat'))) {
    return 'This lab only stops whole servers, or Heat: use "stop" without a tag, or with "-t heat".';
  }
  if (!bare && (!tags.length || tags.some((t) => t !== 'nova' && t !== 'nova-cell'))) {
    return 'The hosts of this lab only know how to deploy Nova. Add "-t nova" to your command.';
  }
  if (!values('-i', '--inventory').length) return 'Without "-i", Kolla-Ansible takes its own inventory, where this computer is the whole cloud. Here, use "-i multinode".';
  return undefined;
}

// ---------------------------------------------------------------- facts and files

/** All the machines of the labs run the same system, the deploy host too. */
const SYSTEM_FACTS = {
  architecture: 'x86_64',
  distribution: 'Ubuntu',
  distribution_major_version: '24',
  distribution_release: 'noble',
  distribution_version: '24.04',
  os_family: 'Debian',
  pkg_mgr: 'apt',
  python: { executable: '/usr/bin/python3', version: { major: 3, minor: 12, micro: 3 } },
  python_version: '3.12.3',
  service_mgr: 'systemd',
  system: 'Linux',
};

const factsOf = (known: object): Answer => ({ changed: false, ansible_facts: Object.fromEntries(Object.entries(known).map(([k, v]) => [`ansible_${k}`, v])) });

function facts({ cloud, deployment, host }: Call): Answer {
  const address = hostAddress(cloud.state, host);
  const now = new Date(cloud.now());
  const [first, ...others] = allCards(deployment, host.name) as [string, ...string[]];
  const main = { device: first, active: true, mtu: 1500, type: 'ether', ipv4: { address, netmask: '255.255.255.0', prefix: '24', network: '192.0.2.0', broadcast: '192.0.2.255' } };
  const known = {
    ...SYSTEM_FACTS,
    date_time: { epoch: String(Math.floor(now.getTime() / 1000)), iso8601: now.toISOString().slice(0, 19) + 'Z' },
    default_ipv4: { interface: first, address },
    env: {},
    [first]: main,
    ...Object.fromEntries(others.map((device) => [device, { device, active: true, mtu: 1500, type: 'ether' }])),
    fqdn: host.name,
    hostname: host.name,
    interfaces: ['lo', first, ...others],
    memtotal_mb: host.ram,
    nodename: host.name,
    processor_vcpus: host.vcpus,
    processor_nproc: host.vcpus,
    selinux: { status: 'disabled' },
    user_id: 'root',
    user_gid: 0,
    user_uid: 0,
    ...networkFacts(cloud.state, host),
  };
  return factsOf(known);
}

/** `text` is for `client/kolla.py`, which makes from it the checksum that Ansible asks for. */
function stat({ deployment, host, args }: Call): Answer {
  const { files, folders } = deployment.hosts[host.name]!;
  const text = textOf(deployment, files[args.path]);
  if (text !== undefined) return { changed: false, stat: { exists: true, isreg: true, isdir: false, islnk: false, path: args.path }, text };
  const exists = folders.includes(args.path);
  return { changed: false, stat: exists ? { exists, isreg: false, isdir: true, islnk: false, path: args.path } : { exists } };
}

/** A whole folder comes file by file: the module receives the folder, and the name of the file apart. */
const within = (path: string, { _original_basename: name }: Args): string => (path.endsWith('/') && name ? `${path}${name.split('/').at(-1)}` : path);

function file({ deployment, host, args, dry }: Call): Answer {
  const place = deployment.hosts[host.name]!;
  const path = within(args.path ?? args.dest ?? args.name, args);
  const known = path in place.files || place.folders.includes(path);
  const { state = args.recurse && !known ? 'directory' : 'file' } = args;
  // With `--diff`, Ansible looks at what is there before it reads it.
  if (args._diff_peek) return { changed: false, path, state: path in place.files ? 'file' : known ? 'directory' : 'absent', appears_binary: false };
  if (state === 'absent') {
    if (known && !dry) {
      for (const p of Object.keys(place.files)) if (p === path || p.startsWith(`${path}/`)) delete place.files[p];
      place.folders = place.folders.filter((p) => p !== path && !p.startsWith(`${path}/`));
    }
    return { changed: known, path, state };
  }
  if (state === 'link') {
    if (!known && !dry) writeFile(deployment, host.name, path, '');
    return { changed: !known, path, state };
  }
  if (state === 'directory') {
    if (!known && !dry) place.folders.push(path);
    return { changed: !known, path, state };
  }
  // The owner and the mode of a file: the simulation does not keep them.
  if (state === 'file') return known ? { changed: false, path, state } : failed(`file (${path}) is absent, cannot continue`);
  return absent(`The module "file" with "state: ${state}"`);
}

/** With `--diff`, Ansible reads the file that it is going to replace. */
function slurp({ deployment, host, args }: Call): Answer {
  const text = textOf(deployment, deployment.hosts[host.name]!.files[args.path ?? args.src]);
  if (text === undefined) return failed(`file not found: ${args.path ?? args.src}`);
  return { changed: false, content: btoa(String.fromCharCode(...new TextEncoder().encode(text))), encoding: 'base64' };
}

function copy({ deployment, host, args, content, dry }: Call): Answer {
  if (content === undefined) return absent('The module "copy" without a file');
  const dest = within(args.dest, args);
  const changed = textOf(deployment, deployment.hosts[host.name]!.files[dest]) !== content;
  if (!dry) writeFile(deployment, host.name, dest, content);
  return { changed, dest };
}

// ---------------------------------------------------------------- containers

/** What makes Kolla-Ansible replace a container instead of restarting it (`check_container_differs`). */
const paramsOf = ({ common_options: common = {}, ...a }: Args) =>
  md5(
    JSON.stringify([
      a.image,
      (a.volumes ?? []).filter(Boolean).sort(),
      { ...common.environment, ...a.environment },
      a.privileged ?? false,
      a.healthcheck ?? null,
      a.dimensions ?? {},
      a.pid_mode ?? '',
      a.ipc_mode ?? null,
      a.cgroupns_mode ?? null,
      a.command ?? null,
      a.tmpfs ?? [],
      a.cap_add ?? [],
      a.security_opt ?? [],
      a.labels ?? {},
    ]),
  );

const isRunning = ({ cloud, deployment, host }: Call, name: string) => {
  if (!hasAgents(deployment, host.name)) return name in deployment.hosts[host.name]!.containers;
  if (name === agentOf(host).container) return agentRuns(host, cloud.now());
  const helper = host.helpers[name];
  return helper ? helperRuns(helper, cloud.now()) : !deployment.hosts[host.name]!.containers[name]?.stopped_at;
};

const upToDate = (call: Call, name: string, kept: DeployedContainer) => hasRead(call.deployment, call.host.name, name, kept);

function compare(call: Call): Answer {
  const { name } = call.args;
  const kept = call.deployment.hosts[call.host.name]!.containers[name];
  const failures = !kept
    ? ['container_missing']
    : [
        ...(kept.params === paramsOf(call.args) ? [] : ['parameters']),
        ...(Boolean(kept.rebuilt) === call.deployment.hosts[call.host.name]!.rebuilt.includes(kept.image ?? '') ? [] : ['image']),
        ...(isRunning(call, name) ? [] : ['container_state']),
        ...(upToDate(call, name, kept) ? [] : ['config']),
      ];
  return { changed: failures.length > 0, result: failures.length > 0, ...(failures.length ? { comparison_failures: failures.map((f) => ({ name: f })) } : {}) };
}

function startAgain(call: Call): Answer {
  const { cloud, deployment, host, args, dry } = call;
  if (dry) return { changed: true };
  if (!inRegistry(call)) return failed(`The requested image does not exist: ${args.image}`);
  const { containers, bare, rebuilt } = deployment.hosts[host.name]!;
  const params = paramsOf(args);
  const image = shortName(args.image);
  const known = containers[args.name];
  // Another image or another option needs a new container. New files only need a new start.
  const remade = !known || known.params !== params || (bare && Boolean(known.rebuilt) !== rebuilt.includes(image));
  if (remade) delete containers[args.name];
  const kept = (containers[args.name] ??= { ...known, params, loaded: known?.loaded ?? {}, started_at: null });
  if (remade) kept.created_at = cloud.now();
  if (bare) {
    keepImage(call);
    Object.assign(kept, { image, checked: Boolean(args.healthcheck?.test), rebuilt: rebuilt.includes(image) });
    if (args.image === usualImage(image)) delete kept.image_name;
    else kept.image_name = args.image;
  }
  const folder = (args.volumes ?? []).map((v: string) => /^(\/etc\/kolla\/[^:]+?)\/?:\/var\/lib\/kolla\/config_files/.exec(v)?.[1]).find(Boolean);
  if (folder && folder !== folderOf(args.name)) kept.folder = folder;
  if (!loadFiles(cloud.state, host, args.name, cloud.now())) {
    return failed(`Not simulated: a file that ${args.name} needs is missing in ${folderOf(args.name)}.`);
  }
  if (args.name === DATABASE) {
    const strange = strangeSetting(textOf(deployment, kept.loaded['/etc/mysql/my.cnf']) ?? '');
    if (strange && !strange.misspelled) return failed(`Not simulated: MariaDB with the setting "${strange.line}". This cloud cannot say whether MariaDB knows it.`);
  }
  kept.started_at = cloud.now();
  delete kept.stopped_at;
  if (args.name === DATABASE) {
    databaseStarted(deployment, kept, cloud.now());
    databaseRestarted(cloud.state, host.name, /--wsrep-new-cluster/.test(args.environment?.BOOTSTRAP_ARGS ?? ''), cloud.now());
  }
  if (args.name === 'haproxy' && !haproxyStarts(deployment, kept.loaded)) kept.stopped_at = cloud.now();
  if (hasAgents(deployment, host.name) && (args.name === agentOf(host).container || host.helpers[args.name])) {
    operate(cloud, host.name, 'unit-restart', args.name);
    // The unit gives the hand back when the new container runs.
    cloud.advance(stopTime(args.name) / 1000);
  } else if (args.name === AGENT) switchAgentStarted(cloud.state, host, cloud.now());
  settleCluster(cloud);
  return { changed: true, result: true };
}

export const printed = (stdout: string): Answer => ({ changed: true, rc: 0, stdout, stderr: '', stdout_lines: stdout ? stdout.trimEnd().split('\n') : [], stderr_lines: [] });

/** The table of `nova-manage cell_v2 list_cells --verbose`. */
function cellTable({ cells }: Deployment): string {
  const rows = [
    ['Name', 'UUID', 'Transport URL', 'Database Connection', 'Disabled'],
    ...cells.map((c) => [c.name, c.uuid, c.transport_url, c.database, 'False']),
  ];
  const widths = rows[0]!.map((_, i) => Math.max(...rows.map((r) => r[i]!.length)));
  const line = `+${widths.map((w) => '-'.repeat(w + 2)).join('+')}+`;
  const text = rows.map((r) => `|${r.map((v, i) => ` ${v.padStart(Math.floor((widths[i]! + v.length) / 2)).padEnd(widths[i]!)} `).join('|')}|`);
  return [line, text[0], line, ...text.slice(1), line, ''].join('\n');
}

const LIBVIRT_VERSION = 'libvirtd (libvirt) 10.0.0\n';
const NO_CELL = '00000000-0000-0000-0000-000000000000';

/** The containers that run one command and stop: the database, the cells, a look inside an image. */
function runOnce(call: Call): Answer {
  const { deployment, host, args, dry } = call;
  const command: string = args.command ?? '';
  // Never shown: it only has to be the same as the one that runs.
  if (command === 'libvirtd --version') return printed(LIBVIRT_VERSION);
  if (command === 'ls /usr/local/bin/kolla_nova_libvirt_start') return printed('/usr/local/bin/kolla_nova_libvirt_start\n');
  if (command.includes('cell_v2 list_cells')) return printed(cellTable(deployment));
  if (dry) return { changed: true };
  const option = (name: string) => new RegExp(`--${name}[ =]'?([^ ']+)`).exec(command)?.[1];
  if (command.includes('cell_v2 map_cell0')) {
    if (deployment.cells.some((c) => c.name === 'cell0')) return printed('Cell0 is already setup\n');
    deployment.cells.push({ name: 'cell0', uuid: NO_CELL, transport_url: 'none:/', database: option('database_connection')! });
    return printed('');
  }
  const conf = textOf(deployment, deployment.hosts[host.name]!.files[`${folderOf('nova_cell_bootstrap')}/nova.conf`]) ?? '';
  const now = { transport_url: setting(conf, 'DEFAULT', 'transport_url') ?? '', database: setting(conf, 'database', 'connection') ?? '' };
  if (command.includes('cell_v2 create_cell')) {
    // Kolla-Ansible asks for the cell at each run, and accepts this refusal.
    const same = deployment.cells.find((c) => c.database === now.database || c.transport_url === now.transport_url);
    if (same) {
      const text = `The specified transport_url and/or database_connection combination already exists for another cell with uuid ${same.uuid}.\n`;
      return { ...printed(text), rc: 2, failed: true, msg: 'Container exited with non-zero return code 2' };
    }
    deployment.cells.push({ name: '', uuid: stableId('the cell of Nova'), ...now });
    return printed('');
  }
  if (command.includes('cell_v2 update_cell')) {
    const cell = deployment.cells.find((c) => c.uuid === option('cell_uuid'))!;
    Object.assign(cell, cell.uuid === NO_CELL ? { database: option('database_connection') } : now);
    return printed('');
  }
  if (args.name === 'mariabackup') return takeBackup(call);
  if (args.name === 'mariadb_wsrep_recovery') return findPosition(call);
  // `nova-manage db sync`, which writes in its log.
  if (!command && /^nova_(api|cell)_bootstrap$/.test(args.name)) return printed('');
  if (deployment.hosts[host.name]!.bare) return prepare(call);
  return absent(`The container ${args.name}`);
}

/** MariaDB starts only to write how far its data goes: `mariadb-recovery` compares this number between the servers. */
function findPosition({ cloud, deployment, host }: Call): Answer {
  const container = deployment.hosts[host.name]!.containers[DATABASE]!;
  const strange = strangeSetting(textOf(deployment, deployment.hosts[host.name]!.files[`${folderOf(DATABASE)}/galera.cnf`]) ?? '');
  if (strange) return exited;
  (container.log ??= []).push({ at: cloud.now(), text: `${logTime(cloud.now())} 0 [Note] WSREP: Recovered position: ${CLUSTER_ID}:${positionOf(cloud.state, host.name)}` });
  return printed('');
}

/** The role gives the backup a user of its own and its files, once `enable_mariabackup` is on and somebody reconfigures. */
const BACKUP_USER = 'the user of the backup';
const exited: Answer = { ...failed('Container exited with non-zero return code 1'), changed: true, rc: 1, stdout: '', stderr: '' };

/** `kolla_mariadb_backup.sh`, of the image `mariadb-server`: names and places are the real ones. The database itself is not simulated. */
function takeBackup({ cloud, deployment, host, args }: Call): Answer {
  if (args.environment?.BACKUP_TYPE !== 'full') return absent('An incremental backup');
  const ready = `${folderOf('mariabackup')}/config.json` in deployment.hosts[host.name]!.files && deployment.created.includes(md5(JSON.stringify(BACKUP_USER)));
  if (!ready) return exited;
  const now = new Date(cloud.now());
  const two = (n: number) => String(n).padStart(2, '0');
  const date = `${two(now.getUTCDate())}-${two(now.getUTCMonth() + 1)}-${now.getUTCFullYear()}-${Math.floor(now.getTime() / 1000)}`;
  const name = `full-${date}/mysqlbackup-${date}.qp.xbc.xbs.gz`;
  writeFile(deployment, host.name, `${BACKUPS}/${name}`, BACKUP_TEXT);
  writeFile(deployment, host.name, `${BACKUPS}/last_full_file`, `/backup//${name}\n`);
  cloud.advance(37);
  return printed('Taking a full backup\n');
}

function container(call: Call): Answer {
  const { bare, docker } = call.deployment.hosts[call.host.name]!;
  if (bare) {
    // The last line of the traceback that the module gives.
    if (!docker) return failed("ModuleNotFoundError: No module named 'docker'");
    const answer = firstSteps(call);
    if (answer) return answer;
  }
  switch (call.args.action) {
    case 'compare_container':
      return compare(call);
    case 'recreate_or_restart_container':
      return startAgain(call);
    case 'start_container':
      return call.args.detach === false ? runOnce(call) : startAgain(call);
  }
  return absent(`The action ${call.args.action} of "kolla_container"`);
}

function containerFacts(call: Call): Answer {
  if (call.args.action === 'get_volumes') {
    const { volumes } = call.deployment.hosts[call.host.name]!;
    return { changed: false, volumes: Object.fromEntries(call.args.name.filter((n: string) => volumes.includes(n)).map((n: string) => [n, { Name: n }])) };
  }
  if (call.args.action !== 'get_containers') return absent(`The action ${call.args.action} of "kolla_container_facts"`);
  const { containers } = call.deployment.hosts[call.host.name]!;
  // Without names, all of them.
  const found = (call.args.name?.length ? ([call.args.name].flat() as string[]) : Object.keys(containers)).filter((n) => containers[n] && isRunning(call, n));
  // Without the name of an image in the simulation, only `nova_libvirt` is asked for.
  const image = (n: string) => imageId(containers[n]!.image_name ?? containers[n]!.image ?? 'nova-libvirt', containers[n]!.rebuilt);
  return { changed: false, containers: Object.fromEntries(found.map((n) => [n, { Name: `/${n}`, Image: image(n), State: { Status: 'running', Running: true } }])) };
}

// ---------------------------------------------------------------- the rest

/** The system of a host, for `once`: a new one has none of what was made in the one before. */
export const systemOf = ({ name, installs }: Host) => (installs ? `${name} ${installs}` : name);

/** Something that is there or not. The first run makes it, the next ones find it. */
export function once({ deployment, dry }: Call, what: unknown): Answer {
  const key = md5(JSON.stringify(what));
  const changed = !deployment.created.includes(key);
  if (changed && !dry) deployment.created.push(key);
  return { changed };
}

/** A module that runs in the container `kolla_toolbox`, against the databases and the APIs. */
function toolbox(call: Call): Answer {
  const { module_name, module_args: a } = call.args;
  if (call.deployment.hosts[call.host.name]!.bare) {
    const answer = askServices(call, module_name, a);
    if (answer) return answer;
  }
  switch (module_name) {
    case 'openstack.cloud.resources': {
      if (a.type !== 'hypervisor') break;
      const known = computes(call.cloud.state);
      return { changed: false, resources: known.map((h) => ({ name: h.name, id: stableId(`hypervisor ${h.name}`) })) };
    }
    case 'openstack.cloud.identity_user':
      once(call, [module_name, a.name]);
      // It gives the password again at each run, and cannot tell whether it is the same.
      return { changed: true };
    case 'mysql_user': {
      if (a.name.startsWith('backup_')) once(call, BACKUP_USER);
      // Two tasks give the same user, and do not log in to the database in the same way.
      // `update_password` is `always` by default: a user that exists takes the new password.
      if (!call.dry && a.state !== 'absent' && a.password) (call.deployment.database_users ??= {})[a.name] = a.password;
      return once(call, [module_name, a.name, a.password, a.host, a.priv]);
    }
    case 'openstack.cloud.catalog_service': {
      const { removed_services: removed = [] } = call.cloud.state;
      if (!removed.includes(a.name)) return once(call, [module_name, a]);
      if (!call.dry) call.cloud.state.removed_services = removed.filter((n) => n !== a.name);
      return { changed: true };
    }
    case 'mysql_db':
    case 'rabbitmq_user':
    case 'openstack.cloud.endpoint':
    case 'openstack.cloud.identity_role':
    case 'openstack.cloud.project':
    case 'openstack.cloud.role_assignment':
      return once(call, [module_name, a]);
  }
  return absent(`The module ${module_name}`);
}

function command(call: Call): Answer {
  const text: string = (call.args._raw_params ?? call.args.cmd ?? '').trim();
  const asked = askSystem(call, text) ?? (call.deployment.hosts[call.host.name]!.bare ? askContainers(call, text) : undefined);
  if (asked) return asked;
  if (/ compute service list .*--service nova-compute$/.test(text)) {
    return printed(JSON.stringify(computes(call.cloud.state).map((h) => ({ Host: h.name }))));
  }
  if (/nova-manage cell_v2 discover_hosts/.test(text)) return printed('');
  // The builds of one release have the same version.
  if (/exec nova_libvirt libvirtd --version$/.test(text)) return printed(LIBVIRT_VERSION);
  if (/ls \/run\/libvirtd\.pid$/.test(text)) return printed('/run/libvirtd.pid\n');
  if (/saslpasswd2 -c -p -a libvirt nova$/.test(text)) return printed('');
  // Nova reads the list of the cells again: nothing to see from outside.
  if (/^kill -HUP .* nova_scheduler`$/.test(text)) return printed('');
  return absent(`The command "${text}"`);
}

const MODULES: Record<string, (call: Call) => Answer> = {
  ...SYSTEM,
  setup: facts,
  wait_for: portAnswers,
  ping: ({ args }) => ({ changed: false, ping: args.data ?? 'pong' }),
  stat,
  file,
  copy,
  slurp,
  kolla_container: container,
  kolla_container_facts: containerFacts,
  kolla_toolbox: toolbox,
  command,
  docker_image_info: ({ args, deployment, host }) => ({ changed: false, images: [{ Id: imageId(args.name, deployment.hosts[host.name]!.rebuilt.includes(shortName(args.name))) }] }),
  modprobe: (call) => once(call, ['modprobe', systemOf(call.host), call.args.name]),
  sysctl: (call) => once(call, ['sysctl', systemOf(call.host), call.args.name, call.args.value]),
  systemd: (call) => (call.args.masked && !call.args.state ? once(call, ['masked', systemOf(call.host), call.args.name]) : unit(call)),
};

/** Runs a module of Ansible on a host. */
export function runModule(cloud: Cloud, name: string, module: string, args: Args, content: string | undefined, dry: boolean): Answer {
  cloud.settle();
  const { deployment, hosts } = cloud.state;
  // The first play also asks the deploy host who it is.
  if (name === 'localhost' && module === 'setup') return factsOf({ ...SYSTEM_FACTS, hostname: 'deploy', nodename: 'deploy', fqdn: 'deploy', user_uid: 1000, user_gid: 1000 });
  const host = hosts.find((h) => h.name === name && !h.away);
  if (name === 'localhost' && module === 'getent') return getent({ args });
  if (name === 'localhost' && module === 'ping') return { changed: false, ping: 'pong' };
  if (!deployment || !host) return { unreachable: true, msg: `Failed to connect to the host via ssh: ssh: Could not resolve hostname ${name}: Name or service not known` };
  const gone = deployment.leaving?.host === name && deployment.leaving.after-- <= 0;
  if (gone || !isUp(host, cloud.now()) || !isReachable(cloud.state, host)) {
    return { unreachable: true, msg: `Failed to connect to the host via ssh: ssh: connect to host ${name} port 22: No route to host` };
  }
  // The real one would ask for a key that it does not know, and wait. Here, nobody hears the question.
  if (host.ssh_key) {
    const changed = host.ssh_key === 'changed' ? 'WARNING: REMOTE HOST IDENTIFICATION HAS CHANGED! ' : '';
    return { unreachable: true, msg: `Failed to connect to the host via ssh: ${changed}Host key verification failed.` };
  }
  deployment.hosts[name]!.reached = true;
  const run = Object.hasOwn(MODULES, module) ? MODULES[module]! : undefined;
  const answer = run ? run({ cloud, deployment, host, args, content, dry }) : absent(`The module "${module}"`);
  tidy(deployment);
  return answer;
}
