/**
 * What the learner finds in a lab with a deploy host: a cloud where Kolla-Ansible has already deployed Nova, and the files
 * of the deploy host. The real `kolla-ansible` makes it, once, on empty hosts.
 */
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { loadPyodide } from 'pyodide';
import { OpenStackClient, openrc } from '../src/client/runtime.ts';
import { buildCloud } from '../src/engine/build.ts';
import type { CloudDescription, KollaStart } from '../src/engine/build.ts';
import { Cloud } from '../src/engine/cloud.ts';
import { newDeployment } from '../src/engine/deployed.ts';

const ROOT = path.resolve(import.meta.dirname, '..');
const HOME = '/home/learner';
const read = (file: string) => readFileSync(path.join(ROOT, file));

/** The parts of the client, as files give them. */
export const clientFiles = (kolla: boolean) => ({
  archive: new Uint8Array(read('.cache/client/client.zip')),
  bootstrap: read('client/bootstrap.py').toString(),
  ...(kolla ? { kolla: { archive: new Uint8Array(read('.cache/client/kolla.zip')), glue: read('client/kolla.py').toString() } } : {}),
});

const GLOBALS = `---
# The settings of this cloud. Everything else keeps the default value of Kolla-Ansible.
kolla_base_distro: "ubuntu"
kolla_internal_vip_address: "192.0.2.5"
network_interface: "eth0"
neutron_external_interface: "eth1"
`;

/** The inventory of Kolla-Ansible with the hosts of the lab, and a password for each name. They open nothing. */
const FILES = `
import json, re, yaml
def lab_files(groups):
    share = "/kolla/share/kolla-ansible"
    inventory = open(f"{share}/ansible/inventory/multinode").read()
    heads = "".join(f"[{name}]\\n" + "".join(f"{host}\\n" for host in hosts) + "\\n" for name, hosts in json.loads(groups).items())
    names = yaml.safe_load(open(f"{share}/etc_examples/kolla/passwords.yml"))
    def fake(name, value):
        if isinstance(value, dict):
            return {key: f"{name}_{key}" for key in value}
        return "lab" if name == "keystone_admin_password" else f"lab_{name}"
    passwords = {name: fake(name, value) for name, value in names.items()}
    return json.dumps({"inventory": heads + inventory[inventory.index("[deployment]"):], "passwords": yaml.safe_dump(passwords, explicit_start=True)})
lab_files
`;

async function deploy(description: CloudDescription): Promise<KollaStart> {
  const state = buildCloud(description);
  state.deployment = newDeployment(state.hosts.map((h) => h.name));
  const cloud = new Cloud(state);
  const python = await loadPyodide({ stdout: () => {}, stderr: () => {} });
  const client = new OpenStackClient({ python, ...clientFiles(true) }, cloud);
  const hosts = (role: string) => state.hosts.filter((h) => h.role === role).map((h) => h.name);
  const control = hosts('control');
  const groups = { control, network: control, compute: hosts('compute'), monitoring: control, storage: [] };
  const { inventory, passwords } = JSON.parse(python.runPython(FILES)(JSON.stringify(groups)));
  const files = { [`${HOME}/multinode`]: inventory, '/etc/kolla/globals.yml': GLOBALS, '/etc/kolla/passwords.yml': passwords };
  const { code, stdout, stderr } = client.run({
    program: 'kolla-ansible',
    args: ['deploy', '-i', 'multinode', '-t', 'nova'],
    env: openrc(cloud),
    cwd: HOME,
    home: HOME,
    folders: [HOME, '/etc/kolla'],
    stdin: '',
    files,
    terminal: false,
    columns: 200,
    live: false,
  });
  if (code !== 0) throw new Error(`The first deployment failed.\n${stdout.slice(-4000)}\n${stderr.slice(-4000)}`);
  const { deployment } = cloud.state;
  // It happened long before the learner came.
  for (const host of Object.values(deployment!.hosts)) for (const container of Object.values(host.containers)) container.started_at = null;
  return { deployment: deployment!, files };
}

/** Takes half a minute: kept in `.cache` as long as nothing that it depends on changes. */
export async function kollaStart(description: CloudDescription): Promise<KollaStart | undefined> {
  if (!description.control_hosts) return undefined;
  const digest = createHash('sha256').update(JSON.stringify(description));
  const engine = ['build', 'deployed', 'hosts', 'kolla'].map((name) => `src/engine/${name}.ts`);
  for (const file of ['.cache/client/kolla.zip', '.cache/client/client.zip', 'client/bootstrap.py', 'client/kolla.py', 'tools/kolla-start.ts', ...engine]) digest.update(read(file));
  const kept = path.join(ROOT, `.cache/kolla/${digest.digest('hex').slice(0, 16)}.json`);
  if (existsSync(kept)) return JSON.parse(readFileSync(kept, 'utf8'));
  const start = await deploy(description);
  mkdirSync(path.dirname(kept), { recursive: true });
  writeFileSync(kept, JSON.stringify(start));
  return start;
}
