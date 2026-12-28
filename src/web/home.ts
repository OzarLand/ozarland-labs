/** The home page and the page of a path: marks the labs that this browser has finished. */
import { make } from './dom.ts';
import { doneLabs } from './progress.ts';

for (const lab of doneLabs()) {
  document.querySelector(`[data-lab="${CSS.escape(lab)}"] .facts`)?.append(' · ', make('strong', 'done', '✓ Done'));
}

for (const count of document.querySelectorAll<HTMLElement>('[data-labs]')) {
  const labs = count.dataset.labs!.split(' ');
  const done = doneLabs().filter((lab) => labs.includes(lab)).length;
  if (done) count.append(' · ', make('strong', 'done', `${done} of ${labs.length} done`));
}
