/** Progress, kept in this browser and nowhere else. */
import type { CloudState } from '../engine/types.ts';

export interface Progress {
  version: number;
  state: CloudState;
  files: Record<string, string>;
  history: string[];
  /** How many hints were opened, for each objective. */
  hints: Record<string, number>;
  finished: boolean;
}

const key = (lab: string) => `ozarland-labs:${lab}`;

export function loadProgress(lab: string, version: number): Progress | null {
  try {
    const saved = JSON.parse(localStorage.getItem(key(lab)) ?? 'null') as Progress | null;
    return saved?.version === version ? saved : null;
  } catch {
    return null;
  }
}

/** Private browsing or a full store: the lab still works, it only forgets. */
export function saveProgress(lab: string, progress: Progress): void {
  try {
    localStorage.setItem(key(lab), JSON.stringify(progress));
  } catch {
    // Nothing to do.
  }
}

export function clearProgress(lab: string): void {
  try {
    localStorage.removeItem(key(lab));
  } catch {
    // Nothing to do.
  }
}
