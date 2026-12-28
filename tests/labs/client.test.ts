/** What the learner meets around the labs: the client, its files, and the edge of the simulation. */
import { expect, it } from 'vitest';
import { readLabs } from '../../tools/content.ts';
import { startClient } from './client.ts';

const client = await startClient(readLabs()[0]!.cloud);

it('says which client it is', async () => {
  expect((await client.fresh().run('openstack --version')).stdout).toBe('openstack 9.0.0\n');
});

it('keeps the files of the shell and of the client in step', async () => {
  const { run } = client.fresh();
  await run('openstack keypair create one > one.pem');
  expect((await run('head -1 one.pem')).stdout).toBe('-----BEGIN OPENSSH PRIVATE KEY-----\n');
  await run('openstack keypair create --private-key two.pem two');
  expect((await run('ls *.pem')).stdout).toBe('one.pem\ntwo.pem\n');
  await run('openstack keypair show --public-key one > one.pub; mkdir keys; mv one.pub keys/');
  expect((await run('openstack keypair create --public-key keys/one.pub three')).code).toBe(0);
  const prints = (await run('openstack keypair list -f value -c Fingerprint')).stdout.trim().split('\n');
  expect(prints).toHaveLength(3);
  expect(prints[0]).toBe(prints[1]);
});

it('works with pipes, loops, variables and jq', async () => {
  const { run } = client.fresh();
  await run('NAME=vm; cd /tmp');
  await run('for i in 1 2; do openstack server create --image cirros --flavor m1.tiny --network private $NAME$i > /dev/null; done');
  await run('sleep 10');
  expect((await run('openstack server list -f json | jq -r ".[].Status"')).stdout).toBe('ACTIVE\nACTIVE\n');
  expect((await run('pwd')).stdout).toBe('/tmp\n');
});

it('fits its tables to the screen, but not in a pipe', async () => {
  const { run } = client.fresh();
  const longest = (text: string) => Math.max(...text.split('\n').map((l) => l.length));
  expect(longest((await run('openstack network list', 60)).stdout)).toBeLessThanOrEqual(60);
  expect(longest((await run('openstack network list | cat', 60)).stdout)).toBeGreaterThan(60);
});

it('passes on the refusals of the cloud', async () => {
  const { run } = client.fresh();
  const small = await run('openstack server create --image ubuntu-24.04 --flavor m1.tiny --network private vm');
  expect(small.code).toBe(1);
  expect(small.stderr).toContain("Flavor's memory is too small for requested image.");
  expect((await run('openstack hypervisor list')).stderr).toContain("Policy doesn't allow");
});

it('says so when it reaches the edge of the simulation', async () => {
  const { run } = client.fresh();
  expect((await run('openstack security group create web')).stderr).toContain('This simulated cloud does not answer');
  expect((await run('ssh cirros@10.0.0.5')).stderr).toContain('not simulated');
  expect((await run('openstack')).stderr).toContain('one command at a time');
});

it('survives a typing mistake', async () => {
  const { run } = client.fresh();
  const answer = await run('openstack server lst');
  expect(answer.code).not.toBe(0);
  expect(answer.stdout + answer.stderr).toContain('server list');
});

it('shows the help of a command', async () => {
  const { run } = client.fresh();
  const help = await run('openstack server create --help');
  expect(help).toMatchObject({ code: 0, stderr: '' });
  expect(help.stdout).toContain('--key-name');
});
