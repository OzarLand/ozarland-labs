import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it } from 'vitest';
import { agents } from '../../src/engine/agents.ts';
import { databaseAnswers, databaseLog, databaseStarted, strangeSetting } from '../../src/engine/database.ts';
import type { DeployedContainer } from '../../src/engine/types.ts';
import { frontendAt, portOf } from '../../src/engine/frontends.ts';
import { deployedCertificates, haproxyStarts, renewedCertificate, served } from '../../src/engine/certificates.ts';
import { parse } from 'yaml';
import { buildCloud, changeCloud } from '../../src/engine/build.ts';
import type { CloudDescription } from '../../src/engine/build.ts';
import { Cloud } from '../../src/engine/cloud.ts';
import { TIME_SERVICE, editFiles, emptyHost, loadFiles, newDeployment, runningNova, setting, textOf, wantedForCompute, writeFile } from '../../src/engine/deployed.ts';
import { operate } from '../../src/engine/hosts.ts';
import { imageId } from '../../src/engine/containers.ts';
import { healthOf } from '../../src/engine/health.ts';
import { CIRROS } from '../../src/engine/image.ts';
import { viewOf } from '../../src/checker/view.ts';
import { cablesOfVm, carries, makeBridge, plugCard, switchAgentStarted } from '../../src/engine/switches.ts';
import { askAddress } from '../../src/engine/dhcp.ts';
import { believes, longAnswers, networkMtu, passage } from '../../src/engine/mtu.ts';
import { reach } from '../../src/engine/path.ts';
import { glanceEnters } from '../../src/engine/services.ts';
import { refuse as refuseOf, runModule } from '../../src/engine/kolla.ts';

const NOW = Date.now();
const small = parse(readFileSync(new URL('../../clouds/small-cloud.yaml', import.meta.url), 'utf8')) as CloudDescription;
const FOLDER = '/etc/kolla/nova-compute';
const CONFIG = JSON.stringify({ config_files: [{ source: '/var/lib/kolla/config_files/nova.conf', dest: '/etc/nova/nova.conf' }] });
let cloud: Cloud;

beforeEach(() => {
  cloud = new Cloud(buildCloud(changeCloud(small, { admin: true, control_hosts: [{ name: 'control-1' }] }), NOW), () => NOW);
  cloud.state.deployment = newDeployment(cloud.state.hosts.map((h) => h.name));
});
const deployment = () => cloud.state.deployment!;
const refuse = (args: string[]) => refuseOf(args, deployment());
const compute = () => cloud.state.hosts.find((h) => h.name === 'compute-1')!;

it('says which commands the lab can run, before they start', () => {
  const why = (line: string) => refuse(line.split(' ').filter(Boolean));
  expect(why('reconfigure -i multinode -t nova')).toBeUndefined();
  expect(why('-i multinode genconfig --tags=nova --limit compute-1')).toBeUndefined();
  expect(why('')).toContain('Give a command');
  expect(why('--help')).toBeUndefined();
  expect(why('upgrade -i multinode -t nova')).toContain('"upgrade" is not simulated');
  expect(why('reconfigure -i multinode')).toContain('Add "-t nova"');
  expect(why('reconfigure -i multinode -t nova,neutron')).toContain('Add "-t nova"');
  expect(why('reconfigure -t nova')).toContain('use "-i multinode"');
});

it('reads a setting as oslo.config does', () => {
  const text = '[DEFAULT]\n# a = 0\na = 1\nb=2\na = 3\n[other]\na = 4\n';
  expect(setting(text, 'DEFAULT', 'a')).toBe('3');
  expect(setting(text, 'DEFAULT', 'b')).toBe('2');
  expect(setting(text, 'other', 'a')).toBe('4');
  expect(setting(text, 'other', 'b')).toBeUndefined();
});

it('keeps two texts apart: on the host, and read by the service', () => {
  const d = deployment();
  d.hosts['compute-1']!.containers.nova_compute = { loaded: {} } as never;
  writeFile(d, 'compute-1', `${FOLDER}/config.json`, CONFIG);
  writeFile(d, 'compute-1', `${FOLDER}/nova.conf`, 'first');
  expect(runningNova(d, 'compute-1')).toBe('');
  expect(loadFiles(cloud.state, compute(), 'nova_compute')).toBe(true);
  expect(runningNova(d, 'compute-1')).toBe('first');
  editFiles(cloud.state, 'compute-1', { [`${FOLDER}/config.json`]: CONFIG, [`${FOLDER}/nova.conf`]: 'by hand' });
  expect(runningNova(d, 'compute-1')).toBe('first');
  loadFiles(cloud.state, compute(), 'nova_compute');
  expect(runningNova(d, 'compute-1')).toBe('by hand');
});

it('reads the settings of the deploy host in the order of Kolla-Ansible', () => {
  const wanted = (files: Record<string, string>) => {
    const sources = Object.fromEntries(Object.entries(files).map(([name, value]) => [`/etc/kolla/config/${name}`, `[DEFAULT]\na = ${value}\n`]));
    return ['compute-1', 'compute-2'].map((h) => wantedForCompute(sources, h, 'a'));
  };
  expect(wanted({ 'nova.conf': '1', 'nova/nova-scheduler.conf': '9' })).toEqual(['1', '1']);
  expect(wanted({ 'nova.conf': '1', 'nova/compute-1/nova.conf': '3', 'nova/nova-compute.conf': '2' })).toEqual(['3', '2']);
  expect(wanted({})).toEqual([undefined, undefined]);
});

it('does not start a container that misses one of its files', () => {
  deployment().hosts['compute-1']!.containers.nova_compute = { loaded: {} } as never;
  writeFile(deployment(), 'compute-1', `${FOLDER}/config.json`, CONFIG);
  expect(loadFiles(cloud.state, compute(), 'nova_compute')).toBe(false);
});

it('refuses a module that it does not know, and an unknown host', () => {
  expect(runModule(cloud, 'compute-1', 'dnf', {}, undefined, false)).toMatchObject({ failed: true, msg: expect.stringContaining('"dnf" is not simulated') });
  expect(runModule(cloud, 'compute-9', 'setup', {}, undefined, false)).toMatchObject({ unreachable: true });
  expect(runModule(cloud, 'compute-1', 'setup', {}, undefined, false)).toMatchObject({ ansible_facts: { ansible_hostname: 'compute-1' } });
});

describe('an empty server', () => {
  const play = (module: string, args: object, dry = false) => runModule(cloud, 'compute-1', module, args, undefined, dry);
  const command = (text: string) => play('command', { _raw_params: text });
  beforeEach(() => emptyHost(deployment(), 'compute-1'));

  it('has Docker after its package, and not before', () => {
    expect(command('docker --version')).toMatchObject({ failed: true, rc: 2 });
    expect(play('systemd', { name: 'docker', state: 'restarted' })).toMatchObject({ failed: true });
    expect(play('apt', { name: ['docker-ce'], state: 'present' }, true)).toEqual({ changed: true });
    expect(deployment().hosts['compute-1']!.docker).toBe(false);
    expect(play('apt', { name: ['docker-ce'], state: 'present' })).toEqual({ changed: true });
    expect(play('apt', { name: ['docker-ce'], state: 'present' })).toEqual({ changed: false });
    expect(command('docker --version')).toMatchObject({ rc: 0, stdout: expect.stringContaining('Docker version') });
  });

  it('changes its files once', () => {
    const path = '/etc/hosts';
    const line = { dest: path, regexp: '^127.0.1.1\\b.*\\s+compute-1', state: 'absent' };
    const block = { dest: path, marker: '# {mark} TEST', block: '192.0.2.13 control-1\n' };
    expect([play('lineinfile', line), play('lineinfile', line)]).toEqual([{ changed: true }, { changed: false }]);
    expect([play('blockinfile', block), play('blockinfile', block)]).toEqual([{ changed: true }, { changed: false }]);
    expect(play('blockinfile', { ...block, block: '192.0.2.14 control-1\n' })).toEqual({ changed: true });
    expect(textOf(deployment(), deployment().hosts['compute-1']!.files[path])).toMatch(/ip6-loopback\n# BEGIN TEST\n192\.0\.2\.14 control-1\n# END TEST\n$/);
    expect(command('getent ahostsv4 control-1').stdout).toMatch(/^192\.0\.2\.14 +STREAM/);
  });

  it('says when nobody keeps its clock, and when another machine has an address', () => {
    expect(command('timedatectl status').stdout).toContain('synchronized: yes');
    deployment().hosts['compute-1']!.clock = 'stopped';
    expect(command('timedatectl status').stdout).toContain('synchronized: no');
    operate(cloud, 'compute-1', 'unit-start', TIME_SERVICE);
    expect(deployment().hosts['compute-1']!.clock).toBe('running');
    expect(command('ping -c 3 192.0.2.5')).toMatchObject({ rc: 1 });
    deployment().strangers = ['192.0.2.5'];
    expect(command('ping -c 3 192.0.2.5')).toMatchObject({ rc: 0 });
  });

  it('runs only the commands of the lab', () => {
    deployment().commands = ['bootstrap-servers'];
    expect(refuse(['bootstrap-servers', '-i', 'multinode'])).toBeUndefined();
    expect(refuse(['deploy', '-i', 'multinode'])).toContain('comes later');
  });
});

describe('a cloud that the learner deployed', () => {
  const VIP = '192.0.2.5';
  const three = parse(readFileSync(new URL('../../clouds/three-servers.yaml', import.meta.url), 'utf8')) as CloudDescription;
  let token = '';
  const ask = (method: string, url: string, body?: unknown, type = 'application/json') => {
    const text = typeof body === 'string' ? body : body ? JSON.stringify(body) : null;
    const { status, headers, body: answer } = cloud.handle(method, `http://${VIP}:${url}`, { 'X-Auth-Token': token, 'Content-Type': type }, text);
    return { status, headers, body: answer && status !== 0 ? JSON.parse(answer) : answer };
  };
  const signIn = (password: string) => ask('POST', '5000/v3/auth/tokens', { auth: { identity: { methods: ['password'], password: { user: { name: 'admin', password } } } } });
  const run = (...names: string[]) => {
    for (const name of names) deployment().hosts['control-1']!.containers[name] = { loaded: {}, started_at: null } as never;
  };

  beforeEach(() => {
    const start = { deployment: newDeployment(['control-1', 'compute-1', 'compute-2']), files: {} };
    for (const name of Object.keys(start.deployment.hosts)) emptyHost(start.deployment, name);
    cloud = new Cloud(buildCloud(changeCloud(three, { outside: { cidr: '203.0.113.0/24', gateway: '203.0.113.1' } }), NOW, start), () => NOW);
    writeFile(deployment(), 'control-1', '/etc/kolla/keepalived/keepalived.conf', `virtual_ipaddress {\n    ${VIP} dev ens3\n}`);
    run('haproxy', 'keepalived', 'keystone', 'glance_api', 'nova_api', 'neutron_server');
    const answer = signIn('lab');
    token = answer.headers['X-Subject-Token'] ?? '';
  });

  it('answers on the ports of the services that run, and nowhere else', () => {
    expect(signIn('other').status).toBe(401);
    expect(ask('GET', '5000/v3/projects').body.projects.map((p: { name: string }) => p.name)).toEqual(['admin', 'service']);
    expect(ask('GET', '8780/')).toMatchObject({ status: 0, body: expect.stringContaining('Connection refused') });
    const { catalog } = ask('GET', '5000/v3/auth/catalog').body;
    expect(catalog.map((s: { name: string }) => s.name)).toEqual(['keystone', 'glance', 'nova', 'neutron', 'heat', 'heat-cfn']);
    expect(JSON.stringify(catalog)).not.toContain('cloud.lab');
    delete deployment().hosts['control-1']!.containers.keystone;
    expect(signIn('lab').status).toBe(0);
  });

  it('takes the only image that it knows, and refuses another file', () => {
    const { id, status } = ask('POST', '9292/v2/images', { name: 'cirros', disk_format: 'qcow2', container_format: 'bare', visibility: 'public', os_type: 'linux' }).body;
    expect(status).toBe('queued');
    const upload = (text: string) => cloud.handle('PUT', `http://${VIP}:9292/v2/images/${id}/file`, { 'X-Auth-Token': token, 'Content-Type': 'application/octet-stream' }, text).status;
    expect(upload('something else')).toBe(501);
    expect(upload(CIRROS.text)).toBe(204);
    expect(ask('GET', `9292/v2/images/${id}`).body).toMatchObject({ status: 'active', size: CIRROS.size, os_type: 'linux' });
  });

  it('adds a flavor once', () => {
    const flavor = { name: 'm1.tiny', id: '1', ram: 512, vcpus: 1, disk: 1 };
    expect(ask('POST', '8774/v2.1/flavors', { flavor }).status).toBe(200);
    expect(ask('POST', '8774/v2.1/flavors', { flavor }).body.conflictingRequest.message).toBe('Flavor with ID 1 already exists.');
    expect(ask('POST', '8774/v2.1/flavors', { flavor: { ...flavor, id: '2' } }).body.conflictingRequest.message).toBe('Flavor with name m1.tiny already exists.');
  });

  it('plugs one flat network into the outside, and leads nowhere when its addresses are wrong', () => {
    const flat = { name: 'public1', 'router:external': true, 'provider:network_type': 'flat', 'provider:physical_network': 'physnet1' };
    expect(ask('POST', '9696/v2.0/networks', { network: { ...flat, 'provider:physical_network': 'physnet2' } }).status).toBe(400);
    const { id } = ask('POST', '9696/v2.0/networks', { network: flat }).body.network;
    expect(ask('POST', '9696/v2.0/networks', { network: flat }).body.NeutronError.type).toBe('FlatNetworkInUse');
    const subnet = (cidr: string, gateway_ip: string, start: string, end: string) =>
      ask('POST', '9696/v2.0/subnets', { subnet: { network_id: id, ip_version: 4, cidr, gateway_ip, enable_dhcp: false, allocation_pools: [{ start, end }] } });
    expect(subnet('203.0.113.0/24', '203.0.113.1', '203.0.114.1', '203.0.114.9').body.NeutronError.type).toBe('OutOfBoundsAllocationPool');
    expect(subnet('203.0.113.0/24', '203.0.113.1', '203.0.113.1', '203.0.113.9').body.NeutronError.type).toBe('GatewayConflictWithAllocationPools');
    expect(subnet('203.0.113.0/24', '203.0.113.1', '203.0.113.100', '203.0.113.100').status).toBe(201);
    const router = ask('POST', '9696/v2.0/routers', { router: { name: 'r', external_gateway_info: { network_id: id } } }).body.router;
    expect(router.external_gateway_info.external_fixed_ips[0].ip_address).toBe('203.0.113.100');
    expect(reach(cloud.state, '203.0.113.100', 'icmp', undefined, NOW)).toBe('answer');
    cloud.state.outside = { cidr: '198.51.100.0/24', gateway: '198.51.100.1' };
    expect(reach(cloud.state, '203.0.113.100', 'icmp', undefined, NOW)).toBe('lost');
    // The only address of the range is taken.
    expect(ask('POST', '9696/v2.0/floatingips', { floatingip: { floating_network_id: id } }).status).toBe(409);
  });
});

describe('a cloud in service', () => {
  const island = parse(readFileSync(new URL('../../clouds/island.yaml', import.meta.url), 'utf8')) as CloudDescription;
  const NOVA_CONF = (address: string) => `[DEFAULT]\ntransport_url = rabbit://openstack:lab@${address}:5672//\n`;
  const start = () => {
    const d = newDeployment(['control-1', 'compute-1', 'compute-2']);
    for (const name of Object.keys(d.hosts)) {
      emptyHost(d, name);
      d.hosts[name]!.docker = true;
    }
    for (const [host, container] of [['control-1', 'nova_scheduler'], ['compute-1', 'nova_compute'], ['compute-2', 'nova_compute']] as const) {
      const folder = `/etc/kolla/${container.replace('_', '-')}`;
      writeFile(d, host, `${folder}/config.json`, CONFIG);
      writeFile(d, host, `${folder}/nova.conf`, NOVA_CONF('192.0.2.13'));
      d.hosts[host]!.containers[container] = { image: container.replace('_', '-'), params: '', loaded: { '/etc/nova/nova.conf': d.hosts[host]!.files[`${folder}/nova.conf`]! }, started_at: null };
    }
    d.hosts['control-1']!.containers.rabbitmq = { params: '', loaded: {}, started_at: null };
    return { deployment: d, files: {} };
  };
  const make = (changes: Record<string, unknown>) => {
    let now = NOW;
    cloud = new Cloud(buildCloud(changeCloud(island, changes), NOW, start()), () => now);
    return { later: (seconds: number) => (now += seconds * 1000) };
  };
  const host = (name: string) => cloud.state.hosts.find((h) => h.name === name)!;
  const health = (name: string) => healthOf(cloud.state, host(name), 'nova_compute', true, cloud.now()).health;

  it('cuts nova-compute from a RabbitMQ that is not there, until its file is right', () => {
    const { later } = make({
      hosts: [{ name: 'compute-2', fault: 'file-changed' }],
      deploy_host: { edited: [{ host: 'compute-2', file: 'nova-compute/nova.conf', from: '192.0.2.13', to: '192.0.2.31' }] },
    });
    expect([health('compute-1'), health('compute-2')]).toEqual(['healthy', 'unhealthy']);
    expect(host('compute-2').log.at(-1)!.text).toContain('AMQP server on 192.0.2.31:5672 is unreachable');
    operate(cloud, 'compute-2', 'unit-restart');
    later(60);
    expect(health('compute-2')).toBe('unhealthy');
    writeFile(deployment(), 'compute-2', '/etc/kolla/nova-compute/nova.conf', NOVA_CONF('192.0.2.13'));
    operate(cloud, 'compute-2', 'unit-restart');
    later(60);
    expect(health('compute-2')).toBe('healthy');
  });

  it('keeps the DHCP agent alive when nova-scheduler stops', () => {
    const { later } = make({ control_hosts: [{ name: 'control-1', fault: 'agent-stopped' }] });
    later(300);
    const answer = agents({ cloud, state: cloud.state, caller: { admin: true } } as never, { method: 'GET', query: new URLSearchParams() } as never, undefined);
    const known = (JSON.parse(answer.body as string) as { agents: { alive: boolean }[] }).agents;
    expect(known).toHaveLength(6);
    expect(known.every((a) => a.alive)).toBe(true);
  });

  it('refuses an image on a server without Docker', () => {
    make({});
    deployment().hosts['compute-1']!.docker = false;
    const args = { action: 'pull_image', image: 'quay.io/openstack.kolla/nova-compute:2026.1-ubuntu-noble' };
    expect(runModule(cloud, 'compute-1', 'kolla_container', args, undefined, false)).toMatchObject({ failed: true });
    expect(runModule(cloud, 'compute-2', 'kolla_container', args, undefined, false)).toMatchObject({ changed: true });
  });

  it('brings a new build with "pull" only, and makes a new container for it', () => {
    make({ deploy_host: { new_builds: ['nova-compute'] } });
    const image = 'quay.io/openstack.kolla/nova-compute:2026.1-ubuntu-noble';
    const place = deployment().hosts['compute-1']!;
    place.images.push(image);
    const container = (args: Record<string, unknown>) => runModule(cloud, 'compute-1', 'kolla_container', { image, name: 'nova_compute', ...args }, undefined, false);
    const differs = () => container({ action: 'compare_container' });
    place.containers.nova_compute!.params = 'none';
    container({ action: 'recreate_or_restart_container' });
    expect(differs()).toMatchObject({ changed: false });
    expect(container({ action: 'pull_image' })).toMatchObject({ changed: true });
    expect(container({ action: 'pull_image' })).toMatchObject({ changed: false });
    expect(differs()).toMatchObject({ changed: true });
    container({ action: 'recreate_or_restart_container' });
    expect(place.containers.nova_compute).toMatchObject({ rebuilt: true, created_at: expect.any(Number) });
    expect(imageId('nova-compute')).not.toBe(imageId('nova-compute', true));
  });

  /** The lists of the administrator, on the internal address of the cloud. */
  const signedIn = () => {
    for (const name of ['haproxy', 'keepalived', 'keystone', 'nova_api', 'neutron_server']) deployment().hosts['control-1']!.containers[name] = { params: '', loaded: {}, started_at: null };
    writeFile(deployment(), 'control-1', '/etc/kolla/keepalived/keepalived.conf', 'virtual_ipaddress {\n    192.0.2.5 dev ens3\n}');
    let token = '';
    const ask = (method: string, url: string, body?: unknown) => {
      const headers = { 'X-Auth-Token': token, 'Content-Type': 'application/json', 'OpenStack-API-Version': 'compute 2.95' };
      return cloud.handle(method, `http://192.0.2.5:${url}`, headers, body ? JSON.stringify(body) : null);
    };
    token = ask('POST', '5000/v3/auth/tokens', { auth: { identity: { methods: ['password'], password: { user: { name: 'admin', password: 'lab', domain: { id: 'default' } } } }, scope: { project: { name: 'admin', domain: { id: 'default' } } } } }).headers['X-Subject-Token']!;
    const list = (url: string, kind: string): { id: string; host: string }[] => JSON.parse(ask('GET', url).body!)[kind];
    return {
      services: () => list('8774/v2.1/os-services?binary=nova-compute', 'services'),
      agents: () => list('9696/v2.0/agents', 'agents').filter((a) => a.host.startsWith('compute')),
      remove: (url: string) => ask('DELETE', url).status,
      post: (url: string, body: unknown) => {
        const answer = ask('POST', url, body);
        return { status: answer.status, body: JSON.parse(answer.body!) };
      },
      put(url: string, body: unknown) {
        const answer = ask('PUT', url, body);
        return { status: answer.status, body: JSON.parse(answer.body!) };
      },
    };
  };
  const names = (items: { host: string }[]) => items.map((i) => i.host);

  it('carries a provider network from Neutron to a cable, by the bridge that the agent knows', () => {
    const { later } = make({ cables: [{ name: 'town', card: 'eth1', vlan: 120, cidr: '172.16.120.0/24', gateway: '172.16.120.1' }, { name: 'harbour', card: 'eth2', cidr: '172.16.50.0/24', gateway: '172.16.50.1' }] });
    const d = cloud.state.deployment!;
    const node = d.hosts['control-1']!;
    const run = (container: string, file: string, text: string) => {
      writeFile(d, 'control-1', `/${container}`, text);
      node.containers[container] = { params: '', started_at: null, loaded: { [`/etc/neutron/plugins/ml2/${file}`]: node.files[`/${container}`]! } };
      switchAgentStarted(cloud.state, host('control-1'), cloud.now());
      cloud.settle();
    };
    const { post, put } = signedIn();
    const network = (body: object) => post('9696/v2.0/networks', { network: { 'router:external': true, ...body } });
    const cables = (name: string) => viewOf(cloud.state).network.find((n) => n.name === name)!.cable;
    expect(makeBridge(cloud.state, 'control-1', 'br-ex', false)).toBe(true);
    expect(plugCard(cloud.state, 'control-1', 'br-ex', 'eth1', false)).toEqual({ changed: true });
    run('neutron_openvswitch_agent', 'openvswitch_agent.ini', '[ovs]\nbridge_mappings = physnet1:br-ex\n');
    run('neutron_server', 'ml2_conf.ini', '[ml2_type_flat]\nflat_networks = physnet1\n[ml2_type_vlan]\nnetwork_vlan_ranges =\n');
    expect(cables('public1')).toBe('outside');

    const town = { name: 'town', 'provider:network_type': 'vlan', 'provider:physical_network': 'physnet1' };
    expect(network(town).body.NeutronError.message).toMatch(/physical_network 'physnet1' unknown for VLAN provider network/);
    run('neutron_server', 'ml2_conf.ini', '[ml2_type_flat]\nflat_networks = physnet1,physnet2\n[ml2_type_vlan]\nnetwork_vlan_ranges = physnet1:100:101\n');
    expect(network({ ...town, 'provider:segmentation_id': 120 }).status).toBe(201);
    expect(network({ ...town, 'provider:segmentation_id': 120 }).body.NeutronError.type).toBe('VlanIdInUse');
    expect([1, 2, 3].map((n) => network({ ...town, name: `v${n}` }).body.network?.['provider:segmentation_id'])).toEqual([100, 101, undefined]);
    cloud.settle();
    expect([cables('town'), cables('v1')]).toEqual(['town', '']);
    // The cable of a network is chosen once. The same values again change nothing.
    const change = (body: object) => put(`9696/v2.0/networks/${cloud.state.networks.find((n) => n.name === 'town')!.id}`, { network: body });
    expect(change({ 'provider:physical_network': 'physnet2' }).body.NeutronError.message).toMatch(/does not support updating the following provider network attributes: /);
    expect(change({ 'provider:network_type': 'vlan', 'provider:physical_network': 'physnet1' }).status).toBe(200);

    // The agent stops when a bridge is missing, and comes back by itself once it is there.
    run('neutron_openvswitch_agent', 'openvswitch_agent.ini', '[ovs]\nbridge_mappings = physnet1:br-ex,physnet2:br-ex2\n');
    network({ name: 'harbour', 'provider:network_type': 'flat', 'provider:physical_network': 'physnet2' });
    later(90);
    cloud.settle();
    const agent = () => viewOf(cloud.state, {}, cloud.now()).host.find((h) => h.name === 'control-1')!.network_agent;
    expect([agent(), cables('harbour'), cables('public1')]).toEqual(['down', '', 'outside']);
    makeBridge(cloud.state, 'control-1', 'br-ex2', false);
    expect(plugCard(cloud.state, 'control-1', 'br-ex2', 'eth1', false)).toEqual({ error: 'ovs-vsctl: cannot create a port named eth1 because a port named eth1 already exists on bridge br-ex' });
    plugCard(cloud.state, 'control-1', 'br-ex2', 'eth2', false);
    cloud.settle();
    later(20);
    cloud.settle();
    expect([agent(), cables('harbour')]).toEqual(['up', 'harbour']);
  });

  it('lets Glance enter the database with the password that MariaDB knows, and no other', () => {
    make({});
    const d = cloud.state.deployment!;
    const loads = (password: string) => {
      writeFile(d, 'control-1', '/glance', `[database]\nconnection = mysql+pymysql://glance:${password}@192.0.2.5/glance\n`);
      d.hosts['control-1']!.containers.glance_api = { params: '', started_at: null, loaded: { '/etc/glance/glance-api.conf': d.hosts['control-1']!.files['/glance']! } };
    };
    loads('old');
    expect(glanceEnters(cloud.state)).toBe(true);
    d.database_users = { glance: 'new' };
    expect(glanceEnters(cloud.state)).toBe(false);
    loads('new');
    expect(glanceEnters(cloud.state)).toBe(true);
  });

  it('loses the packets that are too big for the road, and says nothing', () => {
    make({ road_mtu: 1400 });
    const shop = cloud.state.servers.find((s) => s.name === 'shop')!;
    const net = cloud.state.networks.find((n) => n.id === shop.network_ids[0])!;
    const from = (size: number) => passage(cloud.state, undefined, '203.0.113.150', size);
    expect([from(1350), from(1351), from(1450)]).toEqual(['passes', 'lost', 'lost']);
    expect(from(1451)).toEqual({ limit: 1450, said_by: '203.0.113.110' });
    expect(longAnswers(cloud.state, undefined, '203.0.113.150')).toBe(false);

    const d = cloud.state.deployment!;
    writeFile(d, 'control-1', '/ml2', '[ml2]\npath_mtu = 1400\n');
    d.hosts['control-1']!.containers.neutron_server = { params: '', started_at: null, loaded: { '/etc/neutron/plugins/ml2/ml2_conf.ini': d.hosts['control-1']!.files['/ml2']! } };
    expect([networkMtu(cloud.state, {}), networkMtu(cloud.state, { physical_network: 'physnet1' })]).toEqual([1350, 1500]);
    // The network that exists keeps its size, and the VM what it learnt.
    expect([net.mtu, believes(cloud.state, shop)]).toEqual([1450, 1450]);
    net.mtu = 1350;
    expect([from(1351), believes(cloud.state, shop)]).toEqual([{ limit: 1350, said_by: '203.0.113.110' }, 1450]);
    askAddress(cloud.state, shop, cloud.now());
    expect(believes(cloud.state, shop)).toBe(1350);
  });

  it('gives a VM the cable of its own host only, and Neutron refuses the port elsewhere', () => {
    make({ cables: [{ name: 'town', card: 'eth1', vlan: 120, cidr: '172.16.120.0/24', gateway: '172.16.120.1' }], networks: [{ name: 'town', physical_network: 'physnet1', vlan: 120, subnet: { name: 'town-subnet', cidr: '172.16.120.0/24' } }] });
    const d = cloud.state.deployment!;
    const town = cloud.state.networks.find((n) => n.name === 'town')!;
    expect([carries(cloud.state, 'compute-1', town), cablesOfVm(cloud.state, 'compute-1', town)]).toEqual([false, []]);
    writeFile(d, 'compute-1', '/agent', '[ovs]\nbridge_mappings = physnet1:br-ex\n');
    d.hosts['compute-1']!.containers.neutron_openvswitch_agent = { params: '', started_at: null, loaded: { '/etc/neutron/plugins/ml2/openvswitch_agent.ini': d.hosts['compute-1']!.files['/agent']! } };
    makeBridge(cloud.state, 'compute-1', 'br-ex', false);
    plugCard(cloud.state, 'compute-1', 'br-ex', 'eth1', false);
    expect([carries(cloud.state, 'compute-1', town), cablesOfVm(cloud.state, 'compute-1', town)]).toEqual([true, ['town']]);
    expect(carries(cloud.state, 'compute-2', town)).toBe(false);
  });

  it('forgets a server that is empty and stopped, and not before', () => {
    const { later } = make({});
    const { services, agents, remove } = signedIn();
    const idOf = (items: { id: string; host: string }[], name: string) => items.find((i) => i.host === name)!.id;
    expect(remove(`8774/v2.1/os-services/${idOf(services(), 'compute-2')}`)).toBe(409);
    expect(remove(`9696/v2.0/agents/${idOf(agents(), 'compute-2')}`)).toBe(204);
    expect(names(agents())).toEqual(['compute-1']);
    // Its agent still runs, and reports.
    later(60);
    expect(names(agents())).toEqual(['compute-1', 'compute-2']);
    cloud.state.servers = cloud.state.servers.filter((s) => s.host !== 'compute-2');
    operate(cloud, 'compute-2', 'unit-stop', 'neutron_openvswitch_agent');
    operate(cloud, 'compute-2', 'unit-stop');
    // The agent of Open vSwitch takes up to a minute to stop.
    later(90);
    expect(remove(`9696/v2.0/agents/${idOf(agents(), 'compute-2')}`)).toBe(204);
    expect(remove(`8774/v2.1/os-services/${idOf(services(), 'compute-2')}`)).toBe(204);
    later(600);
    expect([names(services()), names(agents())]).toEqual([['compute-1'], ['compute-1']]);
  });

  it('learns about a new server when its services start', () => {
    const { later } = make({ new_servers: [{ name: 'compute-3', vcpus: 8, ram_mb: 16384, disk_gb: 100 }] });
    const { services, agents } = signedIn();
    expect([names(services()), names(agents())]).toEqual([['compute-1', 'compute-2'], ['compute-1', 'compute-2']]);
    writeFile(deployment(), 'compute-3', '/etc/kolla/nova-compute/config.json', CONFIG);
    writeFile(deployment(), 'compute-3', '/etc/kolla/nova-compute/nova.conf', NOVA_CONF('192.0.2.13'));
    deployment().hosts['compute-3']!.containers.nova_compute = { image: 'nova-compute', params: '', loaded: {}, started_at: null };
    for (const container of ['openvswitch_vswitchd', 'nova_libvirt', 'neutron_openvswitch_agent', undefined]) operate(cloud, 'compute-3', 'unit-start', container);
    later(120);
    cloud.settle();
    expect(names(services())).toContain('compute-3');
    expect(names(agents())).toContain('compute-3');
  });

  it('only stops whole servers', () => {
    make({});
    expect(refuse(['stop', '-i', 'multinode', '--yes-i-really-really-mean-it', '-t', 'nova'])).toContain('only stops whole servers');
    expect(refuse(['stop', '-i', 'multinode', '--yes-i-really-really-mean-it', '--limit', 'compute-2'])).toBeUndefined();
  });
});

describe('a cloud in HTTPS', () => {
  const { 'haproxy-internal.pem': current } = deployedCertificates();
  const { 'cloud.crt': crt, 'cloud.key': key } = renewedCertificate();
  const PEM = '/etc/haproxy/certificates/haproxy-internal.pem';
  const loaded = (text: string) => {
    const d = newDeployment(['control-1']);
    writeFile(d, 'control-1', '/pem', text);
    d.hosts['control-1']!.containers.haproxy = { params: '', loaded: { [PEM]: d.hosts['control-1']!.files['/pem']! }, started_at: null };
    return d;
  };

  it('serves the certificate that HAProxy has loaded', () => {
    expect(served({ deployment: loaded(current) })).toBe('island-1');
    expect(served({ deployment: loaded(crt + key) })).toBe('island-2');
  });

  it('needs the right key beside it', () => {
    for (const text of [crt, key, crt + readKey(current), '']) {
      const d = loaded(text);
      expect(haproxyStarts(d, d.hosts['control-1']!.containers.haproxy!.loaded)).toBe(false);
    }
  });

  const readKey = (text: string) => text.slice(text.indexOf('-----BEGIN PRIVATE'));
});

it('opens the ports that HAProxy has read, not those of its files', () => {
  const d = newDeployment(['control-1']);
  const file = (port: number) => `frontend horizon_front\n    mode http\n    bind 192.0.2.5:${port}\n`;
  writeFile(d, 'control-1', '/old', file(80));
  writeFile(d, 'control-1', '/new', file(8088));
  const { containers, files } = d.hosts['control-1']!;
  const container = { params: '', loaded: {}, started_at: null };
  containers.haproxy = { ...container, loaded: { '/etc/haproxy/services.d/horizon.cfg': files['/old']! } };
  expect(frontendAt({ deployment: d }, '192.0.2.5', 80)).toBeUndefined();
  containers.keepalived = container;
  expect([80, 8088].map((port) => frontendAt({ deployment: d }, '192.0.2.5', port))).toEqual(['horizon_front', undefined]);
  containers.haproxy.loaded = { '/etc/haproxy/services.d/horizon.cfg': files['/new']! };
  expect(portOf({ deployment: d }, 'horizon_front')).toBe(8088);
  containers.haproxy.stopped_at = 1;
  expect(portOf({ deployment: d }, 'horizon_front')).toBeUndefined();
});

describe('the database', () => {
  const conf = (line: string) => `[client]\nanything = 1\n[mysqld]\nport = 3306\n${line}\n[server]\npid-file = /p\n`;
  it('refuses a word that is almost right, and does not judge the others', () => {
    expect(strangeSetting(conf('max-connections = 4000'))).toBeUndefined();
    expect(strangeSetting(conf('max_conections = 4000'))).toEqual({ line: 'max_conections=4000', misspelled: true });
    expect(strangeSetting(conf('aria_pagecache_buffer_size = 1G'))).toMatchObject({ misspelled: false });
  });

  it('stops again at each start, until its file is right', () => {
    const d = newDeployment(['control-1']);
    const container: DeployedContainer = { params: '', loaded: {}, started_at: null };
    const load = (line: string) => {
      writeFile(d, 'control-1', '/cnf', conf(line));
      container.loaded = { '/etc/mysql/my.cnf': d.hosts['control-1']!.files['/cnf']! };
    };
    load('max_conections = 4000');
    databaseStarted(d, container, 1_000);
    expect(databaseLog(d, container, 26_000).match(/unknown variable 'max_conections=4000'/g)).toHaveLength(3);
    d.in_service = true;
    d.hosts['control-1']!.containers.mariadb = container;
    expect(databaseAnswers({ deployment: d })).toBe(false);
    load('max_connections = 4000');
    delete container.stopped_at;
    databaseStarted(d, container, 60_000);
    expect(databaseAnswers({ deployment: d })).toBe(true);
    expect(databaseLog(d, container, 60_000)).toMatch(/^\S+ 00:01:00 0 \[Note\] .*ready for connections\.\n$/);
  });
});
