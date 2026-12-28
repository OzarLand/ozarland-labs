/** Says which objectives are met. It looks at the state of the cloud, never at what was typed. */
import type { CloudView, Resource } from './view.ts';

export interface Check {
  resource: Resource;
  name: string;
  where?: Record<string, string | number | boolean>;
}

export interface Objective {
  id: string;
  text: string;
  check: Check;
  hints: string[];
}

/** True when a resource of that name has every value asked for. For a list, one of its items must be the value. */
export function isMet(view: CloudView, { resource, name, where = {} }: Check): boolean {
  return (view[resource] as Record<string, unknown>[]).some(
    (item) =>
      item.name === name &&
      Object.entries(where).every(([field, wanted]) => {
        const value = item[field];
        return Array.isArray(value) ? value.includes(wanted) : value === wanted;
      }),
  );
}

export function openObjectives(view: CloudView, objectives: Objective[]): string[] {
  return objectives.filter((o) => !isMet(view, o.check)).map((o) => o.id);
}
