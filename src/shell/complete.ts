/** What Tab proposes: a program, then the next word of its commands. */

const LOCAL = ['cat', 'cd', 'clear', 'cp', 'echo', 'grep', 'help', 'history', 'ls', 'mkdir', 'nano', 'nc', 'ping', 'sleep', 'source', 'ssh'];
/** In a VM. */
const GUEST = ['cat', 'clear', 'curl', 'exit', 'getent', 'grep', 'history', 'ip', 'ls', 'nc', 'ping', 'resolvectl', 'ssh'];
/** On a compute host. */
const REMOTE = ['cat', 'clear', 'docker', 'exit', 'free', 'grep', 'history', 'ip', 'journalctl', 'ls', 'lsblk', 'reboot', 'systemctl', 'tail', 'uptime'];

/** `commands`: those of each program of the learner's computer that has some. */
export function complete(before: string, commands: Record<string, string[]>, user = ''): { word: string; candidates: string[] } {
  const known = user === 'root' ? REMOTE : user ? GUEST : [...LOCAL, ...Object.keys(commands)].sort();
  const last = before.split(/[|;&]|\$\(/).at(-1)!.trimStart();
  const words = last.split(/\s+/);
  const word = words.at(-1) ?? '';
  if (words.length <= 1) return { word, candidates: word ? known.filter((c) => c.startsWith(word)) : [] };
  const own = !user && commands[words[0]!];
  if (!own) return { word, candidates: [] };
  const typed = words.slice(1).join(' ');
  const done = words.length - 2;
  const next = own.filter((c) => c.startsWith(typed)).map((c) => c.split(' ')[done]!);
  return { word, candidates: [...new Set(next)].sort() };
}
