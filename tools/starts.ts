/** Makes the deployments that the labs start from, several at a time: each one keeps a processor busy for a minute. */
import { fork } from 'node:child_process';
import { existsSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { fileURLToPath } from 'node:url';
import { changeCloud } from '../src/engine/build.ts';
import type { CloudDescription } from '../src/engine/build.ts';
import type { Lab } from './content.ts';
import { kollaStart, plan } from './kolla-start.ts';

/** One process for each: Python runs in the thread that calls it, and gives its memory back only at the end. */
const AT_ONCE = Math.min(4, availableParallelism());

export async function makeStarts(labs: Lab[]): Promise<void> {
  const clouds = labs
    .flatMap((lab) => [lab.cloud, ...lab.causes.filter((c) => c.changes?.deploy_host?.past).map((c) => changeCloud(lab.cloud, c.changes))])
    .filter((cloud) => cloud.control_hosts);
  const missing = (list: CloudDescription[]) => [...new Map(list.map((cloud) => [plan(cloud).kept, cloud])).entries()].filter(([kept]) => !existsSync(kept)).map(([, cloud]) => cloud);
  // What a colleague did comes after a first deployment, which many labs share.
  await inProcesses(missing(clouds.map((cloud) => (plan(cloud).past ? plan(cloud).description : cloud))));
  await inProcesses(missing(clouds));
}

async function inProcesses(clouds: CloudDescription[]): Promise<void> {
  const waiting = [...clouds];
  await Promise.all(
    Array.from({ length: Math.min(AT_ONCE, waiting.length) }, async () => {
      for (let cloud = waiting.shift(); cloud; cloud = waiting.shift()) await inProcess(cloud);
    }),
  );
}

const inProcess = (cloud: CloudDescription) =>
  new Promise<void>((resolve, reject) => {
    const child = fork(fileURLToPath(import.meta.url), ['one']);
    child.on('error', reject);
    child.on('exit', (code) => (code === 0 ? resolve() : reject(new Error(`A deployment did not end well: ${cloud.title}.`))));
    child.send(cloud);
  });

if (process.argv[2] === 'one' && process.send) {
  process.once('message', async (cloud: CloudDescription) => {
    await kollaStart(cloud);
    process.exit(0);
  });
}
