/** Says which objectives are met. It looks at the state of the cloud, never at what was typed. */
import type { CloudView, Resource } from './view.ts';

export interface Check {
  resource: Resource;
  name: string;
  where?: Record<string, string | number | boolean>;
  /** Values that it must not have. */
  not?: Record<string, string | number | boolean>;
  at_least?: Record<string, number>;
}

/** An answer and what the learner reads after choosing it. */
export interface Choice {
  text: string;
  why: string;
  correct?: boolean;
}

export interface Question {
  choices: Choice[];
  /** A command whose result holds the answer. The tests run it. */
  shown_by: string;
  /** What to find in that result, when it is not the text of the right answer. */
  shows?: string;
}

/** Either a state of the cloud to reach (`check`), or something to find out (`question`). */
export interface Objective {
  id: string;
  text: string;
  hints: string[];
  /** With several, all of them must hold. */
  check?: Check | Check[];
  question?: Question;
  /** True at the start: the learner must not break it. */
  keep?: boolean;
}

/** The choice made for each question, by objective. */
export type Answers = Record<string, number>;

/** True when a resource of that name has every value asked for. For a list, one of its items must be the value. */
export function isMet(view: CloudView, { resource, name, where = {}, not = {}, at_least = {} }: Check): boolean {
  const has = (value: unknown, wanted: unknown) => (Array.isArray(value) ? value.includes(wanted) : value === wanted);
  return (view[resource] as Record<string, unknown>[]).some(
    (item) =>
      item.name === name &&
      Object.entries(where).every(([field, wanted]) => has(item[field], wanted)) &&
      Object.entries(not).every(([field, refused]) => !has(item[field], refused)) &&
      Object.entries(at_least).every(([field, least]) => Number(item[field]) >= least),
  );
}

export function openObjectives(view: CloudView, objectives: Objective[], answers: Answers = {}): string[] {
  const met = ({ id, check, question }: Objective) =>
    check ? [check].flat().every((c) => isMet(view, c)) : question!.choices[answers[id] ?? -1]?.correct === true;
  return objectives.filter((o) => !met(o)).map((o) => o.id);
}
