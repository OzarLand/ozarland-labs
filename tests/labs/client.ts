/** The real client in Node, with the same shell, engine and archive as the page. */
import { existsSync } from 'node:fs';
import { loadPyodide } from 'pyodide';
import { buildCloud, filesOf } from '../../src/engine/build.ts';
import type { CloudDescription, KollaStart } from '../../src/engine/build.ts';
import { editFiles } from '../../src/engine/deployed.ts';
import { operate } from '../../src/engine/hosts.ts';
import { Cloud } from '../../src/engine/cloud.ts';
import { OpenStackClient, openrc, openrcFiles } from '../../src/client/runtime.ts';
import { HOME, Shell } from '../../src/shell/shell.ts';
import { clientFiles } from '../../tools/kolla-start.ts';

const file = (path: string) => new URL(`../../${path}`, import.meta.url);

export async function startClient(description: CloudDescription) {
  if (!existsSync(file('.cache/client/client.zip'))) throw new Error('Run "npm run client" first.');
  const client = new OpenStackClient(
    {
      python: await loadPyodide({ stdout: () => {}, stderr: () => {} }),
      ...clientFiles(true),
    },
    new Cloud(buildCloud(description)),
  );
  return {
    /** A new cloud and a new shell, as when the learner starts over. */
    fresh(changed = description, kolla?: KollaStart) {
      const cloud = new Cloud(buildCloud(changed, Date.now(), kolla));
      client.cloud = cloud;
      const shell = new Shell(
        {
          runClient: async (request) => client.run({ ...request, live: false }),
          advance: async (s) => cloud.advance(s),
          operate: async (host, action, container) => operate(cloud, host, action, container),
          edit: async (host, files) => editFiles(cloud.state, host, files),
          state: () => cloud.state,
        },
        openrc(cloud),
        { ...openrcFiles(cloud, HOME), ...filesOf(changed, kolla) },
      );
      return { cloud, shell, run: (line: string, columns = 200) => shell.run(line, columns) };
    },
  };
}
