/** The real `openstack` client, in Pyodide, in front of the simulated cloud. Used by the worker and by the tests. */
import type { PyodideInterface } from 'pyodide';
import type { Cloud } from '../engine/cloud.ts';
import { CLOUD_URL } from '../engine/http.ts';
import { LAB_PASSWORD } from '../engine/build.ts';
import type { User } from '../engine/types.ts';

export interface RunRequest {
  args: string[];
  env: Record<string, string>;
  cwd: string;
  home: string;
  stdin: string;
  /** False when a pipe or a file receives the output: the client then does not fit its tables. */
  terminal: boolean;
  columns: number;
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
}

/** The variables an `openrc` file sets for a user. */
function variables(cloud: Cloud, user: User): Record<string, string> {
  return {
    OS_AUTH_URL: `${CLOUD_URL}/identity`,
    OS_IDENTITY_API_VERSION: '3',
    OS_USERNAME: user.name,
    OS_PASSWORD: LAB_PASSWORD,
    OS_PROJECT_NAME: cloud.projectOf(user).name,
    OS_USER_DOMAIN_NAME: 'Default',
    OS_PROJECT_DOMAIN_NAME: 'Default',
  };
}

/** What a new terminal knows: it is signed in as the learner. */
export const openrc = (cloud: Cloud): Record<string, string> => variables(cloud, cloud.state.users[0]!);

/** When the learner is also the administrator, two files to go from one account to the other with `source`. */
export function openrcFiles(cloud: Cloud, home: string): Record<string, string> {
  const { users } = cloud.state;
  if (users.length < 2) return {};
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

  constructor({ python, archive, bootstrap }: ClientParts, cloud: Cloud) {
    this.cloud = cloud;
    python.unpackArchive(archive, 'zip', { extractDir: '/client' });
    python.registerJsModule('lab_cloud', {
      handle: (method: string, url: string, headers: string, body: string | null | undefined) => {
        const answer = this.cloud.handle(method, url, JSON.parse(headers), body ?? null);
        return JSON.stringify([answer.status, answer.headers, answer.body]);
      },
      advance: (seconds: number) => this.cloud.advance(seconds),
    });
    python.runPython(bootstrap);
    this.call = python.globals.get('run');
  }

  run(request: RunRequest): RunResult {
    if (request.args.length === 0) {
      const stderr = 'This terminal runs one command at a time. Write it in full, for example: openstack server list\n';
      return { stdout: '', stderr, code: 2, files: request.files };
    }
    return JSON.parse(this.call(JSON.stringify(request)));
  }
}
