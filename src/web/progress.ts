/** Progress, kept in this browser and nowhere else. */
import type { Answers } from '../checker/check.ts';
import type { CloudState } from '../engine/types.ts';

/** Raise it when the shape of the state or of the progress changes: what was saved before is then dropped. */
const FORMAT = 19;

export interface Progress {
  state: CloudState;
  files: Record<string, string>;
  history: string[];
  /** How many hints were opened, for each objective. */
  hints: Record<string, number>;
  answers: Answers;
  finished: boolean;
  /** The fault that this lab hides, when it has several. */
  cause?: string;
  /** Position of the cause that the learner named after the repair. */
  named?: number;
}

const PREFIX = 'ozarland-labs:';
const DONE = `${PREFIX}done`;
/** Labs that changed their name, from the old one to the new one. The build leaves a page at the old address. */
export const MOVED: Record<string, string> = { 'island-down': 'after-the-storm' };

/** Private browsing or a full store: the lab still works, it only forgets. */
function quietly<T>(action: () => T): T | null {
  try {
    return action();
  } catch {
    return null;
  }
}

const read = (key: string) => quietly(() => JSON.parse(localStorage.getItem(key) ?? 'null'));
const write = (key: string, value: unknown) => quietly(() => localStorage.setItem(key, JSON.stringify(value)));

export function loadProgress(lab: string, version: number): Progress | null {
  const saved = read(PREFIX + lab);
  return saved?.format === FORMAT && saved.version === version ? saved.progress : null;
}

export function saveProgress(lab: string, version: number, progress: Progress): void {
  write(PREFIX + lab, { format: FORMAT, version, progress });
}

export function clearProgress(lab: string): void {
  quietly(() => localStorage.removeItem(PREFIX + lab));
}

/** The labs finished at least once. Starting one over does not take it out. */
export const doneLabs = (): string[] => (read(DONE) ?? []).map((lab: string) => MOVED[lab] ?? lab);

export function markDone(lab: string): void {
  write(DONE, [...new Set([...doneLabs(), lab])]);
}
