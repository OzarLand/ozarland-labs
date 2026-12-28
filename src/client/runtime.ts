/** The real `openstack` client, in Pyodide, in front of the simulated cloud. Used by the worker and by the tests. */
import type { PyodideInterface } from 'pyodide';
import type { Cloud } from '../engine/cloud.ts';
import { refuse, runModule } from '../engine/kolla.ts';
import { CLOUD_URL } from '../engine/http.ts';
import { LAB_PASSWORD } from '../engine/build.ts';
import { isDeployed } from '../engine/deployed.ts';
import { endpoints } from '../engine/services.ts';
import type { User } from '../engine/types.ts';

export interface RunRequest {
  /** A name of the table `PROGRAMS` of `client/bootstrap.py` or `client/kolla.py`. */
  program: string;
  args: string[];
  env: Record<string, string>;
  cwd: string;
  home: string;
  /** The folders whose files go to the program and come back. */
  folders: string[];
  stdin: string;
  /** False when a pipe or a file receives the output: the client then does not fit its tables. */
  terminal: boolean;
  columns: number;
  /** The output goes to the screen while the program runs, and not in the result. */
  live: boolean;
  /** The learner's files, by full path. */
  files: Record<string, string>;
}

export interface RunResult {
  stdout: string;
  stderr: string;
  code: number;
  files: Record<string, string>;
}

export interface ClientParts {
  python: PyodideInterface;
  /** `client.zip`, as built by `tools/build-client.ts`. */
  archive: Uint8Array;
  /** Text of `client/bootstrap.py`. */
  bootstrap: string;
  /** `kolla.zip` and the text of `client/kolla.py`, for the labs with a deploy host. */
  kolla?: { archive: Uint8Array; glue: string };
  /** Receives the output of a `live` command. */
  show?: (text: string) => void;
}

/** The variables an `openrc` file sets for a user. */
function variables(cloud: Cloud, user: User): Record<string, string> {
  return {
    OS_AUTH_URL: endpoints(cloud.state)?.identity ?? `${CLOUD_URL}/identity`,
    OS_IDENTITY_API_VERSION: '3',
    OS_USERNAME: user.name,
    OS_PASSWORD: LAB_PASSWORD,
    OS_PROJECT_NAME: cloud.projectOf(user).name,
    OS_USER_DOMAIN_NAME: 'Default',
    OS_PROJECT_DOMAIN_NAME: 'Default',
  };
}

/** The learner deploys the cloud: `post-deploy` writes the file of the account. */
const isEmpty = ({ state }: Cloud) => isDeployed(state);

/** What a new terminal knows: it is signed in as the learner, once the cloud has accounts. */
export const openrc = (cloud: Cloud): Record<string, string> => (isEmpty(cloud) && !cloud.state.deployment!.in_service ? {} : variables(cloud, cloud.state.users[0]!));

/** When the learner is also the administrator, two files to go from one account to the other with `source`. */
export function openrcFiles(cloud: Cloud, home: string): Record<string, string> {
  const { users } = cloud.state;
  if (users.length < 2 || isEmpty(cloud)) return {};
  return Object.fromEntries(
    users.map((user) => {
      const text = Object.entries(variables(cloud, user)).map(([name, value]) => `export ${name}=${value}\n`);
      return [`${home}/${user.admin ? 'admin-openrc' : 'openrc'}`, text.join('')];
    }),
  );
}

export class OpenStackClient {
  /** Can be replaced by another cloud between two commands. */
  cloud: Cloud;
  private readonly call: (request: string) => string;

  constructor({ python, archive, bootstrap, kolla, show }: ClientParts, cloud: Cloud) {
    this.cloud = cloud;
    python.unpackArchive(archive, 'zip', { extractDir: '/client' });
    python.registerJsModule('lab_cloud', {
      handle: (method: string, url: string, headers: string, body: string | null | undefined) => {
        const answer = this.cloud.handle(method, url, JSON.parse(headers), body ?? null);
        return JSON.stringify([answer.status, answer.headers, answer.body]);
      },
      advance: (seconds: number) => this.cloud.advance(seconds),
      show: (text: string) => show?.(text),
      refuse: (args: string) => refuse(JSON.parse(args), this.cloud.state.deployment!),
      module: (host: string, name: string, args: string, content: string | null | undefined, dry: boolean) =>
        JSON.stringify(runModule(this.cloud, host, name, JSON.parse(args), content ?? undefined, dry)),
    });
    python.runPython(bootstrap);
    if (kolla) {
      python.unpackArchive(kolla.archive, 'zip', { extractDir: '/kolla' });
      python.runPython(kolla.glue);
    }
    this.call = python.globals.get('run');
  }

  /** Which commands went well on all the hosts, the last time. A part of a run proves nothing. */
  private remember({ args, files }: RunRequest, code: number): void {
    const { deployment } = this.cloud.state;
    if (deployment && !code && args.some((a) => a.startsWith('--vault')) && files['/etc/kolla/passwords.yml']?.startsWith('$ANSIBLE_VAULT;')) deployment.ran_locked = true;
    const command = deployment?.commands.find((c) => args.includes(c));
    if (!deployment || !command || args.some((a) => /^(-t|--tags|--skip-tags|-l|--limit|--check|-h|--help)(=|$)/.test(a))) return;
    deployment.passed = [...deployment.passed.filter((c) => c !== command), ...(code === 0 ? [command] : [])];
  }

  run(request: RunRequest): RunResult {
    if (request.program === 'openstack' && request.args.length === 0) {
      const stderr = 'This terminal runs one command at a time. Write it in full, for example: openstack server list\n';
      return { stdout: '', stderr, code: 2, files: request.files };
    }
    const result: RunResult = JSON.parse(this.call(JSON.stringify(request)));
    if (request.program === 'kolla-ansible') this.remember(request, result.code);
    return result;
  }
}
