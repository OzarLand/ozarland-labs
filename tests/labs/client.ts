/** The real client in Node, with the same shell, engine and archive as the page. */
import { existsSync, readFileSync } from 'node:fs';
import { loadPyodide } from 'pyodide';
import { buildCloud } from '../../src/engine/build.ts';
import type { CloudDescription } from '../../src/engine/build.ts';
import { Cloud } from '../../src/engine/cloud.ts';
import { OpenStackClient, openrc } from '../../src/client/runtime.ts';
import { Shell } from '../../src/shell/shell.ts';

const file = (path: string) => new URL(`../../${path}`, import.meta.url);

export async function startClient(description: CloudDescription) {
  if (!existsSync(file('.cache/client/client.zip'))) throw new Error('Run "npm run client" first.');
  const client = new OpenStackClient(
    {
      python: await loadPyodide({ stdout: () => {}, stderr: () => {} }),
      archive: new Uint8Array(readFileSync(file('.cache/client/client.zip'))),
      bootstrap: readFileSync(file('client/bootstrap.py'), 'utf8'),
    },
    new Cloud(buildCloud(description)),
  );
  return {
    /** A new cloud and a new shell, as when the learner starts over. */
    fresh() {
      const cloud = new Cloud(buildCloud(description));
      client.cloud = cloud;
      const shell = new Shell(
        { runClient: async (request) => client.run(request), advance: async (s) => cloud.advance(s) },
        openrc(cloud),
      );
      return { cloud, shell, run: (line: string, columns = 200) => shell.run(line, columns) };
    },
  };
}
