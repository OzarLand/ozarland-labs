/**
 * The path of OzarLand, in six stages across its five sites: its bar, and the place of a lab in it. Used by the build only.
 * `path.json` and `bar.css` are copies of `site/path.json` and `site/assets/bar.css` of OzarLand/ozarland.
 */
import { readFileSync } from 'node:fs';
import { ADDRESS, escape } from './page.ts';

const HOME = 'https://ozarland.com/';

interface Step {
  kind: 'lab' | 'read';
  title: string;
  url: string;
}
interface Path {
  stages: { id: string; name: string; can: string; groups: { steps: Step[] }[] }[];
  advanced: { id: string; name: string; can: string; subjects: { title: string; steps?: Step[] }[] };
}
const path: Path = JSON.parse(readFileSync(new URL('path.json', import.meta.url), 'utf8'));

export const STAGES = [...path.stages, path.advanced].map(({ id, name, can }, at) => ({ id, name, can, number: at + 1, url: `${HOME}${id}/` }));

/** One line of steps for each stage, and one for each advanced subject. */
const lines = [
  ...path.stages.map((stage, at) => ({ stage: STAGES[at]!, subject: '', steps: stage.groups.flatMap((g) => g.steps) })),
  ...path.advanced.subjects.map(({ title, steps = [] }) => ({ stage: STAGES.at(-1)!, subject: title, steps })),
];

export interface Place {
  stage: (typeof STAGES)[number];
  /** The advanced subject, if it is one. */
  subject: string;
  step: number;
  of: number;
  before: { title: string; url: string };
  after: { title: string; url: string };
}

/** Where a lab is in the path. A new lab may not be there yet. */
export function placeInPath(lab: string): Place | undefined {
  const url = `${ADDRESS}labs/${lab}/`;
  for (const { stage, subject, steps } of lines) {
    const at = steps.findIndex((step) => step.url === url);
    if (at < 0) continue;
    const following = STAGES[stage.number];
    const named = ({ kind, title, url }: Step) => ({ title: kind === 'read' ? `Read: ${title}` : title, url });
    return {
      stage,
      subject,
      step: at + 1,
      of: steps.length,
      before: at ? named(steps[at - 1]!) : { title: `Stage ${stage.number}, ${stage.name}`, url: stage.url },
      after: at + 1 < steps.length
        ? named(steps[at + 1]!)
        : following
          ? { title: `Stage ${following.number}, ${following.name}`, url: following.url }
          : { title: 'Choose another subject', url: stage.url },
    };
  }
  return undefined;
}

/** The labs that the path names. */
export const labsOfPath = () =>
  lines.flatMap(({ steps }) => steps.flatMap(({ url }) => (url.startsWith(`${ADDRESS}labs/`) ? [url.slice(`${ADDRESS}labs/`.length, -1)] : [])));

/** The bar at the top of the five sites. `root` leads to the root of this one. */
export function bar(root: string, current?: string): string {
  const stages = STAGES.map(
    ({ id, name, number, url }) => `<a href="${url}"${id === current ? ' aria-current="true"' : ''}><span>${number}</span>${name}</a>`,
  ).join('');
  const here = STAGES.find(({ id }) => id === current);
  return `<header class="ozb">
<div class="ozb__row">
<a class="ozb__brand" href="${HOME}"><img src="${root}assets/ozarland-logo.svg" alt="OzarLand" width="154" height="44"></a>
<nav class="ozb__stages" aria-label="Stages of the path">${stages}</nav>
<div class="ozb__side"><a class="ozb__ask" href="${HOME}questions/">Questions</a><a href="${HOME}search/">Search</a><a class="ozb__incident" href="${HOME}incident/">Incident</a></div>
</div>
<details class="ozb__pick"><summary>${here ? `Stage ${here.number} of 6: ${here.name}` : 'The path in six stages'}</summary><nav aria-label="All the stages">${stages}<a class="ozb__more" href="${HOME}questions/">Questions and discussions</a></nav></details>
</header>`;
}

/** The step before and the one after, wherever they are. */
export const turn = ({ before, after }: Place) => `<nav class="turn" aria-label="Previous and next">
<a href="${escape(before.url)}"><small>Previous</small>${escape(before.title)}</a>
<a href="${escape(after.url)}"><small>Next</small>${escape(after.title)}</a>
</nav>`;
