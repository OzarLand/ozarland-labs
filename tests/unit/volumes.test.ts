/** Volumes: Cinder, Nova and the hypervisor each keep their own view. */
import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { parse } from 'yaml';
import { viewOf } from '../../src/checker/view.ts';
import { buildCloud, changeCloud } from '../../src/engine/build.ts';
import type { CloudChanges, CloudDescription } from '../../src/engine/build.ts';
import { Cloud } from '../../src/engine/cloud.ts';
import { operate } from '../../src/engine/hosts.ts';

const NOW = Date.now();
const small = parse(readFileSync(new URL('../../clouds/small-cloud.yaml', import.meta.url), 'utf8')) as CloudDescription;
const vm = { image: 'cirros', flavor: 'm1.small', network: 'private', status: 'ACTIVE' as const };
let cloud: Cloud;

function start(changes: CloudChanges = {}): void {
  const base = changeCloud(small, {
    admin: true,
    storage_hosts: [{ name: 'storage-1' }],
    servers: [
      { ...vm, name: 'one', address: '10.0.0.11', host: 'compute-1' },
      { ...vm, name: 'two', address: '10.0.0.12', host: 'compute-2' },
    ],
    volumes: [{ name: 'data', size: 10, server: 'one' }],
  });
  cloud = new Cloud(buildCloud(changeCloud(base, changes), NOW), () => NOW);
}
function call(method: string, path: string, body?: unknown, admin = false) {
  cloud.state.tokens = [{ id: 'token', user_id: cloud.state.users.find((u) => u.admin === admin)!.id }];
  const headers = { 'X-Auth-Token': 'token', 'OpenStack-API-Version': 'volume 3.27' };
  const answer = cloud.handle(method, `http://cloud.lab${path}`, headers, body ? JSON.stringify(body) : null);
  return { status: answer.status, body: answer.body ? JSON.parse(answer.body) : null };
}
const id = (name: string) => cloud.state.servers.find((s) => s.name === name)!.id;
const data = () => viewOf(cloud.state).volume.find((v) => v.name === 'data');
const volume = () => cloud.state.volumes.find((v) => v.name === 'data')!;
const attach = (to: string) => call('POST', `/compute/v2.1/servers/${id(to)}/os-volume_attachments`, { volumeAttachment: { volumeId: volume().id } });
const detach = (from: string) => call('DELETE', `/compute/v2.1/servers/${id(from)}/os-volume_attachments/${volume().id}`);
const reset = (state: object, admin = true) => call('POST', `/volume/v3/volumes/${volume().id}/action`, { 'os-reset_status': state }, admin);
const reason = (answer: { body: any }) => (Object.values(answer.body)[0] as { message: string }).message;
const lastAction = (name: string) => cloud.state.servers.find((s) => s.name === name)!.actions.at(-1);

it('creates a volume, moves it from one VM to another, and deletes it', () => {
  start();
  const made = call('POST', '/volume/v3/volumes', { volume: { size: 1, name: 'empty' } }).body.volume;
  expect(made.status).toBe('creating');
  cloud.advance(5);
  expect(call('GET', `/volume/v3/volumes/${made.id}`).body.volume.status).toBe('available');
  expect(call('DELETE', `/volume/v3/volumes/${volume().id}`).status).toBe(400);
  expect(call('DELETE', `/volume/v3/volumes/${made.id}`).status).toBe(202);
  expect(detach('one').status).toBe(202);
  expect(data()).toMatchObject({ status: 'detaching', server: 'one', in_vm: 'one' });
  cloud.advance(5);
  expect(data()).toMatchObject({ status: 'available', server: '', in_vm: '' });
  expect(attach('two').body.volumeAttachment.device).toBe('/dev/vdb');
  expect(data()!.status).toBe('reserved');
  cloud.advance(5);
  expect(data()).toMatchObject({ status: 'in-use', server: 'two', in_vm: 'two' });
  expect(cloud.state.volumes).toHaveLength(1);
});

it('keeps an order for an agent that is down, and Nova takes no new one', () => {
  start();
  operate(cloud, 'compute-1', 'unit-stop');
  // Nova still believes that the service is up.
  expect(detach('one').status).toBe(202);
  cloud.advance(90);
  expect(data()).toMatchObject({ status: 'detaching', in_vm: 'one' });
  reset({ status: 'in-use' });
  expect(reason(detach('one'))).toBe('Service is unavailable at this time.');
  operate(cloud, 'compute-1', 'unit-start');
  cloud.advance(20);
  expect(data()).toMatchObject({ status: 'available', in_vm: '' });
  expect(lastAction('one')).toMatchObject({ action: 'detach_volume', result: 'Success' });
});

it('leaves a volume in detaching when Cinder never answers, and a second detach cleans the records', () => {
  start();
  operate(cloud, 'storage-1', 'unit-stop');
  detach('one');
  cloud.advance(320);
  expect(data()).toMatchObject({ status: 'detaching', server: 'one', in_vm: '' });
  expect(lastAction('one')).toMatchObject({ message: 'Error', result: 'Error' });
  expect(cloud.state.hosts.find((h) => h.name === 'compute-1')!.log.at(-1)!.text).toContain('Delete attachment failed');
  operate(cloud, 'storage-1', 'unit-start');
  cloud.advance(20);
  expect(reason(detach('one'))).toContain("Volume status must be 'in-use'");
  expect(reset({ status: 'in-use' }, false).status).toBe(403);
  expect(reset({ status: 'in-use' }).status).toBe(202);
  detach('one');
  cloud.advance(10);
  expect(data()).toMatchObject({ status: 'available', server: '' });
});

it('gives a volume back by itself when an attach never ends', () => {
  start({ volumes: [{ name: 'free', size: 1 }] });
  operate(cloud, 'storage-1', 'unit-stop');
  const free = cloud.state.volumes.find((v) => v.name === 'free')!;
  call('POST', `/compute/v2.1/servers/${id('two')}/os-volume_attachments`, { volumeAttachment: { volumeId: free.id } });
  cloud.advance(60);
  expect(free.status).toBe('reserved');
  cloud.advance(320);
  expect(free.status).toBe('available');
  expect(cloud.state.servers.find((s) => s.name === 'two')!.mappings).toEqual([]);
});

it('does not believe Cinder when an administrator declares a volume free', () => {
  start();
  reset({ status: 'available' });
  expect(reason(attach('two'))).toBe(`Invalid volume: volume ${volume().id} is already attached to instances: ${id('one')}`);
  expect(data()!.in_vm).toBe('one');
  // Without an attachment, Cinder cannot say in-use again: a hard reboot puts Nova in agreement.
  reset({ attach_status: 'detached' });
  expect(reason(reset({ status: 'in-use' }))).toContain('does not have any attachments');
  call('POST', `/compute/v2.1/servers/${id('one')}/action`, { reboot: { type: 'HARD' } });
  cloud.advance(10);
  expect(data()!.in_vm).toBe('');
  expect(attach('two').status).toBe(200);
});

it('refuses to delete an attachment that Nova uses, and frees the volumes of a deleted VM', () => {
  start();
  const { attachments } = call('GET', '/volume/v3/attachments').body;
  expect(call('DELETE', `/volume/v3/attachments/${attachments[0].id}`).status).toBe(409);
  call('DELETE', `/compute/v2.1/servers/${id('one')}`);
  cloud.advance(10);
  expect(data()).toMatchObject({ status: 'available', server: '', in_vm: '' });
});

it('evacuates a VM with its volume, only when Cinder answers', () => {
  start({ hosts: [{ name: 'compute-1', fault: 'no-power' }] });
  operate(cloud, 'storage-1', 'unit-stop');
  const evacuate = () => {
    const user = cloud.state.users.find((u) => u.admin)!;
    cloud.state.tokens = [{ id: 'token', user_id: user.id }];
    const headers = { 'X-Auth-Token': 'token', 'X-OpenStack-Nova-API-Version': '2.95' };
    return cloud.handle('POST', `http://cloud.lab/compute/v2.1/servers/${id('one')}/action`, headers, '{"evacuate":{}}').status;
  };
  const one = () => cloud.state.servers.find((s) => s.name === 'one')!;
  expect(evacuate()).toBe(200);
  cloud.advance(200);
  expect(one().task?.name).toBe('evacuate');
  cloud.advance(200);
  expect(one()).toMatchObject({ vm_state: 'error', host: 'compute-1', fault: { message: 'ClientException' } });
  expect(cloud.state.migrations.at(-1)!.status).toBe('failed');
  expect(data()).toMatchObject({ status: 'in-use', server: 'one' });
  operate(cloud, 'storage-1', 'unit-start');
  cloud.advance(20);
  const before = one().mappings[0]!.attachment_id;
  expect(evacuate()).toBe(200);
  cloud.advance(20);
  // A VM in error comes back running: Nova only stops the others.
  expect(one()).toMatchObject({ vm_state: 'active', host: 'compute-2', fault: null });
  expect(one().mappings[0]!.attachment_id).not.toBe(before);
  expect(data()).toMatchObject({ status: 'in-use', server: 'one', in_vm: 'one' });
});

it('makes a volume bigger when nobody uses it', () => {
  start();
  const extend = (size: number) => call('POST', `/volume/v3/volumes/${volume().id}/action`, { 'os-extend': { new_size: size } });
  expect(reason(extend(20))).toContain("status must be '{'status': 'available'}' to extend, currently in-use");
  detach('one');
  cloud.advance(5);
  expect(reason(extend(10))).toContain('New size for extend must be greater than current size. (current: 10, extended: 10)');
  expect(extend(20).status).toBe(202);
  expect(data()).toMatchObject({ status: 'extending', size: 10 });
  expect(attach('two').status).toBe(400);
  cloud.advance(5);
  expect(data()).toMatchObject({ status: 'available', size: 20 });
});
