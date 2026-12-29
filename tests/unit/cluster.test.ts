import { beforeEach, expect, it } from 'vitest';
import { parse } from 'yaml';
import { readFileSync } from 'node:fs';
import { viewOf } from '../../src/checker/view.ts';
import { buildCloud, changeCloud } from '../../src/engine/build.ts';
import type { CloudChanges, CloudDescription } from '../../src/engine/build.ts';
import { Cloud } from '../../src/engine/cloud.ts';
import { databaseRestarted, routerHost } from '../../src/engine/cluster.ts';
import { ETC, emptyHost, newDeployment, writeFile } from '../../src/engine/deployed.ts';
import { operate, serviceUp } from '../../src/engine/hosts.ts';
import type { HostAction } from '../../src/engine/hosts.ts';
import { stableId } from '../../src/engine/ids.ts';

const NOW = Date.now();
const three = parse(readFileSync(new URL('../../clouds/three-controllers.yaml', import.meta.url), 'utf8')) as CloudDescription;
const CONTROL = ['control-1', 'control-2', 'control-3'];
const PARTS = ['keepalived', 'haproxy', 'proxysql', 'mariadb', 'rabbitmq', 'nova_scheduler', 'neutron_l3_agent', 'neutron_dhcp_agent', 'neutron_metadata_agent', 'keystone', 'neutron_server'];
let cloud: Cloud;

function start(changes: CloudChanges = {}): void {
  const names = ['compute-1', 'compute-2', ...CONTROL];
  const deployment = newDeployment(names);
  for (const name of names) {
    emptyHost(deployment, name);
    const parts = CONTROL.includes(name) ? PARTS : ['nova_compute'];
    for (const part of parts) {
      deployment.hosts[name]!.containers[part] = { params: '', loaded: {}, started_at: null };
      writeFile(deployment, name, `${ETC}/${part.replaceAll('_', '-')}/config.json`, '{}');
    }
    if (parts === PARTS) writeFile(deployment, name, `${ETC}/keepalived/keepalived.conf`, 'virtual_ipaddress {\n 192.0.2.5 dev ens3\n}');
  }
  cloud = new Cloud(buildCloud(changeCloud(three, changes), NOW, { deployment, files: {} }), () => NOW);
}
const act = (action: HostAction, ...names: string[]) => names.forEach((n) => operate(cloud, n, action));
const view = () => viewOf(cloud.state).control[0]!;
beforeEach(() => start());

it('starts with the address on the last one, and three of everything', () => {
  expect(view()).toEqual({ name: 'control', address: 'control-3', database: 3, queues: 3, messages: true, lost: [] });
});

it('moves the address of a dead server, and leaves it there when the server comes back', () => {
  act('power-cut', 'control-3');
  expect(view()).toMatchObject({ address: 'control-2', database: 2, queues: 2, messages: true });
  act('power-on', 'control-3');
  cloud.advance(60);
  expect(view()).toMatchObject({ address: 'control-2', database: 3, queues: 3, lost: [] });
});

it('counts again after a clean stop, but the queues do not', () => {
  act('power-off', 'control-3', 'control-2');
  expect(view()).toMatchObject({ address: 'control-1', database: 1, queues: 1, messages: false, lost: ['messages'] });
  cloud.advance(90);
  expect(cloud.state.hosts.filter((h) => serviceUp(h, cloud.now()))).toEqual([]);
  act('power-on', 'control-2');
  cloud.advance(60);
  expect(view()).toMatchObject({ database: 2, messages: true });
  expect(serviceUp(cloud.state.hosts[0]!, cloud.now())).toBe(true);
});

it('loses the database when two servers die, and finds it again when all are back', () => {
  act('power-cut', 'control-1', 'control-2');
  expect(view()).toMatchObject({ database: 0, messages: false });
  act('power-on', 'control-1', 'control-2');
  cloud.advance(90);
  expect(view()).toMatchObject({ database: 3, messages: true });
});

it('comes back alone when the three lose their power at once, and not after three clean stops', () => {
  act('power-cut', ...CONTROL);
  act('power-on', ...CONTROL);
  cloud.advance(90);
  expect(view().database).toBe(3);
  act('power-off', ...CONTROL);
  act('power-on', ...CONTROL);
  cloud.advance(900);
  expect(view()).toMatchObject({ database: 0, messages: true });
  // `mariadb-recovery` starts one with `--wsrep-new-cluster`: the others, which were waiting, join it.
  Object.assign(cloud.state.deployment!.hosts['control-3']!.containers, { mariadb: { params: '', loaded: {}, started_at: cloud.now() } });
  databaseRestarted(cloud.state, 'control-3', true, cloud.now());
  cloud.advance(30);
  expect(view().database).toBe(3);
});

it('finds the last server that was turned off with the newest data', () => {
  start({ control_hosts: CONTROL.map((name) => ({ name, fault: 'turned-off-and-on' as const })) });
  const { position } = cloud.state.cluster!.database;
  expect(position['control-3']! - position['control-2']!).toBe(120);
  expect(position['control-2']! - position['control-1']!).toBe(120);
  expect(view()).toMatchObject({ database: 0, address: 'control-3' });
});

it('leaves the router on a dead server, and moves the DHCP service after a while', () => {
  act('power-cut', 'control-1');
  cloud.advance(120);
  const [net] = viewOf(cloud.state).network;
  expect(net).toMatchObject({ dhcp_hosts: ['control-1'] });
  cloud.advance(40);
  cloud.advance(5);
  expect(viewOf(cloud.state).network[0]).toMatchObject({ dhcp: true, dhcp_hosts: ['control-2'] });
  expect(viewOf(cloud.state).router[0]).toMatchObject({ host: 'control-1' });
  expect(view().lost).toEqual(['router']);
});

it('moves a router by hand, with the words of Neutron', () => {
  const [router] = cloud.state.routers;
  const agent = (name: string) => stableId(`L3 agent ${name}`);
  const login = cloud.handle('POST', 'http://192.0.2.5:5000/v3/auth/tokens', {}, JSON.stringify({ auth: { identity: { methods: ['password'], password: { user: { name: 'admin', domain: { id: 'default' }, password: 'lab' } } }, scope: { project: { name: 'admin', domain: { id: 'default' } } } } }));
  const headers = { 'X-Auth-Token': login.headers['X-Subject-Token'] ?? login.headers['x-subject-token'] ?? '' };
  const ask = (method: string, path: string, body?: object) => cloud.handle(method, `http://192.0.2.5:9696/v2.0/agents/${path}`, headers, body ? JSON.stringify(body) : null);
  const taken = ask('POST', `${agent('control-2')}/l3-routers`, { router_id: router!.id });
  expect(taken.status).toBe(409);
  expect(taken.body).toContain(`has been already hosted by the L3 Agent ${agent('control-1')}`);
  expect(ask('DELETE', `${agent('control-1')}/l3-routers/${router!.id}`).status).toBe(204);
  expect(ask('POST', `${agent('control-2')}/l3-routers`, { router_id: router!.id })).toMatchObject({ status: 201, body: 'null' });
  expect(viewOf(cloud.state).router[0]).toMatchObject({ host: 'control-2' });
  // It needs a moment to make the router.
  expect(routerHost(cloud.state, router!.id, cloud.now())).toBeUndefined();
  cloud.advance(5);
  expect(routerHost(cloud.state, router!.id, cloud.now())?.name).toBe('control-2');
  expect(JSON.parse(ask('GET', `${agent('control-2')}/l3-routers`).body).routers).toHaveLength(1);
});
