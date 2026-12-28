/** The home page: marks the labs that this browser has finished. */
import { make } from './dom.ts';
import { doneLabs } from './progress.ts';

for (const lab of doneLabs()) {
  document.querySelector(`[data-lab="${CSS.escape(lab)}"] .facts`)?.append(' · ', make('strong', 'done', '✓ Done'));
}
