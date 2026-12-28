/** Placement: what it counts, and what an operator can repair by hand. */
import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { parse } from 'yaml';
import { viewOf } from '../../src/checker/view.ts';
import { buildCloud, changeCloud } from '../../src/engine/build.ts';
import type { CloudChanges, CloudDescription } from '../../src/engine/build.ts';
import { Cloud } from '../../src/engine/cloud.ts';
import { operate } from '../../src/engine/hosts.ts';
import { providerId } from '../../src/engine/placement-api.ts';
import { allocations } from '../../src/engine/placement.ts';

const NOW = Date.now();
const small = parse(readFileSync(new URL('../../clouds/small-cloud.yaml', import.meta.url), 'utf8')) as CloudDescription;
const vm = { image: 'cirros', network: 'private', status: 'ACTIVE' as const };
let cloud: Cloud;

function start(changes: CloudChanges = {}): void {
  const base = changeCloud(small, {
    admin: true,
    servers: [
      { ...vm, name: 'big', flavor: 'm1.large', address: '10.0.0.11', host: 'compute-1' },
      { ...vm, name: 'one', flavor: 'm1.small', address: '10.0.0.12', host: 'compute-2' },
    ],
  });
  cloud = new Cloud(buildCloud(changeCloud(base, changes), NOW), () => NOW);
}
function call(method: string, path: string, body?: unknown, { admin = true, version = '1.29' } = {}) {
  cloud.state.tokens = [{ id: 'token', user_id: cloud.state.users.find((u) => u.admin === admin)!.id }];
  const headers = { 'X-Auth-Token': 'token', 'OpenStack-API-Version': `placement ${version}`, 'X-OpenStack-Nova-API-Version': '2.95' };
  const answer = cloud.handle(method, `http://cloud.lab${path}`, headers, body ? JSON.stringify(body) : null);
  return { status: answer.status, body: answer.body ? JSON.parse(answer.body) : null };
}
const id = (name: string) => cloud.state.servers.find((s) => s.name === name)!.id;
const host = (name: string) => cloud.state.hosts.find((h) => h.name === name)!;
const rp = (name: string) => providerId(host(name));
const used = (name: string) => call('GET', `/placement/resource_providers/${rp(name)}/usages`).body.usages.MEMORY_MB;
const holds = (name: string) => Object.keys(allocations(cloud.state).get(id(name)) ?? {}).sort();
const right = (name: string) => viewOf(cloud.state).host.find((h) => h.name === name)!.counted_right;
const detail = (answer: { body: any }) => answer.body.errors[0].detail.split('\n').at(-1);
const act = (name: string, body: object) => call('POST', `/compute/v2.1/servers/${id(name)}/action`, body);

it('counts the VMs of each host, and shows it to the administrator only', () => {
  start();
  expect([used('compute-1'), used('compute-2')]).toEqual([8192, 2048]);
  const refused = call('GET', '/placement/resource_providers', undefined, { admin: false });
  expect([refused.status, detail(refused)]).toEqual([403, 'Policy does not allow placement:resource_providers:list to be performed.']);
  const project = cloud.state.projects[0]!.id;
  expect(call('GET', `/placement/usages?project_id=${project}`, undefined, { admin: false }).body.usages).toEqual({ VCPU: 5, MEMORY_MB: 10240, DISK_GB: 100 });
  expect(call('GET', '/placement/traits').status).toBe(501);
  expect(call('GET', '/placement/resource_providers/none').status).toBe(404);
});

it('proposes the hosts with room, and Nova leaves out those that are disabled', () => {
  start({ hosts: [{ name: 'compute-2', disabled: 'Repair' }] });
  const found = (more = '') => Object.keys(call('GET', `/placement/allocation_candidates?resources=VCPU:4,MEMORY_MB:8192${more}`).body.provider_summaries);
  expect(found()).toEqual([rp('compute-2')]);
  expect(found('&required=!COMPUTE_STATUS_DISABLED')).toEqual([]);
});

it('holds both hosts during a move, and gives the old one back', () => {
  start();
  act('one', { 'os-migrateLive': { host: null, block_migration: 'auto' } });
  cloud.advance(3);
  expect(holds('one')).toEqual(['compute-1']);
  expect([used('compute-1'), used('compute-2')]).toEqual([10240, 2048]);
  cloud.advance(20);
  expect([used('compute-1'), used('compute-2')]).toEqual([10240, 0]);
});

it('keeps the place of an evacuated VM until its old host is back', () => {
  start();
  operate(cloud, 'compute-1', 'power-off');
  cloud.advance(90);
  act('big', { evacuate: {} });
  cloud.advance(20);
  expect(holds('big')).toEqual(['compute-1', 'compute-2']);
  operate(cloud, 'compute-1', 'power-on');
  cloud.advance(90);
  expect(holds('big')).toEqual(['compute-2']);
});

it('believes a leftover, until someone removes that line and no other', () => {
  start({ leftover_allocations: [{ name: 'big', host: 'compute-2', flavor: 'm1.large' }] });
  expect([used('compute-2'), right('compute-1'), right('compute-2')]).toEqual([10240, true, false]);
  const path = `/placement/allocations/${id('big')}`;
  const saved = call('GET', path).body;
  const kept = { ...saved, allocations: { [rp('compute-1')]: { resources: saved.allocations[rp('compute-1')].resources } } };
  expect(detail(call('PUT', path, { ...kept, consumer_generation: 99 }))).toContain('consumer generation conflict - expected');
  expect(call('PUT', path, kept).status).toBe(204);
  expect([right('compute-1'), right('compute-2')]).toEqual([true, true]);
  // Without any, Nova believes that the host is free.
  expect(call('DELETE', path).status).toBe(204);
  expect([used('compute-1'), right('compute-1')]).toEqual([0, false]);
  expect(detail(call('DELETE', path))).toBe(`No allocations for consumer '${id('big')}'`);
});

it('refuses to write more than a host has', () => {
  start();
  const consumer = '11111111-1111-4111-8111-111111111111';
  const put = (ram: number) =>
    call('PUT', `/placement/allocations/${consumer}`, {
      allocations: { [rp('compute-1')]: { resources: { MEMORY_MB: ram } } }, project_id: 'p', user_id: 'u', consumer_generation: null,
    });
  expect(detail(put(8000))).toContain('The requested amount would exceed the capacity.');
  expect(detail(put(20000))).toContain('The requested amount would violate inventory constraints.');
  expect(put(1024).status).toBe(204);
  expect(used('compute-1')).toBe(9216);
});

it('forgets the allocations of a VM with the VM, even those left behind', () => {
  start({ leftover_allocations: [{ name: 'big', host: 'compute-2', flavor: 'm1.large' }] });
  call('DELETE', `/compute/v2.1/servers/${id('big')}`);
  cloud.advance(10);
  expect([used('compute-1'), used('compute-2')]).toEqual([0, 2048]);
});
