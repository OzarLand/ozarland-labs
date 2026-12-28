import { readFileSync } from 'node:fs';
import { beforeEach, expect, it } from 'vitest';
import { parse } from 'yaml';
import { buildCloud, changeCloud } from '../../src/engine/build.ts';
import type { CloudDescription } from '../../src/engine/build.ts';
import { Cloud } from '../../src/engine/cloud.ts';
import { editFiles, loadFiles, newDeployment, runningNova, setting, wantedForCompute, writeFile } from '../../src/engine/deployed.ts';
import { refuse, runModule } from '../../src/engine/kolla.ts';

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
  const write = (files: Record<string, string>) =>
    editFiles(cloud.state, 'localhost', Object.fromEntries(Object.entries(files).map(([name, value]) => [`/etc/kolla/config/${name}`, `[DEFAULT]\na = ${value}\n`])));
  const wanted = () => ['compute-1', 'compute-2'].map((h) => wantedForCompute(deployment(), h, 'a'));
  write({ 'nova.conf': '1', 'nova/nova-scheduler.conf': '9' });
  expect(wanted()).toEqual(['1', '1']);
  write({ 'nova.conf': '1', 'nova/compute-1/nova.conf': '3', 'nova/nova-compute.conf': '2' });
  expect(wanted()).toEqual(['3', '2']);
  write({});
  expect(wanted()).toEqual([undefined, undefined]);
});

it('does not start a container that misses one of its files', () => {
  deployment().hosts['compute-1']!.containers.nova_compute = { loaded: {} } as never;
  writeFile(deployment(), 'compute-1', `${FOLDER}/config.json`, CONFIG);
  expect(loadFiles(cloud.state, compute(), 'nova_compute')).toBe(false);
});

it('refuses a module that it does not know, and an unknown host', () => {
  expect(runModule(cloud, 'compute-1', 'apt', {}, undefined, false)).toMatchObject({ failed: true, msg: expect.stringContaining('"apt" is not simulated') });
  expect(runModule(cloud, 'compute-9', 'setup', {}, undefined, false)).toMatchObject({ unreachable: true });
  expect(runModule(cloud, 'compute-1', 'setup', {}, undefined, false)).toMatchObject({ ansible_facts: { ansible_hostname: 'compute-1' } });
});
