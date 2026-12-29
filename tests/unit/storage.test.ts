/** Ceph and the storage array: the cluster itself, and what the VMs feel. What Kolla-Ansible writes for them is played by the labs. */
import { expect, it } from 'vitest';
import { parse } from 'yaml';
import { readFileSync } from 'node:fs';
import { viewOf } from '../../src/checker/view.ts';
import { buildCloud, changeCloud } from '../../src/engine/build.ts';
import type { CloudChanges, CloudDescription } from '../../src/engine/build.ts';
import { Cloud } from '../../src/engine/cloud.ts';
import { emptyHost, newDeployment } from '../../src/engine/deployed.ts';
import { operate } from '../../src/engine/hosts.ts';
import { Shell } from '../../src/shell/shell.ts';

const NOW = Date.now();
const small = parse(readFileSync(new URL('../../clouds/small-cloud.yaml', import.meta.url), 'utf8')) as CloudDescription;

function start(changes: CloudChanges) {
  const description = changeCloud(changeCloud(small, { admin: true, control_hosts: [{ name: 'control-1' }], deploy_host: { servers: 'empty', kolla_ansible: 'active', in_service: true } }), changes);
  const names = ['compute-1', 'compute-2', 'control-1'];
  const deployment = newDeployment(names);
  for (const name of names) emptyHost(deployment, name);
  const cloud = new Cloud(buildCloud(description, NOW, { deployment, files: {} }), () => NOW);
  const shell = new Shell(
    {
      edit: async () => {},
      runClient: async () => ({ stdout: '', stderr: '', code: 0, files: {} }),
      advance: async (s) => cloud.advance(s),
      operate: async (name, action, container) => operate(cloud, name, action, container),
      state: () => cloud.state,
    },
    {},
  );
  const run = async (line: string) => {
    const { stdout, stderr } = await shell.run(line, 200);
    return stdout + stderr;
  };
  return { cloud, run, ceph: () => viewOf(cloud.state, {}).ceph[0]!, array: () => viewOf(cloud.state, {}).array[0]! };
}
const used = { prepared: true, used_gb: { volumes: 300 } };
const servers = ['ceph-1', 'ceph-2', 'ceph-3', 'ceph-4'].map((name) => ({ name }));

it('keeps one copy in each server', async () => {
  const { run } = start({ ceph: used });
  const [, acting] = /acting \(\[([\d,]+)\]/.exec(await run('ssh ceph-1 ceph osd map volumes letter'))!;
  expect(acting!.split(',').map((id) => Math.floor(Number(id) / 3)).sort()).toEqual([0, 1, 2]);
});

it('counts the space once for three copies', async () => {
  const { run } = start({ ceph: {} });
  expect(await run('ssh ceph-1 ceph osd pool create one; ssh ceph-1 ceph df')).toMatch(/one .* 1\.4 TiB/);
});

it('makes the copies of a dead disk again, after ten minutes', async () => {
  const { run, cloud, ceph } = start({ ceph: { ...used, faults: [{ kind: 'disk-dead', osd: 4, minutes_ago: 1 }] } });
  expect(await run('ssh ceph-1 ceph -s')).toContain('1 osds down');
  expect(ceph().clean).toBe(false);
  cloud.advance(1800);
  expect(ceph()).toMatchObject({ clean: true, osds: 9, osds_up: 8, worst_copies: 2, stopped_writes: false });
  // The orchestrator still says that a service failed.
  expect(await run('ssh ceph-1 ceph health detail')).toContain('daemon osd.4 on ceph-2 is in error state');
});

it('gives the number of a disk to the next one only when it was told', async () => {
  const told = start({ ceph: { ...used, faults: [{ kind: 'disk-dead', osd: 4, minutes_ago: 60 }] } });
  await told.run('ssh ceph-1 ceph orch osd rm 4 --replace --zap');
  await told.run('remote-hands disk ceph-2 sdc');
  told.cloud.advance(1800);
  expect(told.ceph()).toMatchObject({ osds: 9, osds_up: 9, health: 'HEALTH_OK' });
  const forgot = start({ ceph: { ...used, faults: [{ kind: 'disk-dead', osd: 4, minutes_ago: 60 }] } });
  await forgot.run('remote-hands disk ceph-2 sdc');
  forgot.cloud.advance(1800);
  expect(forgot.ceph()).toMatchObject({ osds: 10, osds_up: 9 });
});

it('moves nothing while noout is there', async () => {
  for (const [flag, moved] of [['ceph osd set noout', false], ['ceph osd tree', true]] as const) {
    const { run, cloud, ceph } = start({ ceph: { ...used, servers } });
    await run(`ssh ceph-1 ${flag}`);
    await run('ssh ceph-3 shutdown -h now');
    cloud.advance(1500);
    await run('ipmitool -H ceph-3-bmc power on');
    cloud.advance(600);
    expect(ceph()).toMatchObject({ moved, long_off: 'ceph-3', clean: true, worst_copies: 2 });
  }
});

it('stops the writes with one copy left, and with a full disk', async () => {
  const two = start({ ceph: { ...used, faults: [{ kind: 'server-off', server: 'ceph-2', minutes_ago: 2 }, { kind: 'osd-stopped', osd: 6, minutes_ago: 2 }] } });
  two.cloud.advance(60);
  expect(await two.run('ssh ceph-1 ceph health detail')).toContain('Reduced data availability');
  const full = start({ ceph: { prepared: true, used_gb: { volumes: 1000 }, objects: [{ pool: 'backups', name: 'dump', size: 420 * 1024 ** 3 }] } });
  expect(await full.run('ssh ceph-1 ceph -s')).toContain('HEALTH_ERR');
  expect(await full.run('ssh ceph-1 rados -p backups rm dump')).toContain('no answer');
  await full.run('ssh ceph-1 rados -p backups rm dump --force-full');
  expect(full.ceph().health).toBe('HEALTH_OK');
});

it('reads the rights of a user', async () => {
  const { run, ceph } = start({ ceph: {} });
  for (const pool of ['images', 'volumes', 'vms']) await run(`ssh ceph-1 ceph osd pool create ${pool}; ssh ceph-1 rbd pool init ${pool}`);
  // The quotes do not survive the way.
  expect(await run("ssh ceph-1 ceph auth get-or-create client.glance mon 'profile rbd' osd 'profile rbd pool=images'")).toContain('odd number of arguments');
  await run(`ssh ceph-1 "ceph auth get-or-create client.glance mon 'allow r' osd 'allow *'"`);
  expect(ceph().users).toEqual([]);
  await run(`ssh ceph-1 "ceph auth caps client.glance mon 'profile rbd' osd 'profile rbd pool=images'"`);
  expect(ceph()).toMatchObject({ users: ['glance'], pools: 'images vms volumes' });
});

it('restarts one controller of the array at a time', async () => {
  const { run, cloud, array } = start({ array: { update: '6.7.2' } });
  await run('ssh admin@array-1 array controller restart CT0');
  expect(await run('ssh admin@array-1 array controller restart CT1')).toContain('refused');
  expect(array()).toMatchObject({ ready: 1, software: '6.6.10' });
  cloud.advance(330);
  await run('ssh admin@array-1 array controller restart CT1');
  cloud.advance(330);
  expect(array()).toMatchObject({ ready: 2, software: '6.7.2' });
});

it('refuses what it does not know', async () => {
  const { run } = start({ ceph: used, array: {} });
  expect(await run('ssh ceph-1 ceph fs ls')).toContain('not simulated');
  expect(await run('ssh ceph-1 ceph osd pool rm volumes volumes --yes-i-really-really-mean-it')).toContain('mon_allow_pool_delete');
  expect(await run('ssh admin@array-1 array format')).toContain('array');
});
