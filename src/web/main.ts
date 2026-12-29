/** The page of a lab: text and objectives on one side, terminal and map on the other. */
import { FitAddon } from '@xterm/addon-fit';
import { Terminal } from '@xterm/xterm';
import type { Choice, Objective } from '../checker/check.ts';
import { openObjectives } from '../checker/check.ts';
import { viewOf } from '../checker/view.ts';
import { openrc, openrcFiles } from '../client/runtime.ts';
import type { CloudChanges, CloudDescription, KollaStart } from '../engine/build.ts';
import { buildCloud, changeCloud, filesOf } from '../engine/build.ts';
import type { HostAction } from '../engine/hosts.ts';
import { Cloud } from '../engine/cloud.ts';
import type { CloudState } from '../engine/types.ts';
import { complete } from '../shell/complete.ts';
import { LineEditor, keystrokes } from '../shell/line-editor.ts';
import { HOME, Shell } from '../shell/shell.ts';
import { find, make, rich } from './dom.ts';
import { Engine } from './engine.ts';
import { drawMap } from './map.ts';
import { clearProgress, loadProgress, markDone, saveProgress } from './progress.ts';
import type { Progress } from './progress.ts';

/** What the build writes in the page. */
interface PageData {
  id: string;
  version: number;
  cloud: CloudDescription;
  objectives: Objective[];
  /** Faults that may hide behind the symptom. The page picks one. `kolla`: when it has a past of its own. */
  causes: { id: string; label: string; changes: CloudChanges; kolla?: KollaStart }[];
  commands: Record<string, string[]>;
  /** For a lab where this computer is the deploy host. */
  kolla?: KollaStart;
  urls: { worker: string; runtime: string; service: string };
  /** What the page starts, for the messages of the start. */
  program: string;
  /** Size of the files the worker reads, once unpacked by the browser. */
  download: number;
}

const SLOW_START = 25_000;
/** After this time, Ctrl-C replaces the worker instead of waiting for it. */
const HANGING = 1_500;

const lab: PageData = JSON.parse(find('#lab-data').textContent!);
const absolute = (url: string) => new URL(url, document.baseURI).href;

function newProgress(cause?: string): Progress {
  const fault = lab.causes.find((c) => c.id === cause);
  const cloud = changeCloud(lab.cloud, fault?.changes);
  const kolla = fault?.kolla ?? lab.kolla;
  const state = buildCloud(cloud, Date.now(), kolla);
  const files = { ...openrcFiles(new Cloud(state), HOME), ...filesOf(cloud, kolla) };
  return { state, files, history: [], hints: {}, answers: {}, finished: false, ...(cause ? { cause } : {}) };
}

/** A cause at random, but not the one that the learner has just met. */
function pickCause(not?: string): string | undefined {
  const others = lab.causes.filter((c) => c.id !== not);
  return others[Math.floor(Math.random() * others.length)]?.id;
}

let progress = loadProgress(lab.id, lab.version) ?? newProgress(pickCause());
const save = () => saveProgress(lab.id, lab.version, progress);

// ---------------------------------------------------------------- objectives

/** When the exercise is to find something out, the drawing would give the answer away. */
const isEnquiry = lab.causes.length > 0 || lab.objectives.some((o) => o.question);
const announce = find('#announce');
const openNow = (state: CloudState) => openObjectives(viewOf(state, progress.files), lab.objectives, progress.answers);
let open = openNow(progress.state);

/** The answers to a question. A wrong one says why, and leaves the others open. */
function choices(all: Choice[], chosen: number | undefined, choose: (index: number) => void): HTMLElement[] {
  const answered = chosen !== undefined && all[chosen]?.correct === true;
  const buttons = all.map(({ text }, i) => {
    const button = make('button', 'choice', ...rich(text)) as HTMLButtonElement;
    button.type = 'button';
    button.disabled = answered;
    if (i === chosen) button.classList.add(answered ? 'right' : 'wrong');
    button.setAttribute('aria-pressed', String(i === chosen));
    button.onclick = () => choose(i);
    return button;
  });
  const why = chosen === undefined ? [] : [make('p', 'why', ...rich(all[chosen]!.why))];
  return [...buttons, ...why];
}

function drawObjectives(): void {
  if (!lab.objectives.length) return;
  find('#objectives').replaceChildren(
    ...lab.objectives.map((objective) => {
      const met = !open.includes(objective.id);
      const mark = make('span', 'mark', met ? '✓' : '');
      mark.setAttribute('role', 'img');
      mark.setAttribute('aria-label', met ? 'Done' : 'To do');
      const body = make('div', '', make('p', '', ...rich(objective.text)));
      if (objective.question) {
        const choose = (index: number) => {
          progress.answers[objective.id] = index;
          save();
          showState(engine.state);
          drawObjectives();
        };
        body.append(
          make('div', 'choices', ...choices(objective.question.choices, progress.answers[objective.id], choose)),
        );
      }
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
  drawCauses();
}

/** After the repair: which cause was it, and how to find it. */
function drawCauses(): void {
  if (!lab.causes.length) return;
  for (const part of document.querySelectorAll<HTMLElement>('[data-cause]')) {
    part.hidden = part.dataset.cause !== progress.cause;
  }
  const all = lab.causes.map(({ id, label }): Choice => {
    const correct = id === progress.cause;
    return { text: label, correct, why: correct ? 'Yes.' : 'Not this one. Think of what you had to change to repair it.' };
  });
  const choose = (index: number) => {
    progress.named = index;
    save();
    drawCauses();
  };
  find('#causes').replaceChildren(...choices(all, progress.named, choose));
  find('#lesson').hidden = progress.named === undefined || !all[progress.named]?.correct;
}

function showState(state: CloudState): void {
  const now = openNow(state);
  if (now.join() !== open.join()) {
    const gained = lab.objectives.filter((o) => open.includes(o.id) && !now.includes(o.id));
    open = now;
    const finished = open.length === 0 && !progress.finished;
    if (gained.length) announce.textContent = gained.map((o) => `Done: ${o.text.replaceAll('`', '')}`).join(' ');
    if (finished) {
      progress.finished = true;
      markDone(lab.id);
      announce.textContent = 'All the objectives are met. Read what happened below them.';
      find('#toast').hidden = false;
    }
    drawObjectives();
  }
  if (isEnquiry && !progress.finished) {
    find('#map').replaceChildren(make('p', 'empty', 'The drawing appears when you have finished. Until then, ask with commands.'));
  } else drawMap(find('#map'), viewOf(state, progress.files));
}

// ---------------------------------------------------------------- terminal

const terminal = new Terminal({
  fontFamily: '"IBM Plex Mono", ui-monospace, SFMono-Regular, "SF Mono", Menlo, Consolas, "Liberation Mono", monospace',
  fontSize: matchMedia('(max-width: 800px)').matches ? 12 : 13.5,
  cursorBlink: true,
  convertEol: true,
  scrollback: 5000,
  screenReaderMode: false,
  // The colours of the visual identity. Red stays for errors.
  theme: {
    background: matchMedia('(prefers-color-scheme: dark)').matches ? '#020913' : '#04101e',
    foreground: '#e6f3fc',
    cursor: '#7fdcff',
    selectionBackground: '#22557a',
    green: '#7fe3b8',
    yellow: '#f0d48a',
    blue: '#8fbcff',
    cyan: '#7fdcff',
    red: '#ff8a7d',
    magenta: '#c9b8f5',
  },
});
const fit = new FitAddon();
terminal.loadAddon(fit);

const engine = new Engine({ worker: absolute(lab.urls.worker), runtime: absolute(lab.urls.runtime) }, progress.state, {
  onProgress: showDownload,
  onOutput: (text) => {
    if (running && !running.abort.signal.aborted) terminal.write(text);
  },
  onState(state) {
    progress.state = state;
    showState(state);
  },
});

/** Keys typed while a command runs. They are played when it ends, as in a real shell. */
let ahead: string[] = [];
let running: { since: number; abort: AbortController } | null = null;

/** The editor of the page. It gives nothing back when the learner leaves without saving. */
function editText(path: string, text: string, line: number): Promise<string | undefined> {
  const panel = find<HTMLFormElement>('#editor');
  const area = find<HTMLTextAreaElement>('#editor-text');
  find('#editor-path').textContent = path;
  area.value = text;
  panel.hidden = false;
  area.focus();
  const above = text.split('\n').slice(0, line - 1);
  const at = above.reduce((sum, l) => sum + l.length + 1, 0);
  area.setSelectionRange(at, at);
  // The lines do not wrap: all have the same height.
  area.scrollTop = Math.max(0, above.length - 2) * parseFloat(getComputedStyle(area).lineHeight);
  return new Promise((resolve) => {
    const close = (result?: string) => {
      panel.hidden = true;
      terminal.focus();
      resolve(result);
    };
    // As on a real system, a text ends with the end of a line.
    const save = () => close(area.value && !area.value.endsWith('\n') ? `${area.value}\n` : area.value);
    panel.onsubmit = (event) => {
      event.preventDefault();
      save();
    };
    find('#editor-close').onclick = () => close();
    area.onkeydown = (event) => {
      if (!(event.ctrlKey || event.metaKey) || event.key.toLowerCase() !== 's') return;
      event.preventDefault();
      save();
    };
  });
}

function newShell(): Shell {
  const host = {
    runClient: (request: Parameters<Engine['run']>[0]) => engine.run(request),
    advance: (seconds: number) => engine.advance(seconds),
    operate: (name: string, action: HostAction, container?: string) => engine.operate(name, action, container),
    edit: (name: string, files: Record<string, string>) => engine.edit(name, files),
    state: () => engine.state,
    editText,
  };
  return new Shell(host, openrc(new Cloud(engine.state)), progress.files);
}

let shell = newShell();
const editor = new LineEditor(
  {
    write: (text) => terminal.write(text),
    columns: () => terminal.cols,
    complete: (before) => complete(before, lab.commands, shell.machine?.user),
    submit: (line) => void execute(line),
  },
  progress.history,
);

function prompt(): void {
  // The administrator can break more: the prompt says so.
  const who = shell.account === 'admin' ? '\x1b[31madmin\x1b[0m ' : '';
  const there = shell.machine;
  const venv = shell.venv && `(${shell.venv}) `;
  if (there?.user === 'root') editor.start(`\x1b[31mroot@${there.name}\x1b[0m:\x1b[33m${shell.place}\x1b[0m# `);
  else if (there) editor.start(`\x1b[32m${there.user}@${there.name}\x1b[0m:\x1b[33m${shell.place}\x1b[0m$ `);
  else editor.start(`${venv}${who}\x1b[33m${shell.place}\x1b[0m $ `);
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
    // An objective may be about a file.
    showState(engine.state);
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
  status.textContent = bar.value < 0.99 ? `Loading ${lab.program}… ${Math.round(bar.value * 100)} %` : `Starting ${lab.program}…`;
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
    status.textContent = `It did not start. ${String(error)}`;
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
  // The terminal measures its letters once: the font has to be there first.
  await document.fonts.load('14px "IBM Plex Mono"').catch(() => []);
  terminal.open(find('#terminal'));
  fit.fit();
  const resize = () => {
    const { cols } = terminal;
    fit.fit();
    if (terminal.cols !== cols) editor.redraw(rowInLine());
  };
  // What is already on its way to the screen goes first.
  new ResizeObserver(() => terminal.write('', resize)).observe(find('#terminal'));
  const names = [...(lab.cloud.control_hosts ?? []), ...lab.cloud.hosts].map((h) => h.name);
  const title =
    lab.cloud.deploy_host?.servers === 'empty'
      ? `The deploy host. ${names.length} simulated servers answer to ssh: ${names.join(', ')}.`
      : `openstack client, connected to a simulated cloud (release ${lab.cloud.release}).`;
  terminal.write(`${title}\nTab completes a command, the up arrow brings back the last one.\n\n`);
  prompt();
  terminal.focus();
  document.documentElement.dataset.ready = 'yes';
  // The cloud works while nobody types: a VM in BUILD becomes ACTIVE by itself.
  setInterval(() => {
    const { servers, hosts } = engine.state;
    const moving = servers.some((s) => s.task) || hosts.some((h) => h.agent.returning);
    if (!running && !engine.busy && moving) void engine.advance(0).then(save);
  }, 1000);
}

startButton.onclick = () => void begin();
// The page shows this button before its script is here: a click would be lost until now.
startButton.disabled = false;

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
const ask = (asking: boolean) => {
  again.hidden = asking;
  sure.hidden = !asking;
};
again.onclick = () => ask(true);
find('#sure-no').onclick = () => ask(false);

async function startOver(cause: string | undefined): Promise<void> {
  ask(false);
  if (running) return;
  clearProgress(lab.id);
  progress = newProgress(cause);
  editor.history.length = 0;
  progress.history = editor.history;
  find('#toast').hidden = true;
  const solution = document.querySelector<HTMLDetailsElement>('#solution');
  if (solution) solution.open = false;
  if (document.documentElement.dataset.ready) {
    await engine.replace(progress.state);
    shell = newShell();
    terminal.reset();
    prompt();
  } else {
    engine.state = progress.state;
    shell = newShell();
  }
  open = openNow(progress.state);
  save();
  showState(progress.state);
  drawObjectives();
  find('.text').scrollTop = 0;
}

find('#sure-yes').onclick = () => void startOver(progress.cause);
for (const button of document.querySelectorAll<HTMLElement>('#sure-other, #another')) {
  button.onclick = () => void startOver(pickCause(progress.cause));
}

if (progress.history.length) startButton.textContent = 'Continue';
save();
drawObjectives();
showState(progress.state);
showTab('lab');
if ('serviceWorker' in navigator) navigator.serviceWorker.register(absolute(lab.urls.service)).catch(() => {});
