/** The tool that records a real cloud, tried on the simulated one. */
import { expect, it } from 'vitest';
import { differences, emptyCloud, recordSimulation } from '../../tools/compare.ts';
import type { CloudState } from '../../src/engine/types.ts';

/** What the project holds, without the clock and the sign-ins. */
const things = ({ servers, networks, subnets, routers, ports, floating_ips, security_groups, keypairs }: CloudState) =>
  JSON.stringify({ servers, networks, subnets, routers, ports, floating_ips, security_groups, keypairs });

it('records every step, keeps no address nor identifier, and removes what it made', async () => {
  const cloud = emptyCloud();
  const before = things(cloud.state);
  const recording = await recordSimulation(cloud);
  expect(recording.steps.length).toBeGreaterThan(30);
  const text = JSON.stringify(recording);
  expect(text).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}|[0-9a-f]{32}|203\.0\.113|cloud\.lab|m1\.tiny|cirros/);
  expect(things(cloud.state)).toBe(before);
  expect(differences(recording, recording)).toEqual([]);
}, 60_000);

it('removes a VM that ended in error', async () => {
  const cloud = emptyCloud();
  for (const host of cloud.state.hosts) host.enabled = false;
  const before = things(cloud.state);
  const recording = await recordSimulation(cloud);
  expect(recording.steps.find((s) => s.step === 'vm-create')!.code).toBe(1);
  expect(recording.steps.some((s) => s.step === 'vm-show')).toBe(false);
  expect(things(cloud.state)).toBe(before);
}, 60_000);

it('says what differs', async () => {
  const step = { step: 'a', command: 'openstack x', code: 0, error: '', output: { status: 'ACTIVE', mtu: 1450, new_field: null } };
  const real = { format: 1 as const, release: '2026.1', client: '', steps: [step] };
  const ours = { ...real, steps: [{ ...step, output: { status: 'DOWN' } }] };
  expect(differences(real, ours)).toEqual([
    'a, status: real "ACTIVE", simulated "DOWN"',
    'a, mtu: real 1450, simulated nothing',
  ]);
}, 60_000);
