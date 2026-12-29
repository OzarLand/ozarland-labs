/** Reads and checks the labs and their clouds. A wrong file stops the build with its name and the reason. */
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { Ajv } from 'ajv';
import markdownIt from 'markdown-it';
import { parse } from 'yaml';
import type { Objective } from '../src/checker/check.ts';
import { changeCloud } from '../src/engine/build.ts';
import type { CloudChanges, CloudDescription } from '../src/engine/build.ts';
import { drawDiagram } from './diagram.ts';
import type { Diagram } from './diagram.ts';

export const ROOT = path.resolve(import.meta.dirname, '..');

/** One of the faults that a lab can hide behind the same symptom. */
export interface Cause {
  id: string;
  label: string;
  changes?: CloudChanges;
  /** In HTML. */
  explain: string;
  solution: string[];
}

export interface Lab {
  id: string;
  version: number;
  order: number;
  title: string;
  summary: string;
  level: string;
  minutes: number;
  releases: string[];
  /** The cloud as the learner finds it, without the changes of a cause. */
  cloud: CloudDescription;
  objectives: Objective[];
  /** Empty when the lab always starts the same way: `solution` then holds the answer. */
  causes: Cause[];
  solution: string[];
  wrong_attempts: { name: string; cause?: string; commands: string[]; open: string[] }[];
  learn_more: { title: string; url: string }[];
  /** Text of the lab, in HTML. */
  start: string;
  end: string;
}

/** One lab after the other, from the first command to daily work. */
export interface LabPath {
  id: string;
  order: number;
  title: string;
  /** Who it is for. */
  for: string;
  summary: string;
  /** In HTML. */
  intro: string;
  /** What is real in its labs, and what is not. In HTML. */
  real: string;
  /** Without `lab`, it is not written yet. */
  parts: { title: string; stage: string; summary: string; labs: { number: number; title: string; lab?: string }[] }[];
}

/** A lab as its file describes it. */
type LabFile = Pick<Lab, 'version' | 'order' | 'title' | 'summary' | 'level' | 'minutes' | 'releases'> &
  Partial<Pick<Lab, 'objectives' | 'causes' | 'solution' | 'wrong_attempts' | 'learn_more'>> & {
    cloud: string;
    changes?: CloudChanges;
  };

// `html: false`: a lab cannot put its own HTML, so neither a script, in the page.
export const markdown = markdownIt({ html: false, linkify: false });
const read = (file: string) => readFileSync(path.join(ROOT, file), 'utf8');
const ajv = new Ajv({ allErrors: true, allowUnionTypes: true });

function check(file: string, data: unknown, schema: string): void {
  const validate = ajv.getSchema(schema) ?? ajv.compile({ ...JSON.parse(read(`schemas/${schema}`)), $id: schema });
  if (!validate(data)) throw new Error(`${file}: ${ajv.errorsText(validate.errors, { separator: '\n  ' })}`);
}

const fence = markdown.renderer.rules.fence!;
markdown.renderer.rules.fence = (tokens, at, options, env, self) => {
  const { info, content } = tokens[at]!;
  if (info.trim() !== 'diagram') return fence(tokens, at, options, env, self);
  const diagram = parse(content) as Diagram;
  check(`a diagram (${content.trim().split('\n')[0]})`, diagram, 'diagram.schema.json');
  return drawDiagram(diagram, (text) => markdown.renderInline(text), markdown.utils.escapeHtml);
};

function readLab(id: string): Lab {
  const file = `labs/${id}/lab.yaml`;
  const wrong = (reason: string) => new Error(`${file}: ${reason}`);
  const text = parse(read(file)) as LabFile;
  check(file, text, 'lab.schema.json');
  const { changes, causes = [], objectives = [], solution = [], wrong_attempts = [], learn_more = [], ...lab } = text;

  const cloud = changeCloud(parse(read(`clouds/${lab.cloud}.yaml`)) as CloudDescription, changes);
  for (const state of [cloud, ...causes.map((c) => changeCloud(cloud, c.changes))]) {
    check(file, state, 'cloud.schema.json');
    checkNames(state, wrong);
  }
  if (!lab.releases.includes(cloud.release)) throw wrong(`its cloud plays ${cloud.release}`);

  const ids = objectives.map((o) => o.id);
  if (new Set(ids).size !== ids.length) throw wrong('two objectives have the same id');
  for (const { id: name, question } of objectives) {
    if (question && question.choices.filter((c) => c.correct).length !== 1) throw wrong(`"${name}" needs one right answer`);
  }
  // Questions have their answers with them; a state to reach needs a way to reach it.
  if (causes.length && solution.length) throw wrong('with causes, each one has its own solution');
  if (!causes.length && !solution.length && objectives.some((o) => o.check)) throw wrong('it needs a solution');
  for (const { name, open, cause } of wrong_attempts) {
    for (const o of open) if (!ids.includes(o)) throw wrong(`"${name}" names an unknown objective "${o}"`);
    if (cause && !causes.some((c) => c.id === cause)) throw wrong(`"${name}" names an unknown cause "${cause}"`);
  }
  return {
    ...lab,
    id,
    cloud,
    objectives,
    causes: causes.map((c) => ({ ...c, explain: markdown.render(c.explain) })),
    solution,
    wrong_attempts,
    learn_more,
    start: markdown.render(read(`labs/${id}/start.en.md`)),
    end: objectives.length ? markdown.render(read(`labs/${id}/end.en.md`)) : '',
  };
}

/** Every name that points to something else in the cloud must exist. */
function checkNames(cloud: CloudDescription, wrong: (reason: string) => Error): void {
  const names = (items: { name: string }[] = []) => items.map((i) => i.name);
  const expect = (kind: string, known: string[], name: string | undefined) => {
    if (name !== undefined && !known.includes(name)) throw wrong(`its cloud has no ${kind} "${name}"`);
  };
  const networks = names(cloud.networks);
  for (const router of cloud.routers ?? []) {
    for (const name of [router.external, ...router.networks]) expect('network', networks, name);
  }
  for (const server of cloud.servers ?? []) {
    expect('image', names(cloud.images), server.image);
    expect('flavor', names(cloud.flavors), server.flavor);
    expect('network', networks, server.network);
    expect('host', names(cloud.hosts), server.host);
    expect('key pair', names(cloud.keypairs), server.key);
    for (const group of server.security_groups ?? []) {
      expect('security group', ['default', ...names(cloud.security_groups)], group);
    }
    if (server.status !== 'ERROR' && !server.address) throw wrong(`the VM "${server.name}" has no address`);
  }
  for (const ip of cloud.floating_ips ?? []) {
    expect('network', networks, ip.network);
    expect('VM', names(cloud.servers), ip.server);
  }
}

/** All the labs, by their `order`. */
export function readLabs(): Lab[] {
  return readdirSync(path.join(ROOT, 'labs'), { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => readLab(entry.name))
    .sort((a, b) => a.order - b.order);
}

/** The paths, each with labs that exist. */
export function readPaths(labs: Lab[]): LabPath[] {
  const paths = readdirSync(path.join(ROOT, 'paths')).map((name) => {
    const file = `paths/${name}`;
    const text = parse(read(file)) as Omit<LabPath, 'id'>;
    check(file, text, 'path.schema.json');
    const parts = text.parts.map((part) => ({
      ...part,
      labs: part.labs.map((step) => {
        const lab = labs.find((l) => l.id === step.lab);
        if (step.lab && !lab) throw new Error(`${file}: there is no lab "${step.lab}"`);
        return { ...step, title: lab?.title ?? step.title };
      }),
    }));
    return { ...text, id: name.replace(/\.yaml$/, ''), intro: markdown.render(text.intro), real: markdown.render(text.real), parts };
  });
  // Nobody would find a lab that is neither in a path nor on the home page.
  for (const lab of labs) {
    if (lab.level !== 'playground' && !paths.some((p) => p.parts.some((part) => part.labs.some((s) => s.lab === lab.id)))) {
      throw new Error(`labs/${lab.id}: no file of paths/ names it`);
    }
  }
  return paths.sort((a, b) => a.order - b.order);
}
