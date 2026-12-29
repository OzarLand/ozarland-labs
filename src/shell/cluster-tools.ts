/**
 * How the three control hosts hold together, asked inside their containers: `mariadb` for Galera, `rabbitmqctl` and
 * `rabbitmq-queues` for the queues. The texts are those of the clients of MariaDB 10.11 and of RabbitMQ 4.2.
 */
import { databaseStatus, incoming, isCritical, lastChange, nodeName, runningNodes } from '../engine/cluster.ts';
import { CLUSTER_ID } from '../engine/database.ts';
import type { CloudState, Host } from '../engine/types.ts';
import type { Machine } from './host-tools.ts';
import { fail, out } from './network-tools.ts';
import type { ToolResult } from './network-tools.ts';

const absent = (what: string) => fail(`${what}: not simulated in this lab.`, 1);

/** The queues that the simulation shows: one for each service that waits for orders. */
const QUEUES = ['conductor', 'scheduler', 'compute.compute-1', 'l3_agent', 'dhcp_agent', 'q-plugin'];

/** `options`: those of `docker exec`. With a terminal, the client of MariaDB draws a table. */
export async function askCluster(container: string, program: string, args: string[], m: Machine, options: string[]): Promise<ToolResult | undefined> {
  if (!m.state.cluster) return undefined;
  if (container === 'mariadb' && /^(mariadb|mysql)$/.test(program)) return client(args, m, options.some((o) => /^(-[a-z]*t[a-z]*|--tty)$/.test(o)));
  if (container !== 'rabbitmq') return undefined;
  if (program === 'rabbitmqctl') return rabbitmqctl(args, m);
  if (program === 'rabbitmq-queues') return queues(args, m);
  return undefined;
}

// ---------------------------------------------------------------- mariadb

function client(args: string[], { state, host, now }: Machine, terminal: boolean): ToolResult {
  let user = '';
  let password: string | undefined;
  let query = '';
  for (let i = 0; i < args.length; i++) {
    const [option = '', inline] = args[i]!.split(/=(.*)/s);
    if (option === '--user') user = inline ?? args[++i] ?? '';
    else if (option === '--password') password = inline;
    else if (option === '--execute') query = inline ?? args[++i] ?? '';
    else if (option.startsWith('-u')) user = args[i]!.slice(2) || (args[++i] ?? '');
    else if (option.startsWith('-p')) password = args[i]!.slice(2);
    else if (option.startsWith('-e')) query = args[i]!.slice(2) || (args[++i] ?? '');
    else return absent(`mariadb ${args[i]}`);
  }
  if (user !== 'root' || password !== state.deployment!.database_password) {
    return fail(`ERROR 1045 (28000): Access denied for user '${user || 'mysql'}'@'localhost' (using password: ${password ? 'YES' : 'NO'})`, 1);
  }
  const pattern = /^\s*show\s+(?:global\s+)?status\s+like\s+(['"])([\w%]+)\1\s*;?\s*$/i.exec(query)?.[2];
  if (!pattern) return absent(`mariadb, except to ask -e "SHOW STATUS LIKE 'wsrep_cluster_%'"`);
  const { size, primary, comment } = databaseStatus(state, host.name, now);
  const known: [string, string | number][] = [
    ['wsrep_cluster_size', size],
    ['wsrep_cluster_state_uuid', CLUSTER_ID],
    ['wsrep_cluster_status', primary ? 'Primary' : 'non-Primary'],
    ['wsrep_connected', 'ON'],
    ['wsrep_incoming_addresses', primary ? incoming(state) : ''],
    ['wsrep_last_committed', lastChange(state, host.name, now)],
    ['wsrep_local_state_comment', comment],
    ['wsrep_ready', primary && comment === 'Synced' ? 'ON' : 'OFF'],
  ];
  const wanted = new RegExp(`^${pattern.replaceAll('_', '.').replaceAll('%', '.*')}$`, 'i');
  const rows = known.filter(([name]) => wanted.test(name)).map((r) => r.map(String));
  if (!rows.length) return pattern.startsWith('wsrep') ? out('') : absent(`The status "${pattern}"`);
  const all = [['Variable_name', 'Value'], ...rows];
  if (!terminal) return out(all.map((r) => `${r.join('\t')}\n`).join(''));
  const widths = [0, 1].map((i) => Math.max(...all.map((r) => r[i]!.length)));
  const line = `+${widths.map((w) => '-'.repeat(w + 2)).join('+')}+\n`;
  const text = all.map((r) => `|${r.map((v, i) => ` ${v.padEnd(widths[i]!)} `).join('|')}|\n`);
  return out(`${line}${text[0]}${line}${text.slice(1).join('')}${line}`);
}

// ---------------------------------------------------------------- rabbitmq

const hostOf = (state: CloudState, node: string): Host | undefined => state.hosts.find((h) => h.role === 'control' && nodeName(h.name) === node);

/** Khepri keeps the list of the queues, and needs more than half of the nodes. The words of RabbitMQ in this case were not read. */
const stuck = () => absent('More than half of the nodes of RabbitMQ do not answer. What it says then');

async function rabbitmqctl(args: string[], m: Machine): Promise<ToolResult> {
  const { state, host, now } = m;
  const { members, copies } = state.cluster!.queues;
  const words = args.filter((a) => !a.startsWith('-'));
  const quiet = args.some((a) => /^(-q|--quiet|-s|--silent)$/.test(a));
  const silent = args.some((a) => /^(-s|--silent)$/.test(a));
  const [command = '', ...rest] = words;
  if (args.some((a) => a.startsWith('-') && !/^(-q|--quiet|-s|--silent)$/.test(a))) return absent(`rabbitmqctl ${args.join(' ')}`);
  const running = runningNodes(state, now);
  const say = (banner: string) => (quiet ? '' : `${banner}\n`);
  if (command === 'cluster_status' && !rest.length) {
    const section = (title: string, lines: string[]) => `\n${title}\n\n${lines.join('\n')}\n`;
    const up = [...running].sort();
    return out(
      `${say(`Cluster status of node ${nodeName(host.name)} ...`)}Basics\n\nCluster name: rabbit@control-1\nTotal CPU cores available cluster-wide: ${up.reduce((sum, n) => sum + state.hosts.find((h) => h.name === n)!.vcpus, 0)}\n` +
        section('Disk Nodes', [...members].sort().map(nodeName)) +
        section('Running Nodes', up.map(nodeName)) +
        section('Versions', up.map((n) => `${nodeName(n)}: RabbitMQ 4.2.0 on Erlang 27`)) +
        section('Alarms', ['(none)']) +
        section('Network Partitions', ['(none)']),
    );
  }
  if (command === 'list_queues') {
    const columns = rest.length ? rest : ['name', 'messages'];
    const known: Record<string, (name: string) => string> = {
      name: (n) => n,
      messages: () => '0',
      type: () => 'quorum',
      state: () => (state.cluster!.messages ? 'running' : 'minority'),
      members: () => `[${[...copies].sort().map(nodeName).join(', ')}]`,
      online: () => `[${running.filter((n) => copies.includes(n) && !state.cluster!.queues.empty.includes(n)).sort().map(nodeName).join(', ')}]`,
    };
    const unknown = columns.find((c) => !Object.hasOwn(known, c));
    if (unknown) return absent(`rabbitmqctl list_queues ${unknown}. Here, the columns are ${Object.keys(known).join(', ')}: another one`);
    if (running.length * 2 <= members.length) return stuck();
    const rows = QUEUES.map((q) => columns.map((c) => known[c]!(q)).join('\t'));
    return out(`${say('Timeout: 60.0 seconds ...\nListing queues for vhost / ...')}${silent ? '' : `${columns.join('\t')}\n`}${rows.join('\n')}\n`);
  }
  if (command === 'forget_cluster_node' && rest.length === 1) {
    const node = rest[0]!;
    const banner = say(`Removing node ${node} from the cluster`);
    const target = hostOf(state, node);
    if (target && running.includes(target.name)) {
      return { stdout: banner, stderr: `Error:\nRabbitMQ on node ${node} must be stopped with 'rabbitmqctl -n ${node} stop_app' before it can be removed\n`, exitCode: 69 };
    }
    if (!target || !members.includes(target.name)) return absent(`rabbitmqctl forget_cluster_node, for a node that the cluster does not know (${node})`);
    if (running.length * 2 <= members.length) return stuck();
    await m.act('queues-forget', target.name);
    return out(banner);
  }
  return absent(`rabbitmqctl ${args.join(' ')}`);
}

async function queues(args: string[], m: Machine): Promise<ToolResult> {
  const { state, host, now } = m;
  const { members, copies } = state.cluster!.queues;
  const [command = '', node = '', strategy, ...more] = args;
  const mine = nodeName(host.name);
  if (command === 'check_if_node_is_quorum_critical' && args.length === 1) {
    const banner = `Checking if node ${mine} is critical for quorum of any queues/streams ...\n`;
    if (!isCritical(state, now)) return out(`${banner}Node ${mine} reported no queues/streams with minimum quorum\n`);
    const lines = QUEUES.map((q) => `queue '${q}' in vhost '/' will become unavailable if node ${mine} stops\n`);
    return { stdout: banner, stderr: `Error:\n${lines.join('')}`, exitCode: 69 };
  }
  const target = hostOf(state, node);
  if ((command !== 'grow' || strategy !== 'all' || more.length) && (command !== 'shrink' || strategy)) return absent(`rabbitmq-queues ${args.join(' ')}`);
  const running = runningNodes(state, now);
  if (!target || (command === 'grow' && !running.includes(target.name))) return absent(`rabbitmq-queues ${command}, for a node that does not run in the cluster (${node})`);
  if (!state.cluster!.messages || running.length * 2 <= members.length) return stuck();
  const banner = command === 'grow' ? `Growing all quorum queues on ${node}...\n` : `Shrinking quorum queues on ${node}...\n`;
  const changes = copies.includes(target.name) !== (command === 'grow');
  const size = copies.length + (command === 'grow' ? 1 : -1);
  await m.act(command === 'grow' ? 'queues-grow' : 'queues-shrink', target.name);
  return out(`${banner}vhost\tname\tsize\tresult\n${changes ? QUEUES.map((q) => `/\t${q}\t${size}\tok\n`).join('') : ''}`);
}
