import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { viewOf } from '../../src/checker/view.ts';
import { buildCloud, changeCloud } from '../../src/engine/build.ts';
import type { CloudChanges, CloudDescription } from '../../src/engine/build.ts';
import { Cloud } from '../../src/engine/cloud.ts';
import { emptyHost, newDeployment } from '../../src/engine/deployed.ts';
import { operate } from '../../src/engine/hosts.ts';
import { readNetplan } from '../../src/engine/netplan.ts';
import { Shell } from '../../src/shell/shell.ts';

const NOW = Date.now();
const FILE = '/etc/netplan/60-island.yaml';
const racked = parse(readFileSync(new URL('../../clouds/racked-servers.yaml', import.meta.url), 'utf8')) as CloudDescription;
const names = ['compute-1', 'compute-2', 'control-1'];
let cloud: Cloud;
let shell: Shell;

function start(changes: CloudChanges = {}): void {
  const deployment = newDeployment(names);
  for (const name of names) emptyHost(deployment, name);
  cloud = new Cloud(buildCloud(changeCloud(racked, changes), NOW, { deployment, files: {} }), () => NOW);
  shell = new Shell(
    { edit: async () => {}, runClient: async () => ({ stdout: '', stderr: '', code: 0, files: {} }), advance: async (s) => cloud.advance(s), operate: async (name, action, container) => {
        const answer = operate(cloud, name, action, container);
        // As in the page, where each answer of the worker brings another copy of the state.
        cloud = new Cloud(structuredClone(cloud.state), () => NOW);
        return answer;
      }, state: () => cloud.state },
    {},
  );
}
const run = (line: string) => shell.run(line, 200);
const host = async (name: string) => (viewOf(cloud.state, await shell.files()).host as any[]).find((h) => h.name === name);
const CONSOLE = 'ipmitool -I lanplus -H compute-1-bmc sol activate';

beforeEach(() => start());

describe('netplan', () => {
  it('reads a bond and a VLAN on it', () => {
    const read = readNetplan({ [FILE]: 'network:\n  version: 2\n  ethernets:\n    ens3: {}\n  bonds:\n    bond0:\n      interfaces: [ens3]\n  vlans:\n    bond0.20: {id: 20, link: bond0}\n' });
    expect(read).toHaveProperty('definitions');
  });

  it('refuses a card that nobody defines', () => {
    expect(readNetplan({ [FILE]: 'network:\n  version: 2\n  bonds:\n    bond0:\n      interfaces: [ens9]\n' })).toHaveProperty('error');
  });

  it('does not try a bond with parameters', async () => {
    expect((await run('ssh compute-1 netplan try')).code).toBe(78);
  });
});

describe('a bond', () => {
  it('goes on with its second card', async () => {
    await run('remote-hands unplug compute-1 ens3');
    expect(await host('compute-1')).toMatchObject({ answers: true, cables_ok: false, survived: ['ens3'] });
    await run('remote-hands unplug compute-1 ens5');
    expect(await host('compute-1')).toMatchObject({ answers: false });
  });

  it('keeps what it was made with, until someone deletes it', async () => {
    await run(`ssh compute-1 "sed -i '/mii-monitor/d' ${FILE}; netplan apply"`);
    expect(await host('compute-1')).toMatchObject({ bond_watches: true, lasting: false });
    await run(CONSOLE);
    await run('ip link delete bond0');
    await run('netplan apply');
    expect(await host('compute-1')).toMatchObject({ bond_watches: false, lasting: true, answers: true });
  });
});

it('cuts the server that gets a wrong address, and the console still enters', async () => {
  expect((await run(`ssh compute-1 "sed -i 's/192.0.2.11/192.0.3.11/' ${FILE}; netplan apply"`)).code).not.toBe(0);
  expect((await run('ssh compute-1 hostname')).stderr).toContain('timed out');
  await run(CONSOLE);
  expect((await run('ip route')).stdout).not.toContain('default');
  expect((await run('ping -c 1 control-1')).stderr).toContain('Network is unreachable');
  await run(`sed -i 's/192.0.3.11/192.0.2.11/' ${FILE}`);
  await run('netplan apply');
  await run('exit');
  expect((await run('ssh compute-1 hostname')).stdout).toBe('compute-1\n');
});

it('says nothing about the way when a first command leaves it alone', async () => {
  expect(await run('ssh compute-2 hostname')).toMatchObject({ stdout: 'compute-2\n', stderr: '', code: 0 });
});

it('never gives to a VLAN more than what is under it', async () => {
  await run(`ssh compute-2 "sed -i '0,/mtu: 9000/s//mtu: 1500/' ${FILE}; netplan apply"`);
  expect(await host('compute-2')).toMatchObject({ jumbo: false });
  expect((await run('ssh control-1 ping -c 1 -M do -s 8972 10.20.0.12')).code).toBe(1);
  expect((await run("ssh compute-2 'ping -c 1 -M do -s 8972 10.20.0.13 2>&1'")).stdout).toContain('message too long');
  expect((await run('ssh control-1 ping -c 1 -M do -s 1472 10.20.0.12')).code).toBe(0);
});

it('loses at a restart what no file says', async () => {
  await run('ssh compute-2 sysctl -w vm.nr_hugepages=1024');
  expect(await host('compute-2')).toMatchObject({ lasting: false });
  await run('ssh compute-2 reboot');
  await run('sleep 60');
  expect((await run('ssh compute-2 sysctl vm.nr_hugepages')).stdout).toBe('vm.nr_hugepages = 0\n');
});

it('opens the firmware of a server that is off only', async () => {
  start({ nodes: [{ name: 'compute-2', virtualization: false }] });
  expect((await run('remote-hands virtualization compute-2')).code).toBe(1);
  await run('ssh compute-2 poweroff');
  expect((await run('remote-hands virtualization compute-2')).code).toBe(0);
  await run('sleep 60');
  expect(await host('compute-2')).toMatchObject({ kvm: true, answers: true });
});

it('follows a time server that is wrong', async () => {
  start({ nodes: [{ name: 'compute-2', drift: -94, files: { '/etc/systemd/timesyncd.conf': '[Time]\nNTP=192.0.2.54\n' } }] });
  expect((await run('ssh compute-2 timedatectl')).stdout).toContain('System clock synchronized: yes');
  expect(await host('compute-2')).toMatchObject({ clock_ahead: -94, answers: true });
});
