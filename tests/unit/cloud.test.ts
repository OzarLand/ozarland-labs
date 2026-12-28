import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { buildCloud, changeCloud } from '../../src/engine/build.ts';
import type { CloudDescription } from '../../src/engine/build.ts';
import { Cloud } from '../../src/engine/cloud.ts';
import { fingerprint } from '../../src/engine/compute.ts';
import { reach } from '../../src/engine/path.ts';
import { newMachine } from '../../src/engine/hosts.ts';
import { viewOf } from '../../src/checker/view.ts';

const description: CloudDescription = parse(readFileSync(new URL('../../clouds/small-cloud.yaml', import.meta.url), 'utf8'));
const KEY = 'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIAABAgMEBQYHCAkKCwwNDg8QERITFBUWFxgZGhscHR4f test';

let cloud: Cloud;
let token: string;

function call(method: string, path: string, body?: unknown, headers: Record<string, string> = {}) {
  const answer = cloud.handle(
    method,
    `http://cloud.lab${path}`,
    { 'X-Auth-Token': token, 'OpenStack-API-Version': 'compute 2.100', ...headers },
    body ? JSON.stringify(body) : null,
  );
  const isJson = answer.headers['Content-Type'] === 'application/json' && answer.body;
  return { status: answer.status, headers: answer.headers, body: isJson ? JSON.parse(answer.body) : answer.body };
}

const image = (name: string) => cloud.state.images.find((i) => i.name === name)!.id;
const network = (name: string) => cloud.state.networks.find((n) => n.name === name)!.id;
const create = (over: Record<string, unknown> = {}) =>
  call('POST', '/compute/v2.1/servers', {
    server: { name: 'vm', imageRef: image('cirros'), flavorRef: '2', networks: [{ uuid: network('private') }], ...over },
  });
const portsOf = (id: string) => cloud.state.ports.filter((p) => p.device_id === id);
const show = (id: string) => call('GET', `/compute/v2.1/servers/${id}`).body.server;

function signIn(name: string, project: string): void {
  token = '';
  const user = { name, domain: { name: 'Default' }, password: 'lab' };
  const auth = { identity: { methods: ['password'], password: { user } }, scope: { project: { name: project } } };
  token = call('POST', '/identity/v3/auth/tokens', { auth }).headers['X-Subject-Token']!;
}

beforeEach(() => {
  // A clock that only moves when the test says so.
  const now = Date.parse('2026-06-01T10:00:00Z');
  cloud = new Cloud(buildCloud({ ...description, admin: true }, now), () => now);
  signIn('learner', 'island');
});

describe('sign in', () => {
  it('refuses a wrong password and a missing token', () => {
    const user = { name: 'learner', password: 'wrong' };
    const auth = { identity: { methods: ['password'], password: { user } } };
    expect(call('POST', '/identity/v3/auth/tokens', { auth }).status).toBe(401);
    expect(call('GET', '/compute/v2.1/servers', undefined, { 'X-Auth-Token': 'x' }).status).toBe(401);
  });
});

describe('life of a VM', () => {
  it('goes from BUILD to ACTIVE, and gets its address on the way', () => {
    const { id } = create().body.server;
    expect(show(id)).toMatchObject({ status: 'BUILD', 'OS-EXT-STS:task_state': 'scheduling', addresses: {} });
    cloud.advance(3);
    expect(show(id)).toMatchObject({ status: 'BUILD', 'OS-EXT-STS:task_state': 'spawning' });
    cloud.advance(6);
    const vm = show(id);
    expect(vm.status).toBe('ACTIVE');
    expect(vm.addresses.private[0].addr).toMatch(/^10\.0\.0\.\d+$/);
    expect(portsOf(id)[0]!.status).toBe('ACTIVE');
  });

  it('is deleted after a moment, with its port', () => {
    const { id } = create().body.server;
    cloud.advance(10);
    expect(call('DELETE', `/compute/v2.1/servers/${id}`).status).toBe(204);
    expect(show(id)['OS-EXT-STS:task_state']).toBe('deleting');
    cloud.advance(5);
    expect(call('GET', `/compute/v2.1/servers/${id}`).status).toBe(404);
    expect(portsOf(id)).toHaveLength(0);
  });

  it('stops and starts, and refuses what its state does not allow', () => {
    const { id } = create().body.server;
    const act = (body: unknown) => call('POST', `/compute/v2.1/servers/${id}/action`, body);
    expect(act({ 'os-stop': null }).body.conflictingRequest.message).toBe(
      `Cannot 'stop' instance ${id} while it is in vm_state building`,
    );
    cloud.advance(10);
    expect(act({ 'os-stop': null }).status).toBe(202);
    expect(act({ 'os-start': null }).status).toBe(409);
    cloud.advance(10);
    expect(show(id).status).toBe('SHUTOFF');
    expect(act({ 'os-start': null }).status).toBe(202);
    cloud.advance(10);
    expect(show(id).status).toBe('ACTIVE');
  });

  it('falls in error when no host has room, and leaves room when a VM goes away', () => {
    // Room for one VM of 2048 MB: the host keeps 512 MB for itself.
    cloud.state.hosts = [{ name: 'compute-1', role: 'compute' as const, vcpus: 1, ram: 4096, disk: 40, enabled: true, disabled_reason: null, ...newMachine(0, 'compute') }];
    const first = create().body.server.id;
    const second = create({ name: 'second' }).body.server.id;
    cloud.advance(10);
    expect(show(second)).toMatchObject({ status: 'ERROR', fault: { code: 500, message: 'No valid host was found. ' } });
    call('DELETE', `/compute/v2.1/servers/${first}`);
    cloud.advance(5);
    const third = create({ name: 'third' }).body.server.id;
    cloud.advance(10);
    expect(show(third).status).toBe('ACTIVE');
  });

  it('falls in error on the external network', () => {
    const { id } = create({ networks: [{ uuid: network('public') }] }).body.server;
    cloud.advance(10);
    expect(show(id)).toMatchObject({ status: 'ERROR', addresses: {} });
    expect(show(id).fault.message).toContain('Failed to allocate the network(s), not rescheduling.');
  });

  it('gives every VM its own address, and stops when the subnet is full', () => {
    cloud.state.subnets[0]!.cidr = '10.0.0.0/29';
    cloud.state.quota.cores = 50;
    for (let i = 0; i < 6; i++) create({ name: `vm${i}`, flavorRef: '1' });
    cloud.advance(10);
    const addresses = viewOf(cloud.state).server.flatMap((s) => s.addresses);
    expect(new Set(addresses).size).toBe(5);
    expect(addresses).not.toContain('10.0.0.1');
  });
});

describe('refusals of Nova', () => {
  it.each([
    ['an unknown image', { imageRef: 'nope' }, 400, 'Can not find requested image'],
    ['an unknown flavor', { flavorRef: '9' }, 400, 'Flavor 9 could not be found.'],
    ['an unknown key', { key_name: 'nope' }, 400, 'Invalid key_name provided.'],
  ])('%s', (_name, over, status, message) => {
    const answer = create(over);
    expect(answer.status).toBe(status);
    expect(answer.body.badRequest.message).toBe(message);
  });

  it('a flavor too small for the image', () => {
    expect(create({ imageRef: image('ubuntu-24.04'), flavorRef: '1' }).body.badRequest.message).toBe(
      "Flavor's memory is too small for requested image.",
    );
  });

  it('more than the quota', () => {
    cloud.state.quota.instances = 1;
    create();
    expect(create().body.forbidden.message).toBe(
      'Quota exceeded for instances: Requested 1, but already used 1 of 1 instances',
    );
  });

  it('no network named, when there are two', () => {
    call('POST', '/network/v2.0/networks', { network: { name: 'other' } });
    expect(create({ networks: 'auto' }).status).toBe(409);
  });

  it('an option the engine does not know: it says so instead of forgetting it', () => {
    const answer = create({ user_data: 'eA==' });
    expect(answer.status).toBe(501);
    expect(answer.body.notImplemented.message).toContain('user_data');
  });
});

describe('key pairs', () => {
  it('computes the fingerprint as Nova does', () => {
    // Reference: ssh-keygen -l -E md5
    expect(fingerprint(KEY)).toMatch(/^([0-9a-f]{2}:){15}[0-9a-f]{2}$/);
    expect(() => fingerprint('hello')).toThrow('failed to generate fingerprint');
  });

  it('refuses the same name twice', () => {
    const keypair = { name: 'mykey', public_key: KEY, type: 'ssh' };
    expect(call('POST', '/compute/v2.1/os-keypairs', { keypair }).status).toBe(201);
    const again = call('POST', '/compute/v2.1/os-keypairs', { keypair });
    expect(again.status).toBe(409);
    expect(again.body.conflictingRequest.message).toBe("Key pair 'mykey' already exists.");
    expect(call('DELETE', '/compute/v2.1/os-keypairs/mykey').status).toBe(204);
  });
});

describe('networks', () => {
  it('refuses overlapping subnets, and to delete a network in use', () => {
    const id = network('private');
    const subnet = { network_id: id, cidr: '10.0.0.128/25', ip_version: 4 };
    expect(call('POST', '/network/v2.0/subnets', { subnet }).body.NeutronError.message).toContain('overlaps');
    expect(call('DELETE', `/network/v2.0/networks/${id}`).status).toBe(409);
  });

  it('refuses to make an external network', () => {
    const network = { name: 'x', 'router:external': true };
    expect(call('POST', '/network/v2.0/networks', { network }).status).toBe(403);
  });
});

describe('routers, floating IPs and security groups', () => {
  const neutron = (method: string, path: string, body?: unknown) => {
    const answer = call(method, `/network/v2.0/${path}`, body);
    return { ...answer, error: answer.body?.NeutronError?.message as string | undefined };
  };
  const router = () => cloud.state.routers[0]!.id;
  const subnet = (name: string) => cloud.state.subnets.find((s) => s.name === name)!.id;
  const address = () =>
    neutron('POST', 'floatingips', { floatingip: { floating_network_id: network('public') } }).body.floatingip;
  const activeVm = () => {
    const { id } = create().body.server;
    cloud.advance(10);
    return { id, port: portsOf(id)[0]!.id };
  };
  const letIn = (rule: Record<string, unknown>) => {
    const security_group_id = cloud.state.security_groups[0]!.id;
    const security_group_rule = { security_group_id, direction: 'ingress', ethertype: 'IPv4', ...rule };
    return neutron('POST', 'security-group-rules', { security_group_rule });
  };

  it('needs the address, the running VM and the rule to let a packet in', () => {
    const vm = activeVm();
    const ip = address();
    const ping = () => reach(cloud.state, ip.floating_ip_address, 'icmp');
    const ssh = () => reach(cloud.state, ip.floating_ip_address, 'tcp', 22);
    neutron('PUT', `floatingips/${ip.id}`, { floatingip: { port_id: vm.port } });
    expect([ping(), ssh()]).toEqual(['lost', 'lost']);
    expect(letIn({ protocol: 'icmp' }).status).toBe(201);
    expect([ping(), ssh()]).toEqual(['answer', 'lost']);
    letIn({ protocol: 'tcp', port_range_min: 20, port_range_max: 30 });
    expect(ssh()).toBe('answer');
    expect(reach(cloud.state, ip.floating_ip_address, 'tcp', 25)).toBe('refused');
    call('POST', `/compute/v2.1/servers/${vm.id}/action`, { 'os-stop': null });
    cloud.advance(10);
    expect(ping()).toBe('lost');
    expect(portsOf(vm.id)[0]!.status).toBe('DOWN');
  });

  it('only lets in the addresses that a rule names', () => {
    const vm = activeVm();
    const ip = address();
    neutron('PUT', `floatingips/${ip.id}`, { floatingip: { port_id: vm.port } });
    letIn({ protocol: 'icmp', remote_ip_prefix: '10.0.0.0/24' });
    expect(reach(cloud.state, ip.floating_ip_address, 'icmp')).toBe('lost');
    letIn({ protocol: 'icmp', remote_ip_prefix: '198.51.100.10/32' });
    expect(reach(cloud.state, ip.floating_ip_address, 'icmp')).toBe('answer');
  });

  it('keeps a floating IP when its VM goes away', () => {
    const vm = activeVm();
    const ip = address();
    neutron('PUT', `floatingips/${ip.id}`, { floatingip: { port_id: vm.port } });
    call('DELETE', `/compute/v2.1/servers/${vm.id}`);
    cloud.advance(5);
    expect(neutron('GET', `floatingips/${ip.id}`).body.floatingip).toMatchObject({ port_id: null, status: 'DOWN' });
  });

  it('refuses a floating IP without a router on the way', () => {
    const other = neutron('POST', 'networks', { network: { name: 'other' } }).body.network.id;
    neutron('POST', 'subnets', { subnet: { network_id: other, cidr: '10.9.0.0/24', ip_version: 4 } });
    const { id } = create({ networks: [{ uuid: other }] }).body.server;
    cloud.advance(10);
    const answer = neutron('PUT', `floatingips/${address().id}`, { floatingip: { port_id: portsOf(id)[0]!.id } });
    expect(answer.status).toBe(404);
    expect(answer.error).toContain('is not reachable from subnet');
  });

  it('refuses to unplug what a floating IP needs', () => {
    const vm = activeVm();
    neutron('PUT', `floatingips/${address().id}`, { floatingip: { port_id: vm.port } });
    const inside = neutron('PUT', `routers/${router()}/remove_router_interface`, { subnet_id: subnet('private-subnet') });
    expect(inside).toMatchObject({ status: 409 });
    expect(inside.error).toContain('is required by one or more floating IPs.');
    const outside = neutron('PUT', `routers/${router()}`, { router: { external_gateway_info: {} } });
    expect(outside).toMatchObject({ status: 409 });
    expect(neutron('DELETE', `routers/${router()}`).error).toContain('has ports still attached');
  });

  it('refuses the same rule twice, a port without a protocol, and a group in use', () => {
    letIn({ protocol: 'tcp', port_range_min: 22, port_range_max: 22 });
    const again = { protocol: 'tcp', port_range_min: 22, port_range_max: 22, remote_ip_prefix: '0.0.0.0/0' };
    expect(letIn(again).error).toContain('Security group rule already exists.');
    expect(letIn({ port_range_min: 22 }).error).toContain('Must also specify protocol if port range is given.');
    activeVm();
    expect(neutron('DELETE', `security-groups/${cloud.state.security_groups[0]!.id}`).status).toBe(409);
  });

  it('hides from a project what belongs to another', () => {
    const count = () => neutron('GET', 'ports').body.ports.length;
    const seen = count();
    signIn('admin', 'admin');
    expect(count()).toBe(seen + 1); // the port of the router on the external network
  });
});

describe('the administrator', () => {
  const services = () => call('GET', '/compute/v2.1/os-services');

  it('is the only one to see the hosts, and can take them out of the scheduler', () => {
    expect(services().status).toBe(403);
    signIn('admin', 'admin');
    for (const { id } of services().body.services) {
      const body = { status: 'disabled', disabled_reason: 'test' };
      expect(call('PUT', `/compute/v2.1/os-services/${id}`, body).body.service.disabled_reason).toBe('test');
    }
    signIn('learner', 'island');
    const { id } = create().body.server;
    cloud.advance(10);
    expect(show(id).fault.message).toBe('No valid host was found. ');
  });

  it('sees the VMs of every project, and a project only its own', () => {
    create();
    const list = (query = '') => call('GET', `/compute/v2.1/servers/detail${query}`);
    expect(list('?all_tenants=1').status).toBe(403);
    signIn('admin', 'admin');
    expect(list().body.servers).toHaveLength(0);
    expect(list('?all_tenants=1').body.servers).toHaveLength(1);
  });
});

it('changes some fields of a cloud, and keeps the others', () => {
  const changed = changeCloud(description, { hosts: [{ name: 'compute-2', disabled: 'x' }], admin: true });
  expect(changed.hosts).toEqual([description.hosts[0], { ...description.hosts[1], disabled: 'x' }]);
  expect(changed.admin).toBe(true);
  expect(description.hosts[1]).not.toHaveProperty('disabled');
});

it('survives being saved and restored in the middle of a build', () => {
  const { id } = create().body.server;
  cloud.advance(3);
  const now = cloud.now();
  cloud = new Cloud(JSON.parse(JSON.stringify(cloud.state)), () => now - cloud.state.clock_shift + 60_000);
  expect(show(id).status).toBe('ACTIVE');
});
