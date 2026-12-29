/**
 * The system of a server, as Ansible sees it before Kolla-Ansible deploys anything: its packages, its files, its clock.
 * Only what the roles of `openstack.kolla` (branch stable/2026.1) and the prechecks of Kolla-Ansible 22.2.0 ask for.
 */
import { cardsOf, textOf, writeFile } from './deployed.ts';
import { hostAddress } from './hosts.ts';
import { internalAddress } from './services.ts';
import { groupOf } from './lvm.ts';
import { interfacesOf, nodeOf } from './node.ts';
import type { Answer, Call } from './kolla.ts';
import { absent, failed, once, printed, systemOf } from './kolla.ts';

/** What the simulation installs. The check of Kolla-Ansible asks for 18.09 or later. */
export const DOCKER_VERSION = 'Docker version 29.1.3, build f52814d';

const hostOf = ({ deployment, host }: Call) => deployment.hosts[host.name]!;
/** Ansible takes the end of the last line away. */
const said = (stdout: string): Answer => ({ ...printed(stdout.replace(/\n+$/, '')), changed: false, msg: '' });
/** A command that ends with a code of its own. */
const ended = (rc: number, stdout = '', stderr = ''): Answer => ({ ...said(stdout), rc, stderr, ...(rc ? { failed: true, msg: 'non-zero return code' } : {}) });
/** What Ansible says when the program does not exist. */
const missing = (program: string): Answer => ({ failed: true, changed: false, rc: 2, stdout: '', stderr: '', msg: `Error executing command: [Errno 2] No such file or directory: b'${program}'` });

/** Changes the text of a file, and says whether it did. */
function rewrite(call: Call, path: string, change: (lines: string[]) => string[]): Answer {
  const before = textOf(call.deployment, hostOf(call).files[path]) ?? '';
  const lines = before.replace(/\n$/, '').split('\n');
  const after = `${change(before ? lines : []).join('\n')}\n`;
  if (after !== before && !call.dry) writeFile(call.deployment, call.host.name, path, after);
  return { changed: after !== before };
}

/** The last line that matches gives its place to the new one; without one, the new line goes to the end. */
function lineInFile(call: Call): Answer {
  const { regexp, line, state = 'present' } = call.args;
  const path = call.args.path ?? call.args.dest;
  // The expressions of Python used here mean the same in JavaScript.
  const wanted = new RegExp(regexp);
  if (state === 'absent') return rewrite(call, path, (lines) => lines.filter((l) => !wanted.test(l)));
  return rewrite(call, path, (lines) => {
    const at = lines.findLastIndex((l) => wanted.test(l));
    return at < 0 ? (lines.includes(line) ? lines : [...lines, line]) : lines.with(at, line);
  });
}

function blockInFile(call: Call): Answer {
  const { block, marker } = call.args;
  const path = call.args.path ?? call.args.dest;
  const [first, last] = ['BEGIN', 'END'].map((word) => marker.replace('{mark}', word));
  const text = [first, ...block.replace(/\n$/, '').split('\n'), last];
  return rewrite(call, path, (lines) => {
    const [from, to] = [lines.indexOf(first), lines.indexOf(last)];
    return from < 0 ? [...lines, ...text] : [...lines.slice(0, from), ...text, ...lines.slice(to + 1)];
  });
}

/** Packages of the system. Nothing is downloaded: the names are kept, and Docker starts to exist. */
function apt(call: Call): Answer {
  const place = hostOf(call);
  const names = [call.args.name ?? []].flat() as string[];
  const gone = call.args.state === 'absent';
  const moved = names.filter((n) => place.packages.includes(n) === gone);
  if (moved.length && !call.dry) {
    place.packages = gone ? place.packages.filter((p) => !moved.includes(p)) : [...place.packages, ...moved].sort();
    place.docker = place.packages.includes('docker-ce');
  }
  return { changed: moved.length > 0 };
}

/** While this file is there, the unit cannot start: the role puts it during the installation. */
const MASK = '/etc/systemd/system/docker.service';

/** The unit of Docker, or the one of containerd, which came with it. */
export function unit(call: Call): Answer {
  const { name, state, masked } = call.args;
  const place = hostOf(call);
  if (!['docker', 'containerd'].includes(name)) return absent(`The unit ${name}`);
  if (!place.docker) return failed(`Could not find the requested service ${name}: host`);
  const freed = name === 'docker' && masked === false && MASK in place.files;
  if (freed && !call.dry) delete place.files[MASK];
  // The package of Docker enables the unit by itself.
  return { changed: freed || /^re/.test(state ?? ''), name, enabled: true, state: 'started' };
}

/** The bases `passwd` and `group` of a system that has just been installed. */
export function getent({ args: { database, key } }: { args: Call['args'] }): Answer {
  if (key !== 'root' || !['passwd', 'group'].includes(database)) return failed(`One or more supplied key could not be found in the database.`);
  return { changed: false, ansible_facts: { [`getent_${database}`]: { root: database === 'passwd' ? ['x', '0', '0', 'root', '/root', '/bin/bash'] : ['x', '0', ''] } } };
}

export const SYSTEM: Record<string, (call: Call) => Answer> = {
  apt,
  lineinfile: lineInFile,
  blockinfile: blockInFile,
  getent,
  get_url(call) {
    const { url, dest } = call.args;
    return rewrite(call, dest, () => [`In this simulation, nothing was downloaded from ${url}`]);
  },
  package_facts: (call) => ({ changed: false, ansible_facts: { packages: Object.fromEntries(hostOf(call).packages.map((name) => [name, [{ name, source: 'apt' }]])) } }),
  // Ubuntu has a firewall, which is stopped. The run also changes its default answer.
  ufw: (call) => once(call, ['ufw', systemOf(call.host)]),
  service: unit,
};

/** `timedatectl status`, on a server whose clock is in UTC. */
export function clockStatus(now: number, right: boolean): string {
  const d = new Date(now);
  const day = d.toUTCString().slice(0, 3);
  const text = `${day} ${d.toISOString().slice(0, 10)} ${d.toISOString().slice(11, 19)}`;
  return `               Local time: ${text} UTC
           Universal time: ${text} UTC
                 RTC time: ${text}
                Time zone: Etc/UTC (UTC, +0000)
System clock synchronized: ${right ? 'yes' : 'no'}
              NTP service: ${right ? 'active' : 'inactive'}
          RTC in local TZ: no
`;
}

/** The addresses in one line each, as `ip -o addr show dev`. */
function addresses({ cloud, deployment, host }: Call, name: string): Answer {
  const node = nodeOf(cloud.state, host.name);
  if (node) {
    const known = interfacesOf(node, host.name).find((i) => i.name === name);
    return known ? ended(0, known.addresses.map((a) => `2: ${name}    inet ${a} scope global ${name}\\       valid_lft forever preferred_lft forever\n`).join('')) : ended(1, '', `Device "${name}" does not exist.`);
  }
  const at = cardsOf(deployment, host.name).indexOf(name);
  if (at < 0) return ended(1, '', `Device "${name}" does not exist.`);
  if (at) return ended(0);
  const line = (address: string, more: string) => `2: ${name}    inet ${address} ${more}scope global ${name}\\       valid_lft forever preferred_lft forever\n`;
  const shared = cloud.state.cluster?.address === host.name ? line(`${internalAddress({ deployment })}/32`, '') : '';
  return ended(0, line(`${hostAddress(cloud.state, host)}/24`, 'brd 192.0.2.255 ') + shared);
}

/** Commands that only look at the system. Nothing when it is not one of them. */
export function askSystem(call: Call, text: string): Answer | undefined {
  const answer = lookAt(call, text);
  // The command, as Ansible shows it when it fails.
  return answer && { cmd: text.split(' '), ...answer };
}

function lookAt(call: Call, text: string): Answer | undefined {
  const { cloud, deployment } = call;
  const place = hostOf(call);
  if (!place.bare) return undefined;
  const right = place.clock === 'running';
  const [program = ''] = text.split(' ');
  if (program === 'docker') {
    if (!place.docker) return missing('docker');
    if (text === 'docker --version') return said(`${DOCKER_VERSION}\n`);
    if (text.startsWith('docker ps ')) return said('');
    if (text === 'docker system info -f json') return said(JSON.stringify({ Driver: 'overlayfs', DriverStatus: [['driver-type', 'io.containerd.snapshotter.v1']] }));
  }
  if (text === 'true') return said('');
  if (text === 'pgrep nscd') return ended(1);
  if (/sysconfig\.get_path\("stdlib"/.test(text)) return said('/usr/lib/python3.12\n');
  const asked = /-c "import (docker|dbus)/.exec(text)?.[1];
  if (asked) {
    if (place.packages.includes(`python3-${asked}`)) return said(asked === 'docker' ? '7.1.0\n' : '');
    return ended(1, '', `Traceback (most recent call last):\n  File "<string>", line 1, in <module>\nModuleNotFoundError: No module named '${asked}'`);
  }
  if (text.startsWith('systemctl is-active chrony')) return ended(right ? 0 : 3, `inactive\ninactive\ninactive\ninactive\n${right ? 'active' : 'inactive'}\n`);
  if (text === 'timedatectl status') return said(clockStatus(cloud.now(), right));
  const group = /^vgs (\S+)$/.exec(text)?.[1];
  if (group) return groupOf(deployment, call.host.name, group) ? said(`${group}\n`) : ended(5, '', `  Volume group "${group}" not found\n  Cannot process volume group ${group}`);
  const address = /^ping -c 3 (\S+)$/.exec(text)?.[1];
  if (address) {
    const answers = deployment.strangers.includes(address) || cloud.state.hosts.some((h) => hostAddress(cloud.state, h) === address);
    const got = answers ? 3 : 0;
    const summary = `PING ${address} (${address}) 56(84) bytes of data.\n\n--- ${address} ping statistics ---\n3 packets transmitted, ${got} received, ${answers ? 0 : 100}% packet loss\n`;
    return ended(answers ? 0 : 1, summary);
  }
  const name = /^getent ahostsv4 (\S+)$/.exec(text)?.[1];
  if (name) {
    const lines = (textOf(deployment, place.files['/etc/hosts']) ?? '').split('\n').map((l) => l.split(/\s+/));
    const found = lines.filter(([, ...names]) => names.includes(name)).map(([ip = '']) => ip);
    if (!found.length) return ended(2);
    return said(found.map((ip) => `${ip.padEnd(15)} STREAM ${name}\n${ip.padEnd(15)} DGRAM  \n${ip.padEnd(15)} RAW    `).join('\n'));
  }
  const device = /^ip (?:-4 )?-o addr show dev (\S+)$/.exec(text)?.[1];
  if (device) return addresses(call, device);
  return undefined;
}
