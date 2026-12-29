import { describe, expect, it } from 'vitest';
import { bar, labsOfPath, placeInPath } from '../../src/web/stages.ts';
import { readLabs, readPaths } from '../../tools/content.ts';

const labs = readLabs();

describe('the path of OzarLand', () => {
  it('names labs that exist', () => {
    const known = new Set(labs.map((lab) => lab.id));
    expect(labsOfPath().filter((lab) => !known.has(lab))).toEqual([]);
  });

  it('puts a lab in the stage that the files of paths/ give', () => {
    for (const part of readPaths(labs).flatMap((way) => way.parts)) {
      for (const { lab } of part.labs) {
        const place = lab && placeInPath(lab);
        if (place) expect([lab, place.stage.id]).toEqual([lab, part.stage]);
      }
    }
  });

  it('goes from a lab to a page of another site, and from the last step of a stage to the next stage', () => {
    expect(placeInPath('kolla-inventory')?.after.url).toMatch(/^https:\/\/academy\.ozarland\.com\/deploy\//);
    expect(placeInPath('first-app')?.after).toEqual({ title: 'Stage 3, Deploy', url: 'https://ozarland.com/deploy/' });
    expect(placeInPath('kolla-harbour')?.after.url).toBe('https://ozarland.com/advanced/');
  });

  it('shows the stage of the page in the bar', () => {
    expect(bar('', 'deploy')).toContain('Stage 3 of 6: Deploy');
    expect(bar('').includes('aria-current')).toBe(false);
  });
});
