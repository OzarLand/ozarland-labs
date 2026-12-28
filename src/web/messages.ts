/** What the page and its worker say to each other. */
import type { RunRequest, RunResult } from '../client/runtime.ts';
import type { HostAction } from '../engine/hosts.ts';
import type { CloudState } from '../engine/types.ts';

export type ToWorker =
  | { type: 'start'; runtime: string; state: CloudState }
  | { type: 'run'; id: number; request: RunRequest }
  /** Moves the simulated clock; zero seconds only applies what is due by now. */
  | { type: 'advance'; id: number; seconds: number }
  | { type: 'operate'; id: number; host: string; action: HostAction; container?: string }
  | { type: 'edit'; id: number; host: string; files: Record<string, string> }
  | { type: 'replace'; id: number; state: CloudState };

export type FromWorker =
  | { type: 'progress'; loaded: number }
  | { type: 'ready' }
  /** What a command prints while it runs. */
  | { type: 'output'; text: string }
  | { type: 'failed'; reason: string }
  | { type: 'done'; id: number; state: CloudState; result?: RunResult };
