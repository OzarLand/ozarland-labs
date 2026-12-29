/**
 * A first deployment: the containers of all the services of OpenStack, on servers that had none.
 * Each service is there or not, and what needs another one fails without it. None of them does its real work: what
 * answers to `openstack` is in the other files, and a service answers once its container is there (`endpoints`).
 */
import { makeBridge, plugCard } from './switches.ts';
import { isDeployed, textOf } from './deployed.ts';
import { agentOf, hostAddress, operate } from './hosts.ts';
import { databaseStatus, positionOf } from './cluster.ts';
import { DATABASE, databaseStopped } from './database.ts';
import { inHttps } from './certificates.ts';
import { shortName, usualImage } from './containers.ts';
import type { Service } from './http.ts';
import type { Answer, Args, Call } from './kolla.ts';
import type { CloudState, DeployedContainer } from './types.ts';
import { absent, failed, once, printed, systemOf } from './kolla.ts';

const place = ({ deployment, host }: Call) => deployment.hosts[host.name]!;
const running = (containers: Record<string, DeployedContainer>) => Object.keys(containers).filter((name) => !containers[name]!.stopped_at);
const has = (call: Call, container: string) => running(place(call).containers).includes(container);

/** Does the cloud itself hold this address, since `keepalived` runs? */
export function cloudHolds(state: CloudState, address: string): boolean {
  if (!state.deployment) return false;
  return holdsAddress(state) && internalAddress({ deployment: state.deployment }) === address;
}

/** The services of OpenStack that Kolla-Ansible deploys here: the container that answers, and its port. */
const ENDPOINTS: [Service, container: string, port: number][] = [
  ['identity', 'keystone', 5000],
  ['image', 'glance_api', 9292],
  ['compute', 'nova_api', 8774],
  ['network', 'neutron_server', 9696],
  ['placement', 'placement_api', 8780],
  ['volume', 'cinder_api', 8776],
];

/** The addresses of the services, when the learner deploys the cloud. Only those that run. */
export function endpoints(state: CloudState): Partial<Record<Service, string>> | undefined {
  if (!isDeployed(state)) return undefined;
  const call = { deployment: state.deployment! };
  const there = behindAll(state);
  if (!there.includes('haproxy') || !holdsAddress(state)) return {};
  const found = ENDPOINTS.filter(([, container]) => there.includes(container));
  return Object.fromEntries(found.map(([service, , port]) => [service, `${inHttps(state) ? 'https' : 'http'}://${internalAddress(call)}:${port}`]));
}

/** HAProxy knows this service since its last start. Kolla-Ansible writes the file of a new service, and restarts HAProxy only in some runs. */
export function isServed(state: CloudState, service: Service): boolean {
  const container = ENDPOINTS.find(([name]) => name === service)![1];
  if (container !== 'cinder_api') return true;
  return Object.values(state.deployment!.hosts).some((h) => `/etc/haproxy/services.d/${frontendFile(container)}` in (h.containers.haproxy?.loaded ?? {}));
}

const frontendFile = (container: string) => `${container.replaceAll('_', '-')}.cfg`;

/** What HAProxy says of the services that it knows: the prechecks look for their names. */
function haproxyStat(call: Call): string {
  const files = Object.keys(place(call).containers.haproxy!.loaded).filter((f) => f.startsWith('/etc/haproxy/services.d/'));
  const names = files.map((f) => f.split('/').at(-1)!.replace('.cfg', '').replaceAll('-', '_'));
  return ['# pxname,svname', ...names.flatMap((n) => [`${n}_front,FRONTEND`, `${n}_back,BACKEND`]), ''].join('\n');
}

/** All the containers that run. With several control hosts, one of them may be off. */
const behindAll = ({ deployment, hosts, cluster }: CloudState) =>
  Object.entries(deployment!.hosts).flatMap(([name, h]) => (cluster && hosts.find((x) => x.name === name)?.power !== 'on' ? [] : running(h.containers)));

/** Somebody has the internal address of the cloud. */
const holdsAddress = (state: CloudState) => (state.cluster ? state.cluster.address !== null : behindAll(state).includes('keepalived'));

/** The containers behind an address: those of its host, or those of all when it is the internal address of the cloud. */
function behind({ cloud, deployment }: Call, address: string): string[] {
  const owner = cloud.state.hosts.find((h) => hostAddress(cloud.state, h) === address);
  if (owner) return running(deployment.hosts[owner.name]!.containers);
  return holdsAddress(cloud.state) ? behindAll(cloud.state) : [];
}

const isOf = ({ cloud }: Call, address: string) => cloud.state.hosts.some((h) => hostAddress(cloud.state, h) === address);

function databaseAnswers(call: Call, address: string): boolean {
  const there = behind(call, address);
  return there.includes('mariadb') && call.cloud.state.cluster?.database.primary !== false && (isOf(call, address) || there.includes('proxysql'));
}

export const internalAddress = ({ deployment }: Pick<Call, 'deployment'>) => {
  for (const { files } of Object.values(deployment.hosts)) {
    const found = /virtual_ipaddress \{\s+([\d.]+)/.exec(textOf(deployment, files['/etc/kolla/keepalived/keepalived.conf']) ?? '')?.[1];
    if (found) return found;
  }
  return '';
};

/** Which container listens on a port (`ansible/group_vars/all` of Kolla-Ansible 22.2.0). */
const PORTS: Record<string, string> = { 3306: 'mariadb', 6032: 'proxysql', 8023: 'keystone_ssh', 61313: 'haproxy' };

/** `wait_for`: a port that must be free, or one that must answer. */
export function portAnswers(call: Call): Answer {
  const { port, host = '127.0.0.1', state = 'started' } = call.args;
  const listens = PORTS[port];
  if (state === 'stopped') return { changed: false, port, state };
  if (!listens || !place(call).bare) return absent('The module "wait_for"');
  if (behind(call, host).includes(listens)) return { changed: false, port, state };
  return failed(`Timeout when waiting for ${call.args.search_regex ? 'search string MariaDB in ' : ''}${host}:${port}`);
}

const RABBITMQ = '4.2.0';

export function keepImage(call: Call): boolean {
  const { images } = place(call);
  const known = images.includes(call.args.image);
  if (!known && !call.dry) {
    images.push(call.args.image);
    const image = shortName(call.args.image);
    if (call.deployment.new_builds.includes(image)) place(call).rebuilt.push(image);
  }
  return !known;
}

/** A registry of the island has only its deliveries. The public one has the usual tag. */
export function inRegistry({ deployment: { registry }, args: { image } }: Call): boolean {
  return !registry || image === usualImage(shortName(image)) || registry.tags.some((tag) => image === `${registry.address}/${shortName(image)}:${tag}`);
}

/** `pull` looks at the registry even when the image is there: the same tag may have a new build. */
function pullImage(call: Call): boolean {
  const { images, rebuilt } = place(call);
  const image = shortName(call.args.image);
  const renewed = images.includes(call.args.image) && call.deployment.new_builds.includes(image) && !rebuilt.includes(image);
  if (renewed && !call.dry) rebuilt.push(image);
  return keepImage(call) || renewed;
}

/** What Docker does before a container runs. */
export function firstSteps(call: Call): Answer | undefined {
  const { action, name } = call.args;
  switch (action) {
    case 'pull_image':
      if (!inRegistry(call)) return failed(`The requested image does not exist: ${call.args.image}`);
      return { changed: pullImage(call), result: true };
    case 'create_volume': {
      const { volumes } = place(call);
      const known = volumes.includes(name);
      if (!known && !call.dry) volumes.push(name);
      return { changed: !known };
    }
    case 'stop_and_remove_container': {
      const known = name in place(call).containers;
      if (known && !call.dry) delete place(call).containers[name];
      return { changed: known };
    }
    case 'stop_container': {
      if (place(call).containers[name]?.stopped_at) return { changed: false };
      if (!has(call, name)) return call.args.ignore_missing ? { changed: false } : failed(`No such container: ${name} to stop.`);
      if (call.dry) return { changed: true };
      if (!call.deployment.in_service) delete place(call).containers[name];
      else {
        const { cloud, host } = call;
        const now = cloud.now();
        if (name === agentOf(host).container || host.helpers[name]) operate(cloud, host.name, 'unit-stop', name);
        const kept = place(call).containers[name]!;
        if (name === DATABASE) databaseStopped(kept, now);
        kept.stopped_at = now;
      }
      return { changed: true };
    }
  }
  return undefined;
}

/** The containers that prepare a service and stop: its tables in the database, its keys, the first files of MariaDB. */
export function prepare(call: Call): Answer {
  const { name } = call.args;
  keepImage(call);
  // Never shown: it only has to be the version that runs.
  if (name === 'rabbitmq_version_check') return printed(RABBITMQ);
  if (name === 'bootstrap_mariadb' || /fernet_setup/.test(call.args.command ?? '')) return printed('');
  if (!/bootstrap/.test(name)) return absent(`The container ${name}`);
  if (databaseAnswers(call, internalAddress(call))) return printed('');
  return { ...failed('Container exited with non-zero return code 1'), rc: 1, stderr: "Can't connect to MySQL server\n", stdout: '' };
}

/** The modules that go through the container `kolla_toolbox`. Nothing when the service answers. */
export function askServices(call: Call, module: string, a: Args): Answer | undefined {
  if (!has(call, 'kolla_toolbox')) return failed('kolla_toolbox container is missing or not running!');
  if (module.startsWith('mysql_')) {
    const { state } = call.cloud;
    const asked = state.cluster && state.hosts.find((h) => hostAddress(state, h) === a.login_host);
    // Each server says how it is, even without the others.
    if (asked && /wsrep_local_state_comment/.test(a.query ?? '') && behind(call, a.login_host).includes('mariadb')) {
      return { changed: false, query_result: [[{ Variable_name: 'wsrep_local_state_comment', Value: databaseStatus(state, asked.name, call.cloud.now()).comment }]] };
    }
    if (!databaseAnswers(call, a.login_host)) {
      return failed(`unable to connect to database, check login_user and login_password are correct. Exception message: (2003, "Can't connect to MySQL server on '${a.login_host}'")`);
    }
    // The database keeps the password that it was made with. A new `passwords.yml` does not change it.
    const { login_user: user, login_password: password } = a;
    if (password !== (call.deployment.database_password ??= password)) {
      return failed(`unable to connect to database, check login_user and login_password are correct. Exception message: (1045, "Access denied for user '${user}'@'${call.host.name}' (using password: YES)")`);
    }
    if (module === 'mysql_variables') return once(call, [module, a]);
    if (module !== 'mysql_query') return undefined;
    if (/wsrep_local_state_comment/.test(a.query)) return { changed: false, query_result: [[{ Variable_name: 'wsrep_local_state_comment', Value: 'Synced' }]] };
    if (/wsrep_evs_state/.test(a.query)) return { changed: false, query_result: [[{ Variable_name: 'wsrep_evs_state', Value: 'OPERATIONAL' }]] };
    if (a.query === 'SHOW DATABASES;') return { changed: false, query_result: [[]] };
    return absent(`The query "${a.query}"`);
  }
  if (module.startsWith('rabbitmq_') && !has(call, 'rabbitmq')) return failed('Error: unable to perform an operation on node. The container rabbitmq is not running.');
  // Before a restart, this node gives its work to the others.
  if (module.endsWith('rabbitmq_upgrade') && call.cloud.state.cluster) return { changed: true };
  if (module.startsWith('openstack.')) {
    const there = behind(call, internalAddress(call));
    if (!there.includes('keystone') || !there.includes('haproxy')) return failed('Failed to discover available identity versions: unable to establish a connection to Keystone.');
  }
  if (/^openvswitch_(db|bridge|port)$/.test(module)) {
    if (!has(call, 'openvswitch_db')) return failed('ovs-vsctl: unix:/var/run/openvswitch/db.sock: database connection failed (No such file or directory)');
    if (module === 'openvswitch_bridge' && a.state !== 'absent') return { changed: makeBridge(call.cloud.state, call.host.name, a.bridge, call.dry) };
    if (module === 'openvswitch_port' && a.state !== 'absent') {
      const plugged = plugCard(call.cloud.state, call.host.name, a.bridge, a.port, call.dry);
      return 'error' in plugged ? { ...failed(plugged.error), rc: 1, stderr: `${plugged.error}\n`, stdout: '' } : plugged;
    }
    // What must go away was never there.
    return a.state === 'absent' ? { changed: false } : once(call, [module, systemOf(call.host), a]);
  }
  return undefined;
}

/** Commands inside a container that has just started. */
export function askContainers(call: Call, text: string): Answer | undefined {
  if (/^echo "show stat" \| docker exec -i haproxy socat unix-connect:\S+ stdio$/.test(text)) return has(call, 'haproxy') ? printed(haproxyStat(call)) : failed('No such container: haproxy');
  if (/^cp \S+\/mariadb\.log \/tmp\/mariadb_tmp\.log$/.test(text)) return printed('');
  if (/^awk .*Recovered position.*\/tmp\/mariadb_tmp\.log$/.test(text)) return printed(String(positionOf(call.cloud.state, call.host.name)));
  // Is another server further than this one?
  const [, mine, other] = /^if \[\[ ! -z (\d+) && ! -z (\d+) .*\1 -lt \2 \]\]; then echo \2; fi$/s.exec(text) ?? [];
  if (mine) return printed(Number(mine) < Number(other) ? `${other}\n` : '');
  const inside = /^docker exec (?:-\S+ )*(\S+) (.*)$/.exec(text);
  if (!inside) return /sysctl -n net\.ipv6\.conf\.all\.disable_ipv6$/.test(text) ? printed('0') : undefined;
  const [, name = '', line = ''] = inside;
  if (!has(call, name)) return { ...failed('non-zero return code'), rc: 1, stdout: '', stderr: `Error response from daemon: No such container: ${name}` };
  if (name === 'kolla_toolbox' && line === 'ansible --version') return printed('ansible [core 2.20.12]');
  if (name === 'rabbitmq' && line === 'rabbitmqctl --version') return printed(RABBITMQ);
  // The prechecks refuse the queues of another type, which Kolla-Ansible no longer makes.
  if (name === 'rabbitmq' && line === 'rabbitmqctl list_queues --silent name type --formatter json') return printed('[{"name":"conductor","type":"quorum"}]');
  if (name === 'rabbitmq' && /^rabbitmqctl (wait|enable_feature_flag|list_policies) /.test(line)) return printed('');
  // Before a restart: the container goes on, and its queues are not simulated.
  if (name === 'rabbitmq' && line === 'rabbitmqctl stop_app') return printed(`Stopping rabbit application on node rabbit@${call.host.name} ...\n`);
  if (name === 'keystone_fernet' && line.endsWith('fernet-push.sh')) return printed('');
  if (name === 'keystone' && line.startsWith('kolla_keystone_bootstrap ')) return printed(JSON.stringify({ failed: false, ...once(call, 'the first account of Keystone') }));
  if (name === 'openvswitch_db' && line === 'ovs-vsctl --no-wait show') return printed('');
  return undefined;
}

/** Glance enters the database with the password of the file that it runs with. */
export function glanceEnters(state: CloudState): boolean {
  const { deployment } = state;
  const wanted = deployment?.database_users?.glance;
  const file = Object.values(deployment?.hosts ?? {}).map((h) => h.containers.glance_api?.loaded['/etc/glance/glance-api.conf']).find(Boolean);
  if (!wanted || !file) return true;
  return new RegExp(`^connection = \\S+://glance:([^@]*)@`, 'm').exec(textOf(deployment!, file) ?? '')?.[1] === wanted;
}
