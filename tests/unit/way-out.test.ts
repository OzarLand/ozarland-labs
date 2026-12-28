/** The way out of a VM: its security group, its router, its DNS server. */
import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { parse } from 'yaml';
import { buildCloud, changeCloud } from '../../src/engine/build.ts';
import type { CloudChanges, CloudDescription } from '../../src/engine/build.ts';
import { Cloud } from '../../src/engine/cloud.ts';
import { operate } from '../../src/engine/hosts.ts';
import { MIRROR, downloads, lookUp, reachFrom } from '../../src/engine/path.ts';
import { Shell } from '../../src/shell/shell.ts';

const NOW = Date.now();
const small = parse(readFileSync(new URL('../../clouds/small-cloud.yaml', import.meta.url), 'utf8')) as CloudDescription;
const vm = { image: 'ubuntu-24.04', flavor: 'm1.small', network: 'private', status: 'ACTIVE' as const, open: true };
const GROUP = { name: 'jobs', rules: [{ protocol: 'tcp', ports: [22], from: '10.0.0.0/24' }] };
let cloud: Cloud;

function start(changes: CloudChanges = {}): void {
  const base = changeCloud(small, {
    admin: true,
    network_hosts: [{ name: 'network-1' }],
    security_groups: [{ name: 'web', rules: [{}] }, GROUP] as CloudDescription['security_groups'],
    servers: [
      { ...vm, name: 'front', address: '10.0.0.11', security_groups: ['web'] },
      { ...vm, name: 'back', address: '10.0.0.20', security_groups: ['jobs'] },
    ],
    floating_ips: [{ address: '203.0.113.50', network: 'public', server: 'front' }],
  });
  cloud = new Cloud(buildCloud(changeCloud(base, changes), NOW), () => NOW);
}
function call(method: string, path: string, body?: unknown, admin = true) {
  cloud.state.tokens = [{ id: 'token', user_id: cloud.state.users.find((u) => u.admin === admin)!.id }];
  const answer = cloud.handle(method, `http://cloud.lab${path}`, { 'X-Auth-Token': 'token' }, body ? JSON.stringify(body) : null);
  return { status: answer.status, body: answer.body ? JSON.parse(answer.body) : null };
}
const named = (name: string) => cloud.state.servers.find((s) => s.name === name)!;
const from = (name: string, address: string, port?: number) =>
  reachFrom(cloud.state, named(name), address, port ? 'tcp' : 'icmp', port, cloud.now());
const fetches = (name: string) => downloads(cloud.state, named(name), cloud.now());
const gateway = (info: object, admin = true) => {
  const router = cloud.state.routers[0]!;
  return call('PUT', `/network/v2.0/routers/${router.id}`, { router: { external_gateway_info: { network_id: router.external_network_id, ...info } } }, admin);
};

it('goes out with a floating IP, or with the address of the router', () => {
  start();
  expect([fetches('front'), fetches('back')]).toEqual([true, true]);
  expect(from('back', '198.51.100.80', 25)).toBe('refused');
  expect(from('back', '203.0.113.200')).toBe('unknown');
  expect(gateway({ enable_snat: false }).body.router.external_gateway_info.enable_snat).toBe(false);
  expect([fetches('front'), fetches('back')]).toEqual([true, false]);
  expect([from('back', '10.0.0.1'), from('back', '192.0.2.53')]).toEqual(['answer', 'lost']);
});

it('keeps the SNAT for the administrator, and turns it on again when nothing is said', () => {
  start({ routers: [{ name: 'router1', snat: false }] });
  expect(gateway({ enable_snat: true }, false)).toMatchObject({ status: 403, body: { NeutronError: { type: 'PolicyNotAuthorized' } } });
  expect(fetches('back')).toBe(false);
  expect(gateway({}).body.router.external_gateway_info.enable_snat).toBe(true);
  expect(fetches('back')).toBe(true);
});

it('stops what a VM starts when its groups let nothing out, and not what comes in', () => {
  start({ security_groups: [{ name: 'jobs', lets_out: false }] });
  expect([from('back', '10.0.0.1'), from('back', '10.0.0.11', 22)]).toEqual(['lost', 'lost']);
  expect(from('front', '10.0.0.20', 22)).toBe('answer');
  expect(from('front', '10.0.0.20')).toBe('lost');
  const group = cloud.state.security_groups.find((g) => g.name === 'jobs')!;
  const open = (protocol: string, port: number) =>
    call('POST', '/network/v2.0/security-group-rules', {
      security_group_rule: { security_group_id: group.id, direction: 'egress', protocol, port_range_min: port, port_range_max: port },
    });
  open('tcp', 443);
  expect(fetches('back')).toBe(false);
  open('udp', 53);
  expect(fetches('back')).toBe(true);
});

it('gives the DNS servers of the subnet to a VM when it starts', () => {
  start({ networks: [{ name: 'private', subnet: { name: 'private-subnet', cidr: '10.0.0.0/24', dns: ['10.0.0.53'] } }] });
  // The DHCP service takes any free address, sometimes this one.
  cloud.state.ports.find((p) => p.device_owner === 'network:dhcp')!.fixed_ips[0]!.ip_address = '10.0.0.2';
  expect(lookUp(cloud.state, named('back'), MIRROR, cloud.now())).toEqual({ failure: 'no-server' });
  const subnet = cloud.state.subnets.find((s) => s.name === 'private-subnet')!;
  call('PUT', `/network/v2.0/subnets/${subnet.id}`, { subnet: { dns_nameservers: ['192.0.2.53'] } });
  expect(fetches('back')).toBe(false);
  call('POST', `/compute/v2.1/servers/${named('back').id}/action`, { reboot: { type: 'SOFT' } });
  cloud.advance(10);
  expect(fetches('back')).toBe(true);
  expect(lookUp(cloud.state, named('back'), 'nobody.example.com', cloud.now())).toEqual({ failure: 'no-name' });
});

it('needs the network host to go out, and not to talk to a neighbour', () => {
  start();
  operate(cloud, 'network-1', 'power-off');
  expect([from('back', '192.0.2.53'), from('back', '10.0.0.11', 22)]).toEqual(['lost', 'answer']);
});

it('opens a session in a VM, then in the next one, and comes back one step at a time', async () => {
  start();
  const terminal = new Shell(
    {
      edit: async () => {},
      runClient: async () => ({ code: 0, stdout: '', stderr: '', files: {} }),
      advance: async (s) => cloud.advance(s),
      operate: async (host, action) => operate(cloud, host, action),
      state: () => cloud.state,
    },
    {},
  );
  const run = async (line: string) => terminal.run(line, 120);
  expect((await run('ssh -J ubuntu@203.0.113.50 ubuntu@10.0.0.20 hostname')).stdout).toBe('back\n');
  expect(terminal.machine).toBeNull();
  // The private address means nothing outside.
  expect((await run('ssh 10.0.0.20')).code).toBe(255);
  await run('ssh ubuntu@203.0.113.50');
  await run('ssh 10.0.0.20');
  expect(terminal.machine).toMatchObject({ name: 'back', user: 'ubuntu' });
  expect((await run(`curl -sI https://${MIRROR}/ | head -n 1`)).stdout).toBe('HTTP/2 200 \n');
  expect((await run('ping -c 1 8.8.8.8')).stderr).toContain('in this simulation');
  await run('exit');
  expect(terminal.machine?.name).toBe('front');
  await run('exit');
  expect(terminal.machine).toBeNull();
});
