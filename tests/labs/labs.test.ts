/** Plays every lab with the real client: the solution must pass, and shortcuts must not. */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { Answers } from '../../src/checker/check.ts';
import { openObjectives } from '../../src/checker/check.ts';
import { viewOf } from '../../src/checker/view.ts';
import { changeCloud } from '../../src/engine/build.ts';
import { readLabs } from '../../tools/content.ts';
import { causeStart, kollaStart } from '../../tools/kolla-start.ts';
import { startClient } from './client.ts';

/** `LABS_PART=2/8`: one lab in eight, from the second. The checks of GitHub play the parts at the same time. */
const [part = 1, parts = 1] = (process.env.LABS_PART ?? '1/1').split('/').map(Number);
const labs = readLabs().filter((_, i) => i % parts === part - 1);
// A run of Kolla-Ansible takes half a minute.
vi.setConfig({ testTimeout: 240_000 });

type Client = Awaited<ReturnType<typeof startClient>>;
const shared = await startClient(labs[0]!.cloud);

const DELETE_EVERYTHING = [
  'for s in $(openstack server list -f value -c ID); do openstack server delete --wait $s; done',
  'for n in $(openstack network list -f value -c ID); do openstack network delete $n; done',
];

describe.each(labs)('$id', ({ cloud: start, objectives, causes, solution, wrong_attempts }) => {
  let client = shared;
  // Each run of Kolla-Ansible keeps some memory: these labs have a client of their own.
  if (start.control_hosts) {
    beforeAll(async () => void (client = await startClient(start)));
    afterAll(() => void (client = undefined as unknown as Client));
  }

  /** Plays the commands on the cloud of the lab, broken by a cause when it has some. */
  const play = async (commands: string[], cause = causes[0]?.id, answers: Answers = {}) => {
    const changes = causes.find((c) => c.id === cause)?.changes;
    const { cloud, run, shell } = client.fresh(changeCloud(start, changes), (await causeStart(start, changes)) ?? (await kollaStart(start)));
    const results = [];
    for (const command of commands) results.push({ command, ...(await run(command)) });
    cloud.advance(60);
    return { results, open: openObjectives(viewOf(cloud.state, await shell.files()), objectives, answers) };
  };
  const toReach = objectives.filter((o) => !o.keep).map((o) => o.id);
  const questions = objectives.flatMap((o) => (o.question ? [{ ...o, ...o.question }] : []));
  const rightAnswers = Object.fromEntries(questions.map((q) => [q.id, q.choices.findIndex((c) => c.correct)]));
  const ways = causes.length ? causes.map((c) => ({ way: c.id, cause: c.id, commands: c.solution })) : [];
  if (solution.length || (questions.length && !causes.length)) ways.push({ way: 'its solution', cause: '', commands: solution });

  it.runIf(objectives.length).each(ways)('starts with every objective open ($way)', async ({ cause }) => {
    expect((await play([], cause)).open).toEqual(toReach);
  });

  it.each(ways)('is solved without an error ($way)', async ({ cause, commands }) => {
    const { results, open } = await play(commands, cause, rightAnswers);
    expect(results.filter((r) => r.code !== 0)).toEqual([]);
    expect(open).toEqual([]);
  });

  it.runIf(objectives.length)('is not solved by deleting everything', async () => {
    expect((await play(DELETE_EVERYTHING)).open).toEqual(expect.arrayContaining(toReach));
  });

  it.each(wrong_attempts)('is not solved when $name', async ({ commands, cause, open: expected }) => {
    expect((await play(commands, cause)).open).toEqual(expected);
  });

  it('has no bold text where the page shows asterisks', () => {
    const shown = objectives.flatMap((o) => [o.text, ...o.hints, ...(o.question?.choices ?? []).flatMap((c) => [c.text, c.why])]);
    expect(shown.filter((text) => text?.includes('**'))).toEqual([]);
  });

  it.each(questions)('shows the answer to the question "$id"', async ({ shown_by, shows, choices }) => {
    const { results } = await play([shown_by]);
    expect(results[0]).toMatchObject({ code: 0, stderr: '' });
    expect(results[0]!.stdout.replace(/ +/g, ' ')).toContain(shows ?? choices.find((c) => c.correct)!.text);
  });
});
