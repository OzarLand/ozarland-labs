/** Plays every lab with the real client: the solution must pass, and shortcuts must not. */
import { describe, expect, it } from 'vitest';
import { openObjectives } from '../../src/checker/check.ts';
import { viewOf } from '../../src/checker/view.ts';
import { readLabs } from '../../tools/content.ts';
import { startClient } from './client.ts';

for (const lab of readLabs()) {
  describe(lab.id, async () => {
    const client = await startClient(lab.cloud);
    const play = async (commands: string[]) => {
      const { cloud, run } = client.fresh();
      const results = [];
      for (const command of commands) results.push({ command, ...(await run(command)) });
      cloud.advance(60);
      return { results, open: openObjectives(viewOf(cloud.state), lab.objectives) };
    };
    const all = lab.objectives.map((o) => o.id);

    it('starts with every objective open', async () => {
      expect((await play([])).open).toEqual(all);
    });

    it('is solved by its solution, without an error', async () => {
      const { results, open } = await play(lab.solution);
      expect(results.filter((r) => r.code !== 0)).toEqual([]);
      expect(open).toEqual([]);
    });

    it('is not solved by deleting everything', async () => {
      const { open } = await play([
        'for s in $(openstack server list -f value -c ID); do openstack server delete $s; done',
        'for n in $(openstack network list -f value -c ID); do openstack network delete $n; done',
      ]);
      expect(open).toEqual(all);
    });

    it.each(lab.wrong_attempts)('is not solved when $name', async ({ commands, open: expected }) => {
      expect((await play(commands)).open).toEqual(expected);
    });
  });
}
