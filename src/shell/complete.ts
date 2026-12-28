/** What Tab proposes after `openstack`: the next word of its commands. */

const LOCAL = ['cat', 'clear', 'echo', 'grep', 'help', 'history', 'ls', 'nc', 'openstack', 'ping', 'sleep', 'source', 'ssh'];
/** In a VM. */
const GUEST = ['cat', 'clear', 'curl', 'exit', 'getent', 'grep', 'history', 'ip', 'ls', 'nc', 'ping', 'resolvectl', 'ssh'];
/** On a compute host. */
const REMOTE = ['cat', 'clear', 'docker', 'exit', 'grep', 'history', 'journalctl', 'ls', 'reboot', 'systemctl', 'tail', 'uptime'];

export function complete(before: string, commands: string[], user = ''): { word: string; candidates: string[] } {
  const known = user === 'root' ? REMOTE : user ? GUEST : LOCAL;
  const last = before.split(/[|;&]|\$\(/).at(-1)!.trimStart();
  const words = last.split(/\s+/);
  const word = words.at(-1) ?? '';
  if (words.length <= 1) return { word, candidates: word ? known.filter((c) => c.startsWith(word)) : [] };
  if (words[0] !== 'openstack') return { word, candidates: [] };
  const typed = words.slice(1).join(' ');
  const done = words.length - 2;
  const next = commands.filter((c) => c.startsWith(typed)).map((c) => c.split(' ')[done]!);
  return { word, candidates: [...new Set(next)].sort() };
}
