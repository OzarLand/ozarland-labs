/** The worker: the client and the simulated cloud live here, away from the page. */
import type { PyodideInterface } from 'pyodide';
import { OpenStackClient, openrc } from '../client/runtime.ts';
import { Cloud } from '../engine/cloud.ts';
import { editFiles } from '../engine/deployed.ts';
import { operate } from '../engine/hosts.ts';
import type { FromWorker, ToWorker } from './messages.ts';

const say = (message: FromWorker) => postMessage(message);
let cloud: Cloud;
let client: OpenStackClient;

/** Counts what arrives, so that the page can show how far the download is. */
function countDownloads(): void {
  const original = self.fetch.bind(self);
  let loaded = 0;
  self.fetch = async (...args) => {
    const answer = await original(...args);
    if (!answer.ok || !answer.body) return answer;
    const counter = new TransformStream<Uint8Array, Uint8Array>({
      transform(chunk, controller) {
        loaded += chunk.byteLength;
        say({ type: 'progress', loaded });
        controller.enqueue(chunk);
      },
    });
    const { status, statusText, headers } = answer;
    return new Response(answer.body.pipeThrough(counter), { status, statusText, headers });
  };
}

async function start(runtime: string): Promise<void> {
  countDownloads();
  const get = async (name: string) => {
    const answer = await fetch(runtime + name);
    if (!answer.ok) throw new Error(`${name}: HTTP ${answer.status}`);
    return answer;
  };
  const { loadPyodide } = await import(`${runtime}pyodide.mjs`);
  const deploys = (cloud.state.deployment?.tools ?? 'none') !== 'none';
  const [python, archive, bootstrap, kolla] = await Promise.all([
    loadPyodide({ indexURL: runtime, stdout: () => {}, stderr: () => {} }) as Promise<PyodideInterface>,
    get('client.zip').then((r) => r.arrayBuffer()),
    get('bootstrap.py').then((r) => r.text()),
    deploys ? Promise.all([get('kolla.zip').then((r) => r.arrayBuffer()), get('kolla.py').then((r) => r.text())]) : undefined,
  ]);
  client = new OpenStackClient({
    python,
    archive: new Uint8Array(archive),
    bootstrap,
    ...(kolla ? { kolla: { archive: new Uint8Array(kolla[0]), glue: kolla[1] } } : {}),
    show: (text) => say({ type: 'output', text }),
  }, cloud);
  // The first command loads the rest of the client. Better here than when the learner is waiting.
  const home = '/home/learner';
  const request = { program: 'openstack' as const, args: ['flavor', 'list'], env: openrc(cloud), cwd: home, home, folders: [home], stdin: '', files: {} };
  client.run({ ...request, terminal: false, columns: 80, live: false });
}

self.onmessage = async ({ data }: MessageEvent<ToWorker>) => {
  switch (data.type) {
    case 'start':
      cloud = new Cloud(data.state);
      try {
        await start(data.runtime);
        say({ type: 'ready' });
      } catch (error) {
        say({ type: 'failed', reason: String(error) });
      }
      return;
    case 'run': {
      const result = client.run(data.request);
      return say({ type: 'done', id: data.id, state: cloud.state, result });
    }
    case 'advance':
      cloud.advance(data.seconds);
      return say({ type: 'done', id: data.id, state: cloud.state });
    case 'operate':
      operate(cloud, data.host, data.action, data.container);
      return say({ type: 'done', id: data.id, state: cloud.state });
    case 'edit':
      editFiles(cloud.state, data.host, data.files);
      return say({ type: 'done', id: data.id, state: cloud.state });
    case 'replace':
      cloud = new Cloud(data.state);
      client.cloud = cloud;
      return say({ type: 'done', id: data.id, state: cloud.state });
  }
};
