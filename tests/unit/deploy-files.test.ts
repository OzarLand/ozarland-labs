/** What the checks read in the files of the deploy host. */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { deployView, groupsOf } from '../../src/checker/deploy-files.ts';
import { buildCloud } from '../../src/engine/build.ts';

const state = buildCloud(parse(readFileSync(new URL('../../clouds/small-cloud.yaml', import.meta.url), 'utf8')));
const globals = (text: string) => deployView(state, { '/etc/kolla/globals.yml': text });

describe('the inventory', () => {
  it('reads groups, comments, variables and ranges', () => {
    const text = '# note\n[control]\na ansible_user=kolla\n#b\n\n[compute]\nc-[1:3]\nd[08:10] # three\n[all:children]\ncontrol\n[storage]\n';
    expect(groupsOf(text)).toEqual({ control: ['a'], compute: ['c-1', 'c-2', 'c-3', 'd08', 'd09', 'd10'], storage: [] });
  });

  it('counts the servers that do not exist', () => {
    const view = deployView(state, { '/home/learner/multinode': '[control]\ncompute-1\ncontrol01\n[network]\ncontrol01\n[deployment]\nlocalhost\n' });
    expect(view).toMatchObject({ inventory: true, control: 'compute-1 control01', strangers: 1 });
  });
});

describe('globals.yml', () => {
  it('has the default values of Kolla-Ansible', () => {
    expect(globals('---\n#kolla_base_distro: "ubuntu"\n')).toMatchObject({ base_distro: 'rocky', network_interface: 'eth0', internal_address: 'missing' });
  });

  it('keeps the last value, and none when the file cannot be read', () => {
    expect(globals('network_interface: a\nnetwork_interface: b\n').network_interface).toBe('b');
    expect(globals('network_interface: "a\n').network_interface).toBe('eth0');
  });

  it.each([
    ['192.0.2.5', 'free'],
    ['192.0.2.11', 'taken'],
    ['192.0.2.1', 'taken'],
    ['10.10.10.254', 'outside'],
    ['192.0.2.300', 'outside'],
  ])('knows whether %s is %s', (address, expected) => {
    expect(globals(`kolla_internal_vip_address: "${address}"\n`).internal_address).toBe(expected);
  });
});

it('counts the empty passwords as prechecks does', () => {
  const text = '# a:\ndatabase_password:\nkeystone_admin_password: x\nnova_ssh_key:\n  private_key:\n';
  expect(deployView(state, { '/etc/kolla/passwords.yml': text }).empty_passwords).toBe(2);
});
