/** The shell of the learner: a simulated bash where `openstack` is the real client. */
import { Bash, defineCommand } from 'just-bash';
import type { RunRequest, RunResult } from '../client/runtime.ts';
import { networkHost } from '../engine/dhcp.ts';
import { hostAddress, isUp } from '../engine/hosts.ts';
import type { HostAction } from '../engine/hosts.ts';
import { lookUp, reach, reachFrom } from '../engine/path.ts';
import type { CloudState } from '../engine/types.ts';
import { HostShell } from './host-shell.ts';
import { ipmitool } from './host-tools.ts';
import type { Machine } from './host-tools.ts';
import { NO_NAME, nc, ping, ssh } from './network-tools.ts';
import type { Destination, NetworkHost } from './network-tools.ts';
import { filesUnder, replaceFiles } from './remote-shell.ts';
import type { RemoteShell } from './remote-shell.ts';
import { DEPLOY_HOST, ETC, SOURCES } from '../engine/deployed.ts';
import { Files } from './files.ts';
import { NotSimulated, VmShell, isOpen } from './vm-shell.ts';

export const HOME = '/home/learner';
/** What the learner's files may weigh when they travel to the client and to the saved progress. */
const FILES_LIMIT = 256 * 1024;

export interface ShellHost {
  runClient(request: RunRequest): Promise<RunResult>;
  /** Moves the simulated clock forward. */
  advance(seconds: number): Promise<void>;
  /** Acts on a compute host, or on its power. */
  operate(host: string, action: HostAction, container?: string): Promise<void>;
  /** Someone edited the files of a host under `/etc/kolla`, or the settings of the deploy host. */
  edit(host: string, files: Record<string, string>): Promise<void>;
  /** The cloud after the last command. */
  state(): CloudState;
}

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
  /** Tells the cloud which settings the learner wrote for Kolla-Ansible. */
  private readonly report: () => Promise<void>;

  constructor(host: ShellHost, env: Record<string, string>, files: Record<string, string> = {}) {
    this.env = { ...env, HOME, USER: 'learner' };
    const deploys = host.state().deployment !== undefined;
    this.folders = deploys ? [HOME, ETC] : [HOME];
    this.settle = () => host.advance(0);
    this.report = async () => {
      const { deployment } = host.state();
      if (!deployment) return;
      const sources = await filesUnder(this.bash.fs, SOURCES, FILES_LIMIT);
      if (JSON.stringify(Object.entries(sources).sort()) !== JSON.stringify(Object.entries(deployment.sources).sort())) await host.edit(DEPLOY_HOST, sources);
    };
    const now = () => Date.now() + host.state().clock_shift;
    const sleep = (seconds: number) => host.advance(seconds);
    /** Only the administrator has a way to the compute hosts. */
    const find = (name: string) => {
      const state = host.state();
      return state.users.some((u) => u.admin) ? state.hosts.find((h) => h.name === name) : undefined;
    };
    const machine = (name: string): Machine | undefined => {
      const found = find(name);
      return found && { host: found, state: host.state(), now: now(), act: (action, container) => host.operate(name, action, container), wait: sleep, edit: (files) => host.edit(name, files) };
    };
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
        const os = state.images.find((i) => i.id === server.image_id)?.os_distro;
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
    const outside: NetworkHost = {
      async reach(address, protocol, port) {
        // A VM may have finished its start since the last command.
        await host.advance(0);
        const state = host.state();
        const compute = state.hosts.find((h) => find(h.name) && hostAddress(state, h) === address);
        if (!compute) return reach(state, address, protocol, port);
        if (!isUp(compute, now())) return 'lost';
        return protocol === 'icmp' || port === 22 ? 'answer' : 'refused';
      },
      advance: (seconds) => host.advance(seconds),
      resolve(name) {
        const found = find(name);
        return found ? { address: hostAddress(host.state(), found) } : { failure: NO_NAME };
      },
      at(address) {
        const state = host.state();
        const name = state.hosts.find((h) => find(h.name) && hostAddress(state, h) === address)?.name;
        if (!name) return vm(address);
        const open = () => new HostShell(name, () => machine(name)!, sleep);
        return { login: (command) => login(name, open, command, `You are root on ${name}. "exit" brings you back.`) };
      },
    };
    const absent = (name: string) =>
      defineCommand(name, async () => ({
        stdout: '',
        stderr: `${name}: not simulated. This terminal is on your computer, outside the cloud. A VM has a system inside only where the lab says so; where it makes you the administrator, "ssh compute-1" opens a compute host.\n`,
        exitCode: 1,
      }));
    /** Runs in the page itself, with the files of the learner. */
    const program = (name: RunRequest['program']) =>
      defineCommand(name, async (args, ctx) => {
        const env = Object.fromEntries(ctx.env);
        const files = await this.files();
        const stdin = typeof ctx.stdin === 'string' ? ctx.stdin : '';
        const request = { program: name, args, env, cwd: ctx.cwd, home: HOME, folders: this.folders, stdin, files, ...this.screen };
        const result = await host.runClient({ ...request, live: name === 'kolla-ansible' && this.screen.live });
        await replaceFiles(this.bash.fs, files, result.files);
        return { stdout: result.stdout, stderr: result.stderr, exitCode: result.code };
      });
    const editor = (name: string) =>
      defineCommand(name, async () => ({
        stdout: '',
        stderr: `${name}: this terminal has no editor. Write a file with echo: one line with ">", the next ones with ">>".\n`,
        exitCode: 1,
      }));
    this.bash = new Bash({
      cwd: HOME,
      env: this.env,
      fs: new Files({ [`${HOME}/.keep`]: '', '/tmp/.keep': '', ...(deploys ? { [`${SOURCES}/.keep`]: '' } : {}), ...files }),
      customCommands: [
        program('openstack'),
        deploys ? program('kolla-ansible') : absent('kolla-ansible'),
        ...['vi', 'vim', 'nano', 'emacs'].map(editor),
        defineCommand('sleep', async (args) => {
          const seconds = Number.parseFloat(args[0] ?? '');
          if (!(seconds >= 0)) return { stdout: '', stderr: 'sleep: give a number of seconds\n', exitCode: 1 };
          await host.advance(seconds);
          return { stdout: '', stderr: '', exitCode: 0 };
        }),
        defineCommand('ping', (args) => ping(args, outside)),
        defineCommand('ssh', (args) => ssh(args, outside)),
        defineCommand('nc', (args) => nc(args, outside)),
        defineCommand('ipmitool', (args) => ipmitool(args, machine)),
        ...['scp', 'nova', 'neutron', 'glance', 'virsh', 'docker', 'kubectl', 'systemctl'].map(absent),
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

  /** The OpenStack account that the next command uses. */
  get account(): string {
    return this.env.OS_USERNAME ?? '';
  }

  async run(line: string, columns: number, signal?: AbortSignal): Promise<ShellResult> {
    // The simulated bash does not say where an output goes: a pipe, a file or `$( )` in the line is the sign.
    const terminal = !/[|>`]|\$\(/.test(line);
    this.screen = { terminal, columns, live: terminal && !/[;&]/.test(line) };
    if (this.remote) return this.runRemote(this.remote, line, columns, signal);
    const env = { ...this.env, COLUMNS: String(columns) };
    const result = await this.bash.exec(line, { env, cwd: this.cwd, ...(signal ? { signal } : {}) });
    this.env = result.env;
    this.cwd = result.env.PWD ?? this.cwd;
    await this.report();
    return { stdout: result.stdout, stderr: result.stderr, code: result.exitCode };
  }

  private async runRemote(remote: RemoteShell, line: string, columns: number, signal?: AbortSignal): Promise<ShellResult> {
    if (/^\s*(exit|logout)\s*$/.test(line)) {
      this.sessions.pop();
      return { stdout: `logout\nConnection to ${remote.name} closed.\n`, stderr: '', code: 0 };
    }
    await this.settle();
    const { stdout, stderr, exitCode } = await remote.run(line, columns, signal);
    if (!remote.connected) {
      // The sessions opened from there go with it.
      this.sessions = this.sessions.slice(0, this.sessions.indexOf(remote));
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
