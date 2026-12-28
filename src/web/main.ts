/** The page of a lab: text and objectives on one side, terminal and map on the other. */
import { FitAddon } from '@xterm/addon-fit';
import { Terminal } from '@xterm/xterm';
import type { Objective } from '../checker/check.ts';
import { openObjectives } from '../checker/check.ts';
import { viewOf } from '../checker/view.ts';
import { openrc } from '../client/runtime.ts';
import type { CloudDescription } from '../engine/build.ts';
import { buildCloud } from '../engine/build.ts';
import { Cloud } from '../engine/cloud.ts';
import type { CloudState } from '../engine/types.ts';
import { complete } from '../shell/complete.ts';
import { LineEditor, keystrokes } from '../shell/line-editor.ts';
import { Shell } from '../shell/shell.ts';
import { find, make, rich } from './dom.ts';
import { Engine } from './engine.ts';
import { drawMap } from './map.ts';
import { clearProgress, loadProgress, saveProgress } from './progress.ts';
import type { Progress } from './progress.ts';

/** What the build writes in the page. */
interface PageData {
  id: string;
  version: number;
  cloud: CloudDescription;
  objectives: Objective[];
  commands: string[];
  urls: { worker: string; runtime: string; service: string };
  /** Size of the files the worker reads, once unpacked by the browser. */
  download: number;
}

const SLOW_START = 25_000;
/** After this time, Ctrl-C replaces the worker instead of waiting for it. */
const HANGING = 1_500;

const lab: PageData = JSON.parse(find('#lab-data').textContent!);
const absolute = (url: string) => new URL(url, document.baseURI).href;

function newProgress(): Progress {
  return { version: lab.version, state: buildCloud(lab.cloud), files: {}, history: [], hints: {}, finished: false };
}

let progress = loadProgress(lab.id, lab.version) ?? newProgress();
const save = () => saveProgress(lab.id, progress);

// ---------------------------------------------------------------- objectives

const list = find('#objectives');
const announce = find('#announce');
let open = lab.objectives.map((o) => o.id);

function drawObjectives(): void {
  list.replaceChildren(
    ...lab.objectives.map((objective) => {
      const met = !open.includes(objective.id);
      const mark = make('span', 'mark', met ? '✓' : '');
      mark.setAttribute('role', 'img');
      mark.setAttribute('aria-label', met ? 'Done' : 'To do');
      const body = make('div', '', make('p', '', ...rich(objective.text)));
      const shown = progress.hints[objective.id] ?? 0;
      for (const hint of objective.hints.slice(0, shown)) body.append(make('p', 'hint', ...rich(hint)));
      if (!met && shown < objective.hints.length) {
        const button = make('button', 'link', shown ? 'Another hint' : 'Hint') as HTMLButtonElement;
        button.type = 'button';
        button.onclick = () => {
          progress.hints[objective.id] = shown + 1;
          save();
          drawObjectives();
        };
        body.append(button);
      }
      return make('li', met ? 'met' : '', mark, body);
    }),
  );
  const done = lab.objectives.length - open.length;
  find('#count').textContent = `${done} of ${lab.objectives.length}`;
  find('#end').hidden = !progress.finished;
}

function showState(state: CloudState): void {
  const view = viewOf(state);
  drawMap(find('#map'), view);
  const now = openObjectives(view, lab.objectives);
  if (now.join() !== open.join()) {
    const gained = lab.objectives.filter((o) => open.includes(o.id) && !now.includes(o.id));
    open = now;
    const finished = open.length === 0 && !progress.finished;
    if (open.length === 0) progress.finished = true;
    if (gained.length) announce.textContent = gained.map((o) => `Done: ${o.text.replaceAll('`', '')}`).join(' ');
    drawObjectives();
    if (finished) {
      announce.textContent = 'All the objectives are met. Read what happened below them.';
      find('#toast').hidden = false;
    }
  }
}

// ---------------------------------------------------------------- terminal

const terminal = new Terminal({
  fontFamily: 'ui-monospace, SFMono-Regular, "SF Mono", Menlo, Consolas, "Liberation Mono", monospace',
  fontSize: matchMedia('(max-width: 800px)').matches ? 12 : 13.5,
  cursorBlink: true,
  convertEol: true,
  scrollback: 5000,
  screenReaderMode: false,
  theme: {
    background: '#1c1712',
    foreground: '#f0e6d2',
    cursor: '#e0b354',
    selectionBackground: '#5a4a34',
    green: '#9ec07c',
    yellow: '#e0b354',
    blue: '#8fb3dd',
    cyan: '#86c1b9',
    red: '#e58a74',
    magenta: '#c9a2d8',
  },
});
const fit = new FitAddon();
terminal.loadAddon(fit);

const engine = new Engine({ worker: absolute(lab.urls.worker), runtime: absolute(lab.urls.runtime) }, progress.state, {
  onProgress: showDownload,
  onState(state) {
    progress.state = state;
    showState(state);
  },
});

/** Keys typed while a command runs. They are played when it ends, as in a real shell. */
let ahead: string[] = [];
let running: { since: number; abort: AbortController } | null = null;

function newShell(): Shell {
  const host = {
    runClient: (request: Parameters<Engine['run']>[0]) => engine.run(request),
    advance: (seconds: number) => engine.advance(seconds),
  };
  return new Shell(host, openrc(new Cloud(engine.state)), progress.files);
}

let shell = newShell();
const editor = new LineEditor(
  {
    write: (text) => terminal.write(text),
    columns: () => terminal.cols,
    complete: (before) => complete(before, lab.commands),
    submit: (line) => void execute(line),
  },
  progress.history,
);

function prompt(): void {
  editor.start(`\x1b[33m${shell.place}\x1b[0m $ `);
  // One of these keys may send a line: the rest then waits for the next prompt.
  while (ahead.length && !running) editor.feed(ahead.shift()!);
}

async function execute(line: string): Promise<void> {
  if (line.trim() === 'clear') terminal.write('\x1b[2J\x1b[3J\x1b[H');
  else if (line.trim() === 'history') {
    terminal.write(editor.history.map((l, i) => `${String(i + 1).padStart(4)}  ${l}\n`).join(''));
  } else if (line.trim()) {
    const abort = new AbortController();
    running = { since: Date.now(), abort };
    try {
      const { stdout, stderr } = await shell.run(line, terminal.cols, abort.signal);
      if (!abort.signal.aborted) {
        const text = stdout + stderr;
        terminal.write(text && !text.endsWith('\n') ? `${text}\n` : text);
      }
    } catch (error) {
      if (!abort.signal.aborted) terminal.write(`This terminal could not run the line: ${String(error)}\n`);
    }
    progress.files = await shell.files();
    running = null;
  }
  save();
  prompt();
  // On a small screen the terminal scrolls sideways: the prompt is on the left.
  find('.scroll').scrollLeft = 0;
}

function interrupt(): void {
  if (!running) return;
  ahead = [];
  terminal.write('^C\n');
  running.abort.abort();
  if (engine.busy && Date.now() - running.since > HANGING) {
    terminal.write('The command does not answer: the client starts again, your cloud is kept.\n');
    void engine.restart();
  }
}

function key(data: string): void {
  if (!running) editor.feed(data);
  else if (data === '\x03') interrupt();
  else ahead.push(data);
}

terminal.onData((data) => keystrokes(data).forEach(key));

/** How many rows the line under the cursor has above it, as the terminal cut them. */
function rowInLine(): number {
  const { baseY, cursorY } = terminal.buffer.active;
  let row = 0;
  while (terminal.buffer.active.getLine(baseY + cursorY - row)?.isWrapped) row++;
  return row;
}

/** Puts a command on the prompt; the learner still presses Enter. */
function offer(command: string): void {
  showTab('terminal');
  editor.replace(command);
  terminal.focus();
}

// ---------------------------------------------------------------- start

const panel = find('#start');
const startButton = find<HTMLButtonElement>('#start-button');
const bar = find<HTMLProgressElement>('#start-bar');
const status = find('#start-status');

function showDownload(loaded: number): void {
  bar.value = Math.min(1, loaded / lab.download);
  status.textContent = bar.value < 0.99 ? `Loading the client… ${Math.round(bar.value * 100)} %` : 'Starting the client…';
}

async function begin(): Promise<void> {
  startButton.hidden = true;
  bar.hidden = false;
  showDownload(0);
  const slow = setTimeout(() => (find('#slow').hidden = false), SLOW_START);
  const started = performance.now();
  try {
    await engine.start();
  } catch (error) {
    status.textContent = `The client did not start. ${String(error)}`;
    startButton.textContent = 'Reload the page';
    startButton.onclick = () => location.reload();
    startButton.hidden = false;
    bar.hidden = true;
    return;
  } finally {
    clearTimeout(slow);
  }
  document.documentElement.dataset.startedIn = String(Math.round(performance.now() - started));
  panel.hidden = true;
  terminal.open(find('#terminal'));
  fit.fit();
  const resize = () => {
    const { cols } = terminal;
    fit.fit();
    if (terminal.cols !== cols) editor.redraw(rowInLine());
  };
  // What is already on its way to the screen goes first.
  new ResizeObserver(() => terminal.write('', resize)).observe(find('#terminal'));
  const title = `openstack client, connected to a simulated cloud (release ${lab.cloud.release}).`;
  terminal.write(`${title}\nTab completes a command, the up arrow brings back the last one.\n\n`);
  prompt();
  terminal.focus();
  document.documentElement.dataset.ready = 'yes';
  // The cloud works while nobody types: a VM in BUILD becomes ACTIVE by itself.
  setInterval(() => {
    if (!running && !engine.busy && engine.state.servers.some((s) => s.task)) void engine.advance(0).then(save);
  }, 1000);
}

startButton.onclick = () => void begin();

// ---------------------------------------------------------------- the rest of the page

function showTab(name: 'lab' | 'terminal'): void {
  document.body.dataset.tab = name;
  for (const tab of document.querySelectorAll<HTMLElement>('[data-show]')) {
    tab.setAttribute('aria-pressed', String(tab.dataset.show === name));
  }
}
for (const tab of document.querySelectorAll<HTMLElement>('[data-show]')) {
  tab.onclick = () => showTab(tab.dataset.show as 'lab' | 'terminal');
}

for (const button of document.querySelectorAll<HTMLElement>('[data-key]')) {
  const keys: Record<string, string> = { tab: '\t', up: '\x1b[A', down: '\x1b[B', left: '\x1b[D', right: '\x1b[C', stop: '\x03' };
  // `pointerdown` would take the focus away from the terminal and close the keyboard of a phone.
  button.onpointerdown = (event) => event.preventDefault();
  button.onclick = () => key(keys[button.dataset.key!]!);
}

for (const block of document.querySelectorAll<HTMLElement>('.prose pre')) {
  const lines = block.textContent!.trim().split('\n');
  block.replaceChildren(
    ...lines.map((line) => {
      const button = make('button', 'use', 'Use') as HTMLButtonElement;
      button.type = 'button';
      button.title = 'Put this command in the terminal';
      button.onclick = () => offer(line);
      return make('div', 'command', make('code', '', line), button);
    }),
  );
}

find('#toast').onclick = () => {
  find('#toast').hidden = true;
  showTab('lab');
  find('#end').scrollIntoView({ behavior: 'smooth' });
};

const again = find('#again');
const sure = find('#sure');
again.onclick = () => {
  again.hidden = true;
  sure.hidden = false;
};
find('#sure-no').onclick = () => {
  again.hidden = false;
  sure.hidden = true;
};
find('#sure-yes').onclick = async () => {
  again.hidden = false;
  sure.hidden = true;
  if (running) return;
  clearProgress(lab.id);
  progress = newProgress();
  editor.history.length = 0;
  progress.history = editor.history;
  find('#toast').hidden = true;
  if (document.documentElement.dataset.ready) {
    await engine.replace(progress.state);
    shell = newShell();
    terminal.reset();
    prompt();
  } else {
    engine.state = progress.state;
    shell = newShell();
  }
  open = lab.objectives.map((o) => o.id);
  showState(progress.state);
  drawObjectives();
};

if (Object.keys(progress.files).length || progress.state.servers.length || progress.state.keypairs.length) {
  startButton.textContent = 'Continue the lab';
}
drawObjectives();
showState(progress.state);
showTab('lab');
if ('serviceWorker' in navigator) navigator.serviceWorker.register(absolute(lab.urls.service)).catch(() => {});
