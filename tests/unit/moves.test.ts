import { readFileSync } from 'node:fs';
import { beforeEach, expect, it } from 'vitest';
import { parse } from 'yaml';
import { serverStatus } from '../../src/engine/compute.ts';
import { buildCloud, changeCloud } from '../../src/engine/build.ts';
import type { CloudDescription } from '../../src/engine/build.ts';
import { Cloud } from '../../src/engine/cloud.ts';
import { domains, operate } from '../../src/engine/hosts.ts';
import type { HostFault } from '../../src/engine/hosts.ts';
import { reach } from '../../src/engine/path.ts';
import { usedOn } from '../../src/engine/placement.ts';

const NOW = Date.now();
const small = parse(readFileSync(new URL('../../clouds/small-cloud.yaml', import.meta.url), 'utf8')) as CloudDescription;
let cloud: Cloud;

function start(target: { fault?: HostFault; disabled?: string } = {}): void {
  const vm = { image: 'cirros', flavor: 'm1.small', network: 'private', host: 'compute-1' };
  const changes = {
    admin: true,
    hosts: [{ name: 'compute-2', ...target }],
    security_groups: [{ name: 'open', rules: [{}] }],
    servers: [
      { ...vm, name: 'web', address: '10.0.0.11', status: 'ACTIVE' as const, security_groups: ['open'] },
      { ...vm, name: 'old', address: '10.0.0.12', status: 'SHUTOFF' as const },
    ],
    floating_ips: [{ address: '203.0.113.50', network: 'public', server: 'web' }],
  };
  cloud = new Cloud(buildCloud(changeCloud(small, changes), NOW), () => NOW);
}
beforeEach(() => start());

const named = (name: string) => cloud.state.servers.find((s) => s.name === name)!;
const host = (n: number) => cloud.state.hosts[n - 1]!;
function call(method: string, path: string, body?: unknown, version = '2.103') {
  cloud.state.tokens = [{ id: 'token', user_id: cloud.state.users.find((u) => u.admin)!.id }];
  const headers = { 'X-Auth-Token': 'token', 'OpenStack-API-Version': `compute ${version}` };
  const answer = cloud.handle(method, `http://cloud.lab/compute/v2.1${path}`, headers, body ? JSON.stringify(body) : null);
  const { status } = answer;
  const parsed = answer.body ? JSON.parse(answer.body) : null;
  return { status, body: parsed, message: status >= 400 ? (Object.values(parsed)[0] as any).message : '' };
}
const act = (name: string, body: unknown, version?: string) => call('POST', `/servers/${named(name).id}/action`, body, version);
const live = (more = {}) => ({ 'os-migrateLive': { host: null, block_migration: 'auto', ...more } });
const records = () => call('GET', '/os-migrations').body.migrations.map((m: any) => [m.migration_type, m.status, m.dest_compute]);

it('moves a VM that runs without stopping it', () => {
  expect(act('web', live(), '2.30').status).toBe(202);
  expect(serverStatus(named('web'))).toBe('MIGRATING');
  expect(reach(cloud.state, '203.0.113.50', 'icmp')).toBe('answer');
  cloud.advance(15);
  expect(named('web')).toMatchObject({ host: 'compute-2', vm_state: 'active', interrupted: false });
  expect(reach(cloud.state, '203.0.113.50', 'icmp')).toBe('answer');
  expect(records()).toEqual([['live-migration', 'completed', 'compute-2']]);
});

it.each([
  [{ disabled: 'work' }, ''],
  [{ fault: 'agent-stopped' as const }, 'There are not enough hosts available.'],
])('says that no host is suitable (%o)', (target, reason) => {
  start(target);
  call('PUT', `/os-services/${call('GET', '/os-services').body.services[0].id}`, { status: 'disabled' });
  const { status, message } = act('web', live(), '2.30');
  expect([status, message]).toEqual([400, `No valid host was found. ${reason}`]);
  expect(named('web')).toMatchObject({ host: 'compute-1', vm_state: 'active', task: null });
  // From the version 2.34, the API answers before it knows.
  expect(act('web', live()).status).toBe(202);
  cloud.advance(5);
  expect(records()).toEqual(Array(2).fill(['live-migration', 'error', null]));
});

it('refuses a live migration that cannot work', () => {
  expect(act('old', live()).message).toMatch(/^Cannot 'os-migrateLive' instance .* while it is in vm_state stopped$/);
  expect(act('web', live({ host: 'nope' })).message).toBe('Compute host nope could not be found.');
  expect(act('web', live({ host: 'compute-1' }), '2.30').status).toBe(400);
  expect(act('web', live({ block_migration: true }), '2.30').message).toContain('Block migration can not be used');
});

it('moves a VM that is off, and keeps the old copy until the confirmation', () => {
  expect(act('old', { migrate: null }).status).toBe(202);
  expect(serverStatus(named('old'))).toBe('RESIZE');
  cloud.advance(15);
  expect([serverStatus(named('old')), named('old').host]).toEqual(['VERIFY_RESIZE', 'compute-2']);
  expect(domains(cloud.state, host(1)).map((d) => d.id)).toContain(named('old').id);
  expect(usedOn(cloud.state, host(1)).vms).toBe(2);
  expect(act('old', { 'os-start': null }).status).toBe(409);
  expect(act('old', { confirmResize: null }).status).toBe(204);
  expect(act('old', { confirmResize: null }).message).toBe('Instance has not been resized.');
  cloud.advance(5);
  expect([serverStatus(named('old')), named('old').host]).toEqual(['SHUTOFF', 'compute-2']);
  expect(usedOn(cloud.state, host(1)).vms).toBe(1);
  expect(records()).toEqual([['migration', 'confirmed', 'compute-2']]);
});

it('takes a VM back when the migration is reverted', () => {
  act('web', { migrate: { host: 'compute-2' } });
  cloud.advance(15);
  act('web', { revertResize: null });
  expect(serverStatus(named('web'))).toBe('REVERT_RESIZE');
  cloud.advance(10);
  expect(named('web')).toMatchObject({ host: 'compute-1', vm_state: 'active', interrupted: true });
  expect(host(1).leftovers).toEqual([]);
  expect(records()).toEqual([['migration', 'reverted', 'compute-2']]);
});

it('confirms nothing while the old host is down', () => {
  act('old', { migrate: null });
  cloud.advance(15);
  operate(cloud, 'compute-1', 'unit-stop');
  cloud.advance(90);
  expect(act('old', { confirmResize: null }).message).toBe('Service is unavailable at this time.');
  expect(act('web', { migrate: null }).status).toBe(409);
  expect(act('web', live(), '2.30').message).toBe('Compute service of compute-1 is unavailable at this time.');
});

it('knows if a host was empty and disabled when it restarted', () => {
  operate(cloud, 'compute-1', 'reboot');
  expect(host(1).clean_restart).toBe(false);
  expect(named('web').interrupted).toBe(true);
  cloud.advance(120);
  expect(named('web').vm_state).toBe('stopped');
  host(2).enabled = false;
  operate(cloud, 'compute-2', 'reboot');
  cloud.advance(120);
  expect(host(2)).toMatchObject({ clean_restart: true, power: 'on' });
});

it('records an evacuation, which ends when the old host is back', () => {
  operate(cloud, 'compute-1', 'power-off');
  cloud.advance(90);
  act('web', { evacuate: {} });
  cloud.advance(15);
  expect(records()).toEqual([['evacuation', 'done', 'compute-2']]);
  operate(cloud, 'compute-1', 'power-on');
  cloud.advance(120);
  expect(records()).toEqual([['evacuation', 'completed', 'compute-2']]);
});
