/**
 * Compares a recording of a real cloud with the simulated one.
 *
 *   npm run compare -- recordings/some-cloud.json
 *
 * The same file, `record.py`, plays the same steps here, with the same client as the page.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { loadPyodide } from 'pyodide';
import { OpenStackClient, openrc } from '../src/client/runtime.ts';
import { buildCloud } from '../src/engine/build.ts';
import { Cloud } from '../src/engine/cloud.ts';
import { ROOT, readLabs } from './content.ts';

interface Step {
  step: string;
  command: string;
  code: number;
  error: string;
  output: Record<string, unknown> | Record<string, unknown>[] | null;
}

export interface Recording {
  format: 1;
  release: string;
  /** Version of the command that made it. */
  client: string;
  steps: Step[];
}

const file = (name: string) => path.join(ROOT, name);

/** A cloud with an image, a flavor and an external network, and nothing else. */
export const emptyCloud = () => new Cloud(buildCloud(readLabs().find((l) => l.id === 'first-vm')!.cloud));

/** Records the simulated cloud. */
export async function recordSimulation(cloud = emptyCloud()): Promise<Recording> {
  const python = await loadPyodide({ stdout: () => {}, stderr: () => {} });
  const archive = new Uint8Array(readFileSync(file('.cache/client/client.zip')));
  const client = new OpenStackClient({ python, archive, bootstrap: readFileSync(file('client/bootstrap.py'), 'utf8') }, cloud);
  const request = { env: openrc(cloud), cwd: '/tmp', home: '/home/learner', stdin: '', files: {}, terminal: false, columns: 80 };
  python.registerJsModule('lab_client', {
    run(args: string) {
      const { code, stdout, stderr } = client.run({ ...request, program: 'openstack', folders: [request.home], live: false, args: JSON.parse(args) });
      return JSON.stringify([code, stdout, stderr]);
    },
  });
  python.FS.writeFile('/tmp/record.py', readFileSync(file('tools/record.py'), 'utf8'));
  const text = python.runPython(`
import importlib.util, json, lab_client
spec = importlib.util.spec_from_file_location("record", "/tmp/record.py")
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)
options = {"release": "2026.1", "client": "openstack 9.0.0", "image": "cirros", "flavor": "m1.tiny", "external": "public"}
json.dumps(module.record(lambda arguments: json.loads(lab_client.run(json.dumps(arguments))), options))
`);
  return JSON.parse(text);
}

/** What differs, one line each. */
export function differences(real: Recording, simulated: Recording): string[] {
  const found: string[] = [];
  const show = (value: unknown) => (value === undefined ? 'nothing' : JSON.stringify(value));
  for (const { step, code, error, output } of real.steps) {
    const ours = simulated.steps.find((s) => s.step === step);
    if (!ours) {
      found.push(`${step}: not played by the simulated cloud`);
      continue;
    }
    const differ = (what: string, a: unknown, b: unknown) => {
      // A field that is empty here and unknown there comes from the version of the client, not from the cloud.
      if ((a ?? null) === null && (b ?? null) === null) return;
      if (show(a) !== show(b)) found.push(`${step}, ${what}: real ${show(a)}, simulated ${show(b)}`);
    };
    differ('exit code', code, ours.code);
    differ('message', error, ours.error);
    // Lists are compared on their first line: the number of lines depends on the cloud.
    const [a, b] = [output, ours.output].map((o) => (Array.isArray(o) ? o[0] : o) ?? {}) as Record<string, unknown>[];
    if (code === 0 && ours.code === 0) {
      for (const field of new Set([...Object.keys(a!), ...Object.keys(b!)])) differ(field, a![field], b![field]);
    }
  }
  for (const { step } of simulated.steps) {
    if (!real.steps.some((s) => s.step === step)) found.push(`${step}: not in the recording`);
  }
  return found;
}

if (process.argv[1] === import.meta.filename) {
  const [name] = process.argv.slice(2);
  if (!name) throw new Error('Give the recording to compare: npm run compare -- recordings/some-cloud.json');
  const real = JSON.parse(readFileSync(name, 'utf8')) as Recording;
  const simulated = await recordSimulation();
  const found = differences(real, simulated);
  if (real.release !== simulated.release) console.log(`Not the same release: real ${real.release}, simulated ${simulated.release}.`);
  if (real.client !== simulated.client) console.log(`Not the same client: real ${real.client}, simulated ${simulated.client}.`);
  console.log(found.length ? found.join('\n') : 'No difference.');
  process.exitCode = found.length ? 1 : 0;
}
