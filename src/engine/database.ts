/** MariaDB on the control host: it runs or not, and what it writes in its log. What it holds is not simulated. */
import { textOf } from './deployed.ts';
import { attempts } from './cluster.ts';
import type { CloudState, DeployedContainer, Deployment } from './types.ts';

export const DATABASE = 'mariadb';
export const DATABASE_LOG = '/var/log/kolla/mariadb/mariadb.log';
/** `RestartSec` of its unit: `docker_client_timeout` shared between the attempts, less one second. */
const AGAIN = 11_000;

/** The variables of the file of Kolla-Ansible, and those that people add to it most. */
const KNOWN = `basedir bind_address port ssl_ca ssl_cert ssl_key log_error log_bin binlog_format expire_logs_days default_storage_engine innodb_autoinc_lock_mode
collation_server init_connect character_set_server datadir wsrep_cluster_address wsrep_provider_options wsrep_node_address wsrep_sst_receive_address wsrep_provider
wsrep_cluster_name wsrep_node_name wsrep_sst_method wsrep_sst_auth wsrep_slave_threads wsrep_on wsrep_notify_cmd max_connections key_buffer_size max_heap_table_size
tmp_table_size innodb_buffer_pool_size innodb_flush_log_at_trx_commit innodb_log_file_size innodb_lock_schedule_algorithm pid_file max_allowed_packet wait_timeout
interactive_timeout connect_timeout net_read_timeout net_write_timeout max_connect_errors open_files_limit table_open_cache thread_cache_size slow_query_log
slow_query_log_file long_query_time innodb_file_per_table innodb_flush_method innodb_io_capacity innodb_lock_wait_timeout innodb_log_buffer_size
innodb_read_io_threads innodb_write_io_threads max_binlog_size sync_binlog skip_name_resolve performance_schema query_cache_size query_cache_type sort_buffer_size
join_buffer_size read_buffer_size read_rnd_buffer_size`.split(/\s+/);

/** How many letters to add, to remove or to change. */
function distance(a: string, b: string): number {
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) next.push(Math.min(row[j]! + 1, next[j - 1]! + 1, row[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1)));
    row = next;
  }
  return row[b.length]!;
}

/** A setting for the server that MariaDB does not know. `misspelled`: almost one of its variables. Of the others, the simulation cannot say. */
export function strangeSetting(text: string): { line: string; misspelled: boolean } | undefined {
  let section = '';
  for (const line of text.split('\n').map((l) => l.trim())) {
    if (!line || /^[#;!]/.test(line)) continue;
    const title = /^\[(.+)\]$/.exec(line)?.[1];
    if (title) section = title;
    if (title || section !== 'mysqld') continue;
    const [, key = '', value] = /^([^\s=]+)\s*(?:=\s*(.*))?$/.exec(line) ?? [];
    const name = key.replaceAll('-', '_');
    if (KNOWN.includes(name)) continue;
    return { line: value === undefined ? key : `${key}=${value}`, misspelled: KNOWN.some((k) => distance(k, name) <= 2) };
  }
  return undefined;
}

const fileOf = (d: Deployment, c: DeployedContainer) => textOf(d, c.loaded['/etc/mysql/my.cnf']) ?? '';

export const logTime = (at: number) => new Date(at).toISOString().slice(0, 19).replace('T', ' ');
/** The cluster, and the number of its last change. Both are invented. */
export const CLUSTER_ID = '6f1c2a3e-e2f4-11f1-9a0b-3a1b6d0c7e55';
export const POSITION = `${CLUSTER_ID}:48213`;
const START = "/usr/sbin/mariadbd: ready for connections.";

export const readyLine = (at: number) => ({ at, text: `${logTime(at)} 0 [Note] ${START}` });

/** Its container has just started: it goes on, or stops at once, and its unit starts it again. */
export function databaseStarted(d: Deployment, container: DeployedContainer, now: number): void {
  const strange = strangeSetting(fileOf(d, container));
  delete container.failing_since;
  if (strange?.misspelled) {
    container.failing_since = now;
    container.stopped_at = now;
  } else (container.log ??= []).push(readyLine(now));
}

export function databaseStopped(container: DeployedContainer, now: number): void {
  delete container.waiting;
  if (container.failing_since !== undefined) delete container.failing_since;
  else (container.log ??= []).push(...['(initiated by: unknown): Normal shutdown', ': Shutdown complete'].map((text) => ({ at: now, text: `${logTime(now)} 0 [Note] /usr/sbin/mariadbd${text.startsWith(':') ? '' : ' '}${text}` })));
}

/** The last time that a container which cannot start has stopped. */
export const lastFailure = (since: number, now: number) => now - ((now - since) % AGAIN);

/** The text of its log: what it wrote, and its last attempts. */
export function databaseLog(d: Deployment, container: DeployedContainer, now: number): string {
  const lines = (container.log ?? []).filter((l) => l.at <= now).map((l) => l.text);
  if (container.waiting) for (const { at, lines: said } of attempts(container, now)) lines.push(...said.map((text) => `${logTime(at)} 0 ${text}`));
  else if (container.failing_since !== undefined) {
    const last = lastFailure(container.failing_since, now);
    const { line } = strangeSetting(fileOf(d, container))!;
    for (const at of [3, 2, 1, 0].map((n) => last - n * AGAIN).filter((t) => t >= container.failing_since!)) {
      lines.push(`${logTime(at)} 0 [ERROR] /usr/sbin/mariadbd: unknown variable '${line}'`, `${logTime(at)} 0 [ERROR] Aborting`);
    }
  }
  return lines.map((l) => `${l}\n`).join('');
}

/** In the other labs, nobody sees where the database is: it answers. */
export function databaseAnswers({ deployment, cluster }: Pick<CloudState, 'deployment' | 'cluster'>): boolean {
  if (cluster) return cluster.database.primary;
  if (!deployment?.in_service) return true;
  return Object.values(deployment.hosts).every(({ containers: c }) => !c[DATABASE]?.stopped_at);
}
