/** Reads and checks the labs and their clouds. A wrong file stops the build with its name and the reason. */
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { Ajv } from 'ajv';
import markdownIt from 'markdown-it';
import { parse } from 'yaml';
import type { Objective } from '../src/checker/check.ts';
import type { CloudDescription } from '../src/engine/build.ts';

export const ROOT = path.resolve(import.meta.dirname, '..');

export interface Lab {
  id: string;
  version: number;
  title: string;
  summary: string;
  level: string;
  minutes: number;
  releases: string[];
  cloud: CloudDescription;
  objectives: Objective[];
  solution: string[];
  wrong_attempts: { name: string; commands: string[]; open: string[] }[];
  /** Text of the lab, in HTML. */
  start: string;
  end: string;
}

// `html: false`: a lab cannot put its own HTML, so neither a script, in the page.
export const markdown = markdownIt({ html: false, linkify: false });
const read = (file: string) => readFileSync(path.join(ROOT, file), 'utf8');
const ajv = new Ajv({ allErrors: true, allowUnionTypes: true });

function readChecked<T>(file: string, schema: string): T {
  const data = parse(read(file));
  const validate = ajv.getSchema(schema) ?? ajv.compile({ ...JSON.parse(read(`schemas/${schema}`)), $id: schema });
  if (!validate(data)) throw new Error(`${file}: ${ajv.errorsText(validate.errors, { separator: '\n  ' })}`);
  return data as T;
}

export function readLabs(): Lab[] {
  return readdirSync(path.join(ROOT, 'labs'), { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map(({ name: id }) => {
      const file = `labs/${id}/lab.yaml`;
      const lab = readChecked<Omit<Lab, 'cloud'> & { cloud: string }>(file, 'lab.schema.json');
      const cloud = readChecked<CloudDescription>(`clouds/${lab.cloud}.yaml`, 'cloud.schema.json');
      const ids = lab.objectives.map((o) => o.id);
      if (new Set(ids).size !== ids.length) throw new Error(`${file}: two objectives have the same id`);
      for (const { name, open } of lab.wrong_attempts) {
        for (const o of open) if (!ids.includes(o)) throw new Error(`${file}: "${name}" names an unknown objective "${o}"`);
      }
      if (!lab.releases.includes(cloud.release)) throw new Error(`${file}: its cloud plays ${cloud.release}`);
      const start = markdown.render(read(`labs/${id}/start.en.md`));
      const end = markdown.render(read(`labs/${id}/end.en.md`));
      return { ...lab, id, cloud, start, end };
    });
}
