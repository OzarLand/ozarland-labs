/** The page's side of the worker: starts it, talks to it, and replaces it when it hangs. */
import type { RunRequest, RunResult } from '../client/runtime.ts';
import type { HostAction } from '../engine/hosts.ts';
import type { CloudState } from '../engine/types.ts';
import type { FromWorker, ToWorker } from './messages.ts';

export interface EngineEvents {
  onProgress(loaded: number): void;
  onOutput(text: string): void;
  /** The cloud may have changed. */
  onState(state: CloudState): void;
}

type Done = Extract<FromWorker, { type: 'done' }>;
/** `Omit` that keeps the members of a union apart. */
type WithoutId<T> = T extends { id: number } ? Omit<T, 'id'> : never;

const INTERRUPTED: RunResult = { stdout: '', stderr: '', code: 130, files: {} };

export class Engine {
  /** The last state received. A new worker starts from it. */
  state: CloudState;
  private worker: Worker | null = null;
  private readonly workerUrl: string;
  private readonly runtimeUrl: string;
  private readonly events: EngineEvents;
  private readonly waiting = new Map<number, (done: Done | null) => void>();
  private nextId = 1;
  /** Commands given while the worker starts again wait for it. */
  private ready: Promise<void> = Promise.resolve();

  constructor(urls: { worker: string; runtime: string }, state: CloudState, events: EngineEvents) {
    this.workerUrl = urls.worker;
    this.runtimeUrl = urls.runtime;
    this.state = state;
    this.events = events;
  }

  get busy(): boolean {
    return this.waiting.size > 0;
  }

  start(): Promise<void> {
    this.ready = new Promise((resolve, reject) => {
      const worker = new Worker(this.workerUrl, { type: 'module' });
      this.worker = worker;
      worker.onerror = (event) => reject(new Error(event.message || 'The worker did not load.'));
      worker.onmessage = ({ data }: MessageEvent<FromWorker>) => {
        switch (data.type) {
          case 'progress':
            return this.events.onProgress(data.loaded);
          case 'output':
            return this.events.onOutput(data.text);
          case 'ready':
            return resolve();
          case 'failed':
            return reject(new Error(data.reason));
          case 'done':
            this.state = data.state;
            this.waiting.get(data.id)?.(data);
            this.waiting.delete(data.id);
            return this.events.onState(data.state);
        }
      };
      this.send({ type: 'start', runtime: this.runtimeUrl, state: this.state });
    });
    return this.ready;
  }

  private send(message: ToWorker): void {
    this.worker!.postMessage(message);
  }

  private ask(message: WithoutId<ToWorker>): Promise<Done | null> {
    const id = this.nextId++;
    return new Promise((resolve) => {
      this.waiting.set(id, resolve);
      void this.ready.then(() => this.send({ ...message, id } as ToWorker));
    });
  }

  async run(request: RunRequest): Promise<RunResult> {
    const done = await this.ask({ type: 'run', request });
    return done?.result ?? { ...INTERRUPTED, files: request.files };
  }

  async advance(seconds: number): Promise<void> {
    await this.ask({ type: 'advance', seconds });
  }

  async operate(host: string, action: HostAction, container?: string): Promise<void> {
    await this.ask({ type: 'operate', host, action, ...(container ? { container } : {}) });
  }

  async edit(host: string, files: Record<string, string>): Promise<void> {
    await this.ask({ type: 'edit', host, files });
  }

  async replace(state: CloudState): Promise<void> {
    await this.ask({ type: 'replace', state });
  }

  /** Ends a command that does not come back. The cloud returns to its state before that command. */
  async restart(): Promise<void> {
    this.worker?.terminate();
    for (const resolve of this.waiting.values()) resolve(null);
    this.waiting.clear();
    await this.start();
  }
}
