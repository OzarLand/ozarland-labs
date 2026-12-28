/** The containers of a host besides its main agent: libvirt, the Open vSwitch agent, the metadata agent. */
import { readFileSync } from 'node:fs';
import { beforeEach, expect, it } from 'vitest';
import { parse } from 'yaml';
import { viewOf } from '../../src/checker/view.ts';
import { buildCloud, changeCloud } from '../../src/engine/build.ts';
import type { CloudChanges, CloudDescription } from '../../src/engine/build.ts';
import { Cloud } from '../../src/engine/cloud.ts';
import { LIBVIRT, METADATA_AGENT, OVS_AGENT, OVS_SWITCH, domains, operate } from '../../src/engine/hosts.ts';
import { reach } from '../../src/engine/path.ts';

const NOW = Date.now();
const small = parse(readFileSync(new URL('../../clouds/small-cloud.yaml', import.meta.url), 'utf8')) as CloudDescription;
let cloud: Cloud;

function start(changes: CloudChanges = {}): void {
  const vm = { image: 'cirros', flavor: 'm1.small', network: 'private', status: 'ACTIVE' as const, security_groups: ['open'] };
  const base = changeCloud(small, {
    admin: true,
    network_hosts: [{ name: 'network-1' }],
    security_groups: [{ name: 'open', rules: [{}] }],
    keypairs: [{ name: 'team', public_key: 'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIAABAgMEBQYHCAkKCwwNDg8QERITFBUWFxgZGhscHR4f team' }],
    servers: [
      { ...vm, name: 'one', address: '10.0.0.11', host: 'compute-1', key: 'team' },
      { ...vm, name: 'two', address: '10.0.0.12', host: 'compute-2' },
    ],
    floating_ips: [{ address: '203.0.113.50', network: 'public', server: 'one' }],
  });
  cloud = new Cloud(buildCloud(changeCloud(base, changes), NOW), () => NOW);
}
function call(method: string, path: string, body?: unknown, admin = false) {
  cloud.state.tokens = [{ id: 'token', user_id: cloud.state.users.find((u) => u.admin === admin)!.id }];
  const headers = { 'X-Auth-Token': 'token', 'X-OpenStack-Nova-API-Version': '2.95' };
  const answer = cloud.handle(method, `http://cloud.lab${path}`, headers, body ? JSON.stringify(body) : null);
  return answer.body ? JSON.parse(answer.body) : null;
}
function reboot(name: string): void {
  call('POST', `/compute/v2.1/servers/${cloud.state.servers.find((s) => s.name === name)!.id}/action`, { reboot: { type: 'SOFT' } });
  cloud.advance(10);
}
function create(name: string, key_name?: string): void {
  const server = {
    name, imageRef: cloud.state.images[0]!.id, flavorRef: '1', networks: [{ uuid: cloud.state.networks[0]!.id }], ...(key_name ? { key_name } : {}),
  };
  call('POST', '/compute/v2.1/servers', { server });
}
const vm = (name: string) => viewOf(cloud.state, {}, cloud.now()).server.find((s) => s.name === name)!;
const host = (name: string) => viewOf(cloud.state, {}, cloud.now()).host.find((h) => h.name === name)!;
const alive = () => call('GET', '/network/v2.0/agents?binary=neutron-metadata-agent', undefined, true).agents[0].alive;
const ping = () => reach(cloud.state, '203.0.113.50', 'icmp', undefined, cloud.now());

beforeEach(() => start());

it('gives its key to a VM that starts, and to nobody while the metadata agent is stopped', () => {
  operate(cloud, 'network-1', 'unit-stop', METADATA_AGENT);
  cloud.advance(90);
  expect(alive()).toBe(false);
  create('late', 'team');
  cloud.advance(20);
  // The key of an old VM is on its disk.
  reboot('one');
  expect([vm('late').status, vm('late').accepts_key, vm('one').accepts_key]).toEqual(['ACTIVE', false, true]);
  operate(cloud, 'network-1', 'unit-start', METADATA_AGENT);
  cloud.advance(12);
  expect([alive(), vm('late').accepts_key]).toEqual([true, false]);
  reboot('late');
  expect(vm('late').accepts_key).toBe(true);
});

it('never gives a key to a VM created without one', () => {
  reboot('two');
  expect(vm('two').accepts_key).toBe(false);
});

it('keeps the VMs and their network when both services restart', () => {
  const before = domains(cloud.state, cloud.state.hosts[0]!);
  operate(cloud, 'compute-1', 'unit-restart', LIBVIRT);
  operate(cloud, 'compute-1', 'unit-restart', OVS_AGENT);
  expect(ping()).toBe('answer');
  cloud.advance(59);
  expect(host('compute-1').restarted).toContain(LIBVIRT);
  cloud.advance(2);
  expect(ping()).toBe('answer');
  expect(domains(cloud.state, cloud.state.hosts[0]!)).toEqual(before);
  expect([vm('one').interrupted, host('compute-1').restarted, host('compute-2').restarted]).toEqual([false, [LIBVIRT, OVS_AGENT], []]);
});

it('plugs no VM while the Open vSwitch agent restarts', () => {
  start({ hosts: [{ name: 'compute-2', disabled: 'Repair' }] });
  operate(cloud, 'compute-1', 'unit-restart', OVS_AGENT);
  create('late');
  cloud.advance(50);
  expect(vm('late').status).toBe('BUILD');
  cloud.advance(30);
  expect(vm('late').status).toBe('ACTIVE');
});

it('cuts the VMs of the host for a moment when the agent erases the flows', () => {
  start({ hosts: [{ name: 'compute-1', drops_flows: true }] });
  operate(cloud, 'compute-1', 'unit-restart', OVS_AGENT);
  cloud.advance(59);
  expect([ping(), vm('one').interrupted]).toEqual(['answer', false]);
  cloud.advance(2);
  expect([ping(), vm('one').interrupted, vm('two').interrupted]).toEqual(['lost', true, false]);
  cloud.advance(10);
  expect(ping()).toBe('answer');
});

it('starts them again with the host', () => {
  operate(cloud, 'compute-1', 'reboot');
  expect(host('compute-1').restarted).toEqual([]);
  cloud.advance(60);
  expect(host('compute-1').restarted).toEqual([LIBVIRT, OVS_AGENT, OVS_SWITCH]);
  expect(vm('one').interrupted).toBe(true);
});

it('cuts every VM of a host whose switch is stopped, and Nova sees nothing', () => {
  start({ hosts: [{ name: 'compute-1', fault: 'switch-stopped' }] });
  const agent = () => call('GET', '/network/v2.0/agents?host=compute-1', undefined, true).agents[0].alive;
  expect([ping(), vm('one').status, agent(), host('compute-1').service]).toEqual(['lost', 'ACTIVE', false, 'up']);
  // A VM that starts without a network gets no address, and does not ask again.
  reboot('one');
  operate(cloud, 'compute-1', 'unit-start', OVS_SWITCH);
  cloud.advance(12);
  expect([ping(), agent()]).toEqual(['lost', true]);
  reboot('one');
  expect(ping()).toBe('answer');
});

it('finds the VMs stopped after a restart of their host, and says who stopped when', () => {
  start({ hosts: [{ name: 'compute-1', fault: 'rebooted' }] });
  expect([vm('one').status, vm('two').status, host('compute-1').service]).toEqual(['SHUTOFF', 'ACTIVE', 'up']);
  expect(cloud.state.servers[0]!.actions.map((a) => a.action)).toEqual(['create', 'stop']);
  call('POST', `/compute/v2.1/servers/${cloud.state.servers[0]!.id}/action`, { 'os-start': null });
  cloud.advance(10);
  expect(ping()).toBe('answer');
});

it.each(['agent-stopped', 'agent-cut-off'] as const)('ends a delete when the agent of the host comes back (%s)', (fault) => {
  start({ hosts: [{ name: 'compute-1', fault }], servers: [{ name: 'one', deleting: true }] });
  const id = cloud.state.servers[0]!.id;
  expect(call('GET', `/compute/v2.1/servers/${id}`).server['OS-EXT-STS:task_state']).toBe('deleting');
  expect(host('compute-1').guests).toEqual(['one']);
  operate(cloud, 'compute-1', 'unit-restart');
  cloud.advance(10);
  expect([cloud.state.servers.length, host('compute-1').guests]).toEqual([1, []]);
  expect(cloud.state.hosts[0]!.log.at(-1)!.text).toContain('Restarting the deletion now.');
});

it('leaves the VM on the host when Nova forgets it, until the agent looks', () => {
  start({ hosts: [{ name: 'compute-1', fault: 'agent-stopped' }], servers: [{ name: 'one', deleting: true }] });
  call('DELETE', `/compute/v2.1/servers/${cloud.state.servers[0]!.id}`);
  expect([cloud.state.servers.length, host('compute-1').guests]).toEqual([1, ['one']]);
  operate(cloud, 'compute-1', 'unit-start');
  cloud.advance(30);
  expect(host('compute-1').guests).toEqual(['one']);
  cloud.advance(40);
  expect(host('compute-1').guests).toEqual([]);
});

it('tries the next host when Neutron refuses the port, and says when there is none left', () => {
  start({ hosts: [{ name: 'compute-1', fault: 'network-agent-stopped' }] });
  expect([ping(), host('compute-1').plugs, host('compute-2').plugs]).toEqual(['answer', false, true]);
  create('big');
  cloud.advance(30);
  expect([vm('big').status, vm('big').host]).toEqual(['ACTIVE', 'compute-2']);

  start({ hosts: [{ name: 'compute-1', fault: 'network-agent-stopped' }, { name: 'compute-2', fault: 'network-agent-stopped' }] });
  const ports = cloud.state.ports.length;
  create('late');
  cloud.advance(30);
  const late = cloud.state.servers.at(-1)!;
  expect([vm('late').status, late.host, cloud.state.ports.length]).toEqual(['ERROR', null, ports]);
  expect(late.fault!.message).toBe(
    `Exceeded maximum number of retries. Exhausted all hosts available for retrying build failures for instance ${late.id}.`,
  );
  for (const h of cloud.state.hosts.filter((x) => x.role === 'compute')) expect(h.log.at(-1)!.text).toContain(`[instance: ${late.id}] Failed to build`);
  operate(cloud, 'compute-1', 'unit-start', OVS_AGENT);
  cloud.advance(15);
  create('later');
  cloud.advance(30);
  expect([vm('later').status, vm('later').host]).toEqual(['ACTIVE', 'compute-1']);
});

it('gives up after five minutes when the agent stops and Neutron has not seen it yet', () => {
  start({ hosts: [{ name: 'compute-2', disabled: 'Repair' }] });
  operate(cloud, 'compute-1', 'unit-stop', OVS_AGENT);
  create('late');
  cloud.advance(290);
  expect(vm('late').status).toBe('BUILD');
  cloud.advance(15);
  expect(vm('late').status).toBe('ERROR');
  expect(cloud.state.servers.at(-1)!.fault!.message).toMatch(/aborted: Failed to allocate the network\(s\), not rescheduling\.$/);
});
