import { beforeEach, expect, it } from 'vitest';
import { parse } from 'yaml';
import { readFileSync } from 'node:fs';
import { buildCloud, changeCloud } from '../../src/engine/build.ts';
import type { CloudDescription } from '../../src/engine/build.ts';
import { Cloud } from '../../src/engine/cloud.ts';
import { agentRuns, domains, isUp, operate, serviceUp } from '../../src/engine/hosts.ts';
import type { HostFault } from '../../src/engine/hosts.ts';
import { Shell } from '../../src/shell/shell.ts';

const NOW = Date.now();
const small = parse(readFileSync(new URL('../../clouds/small-cloud.yaml', import.meta.url), 'utf8')) as CloudDescription;
let cloud: Cloud;

function start(fault?: HostFault, admin = true): void {
  const vm = { image: 'cirros', flavor: 'm1.small', network: 'private', host: 'compute-1', status: 'ACTIVE' as const };
  const changes = {
    admin,
    hosts: [{ name: 'compute-1', ...(fault ? { fault } : {}) }],
    servers: [
      { ...vm, name: 'web', address: '10.0.0.11' },
      { ...vm, name: 'db', address: '10.0.0.12' },
    ],
  };
  cloud = new Cloud(buildCloud(changeCloud(small, changes), NOW), () => NOW);
}
const host = () => cloud.state.hosts[0]!;
const web = () => cloud.state.servers.find((s) => s.name === 'web')!;
const up = () => serviceUp(host(), cloud.now());
const running = (at = host()) => domains(cloud.state, at).filter((d) => d.running).length;

function call(method: string, path: string, body?: unknown) {
  const admin = cloud.state.users.find((u) => u.admin)!;
  cloud.state.tokens = [{ id: 'token', user_id: admin.id }];
  const headers = { 'X-Auth-Token': 'token', 'OpenStack-API-Version': 'compute 2.103' };
  const answer = cloud.handle(method, `http://cloud.lab/compute/v2.1${path}`, headers, body ? JSON.stringify(body) : null);
  return { status: answer.status, body: answer.body ? JSON.parse(answer.body) : null };
}
const act = (body: unknown) => call('POST', `/servers/${web().id}/action`, body);

function shell(): Shell {
  const lab = {
    edit: async () => {},
    runClient: async () => ({ stdout: '', stderr: '', code: 0, files: {} }),
    advance: async (seconds: number) => cloud.advance(seconds),
    operate: async (name: string, action: Parameters<typeof operate>[2]) => operate(cloud, name, action),
    state: () => cloud.state,
  };
  return new Shell(lab, {});
}

beforeEach(() => start());

it('says that a service is down after a minute of silence, and up again after a start', () => {
  expect(up()).toBe(true);
  operate(cloud, 'compute-1', 'unit-stop');
  cloud.advance(59);
  expect(up()).toBe(true);
  cloud.advance(2);
  expect(up()).toBe(false);
  expect(running()).toBe(2);
  operate(cloud, 'compute-1', 'unit-start');
  expect(up()).toBe(false);
  cloud.advance(6);
  expect(up()).toBe(true);
});

it('starts a container again when it is stopped behind the back of systemd', () => {
  operate(cloud, 'compute-1', 'container-stop');
  expect(agentRuns(host(), cloud.now())).toBe(false);
  cloud.advance(12);
  expect(agentRuns(host(), cloud.now())).toBe(true);
});

it('only repairs a lost connection with a restart', () => {
  start('agent-cut-off');
  expect(up()).toBe(false);
  operate(cloud, 'compute-1', 'unit-start');
  operate(cloud, 'compute-1', 'container-start');
  cloud.advance(10);
  expect(up()).toBe(false);
  operate(cloud, 'compute-1', 'unit-restart');
  cloud.advance(10);
  expect(up()).toBe(true);
});

it('keeps the orders for a VM until the agent of its host is back', () => {
  start('agent-stopped');
  expect(act({ 'os-stop': null }).status).toBe(202);
  cloud.advance(600);
  expect(web().vm_state).toBe('active');
  operate(cloud, 'compute-1', 'unit-start');
  cloud.advance(10);
  expect(web().vm_state).toBe('stopped');
});

it('puts no new VM on a host that is down', () => {
  start('agent-stopped');
  const network = cloud.state.networks.find((n) => n.name === 'private')!;
  network.shared = true;
  const asked = { name: 'new', imageRef: web().image_id, flavorRef: '2', networks: [{ uuid: network.id }] };
  for (let i = 0; i < 3; i++) call('POST', '/servers', { server: asked });
  cloud.advance(20);
  expect(cloud.state.servers.filter((s) => s.name === 'new').map((s) => s.host)).toEqual(Array(3).fill('compute-2'));
});

it('refuses to evacuate a host that is up', () => {
  const { status, body } = act({ evacuate: {} });
  expect([status, body.badRequest.message]).toEqual([400, 'Compute service of compute-1 is still in use.']);
});

it('lets a living host be evacuated, and the VM then runs twice', () => {
  start('agent-stopped');
  expect(act({ evacuate: {} }).status).toBe(200);
  cloud.advance(15);
  expect(web()).toMatchObject({ host: 'compute-2', vm_state: 'stopped' });
  expect(host().ran_twice).toBe(true);
  expect(running()).toBe(2);
  // Nova does not take the host back before its agent has cleaned up.
  const service = call('GET', '/os-services').body.services[0].id;
  expect(call('PUT', `/os-services/${service}`, { forced_down: false }).status).toBe(400);
  operate(cloud, 'compute-1', 'unit-start');
  cloud.advance(10);
  expect(running()).toBe(1);
  expect(host().ran_twice).toBe(true);
  expect(call('PUT', `/os-services/${service}`, { forced_down: false }).status).toBe(200);
});

it('evacuates a host without power safely', () => {
  start('no-power');
  expect(isUp(host(), cloud.now())).toBe(false);
  operate(cloud, 'compute-1', 'power-on');
  expect(isUp(host(), cloud.now() + 600_000)).toBe(false);
  act({ evacuate: { host: 'compute-2' } });
  cloud.advance(15);
  expect(web().host).toBe('compute-2');
  expect(host().ran_twice).toBe(false);
});

it('finds its VMs stopped after a power cut', () => {
  operate(cloud, 'compute-1', 'power-off');
  cloud.advance(120);
  expect(web().vm_state).toBe('active');
  operate(cloud, 'compute-1', 'power-on');
  cloud.advance(60);
  expect(up()).toBe(true);
  expect(web().vm_state).toBe('stopped');
});

it('forgets a VM deleted while its host was down, but the host still runs it', () => {
  start('agent-stopped');
  expect(call('DELETE', `/servers/${web().id}`).status).toBe(204);
  expect(cloud.state.servers.map((s) => s.name)).toEqual(['db']);
  expect(running()).toBe(2);
});

it('opens a session on a host for the administrator, and comes back', async () => {
  start('agent-stopped');
  const terminal = shell();
  const run = async (line: string) => (await terminal.run(line, 120)).stdout;
  expect(await run('ssh compute-1 hostname')).toBe('compute-1\n');
  expect(terminal.machine).toBeNull();
  // Its options are those of the command, not of ssh.
  expect(await run('ssh -p 22 compute-1 docker ps -a')).toContain('Exited (0)');
  await run('ssh root@compute-1');
  expect(terminal.machine?.name).toBe('compute-1');
  expect(await run("docker ps -a --filter name='^nova_compute$' --format '{{.Status}}'")).toBe('Exited (0) 25 minutes ago\n');
  expect(await run('docker exec nova_libvirt virsh list | grep -c running')).toBe('2\n');
  await run('sudo systemctl start kolla-nova_compute-container.service && sleep 6');
  expect(await run('systemctl is-active kolla-nova_compute-container.service')).toBe('active\n');
  expect(await run('tail -n 1 /var/log/kolla/nova/nova-compute.log')).toMatch(/ 7 INFO nova\.service \[-\] Starting compute node/);
  await run('exit');
  expect(terminal.machine).toBeNull();
  expect(up()).toBe(true);
});

it('hides the hosts from who is not the administrator', async () => {
  start(undefined, false);
  expect((await shell().run('ssh compute-1', 80)).stderr).toContain('Could not resolve hostname');
});

it('says so when a command on a host is not simulated', async () => {
  const terminal = shell();
  for (const line of ['docker stop nova_libvirt', 'docker network ls', 'systemctl restart docker', 'journalctl -k', "docker ps --format '{{.Ports}}'"]) {
    const { stderr, code } = await terminal.run(`ssh compute-1 "${line}"`, 80);
    expect([line, code === 0]).toEqual([line, false]);
    expect(stderr).toMatch(/not simulated|only knows/);
  }
});
