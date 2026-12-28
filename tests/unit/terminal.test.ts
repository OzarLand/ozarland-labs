import { expect, it } from 'vitest';
import { Files } from '../../src/shell/files.ts';
import { Bash } from 'just-bash';
import { complete } from '../../src/shell/complete.ts';
import { ls } from '../../src/shell/ls.ts';
import { LineEditor, keystrokes } from '../../src/shell/line-editor.ts';

function editor(columns = 80) {
  const sent: string[] = [];
  let screen = '';
  const line = new LineEditor({
    write: (text) => (screen += text),
    columns: () => columns,
    complete: (before) => complete(before, { openstack: ['server list', 'server show', 'subnet list'] }),
    submit: (text) => sent.push(text),
  });
  line.start('$ ');
  const type = (...keys: string[]) => keys.forEach((k) => line.feed(k));
  return { line, sent, type, screen: () => screen };
}

it('edits a line in the middle, by word and to its ends', () => {
  const { type, sent, line } = editor();
  type('hello world', '\x1b[D', '\x1b[D', 'X', '\x01', '>', '\x05', '!', '\r');
  line.start('$ ');
  type('one two', '\x17', 'three', '\x7f', '\r');
  expect(sent).toEqual(['>hello worXld!', 'one thre']);
});

it('recalls the history and keeps the line being typed', () => {
  const { type, sent, line } = editor();
  type('first', '\r');
  line.start('$ ');
  type('second', '\r');
  line.start('$ ');
  type('draft', '\x1b[A', '\x1b[A', '\x1b[B', '\x1b[B', '\r');
  expect(sent.at(-1)).toBe('draft');
  line.start('$ ');
  type('\x1b[A', '\x1b[A', '\x1b[A', '\r');
  expect(sent.at(-1)).toBe('first');
});

it('joins lines that end with a backslash, typed or pasted', () => {
  const { type, sent } = editor();
  type('openstack server \\', '\r', 'list', '\r');
  expect(sent).toEqual(['openstack server list']);
});

it('reads a text of several lines up to its end mark', () => {
  const { type, sent, line } = editor();
  type('cat > a.conf <<EOF', '\r', '[DEFAULT]', '\r', '\r', 'debug = True', '\r', 'EOF', '\r');
  expect(sent).toEqual(['cat > a.conf <<EOF\n[DEFAULT]\n\ndebug = True\nEOF']);
  expect(line.history).toEqual([]);
});

it('writes nothing in a folder that does not exist', async () => {
  const bash = new Bash({ cwd: '/home', fs: new Files({ '/home/a': 'x' }) });
  const said = async (line: string) => (await bash.exec(line)).stderr;
  expect(await said('echo x > /no/f')).toBe('bash: /no/f: No such file or directory\n');
  for (const line of ['echo x >> no/f', 'cp a no/f', 'mv a no/f', 'echo x | tee no/f']) expect(await said(line)).toContain('o such file or directory');
  expect(await said('mkdir no; cp a no; echo x > no/f; cat no/a no/f > b')).toBe('');
});

it('drops the line on Ctrl-C', () => {
  const { type, sent } = editor();
  type('oops', '\x03', 'ok', '\r');
  expect(sent).toEqual(['ok']);
});

it('completes with Tab', () => {
  const { type, sent, screen } = editor();
  type('opens', '\t', 'ser', '\t', 'l', '\t', '\r');
  expect(sent).toEqual(['openstack server list ']);
  const other = editor();
  other.type('openstack server ', '\t');
  expect(other.screen()).toContain('list  show');
  expect(screen()).not.toContain('list  show');
});

it('completes the client only', () => {
  expect(complete('ls ', { openstack: ['server list'] }).candidates).toEqual([]);
  expect(complete('echo x | openstack s', { openstack: ['server list', 'subnet list'] }).candidates).toEqual(['server', 'subnet']);
});

it('cuts a pasted text into lines, and leaves the keys alone', () => {
  expect(keystrokes('one\r\ntwo\rthree')).toEqual(['one', '\r', 'two', '\r', 'three']);
  expect(keystrokes('\x1b[A')).toEqual(['\x1b[A']);
  expect(keystrokes('\r')).toEqual(['\r']);
});

it('shows who can read a file with "ls -l"', async () => {
  const fs = new Files({ '/etc/kolla/clouds.yaml': 'a', '/etc/kolla/globals.yml': 'b', '/home/me/.keep': '' });
  const bash = new Bash({ fs, cwd: '/home/me', customCommands: [ls()] });
  const rights = async (command: string) => (await bash.exec(command)).stdout.split('\n').filter((l) => l.startsWith('-')).map((l) => `${l.slice(0, 10)} ${l.split(' ').at(-1)}`);
  expect(await rights('ls -l /etc/kolla')).toEqual(['-rw------- clouds.yaml', '-rw-r--r-- globals.yml']);
  expect(await rights('echo x > run.sh; chmod 700 run.sh; ls -l run.sh /etc/kolla')).toEqual(['-rwx------ run.sh', '-rw------- clouds.yaml', '-rw-r--r-- globals.yml']);
  expect((await bash.exec('ls nothing')).exitCode).toBe(2);
});
