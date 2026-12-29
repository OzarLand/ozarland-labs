/** The shell of the learner: a simulated bash where `openstack` is the real client. */
import { Bash, defineCommand } from 'just-bash';
import type { CommandContext } from 'just-bash';
import type { RunRequest, RunResult } from '../client/runtime.ts';
import { networkHost } from '../engine/dhcp.ts';
import { hostAddress, isUp } from '../engine/hosts.ts';
import type { HostAction } from '../engine/hosts.ts';
import { longAnswers, passage, road } from '../engine/mtu.ts';
import { lookUp, reach, reachFrom } from '../engine/path.ts';
import type { CloudState } from '../engine/types.ts';
import { HostShell } from './host-shell.ts';
import { ipmitool } from './host-tools.ts';
import { calendar, remoteHands } from './hardware-tools.ts';
import { isReachable, nodeOf } from '../engine/node.ts';
import { nodeHands } from './node-tools.ts';
import type { Machine } from './host-tools.ts';
import { NO_NAME, fail, nc, out, ping, ssh } from './network-tools.ts';
import type { Destination, NetworkHost } from './network-tools.ts';
import { filesUnder, quoted, replaceFiles } from './remote-shell.ts';
import type { RemoteShell } from './remote-shell.ts';
import { cloudHolds } from '../engine/services.ts';
import { frontendAt } from '../engine/frontends.ts';
import { curl, qemuImg, scp, sshKeygen } from './deploy-host.ts';
import { ETC, HOME, SOURCES } from '../engine/deployed.ts';
import { Files } from './files.ts';
import { ls } from './ls.ts';
import { openssl } from './openssl.ts';
import { ArrayShell, CephShell, answersThere, cephMachine, storageMachines } from './storage-shell.ts';
import type { Storage } from './storage-shell.ts';
import { NotSimulated, VmShell, isOpen } from './vm-shell.ts';

export { HOME };
/** The virtual environment of the path about Kolla-Ansible. */
export const VENV = `${HOME}/kolla-venv`;
/** The programs that come with Kolla-Ansible. */
const KOLLA_PROGRAMS = ['kolla-ansible', 'kolla-genpwd', 'ansible', 'ansible-inventory', 'ansible-vault'];
const EDITORS = ['nano', 'vi', 'vim'];
/** What the learner's files may weigh when they travel to the client and to the saved progress. */
const FILES_LIMIT = 256 * 1024;

/** What the real one says when the keys of a server are not those that it remembers. */
const strangeKey = (name: string) => `@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@
@    WARNING: REMOTE HOST IDENTIFICATION HAS CHANGED!     @
@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@
IT IS POSSIBLE THAT SOMEONE IS DOING SOMETHING NASTY!
It is also possible that a host key has just been changed.
Offending ED25519 key in ${HOME}/.ssh/known_hosts
  remove with:
  ssh-keygen -f '${HOME}/.ssh/known_hosts' -R '${name}'
Host key for ${name} has changed and you have requested strict checking.
Host key verification failed.`;

export interface ShellHost {
  runClient(request: RunRequest): Promise<RunResult>;
  /** Moves the simulated clock forward. */
  advance(seconds: number): Promise<void>;
  /** Acts on a compute host, or on its power. */
  operate(host: string, action: HostAction, container?: string): Promise<void>;
  /** Someone edited the files of a host under `/etc/kolla`. */
  edit(host: string, files: Record<string, string>): Promise<void>;
  /** The cloud after the last command. */
  state(): CloudState;
  /** Shows a text to change, at one of its lines. Nothing comes back when the learner leaves it as it is. */
  editText?(path: string, text: string, line: number): Promise<string | undefined>;
}

const CUT_OFF = '(The server no longer answers. After a while, ssh gives up.)\nclient_loop: send disconnect: Broken pipe\n';

export interface ShellResult {
  stdout: string;
  stderr: string;
  code: number;
}

export class Shell {
  private readonly bash: Bash;
  private env: Record<string, string>;
  /** Applies what happened in the cloud since the last command. */
  private readonly settle: () => Promise<void>;
  private cwd = HOME;
  /** The machines where the learner is logged in, one from the other. The last one runs the commands. */
  private sessions: RemoteShell[] = [];
  private readonly machines = new Map<string, RemoteShell>();
  private screen = { terminal: true, columns: 80, live: false };
  /** Where the learner has files. */
  private readonly folders: string[];

  constructor(host: ShellHost, env: Record<string, string>, files: Record<string, string> = {}) {
    const { deployment } = host.state();
    const tools = deployment?.tools ?? 'none';
    /** Kolla-Ansible is there from the start, for every user. */
    const deploys = tools === 'system';
    this.env = { ...env, HOME, USER: 'learner', ...(tools === 'active' ? { VIRTUAL_ENV: VENV, PATH: `${VENV}/bin:/usr/bin:/bin` } : {}) };
    this.folders = tools === 'none' ? [HOME] : [HOME, ETC];
    this.settle = () => host.advance(0);
    const now = () => Date.now() + host.state().clock_shift;
    const sleep = (seconds: number) => host.advance(seconds);
    /** Only the administrator has a way to the compute hosts. */
    const find = (name: string) => {
      const state = host.state();
      return state.users.some((u) => u.admin) ? state.hosts.find((h) => h.name === name && !h.away) : undefined;
    };
    const machine = (name: string): Machine | undefined => {
      const found = find(name);
      return found && { host: found, state: host.state(), now: now(), act: (action, container) => host.operate(name, action, container), wait: sleep, edit: (files) => host.edit(name, files) };
    };
    const storage: Storage = { state: () => host.state(), now, wait: sleep, act: (order) => host.operate('', 'storage', JSON.stringify(order)) };
    /** The servers of Ceph and the array, by name or by address. */
    const store = (given: string) => (host.state().users.some((u) => u.admin) ? storageMachines(host.state()).find((m) => m.name === given || m.address === given) : undefined);
    const login = async (key: string, open: () => RemoteShell, command: string, welcome: string) => {
      const shell = this.machines.get(key) ?? open();
      this.machines.set(key, shell);
      if (command) return shell.run(command, this.screen.columns);
      this.sessions.push(shell);
      return { stdout: `${welcome}\n`, stderr: '', exitCode: 0 };
    };
    /** The VM behind an address, when the learner may log in. */
    const vm = (address: string): Destination | undefined => {
      const state = host.state();
      const floating = state.floating_ips.find((f) => f.address === address);
      const port = state.ports.find((p) => (floating ? p.id === floating.port_id : p.fixed_ips.some((f) => f.ip_address === address)));
      const id = port?.device_id;
      const guest = () => ({ state: host.state(), server: host.state().servers.find((s) => s.id === id) });
      const { server } = guest();
      if (!server) return undefined;
      if (!isOpen(guest())) {
        // Where the lab gives a key, and shows the host of the metadata service, a VM looks at the key.
        if (!networkHost(state) || !state.keypairs.some((k) => k.user_id === state.users[0]!.id)) return undefined;
        const image = state.images.find((i) => i.id === server.image_id);
        const os = image?.system ?? image?.os_distro;
        const text = `${server.name} accepts your key.\nThe lab stops here: there is no system inside this VM.\n`;
        if (server.key_installed) return { login: async () => ({ stdout: text, stderr: '', exitCode: 0 }) };
        return { refused: os === 'cirros' ? 'publickey,password' : 'publickey', login: async () => ({ stdout: '', stderr: '', exitCode: 255 }) };
      }
      const network: NetworkHost = {
        async reach(to, protocol, port) {
          await host.advance(0);
          const outcome = reachFrom(host.state(), guest().server!, to, protocol, port, now());
          if (outcome !== 'unknown') return outcome;
          throw new NotSimulated(`nobody has the address ${to} in this simulation. Outside, there are only mirror.example.com and the DNS server 192.0.2.53.`);
        },
        passage: (to, size) => passage(host.state(), guest().server, to, size),
        whole: (to) => longAnswers(host.state(), guest().server, to),
        advance: sleep,
        resolve(name) {
          const found = lookUp(host.state(), guest().server!, name, now());
          if ('address' in found) return found;
          if (found.failure === 'unknown') throw new NotSimulated('this VM asks its names to a DNS server that is not simulated.');
          return { failure: found.failure === 'no-name' ? NO_NAME : 'Temporary failure in name resolution' };
        },
        at: vm,
      };
      const open = () => new VmShell(server.name, guest, network, sleep);
      return { network, login: (command) => login(server.id, open, command, `You are in the VM ${server.name}. "exit" brings you back.`) };
    };
    const isHost = (address: string) => host.state().hosts.some((h) => find(h.name) && hostAddress(host.state(), h) === address);
    const outside: NetworkHost = {
      async reach(address, protocol, port) {
        // A VM may have finished its start since the last command.
        await host.advance(0);
        const state = host.state();
        // A machine that nobody knows: it answers to ping, and lets nobody in.
        if (state.deployment?.strangers.includes(address)) return protocol === 'icmp' ? 'answer' : 'refused';
        if (cloudHolds(state, address)) return protocol === 'icmp' || frontendAt(state, address, port ?? 0) ? 'answer' : 'refused';
        const kept = store(address);
        if (kept) return !answersThere(state, kept.name, now()) ? 'lost' : protocol === 'icmp' || port === 22 ? 'answer' : 'refused';
        const compute = state.hosts.find((h) => find(h.name) && hostAddress(state, h) === address);
        if (!compute) return reach(state, address, protocol, port);
        if (!isUp(compute, now()) || !isReachable(state, compute)) return 'lost';
        return protocol === 'icmp' || port === 22 ? 'answer' : 'refused';
      },
      passage: (to, size) => passage(host.state(), undefined, to, size),
      whole: (to) => longAnswers(host.state(), undefined, to),
      advance: (seconds) => host.advance(seconds),
      resolve(name) {
        const found = find(name);
        const kept = store(name);
        if (kept) return { address: kept.address };
        return found ? { address: hostAddress(host.state(), found) } : { failure: NO_NAME };
      },
      at(address) {
        const state = host.state();
        const kept = store(address);
        if (kept) {
          const isArray = kept.name === state.array?.name;
          const open = () => (isArray ? new ArrayShell(kept.name, storage) : new CephShell(kept.name, storage));
          return { login: (command) => login(kept.name, open, command, isArray ? `You are the administrator of ${kept.name}. "array --help" shows its orders. "exit" brings you back.` : `You are root on ${kept.name}, a server of the storage. "exit" brings you back.`) };
        }
        const name = state.hosts.find((h) => find(h.name) && hostAddress(state, h) === address)?.name;
        if (!name) return vm(address);
        const key = state.hosts.find((h) => h.name === name)!;
        if (key.ssh_key === 'changed') return { login: async () => fail(strangeKey(name), 255) };
        const open = () => new HostShell(name, () => machine(name)!, sleep, { ...outside, reach: async (to, protocol, port) => (isHost(to) ? outside.reach(to, protocol, port) : 'lost'), passage: (to, size) => (!isHost(to) ? 'unknown' : size > 1500 ? { limit: 1500 } : size > road(host.state()) ? 'lost' : 'passes') }, { editors: EDITORS.map(editor) });
        // Each system has files of its own.
        const system = [name, key.installs ?? 0, ...(state.deployment?.hosts[name]?.docker ? ['with Docker'] : [])].join(' ');
        const enter = async (command: string) => {
          const answer = await login(system, open, command, `You are root on ${name}. "exit" brings you back.`);
          // The command itself cut the way: nobody hears how it ended. The page has replaced the state since.
          const { host: server, state: after } = machine(name)!;
          const cut = command && isUp(server, now()) && !isReachable(after, server);
          return cut ? { ...answer, stderr: `${answer.stderr}${CUT_OFF}`, exitCode: 255 } : answer;
        };
        if (!key.ssh_key) return { login: enter };
        return {
          async login(command) {
            await host.operate(name, 'key-accept');
            const answer = await enter(command);
            return { ...answer, stderr: `Warning: Permanently added '${name}' (ED25519) to the list of known hosts.\n${answer.stderr}` };
          },
        };
      },
    };
    const absent = (name: string) =>
      defineCommand(name, async () => ({
        stdout: '',
        stderr: `${name}: not simulated. This terminal is on your computer, outside the cloud. A VM has a system inside only where the lab says so; where it makes you the administrator, "ssh compute-1" opens a compute host.\n`,
        exitCode: 1,
      }));
    /** Runs in the page itself, with the files of the learner. */
    const program = (name: string) => defineCommand(name, (args, ctx) => play(name, args, ctx));
    const play = async (name: string, args: string[], ctx: CommandContext) => {
        const env = Object.fromEntries(ctx.env);
        const files = await this.files();
        const stdin = typeof ctx.stdin === 'string' ? ctx.stdin : '';
        const request = { program: name, args, env, cwd: ctx.cwd, home: HOME, folders: this.folders, stdin, files, ...this.screen };
        const result = await host.runClient({ ...request, live: name !== 'openstack' && this.screen.live });
        await replaceFiles(this.bash.fs, files, result.files);
        return { stdout: result.stdout, stderr: result.stderr, exitCode: result.code };
    };
    /** Whatever its name, the page opens the same simple editor. */
    const editor = (name: string) =>
      defineCommand(name, async (args, { fs, cwd }) => {
        const given = args.findLast((a) => !/^[-+]/.test(a));
        if (!given) return fail(`${name}: give the name of a file, such as: ${name} notes.txt`, 1);
        const line = Number(args.find((a) => /^\+\d+$/.test(a)) ?? 1);
        if (!host.editText) return fail(`${name}: this terminal has no editor. Write a file with echo: one line with ">", the next ones with ">>".`, 1);
        const path = fs.resolvePath(cwd, given);
        const there = await fs.exists(path);
        if (there && (await fs.stat(path)).isDirectory) return fail(`${name}: ${given} is a folder`, 1);
        const text = await host.editText(path, there ? await fs.readFile(path) : '', line);
        if (text === undefined) return out('');
        try {
          await fs.writeFile(path, text);
        } catch (error) {
          return fail(`${name}: ${given}: ${String(error).includes('EACCES') ? 'Permission denied' : 'No such file or directory'}`, 1);
        }
        return out('');
      });
    const disk = new Files(
      { [`${HOME}/.keep`]: '', '/tmp/.keep': '', ...(tools === 'none' ? {} : { '/etc/.keep': '' }), ...(deploys ? { [`${SOURCES}/.keep`]: '' } : {}), ...files },
      true,
    );
    /** What the deploy host has besides Kolla-Ansible. */
    const deployHost = [
      defineCommand('sudo', async (args, ctx) => {
        disk.root = true;
        try {
          return await ctx.exec!(quoted(args), { cwd: ctx.cwd });
        } finally {
          disk.root = false;
        }
      }),
      defineCommand('whoami', async () => out('learner\n')),
      defineCommand('uname', async (args) => (args.length === 1 && args[0] === '-m' ? out('x86_64\n') : fail('uname: only "uname -m" is simulated here.', 1))),
      ls(),
      defineCommand('curl', (args, context) => curl(args, context, host.state())),
      ...(host.state().ceph ? [defineCommand('qemu-img', qemuImg)] : []),
      defineCommand('ssh-keygen', (args, context) =>
        sshKeygen(args, context, async (name) => {
          const known = find(name);
          if (known) await host.operate(name, 'key-forget');
          return Boolean(known);
        }),
      ),
      defineCommand('remote-hands', (args) => (host.state().nodes ? nodeHands(args, machine) : remoteHands(args, () => host.state(), machine, storage))),
      defineCommand('calendar', (args) => calendar(args, () => host.state(), now, () => host.operate('', 'calendar-next'))),
      defineCommand('openssl', (args, context) => openssl(args, context, host.state())),
      defineCommand('hostname', async () => out('deploy\n')),
      defineCommand('chown', async (args, { fs, cwd }) => {
        const [owner = '', ...paths] = args.filter((a) => !a.startsWith('-'));
        for (const given of paths) {
          const path = fs.resolvePath(cwd, given);
          if (!(await fs.exists(path))) return fail(`chown: cannot access '${given}': No such file or directory`, 1);
          if (!disk.root && disk.isForeign(path)) return fail(`chown: changing ownership of '${given}': Operation not permitted`, 1);
          if (/^learner(:|$)/.test(owner)) disk.mine?.add(path);
        }
        return paths.length ? out('') : fail('chown: missing operand', 1);
      }),
      ...['apt', 'apt-get'].map((name) =>
        defineCommand(name, async (args) =>
          args.some((a) => a === 'update' || a === 'install')
            ? out(`${name} is not simulated. The packages that the guide of Kolla-Ansible asks for are already on this computer.\n`)
            : fail(`${name}: not simulated.`, 1),
        ),
      ),
    ];
    /** The programs of a virtual environment are small files that lead here. */
    const inPage = defineCommand('in-page', ([name = '', ...args], ctx) => play(name, args, ctx));
    this.bash = new Bash({
      cwd: HOME,
      env: this.env,
      fs: disk,
      customCommands: [
        program('openstack'),
        ...(deployment ? deployHost : []),
        ...(deploys ? KOLLA_PROGRAMS.map(program) : []),
        ...(tools === 'venv' || tools === 'active' ? [inPage, ...['python3', 'pip', 'pip3'].map(program)] : []),
        ...(tools === 'none' ? KOLLA_PROGRAMS.map(absent) : []),
        ...[...EDITORS, 'emacs'].map(editor),
        defineCommand('sleep', async (args) => {
          const seconds = Number.parseFloat(args[0] ?? '');
          if (!(seconds >= 0)) return { stdout: '', stderr: 'sleep: give a number of seconds\n', exitCode: 1 };
          await host.advance(seconds);
          return { stdout: '', stderr: '', exitCode: 0 };
        }),
        defineCommand('ping', (args) => ping(args, outside)),
        defineCommand('ssh', (args) => ssh(args, outside)),
        ...(deploys || tools === 'active' ? [defineCommand('scp', (args, context) => scp(args, context, outside))] : []),
        defineCommand('nc', (args) => nc(args, outside)),
        defineCommand('ipmitool', async (args) => {
          const name = args[args.indexOf('-H') + 1]?.replace(/-bmc$/, '') ?? '';
          const m = machine(name);
          if (!/ sol activate$/.test(args.join(' ')) || !m || !nodeOf(m.state, name)) return ipmitool(args, (n) => machine(n) ?? cephMachine(storage, n));
          if (!isUp(m.host, now())) return fail('[SOL Session operational.  Use ~? for help]\n(Nothing on the screen: this server does not run, or it is still starting.)', 1);
          // The console of the machine: it works without the network of its system.
          const nowhere: NetworkHost = { resolve: () => ({ failure: NO_NAME }), at: () => undefined, reach: async () => 'lost', advance: sleep };
          const open = () => new HostShell(name, () => machine(name)!, sleep, nowhere, { console: true, editors: EDITORS.map(editor) });
          return login(`console of ${name}`, open, '', `[SOL Session operational.  Use ~? for help]\n\n${name} login: root\n(The lab types the password for you. "exit" brings you back.)`);
        }),
        ...[...(deploys || tools === 'active' ? [] : ['scp']), 'nova', 'neutron', 'glance', 'virsh', 'docker', 'kubectl', 'systemctl'].map(absent),
      ],
    });
  }

  private get remote(): RemoteShell | undefined {
    return this.sessions.at(-1);
  }

  /** The place shown in the prompt. */
  get place(): string {
    if (this.remote) return this.remote.place;
    return this.cwd === HOME ? '~' : this.cwd.replace(`${HOME}/`, '~/');
  }

  /** Where the next command runs, and who runs it. Nothing on the learner's computer. */
  get machine(): { name: string; user: string } | null {
    return this.remote ?? null;
  }

  /** The virtual environment in use, as the prompt shows it. */
  get venv(): string {
    return this.remote ? '' : (this.env.VIRTUAL_ENV?.split('/').at(-1) ?? '');
  }

  /** The OpenStack account that the next command uses. */
  get account(): string {
    return this.env.OS_USERNAME ?? '';
  }

  async run(line: string, columns: number, signal?: AbortSignal): Promise<ShellResult> {
    // The simulated bash does not say where an output goes: a pipe, a file or `$( )` in the line is the sign.
    // A script has its own pipes, and nobody sees them.
    const script = /^\s*(\w+=\S*\s+)*((bash|sh|source|\.)\s|\S*\/)/.test(line);
    const terminal = !script && !/[|>`]|\$\(/.test(line);
    this.screen = { terminal, columns, live: terminal && !/[;&]/.test(line) };
    if (this.remote) return this.runRemote(this.remote, line, columns, signal);
    if (line.trim() === 'deactivate' && this.env.VIRTUAL_ENV) {
      const { VIRTUAL_ENV: left, ...rest } = this.env;
      this.env = { ...rest, PATH: rest.PATH!.split(':').filter((p) => p !== `${left}/bin`).join(':') };
      return { stdout: '', stderr: '', code: 0 };
    }
    const env = { ...this.env, COLUMNS: String(columns) };
    const result = await this.bash.exec((await this.longCalls(line)) + line, { env, cwd: this.cwd, ...(signal ? { signal } : {}) });
    this.env = result.env;
    this.cwd = result.env.PWD ?? this.cwd;
    // As a real system says it.
    const stderr = result.stderr.replace(/EACCES: permission denied, \w+ '[^']*'/g, 'Permission denied');
    return { stdout: result.stdout, stderr, code: result.exitCode };
  }

  /** The simulated bash gives nine arguments at most to a program that is a file, and as many as you want to a function. */
  private async longCalls(line: string): Promise<string> {
    const { VIRTUAL_ENV: venv } = this.env;
    if (!venv || line.split(/\s+/).length <= 10) return '';
    const there = [];
    for (const name of KOLLA_PROGRAMS) if (await this.bash.fs.exists(`${venv}/bin/${name}`)) there.push(`${name}() { in-page ${name} "$@"; }; `);
    return there.join('');
  }

  private async runRemote(remote: RemoteShell, line: string, columns: number, signal?: AbortSignal): Promise<ShellResult> {
    if (/^\s*(exit|logout|~\.)\s*$/.test(line)) {
      this.sessions.pop();
      if (remote instanceof HostShell && remote.console) return { stdout: 'logout\n[terminated ipmitool]\n', stderr: '', code: 0 };
      return { stdout: `logout\nConnection to ${remote.name} closed.\n`, stderr: '', code: 0 };
    }
    await this.settle();
    const { stdout, stderr, exitCode } = await remote.run(line, columns, signal);
    if (!remote.connected) {
      // The sessions opened from there go with it.
      this.sessions = this.sessions.slice(0, this.sessions.indexOf(remote));
      if (remote instanceof HostShell && remote.cutOff) return { stdout, stderr: `${stderr}${CUT_OFF}`, code: 255 };
      const lost = `Connection to ${remote.name} closed by remote host.\nConnection to ${remote.name} closed.\n`;
      return { stdout, stderr: stderr + lost, code: 255 };
    }
    return { stdout, stderr, code: exitCode };
  }

  /** The learner's files, by full path. */
  async files(): Promise<Record<string, string>> {
    const all = await Promise.all(this.folders.map((folder) => filesUnder(this.bash.fs, folder, FILES_LIMIT)));
    return Object.assign({}, ...all);
  }
}
