/** Editing one command line: cursor, history, Tab. Text in, text for the terminal out; it knows nothing of the page. */

export interface EditorHooks {
  /** Sends characters and control sequences to the terminal. */
  write(text: string): void;
  columns(): number;
  /** What Tab can put after this text: the end of the word being typed, for each candidate. */
  complete(before: string): { word: string; candidates: string[] };
  submit(line: string): void;
}

const CSI = '\x1b[';

/** Cuts what the terminal sends into keys: a pasted text of several lines becomes several lines, each entered. */
export function keystrokes(data: string): string[] {
  const text = data.replaceAll(`${CSI}200~`, '').replaceAll(`${CSI}201~`, '');
  if (text.length < 2 || text.startsWith('\x1b')) return text ? [text] : [];
  return text.split(/(\r\n|\r|\n)/).filter(Boolean).map((part) => (/^[\r\n]/.test(part) ? '\r' : part));
}

export class LineEditor {
  readonly history: string[];
  private readonly hooks: EditorHooks;
  private prompt = '$ ';
  /** Earlier lines of a command that is not over: they end with a backslash, or give a text after `<<EOF`. */
  private pending = '';
  private text = '';
  private cursor = 0;
  private recalled: number;
  private draft = '';
  /** Row of the cursor inside the edited line, which may be wider than the screen. */
  private row = 0;
  private active = false;

  constructor(hooks: EditorHooks, history: string[] = []) {
    this.hooks = hooks;
    this.history = history;
    this.recalled = history.length;
  }

  /** Shows a prompt and starts to read a line. */
  start(prompt: string): void {
    this.prompt = prompt;
    this.pending = '';
    this.reset();
    this.active = true;
    this.draw();
  }

  /** Draws the line again after the screen changed size. `row` is where the cursor now is inside the line. */
  redraw(row: number): void {
    if (!this.active) return;
    this.row = row;
    this.draw();
  }

  private get shownPrompt(): string {
    return this.pending ? '> ' : this.prompt;
  }

  private reset(): void {
    this.text = '';
    this.cursor = 0;
    this.row = 0;
    this.recalled = this.history.length;
    this.draft = '';
  }

  private draw(): void {
    const columns = Math.max(2, this.hooks.columns());
    const width = this.shownPrompt.replace(/\x1b\[[\d;]*m/g, '').length;
    const end = width + this.text.length;
    const at = width + this.cursor;
    const up = this.row > 0 ? `${CSI}${this.row}A` : '';
    // A line that ends exactly at the right edge leaves the cursor hanging: push it to the next row.
    const wrap = end > 0 && end % columns === 0 ? '\r\n' : '';
    const back = Math.floor(end / columns) - Math.floor(at / columns);
    const left = at % columns;
    this.hooks.write(
      `${up}\r${CSI}J${this.shownPrompt}${this.text}${wrap}` +
        `${back > 0 ? `${CSI}${back}A` : ''}\r${left > 0 ? `${CSI}${left}C` : ''}`,
    );
    this.row = Math.floor(at / columns);
  }

  private set(text: string, cursor = text.length): void {
    this.text = text;
    this.cursor = cursor;
    this.draw();
  }

  /** Puts text at the cursor, as if it had been typed. */
  insert(text: string): void {
    if (!this.active) return;
    this.set(this.text.slice(0, this.cursor) + text + this.text.slice(this.cursor), this.cursor + text.length);
  }

  /** Replaces the line being typed. */
  replace(text: string): void {
    if (this.active) this.set(text);
  }

  private finish(): void {
    this.set(this.text);
    this.hooks.write('\r\n');
  }

  private enter(): void {
    this.finish();
    if (this.text.endsWith('\\')) {
      this.pending += this.text.slice(0, -1);
      this.reset();
      this.draw();
      return;
    }
    const line = this.pending + this.text;
    const end = /<<-?\s*(['"]?)(\w+)\1/.exec(line.split('\n')[0]!)?.[2];
    if (end && !(line.includes('\n') && this.text === end)) {
      this.pending = `${line}\n`;
      this.reset();
      this.draw();
      return;
    }
    // The editor shows one line: a text of several lines does not come back with the arrows.
    if (line.trim() && !line.includes('\n') && this.history.at(-1) !== line) this.history.push(line);
    if (this.history.length > 200) this.history.shift();
    this.pending = '';
    this.reset();
    this.active = false;
    this.hooks.submit(line);
  }

  private recall(step: -1 | 1): void {
    const next = this.recalled + step;
    if (next < 0 || next > this.history.length) return;
    if (this.recalled === this.history.length) this.draft = this.text;
    this.recalled = next;
    this.set(next === this.history.length ? this.draft : this.history[next]!);
  }

  private tab(): void {
    const { word, candidates } = this.hooks.complete(this.pending + this.text.slice(0, this.cursor));
    if (candidates.length === 0) return;
    let common = candidates[0]!;
    for (const c of candidates) while (!c.startsWith(common)) common = common.slice(0, -1);
    if (candidates.length === 1) return this.insert(`${common.slice(word.length)} `);
    if (common.length > word.length) return this.insert(common.slice(word.length));
    const cursor = this.cursor;
    this.finish();
    const wide = Math.max(...candidates.map((c) => c.length)) + 2;
    const perRow = Math.max(1, Math.floor(this.hooks.columns() / wide));
    for (let i = 0; i < candidates.length; i += perRow) {
      this.hooks.write(`${candidates.slice(i, i + perRow).map((c) => c.padEnd(wide)).join('').trimEnd()}\r\n`);
    }
    this.row = 0;
    this.set(this.text, cursor);
  }

  private wordLeft(): number {
    return this.text.slice(0, this.cursor).replace(/\S*\s*$/, '').length;
  }

  /** Handles one key, one control sequence, or a piece of text on one line. */
  feed(data: string): void {
    if (!this.active) return;
    switch (data) {
      case '\r':
        return this.enter();
      case '\x7f':
      case '\b':
        if (this.cursor > 0) this.set(this.text.slice(0, this.cursor - 1) + this.text.slice(this.cursor), this.cursor - 1);
        return;
      case '\t':
        return this.tab();
      case `${CSI}A`:
      case '\x1bOA':
      case '\x10':
        return this.recall(-1);
      case `${CSI}B`:
      case '\x1bOB':
      case '\x0e':
        return this.recall(1);
      case `${CSI}C`:
      case '\x1bOC':
      case '\x06':
        return this.set(this.text, Math.min(this.text.length, this.cursor + 1));
      case `${CSI}D`:
      case '\x1bOD':
      case '\x02':
        return this.set(this.text, Math.max(0, this.cursor - 1));
      case `${CSI}H`:
      case '\x1bOH':
      case '\x01':
        return this.set(this.text, 0);
      case `${CSI}F`:
      case '\x1bOF':
      case '\x05':
        return this.set(this.text);
      case `${CSI}3~`:
        return this.set(this.text.slice(0, this.cursor) + this.text.slice(this.cursor + 1), this.cursor);
      case '\x15':
        return this.set(this.text.slice(this.cursor), 0);
      case '\x0b':
        return this.set(this.text.slice(0, this.cursor));
      case '\x17': {
        const to = this.wordLeft();
        return this.set(this.text.slice(0, to) + this.text.slice(this.cursor), to);
      }
      case '\x0c':
        this.hooks.write(`${CSI}2J${CSI}H`);
        this.row = 0;
        return this.draw();
      case '\x03':
        this.finish();
        this.pending = '';
        this.reset();
        return this.draw();
    }
    if (data.startsWith('\x1b')) return;
    this.insert(data.replace(/[\x00-\x1f\x7f]/g, ' '));
  }
}
