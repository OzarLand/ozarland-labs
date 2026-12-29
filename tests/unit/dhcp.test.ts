import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { parse } from 'yaml';
import { buildCloud, changeCloud } from '../../src/engine/build.ts';
import type { CloudDescription } from '../../src/engine/build.ts';
import { Cloud } from '../../src/engine/cloud.ts';
import { operate } from '../../src/engine/hosts.ts';
import type { HostFault } from '../../src/engine/hosts.ts';
import { newDeployment, writeFile } from '../../src/engine/deployed.ts';
import { MIRROR, lookUp, reach } from '../../src/engine/path.ts';

const NOW = Date.now();
const small = parse(readFileSync(new URL('../../clouds/small-cloud.yaml', import.meta.url), 'utf8')) as CloudDescription;
let cloud: Cloud;

function start(fault?: HostFault): void {
  const vm = { image: 'cirros', flavor: 'm1.small', network: 'private', status: 'ACTIVE' as const, security_groups: ['open'] };
  const changes = {
    admin: true,
    network_hosts: [{ name: 'network-1', ...(fault ? { fault } : {}) }],
    security_groups: [{ name: 'open', rules: [{}] }],
    servers: [
      { ...vm, name: 'old', address: '10.0.0.11' },
      { ...vm, name: 'new', address: '10.0.0.12', no_address: true },
    ],
    floating_ips: [
      { address: '203.0.113.50', network: 'public', server: 'old' },
      { address: '203.0.113.51', network: 'public', server: 'new' },
    ],
  };
  cloud = new Cloud(buildCloud(changeCloud(small, changes), NOW), () => NOW);
}
function call(method: string, path: string, body?: unknown, admin = true) {
  cloud.state.tokens = [{ id: 'token', user_id: cloud.state.users.find((u) => u.admin === admin)!.id }];
  const answer = cloud.handle(method, `http://cloud.lab${path}`, { 'X-Auth-Token': 'token' }, body ? JSON.stringify(body) : null);
  return answer.body ? JSON.parse(answer.body) : null;
}
const named = (name: string) => cloud.state.servers.find((s) => s.name === name)!;
function reboot(name: string): void {
  call('POST', `/compute/v2.1/servers/${named(name).id}/action`, { reboot: { type: 'SOFT' } });
  cloud.advance(10);
}
const ping = (last: number) => reach(cloud.state, `203.0.113.${last}`, 'icmp', undefined, cloud.now());
const alive = () => Object.fromEntries(call('GET', '/network/v2.0/agents?host=network-1').agents.map((a: any) => [a.binary, a.alive]));
const dhcpPorts = () => call('GET', '/network/v2.0/ports?device_owner=network:dhcp').ports.length;

it('still answers the VMs it knows when the DHCP agent is stopped', () => {
  start('agent-stopped');
  expect(alive()).toMatchObject({ 'neutron-dhcp-agent': false, 'neutron-l3-agent': true });
  reboot('old');
  reboot('new');
  expect([ping(50), ping(51)]).toEqual(['answer', 'lost']);
  operate(cloud, 'network-1', 'unit-start');
  cloud.advance(10);
  expect(alive()['neutron-dhcp-agent']).toBe(true);
  // The VM asked once, at its start.
  expect(ping(51)).toBe('lost');
  reboot('new');
  expect(ping(51)).toBe('answer');
});

it('says after 75 seconds that the agent is not alive', () => {
  start();
  operate(cloud, 'network-1', 'unit-stop');
  cloud.advance(74);
  expect(alive()['neutron-dhcp-agent']).toBe(true);
  cloud.advance(2);
  expect(alive()['neutron-dhcp-agent']).toBe(false);
});

it('gives no address on a subnet without DHCP, and removes its port', () => {
  start();
  const subnet = cloud.state.subnets.find((s) => s.name === 'private-subnet')!;
  expect(dhcpPorts()).toBe(1);
  call('PUT', `/network/v2.0/subnets/${subnet.id}`, { subnet: { enable_dhcp: false } });
  expect(dhcpPorts()).toBe(0);
  expect(ping(50)).toBe('answer');
  reboot('old');
  expect(ping(50)).toBe('lost');
});

it('carries nothing to the VMs while the network host is off', () => {
  start();
  operate(cloud, 'network-1', 'reboot');
  expect(ping(50)).toBe('lost');
  cloud.advance(90);
  expect(ping(50)).toBe('answer');
  expect(Object.values(alive())).toEqual([true, true, true, true]);
});

it('keeps the network host out of Nova, and the agents out of sight of the others', () => {
  start();
  expect(call('GET', '/compute/v2.1/os-services').services.map((s: any) => s.host)).toEqual(['compute-1', 'compute-2']);
  expect(call('GET', '/network/v2.0/agents', undefined, false)).toEqual({ agents: [] });
});

it('carries the names to the servers that the DHCP agent has read, by the router of the network', () => {
  start();
  cloud.state.subnets.forEach((s) => (s.dns_nameservers = []));
  reboot('old');
  const address = named('old').dns[0]!;
  expect(call('GET', `/network/v2.0/ports?fixed_ips=ip_address%3D${address}`).ports).toMatchObject([{ device_owner: 'network:dhcp' }]);
  expect(call('GET', '/network/v2.0/ports?fixed_ips=ip_address%3D10.0.0.250').ports).toEqual([]);
  const finds = () => lookUp(cloud.state, named('old'), MIRROR, cloud.now());
  // Without its file, nobody knows whom it asks.
  expect(finds()).toEqual({ failure: 'unknown' });
  const d = (cloud.state.deployment = newDeployment(cloud.state.hosts.map((h) => h.name)));
  const reads = (servers: string) => {
    writeFile(d, 'network-1', '/dhcp', `[DEFAULT]\ndnsmasq_dns_servers = ${servers}\n`);
    d.hosts['network-1']!.containers.neutron_dhcp_agent = { params: '', started_at: null, loaded: { '/etc/neutron/dhcp_agent.ini': d.hosts['network-1']!.files['/dhcp']! } };
  };
  reads('1.1.1.1,8.8.8.8');
  expect(finds()).toEqual({ failure: 'no-server' });
  reads('1.1.1.1, 192.0.2.53');
  expect(finds()).toHaveProperty('address');
  cloud.state.routers[0]!.enable_snat = false;
  expect(finds()).toEqual({ failure: 'no-server' });
});
