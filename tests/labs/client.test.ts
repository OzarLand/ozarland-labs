/** What the learner meets around the labs: the client, its files, and the edge of the simulation. */
import { expect, it } from 'vitest';
import { readLabs } from '../../tools/content.ts';
import { startClient } from './client.ts';

const cloudOf = (lab: string) => readLabs().find((l) => l.id === lab)!.cloud;
const client = await startClient(cloudOf('first-vm'));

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
  expect((await run('openstack server suspend vm')).stderr).toContain('No Server found');
  expect((await run('openstack address scope create x')).stderr).toContain('This simulated cloud does not answer');
  expect((await run('scp a b')).stderr).toContain('not simulated');
  expect((await run('openstack')).stderr).toContain('one command at a time');
});

it('changes account with source, from one command to the next', async () => {
  const { run } = client.fresh(cloudOf('playground'));
  expect((await run('openstack compute service list')).stderr).toContain("Policy doesn't allow");
  await run('source admin-openrc');
  expect((await run('openstack compute service list -f value -c Host')).stdout).toBe('compute-1\ncompute-2\n');
  const room = await run('openstack --os-compute-api-version 2.87 hypervisor show compute-1 -f value -c free_ram_mb');
  expect(room).toMatchObject({ stdout: '15872\n', stderr: '' });
  await run('source openrc');
  expect((await run('openstack compute service list')).code).toBe(1);
});

it('tests the network from outside: ping, ssh and nc', async () => {
  const { run } = client.fresh(cloudOf('look-around'));
  expect(await run('ping -c 1 203.0.113.21')).toMatchObject({ code: 0 });
  expect((await run('ping -c1 10.0.0.11')).stdout).toContain('1 packets transmitted, 0 received, 100% packet loss');
  expect((await run('ssh -i key.pem ubuntu@203.0.113.21')).stdout).toContain('Port 22 of 203.0.113.21 answers');
  expect((await run('ssh ubuntu@web-1')).stderr).toContain('Could not resolve hostname web-1');
  expect((await run('nc -zv 203.0.113.21 443')).stderr).toContain('Connection refused');
  expect((await run('nc -zv -w 3 203.0.113.21 80')).stderr).toContain('timed out');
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
