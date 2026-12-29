import { beforeEach, expect, it } from 'vitest';
import { parse } from 'yaml';
import { readFileSync } from 'node:fs';
import { buildCloud, changeCloud } from '../../src/engine/build.ts';
import type { CloudChanges, CloudDescription } from '../../src/engine/build.ts';
import { Cloud } from '../../src/engine/cloud.ts';
import { ETC, emptyHost, newDeployment, writeFile } from '../../src/engine/deployed.ts';
import { agentRuns, operate, serviceUp } from '../../src/engine/hosts.ts';
import { runModule } from '../../src/engine/kolla.ts';
import { Shell } from '../../src/shell/shell.ts';

const NOW = Date.now();
const DAY = 86_400_000;
const small = parse(readFileSync(new URL('../../clouds/small-cloud.yaml', import.meta.url), 'utf8')) as CloudDescription;
const machine = { model: 'M', serial: 'S-1', bought_days_ago: 10, warranty_days_left: 300, memory: [{ slot: 'A1', size_gb: 8 }, { slot: 'B1', size_gb: 8 }] };
let cloud: Cloud;
let shell: Shell;

/** A cloud in service, where `compute-1` runs one VM and `compute-2` nothing. */
function start(changes: CloudChanges = {}): void {
  const description = changeCloud(changeCloud(small, {
    admin: true,
    control_hosts: [{ name: 'control-1' }],
    deploy_host: { servers: 'empty', kolla_ansible: 'active', in_service: true },
    servers: [{ name: 'web', image: 'cirros', flavor: 'm1.small', network: 'private', address: '10.0.0.11', host: 'compute-1', status: 'ACTIVE' }],
    hardware: [{ name: 'compute-1', ...machine }, { name: 'compute-2', ...machine, serial: 'S-2' }],
    spares: [{ model: 'N', serial: 'S-9', warranty_days_left: 900, vcpus: 4, ram_mb: 65536, disk_gb: 100, memory: [{ slot: 'A1', size_gb: 64 }] }],
  }), changes);
  const names = ['compute-1', 'compute-2', 'control-1'];
  const deployment = newDeployment(names);
  for (const name of names) {
    emptyHost(deployment, name);
    deployment.hosts[name]!.docker = true;
    deployment.hosts[name]!.containers[name === 'control-1' ? 'nova_scheduler' : 'nova_compute'] = { params: '', loaded: {}, started_at: null };
    for (const c of ['nova-compute', 'nova-scheduler']) writeFile(deployment, name, `${ETC}/${c}/config.json`, '{}');
  }
  cloud = new Cloud(buildCloud(description, NOW, { deployment, files: {} }), () => NOW);
  shell = new Shell(
    {
      edit: async () => {},
      runClient: async () => ({ stdout: '', stderr: '', code: 0, files: {} }),
      advance: async (s) => cloud.advance(s),
      operate: async (name, action, container) => operate(cloud, name, action, container),
      state: () => cloud.state,
    },
    {},
  );
}
const host = (name = 'compute-2') => cloud.state.hosts.find((h) => h.name === name)!;
const run = (line: string) => shell.run(line, 200);
const event = { after_days: 30, title: 'An alert', text: 'Look.', host: 'compute-1', fault: { part: 'memory' as const, slot: 'B1' } };

beforeEach(() => start());

it('opens no server that is on, and erases none that has VMs', async () => {
  expect((await run('remote-hands reinstall compute-2')).stderr).toContain('it is on');
  await run('ipmitool -H compute-1-bmc power off');
  const { code, stderr } = await run('remote-hands reinstall compute-1');
  expect(code).toBe(1);
  expect(stderr).toContain('web still lives on compute-1');
  expect(host('compute-1').installs).toBeUndefined();
});

it('installs a system again: no container, other keys, and the same place in Nova', async () => {
  host().enabled = false;
  await run('ipmitool -H compute-2-bmc power off');
  expect((await run('remote-hands reinstall compute-2')).code).toBe(0);
  expect(cloud.state.deployment!.hosts['compute-2']).toMatchObject({ bare: true, docker: false, containers: {} });
  expect(host()).toMatchObject({ enabled: false, power: 'on', ssh_key: 'changed' });
  expect(host().unknown_to_nova).toBeUndefined();
  cloud.advance(120);
  expect(serviceUp(host(), cloud.now())).toBe(false);

  expect((await run('ssh compute-2 uptime')).stderr).toContain('REMOTE HOST IDENTIFICATION HAS CHANGED');
  const ping = () => runModule(cloud, 'compute-2', 'ping', {}, undefined, false);
  expect(ping()).toMatchObject({ unreachable: true });
  expect((await run('ssh-keygen -R compute-2')).code).toBe(0);
  expect(ping()).toMatchObject({ unreachable: true });
  expect((await run('ssh compute-2 hostname')).stdout).toBe('compute-2\n');
  expect(ping()).toMatchObject({ ping: 'pong' });
});

it('does not start a service that a new system does not have', async () => {
  await run('ipmitool -H compute-2-bmc power off');
  await run('remote-hands reinstall compute-2');
  await run('ipmitool -H compute-2-bmc power cycle');
  cloud.advance(120);
  expect(agentRuns(host(), cloud.now())).toBe(false);
});

it('replaces a server by the one of the shelf, once', async () => {
  await run('ipmitool -H compute-2-bmc power off');
  expect((await run('remote-hands replace compute-2')).stdout).toContain('S-9');
  expect(host()).toMatchObject({ ram: 65536, vcpus: 4, hardware: { serial: 'S-9', work: ['server'] } });
  await run('ipmitool -H compute-2-bmc power off');
  expect((await run('remote-hands replace compute-2')).stderr).toContain('The shelf is empty');
});

it('keeps a server until the end of its warranty', async () => {
  await run('ipmitool -H compute-2-bmc power off');
  expect((await run('remote-hands retire compute-2')).stderr).toContain('under warranty');
  cloud.advance(301 * 86_400);
  expect((await run('remote-hands retire compute-2')).code).toBe(0);
  expect((await run('ssh compute-2 hostname')).stderr).toContain('Could not resolve hostname');
});

it('goes from event to event, and what nobody repaired fails', async () => {
  start({ timeline: [event, { after_days: 90, title: 'Later', text: 'Much later.' }] });
  expect((await run('calendar')).stdout).toContain('2 more events to come');
  expect((await run('calendar next')).stdout).toContain('An alert');
  expect(cloud.now()).toBe(NOW + 30 * DAY);
  expect((await run('ipmitool -H compute-1-bmc sel list')).stdout).toContain('Memory B1 | Correctable ECC');
  expect(cloud.state.servers[0]!.interrupted).toBe(false);
  await run('calendar next');
  expect(cloud.state.servers[0]!.interrupted).toBe(true);
  expect(host('compute-1').hardware!.events.at(-1)!.text).toBe('Uncorrectable ECC');
  expect((await run('calendar next')).stdout).toContain('empty');
});

it('leaves in peace a server whose part was changed in time', async () => {
  start({ timeline: [{ ...event, host: 'compute-2', fault: { part: 'memory', slot: 'B1' } }, { after_days: 90, title: 'Later', text: 'Much later.' }] });
  await run('calendar next');
  await run('ipmitool -H compute-2-bmc power off');
  await run('remote-hands memory compute-2 B1');
  await run('ipmitool -H compute-2-bmc power on');
  await run('calendar next');
  expect(host()).toMatchObject({ power: 'on', hardware: { work: ['memory B1'] } });
  expect(host().hardware!.events.some((e) => e.text === 'Uncorrectable ECC')).toBe(false);
});
