/**
 * What the learner finds in a lab with a deploy host: its files, and servers that are empty or where Kolla-Ansible has
 * already deployed Nova. The programs of the lab make it themselves, once.
 */
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { loadPyodide } from 'pyodide';
import { OpenStackClient, openrc } from '../src/client/runtime.ts';
import { buildCloud, changeCloud } from '../src/engine/build.ts';
import type { CloudChanges, CloudDescription, KollaStart, PastStep } from '../src/engine/build.ts';
import { deployedCertificates } from '../src/engine/certificates.ts';
import { Cloud } from '../src/engine/cloud.ts';
import { ETC, emptyHost, newDeployment } from '../src/engine/deployed.ts';
import { HOME, VENV } from '../src/shell/shell.ts';

const ROOT = path.resolve(import.meta.dirname, '..');
const read = (file: string) => readFileSync(path.join(ROOT, file));

/** The parts of the client, as files give them. */
export const clientFiles = (kolla: boolean) => ({
  archive: new Uint8Array(read('.cache/client/client.zip')),
  bootstrap: read('client/bootstrap.py').toString(),
  ...(kolla ? { kolla: { archive: new Uint8Array(read('.cache/client/kolla.zip')), glue: read('client/kolla.py').toString() } } : {}),
});

const globals = ([first, second]: [string, string], other: Record<string, string>) => {
  const values = {
    kolla_base_distro: 'ubuntu',
    kolla_internal_vip_address: '192.0.2.5',
    network_interface: first,
    neutron_external_interface: second,
    ...other,
  };
  return `---
# The settings of this cloud. Everything else keeps the default value of Kolla-Ansible.
${Object.entries(values).map(([name, value]) => `${name}: "${value}"\n`).join('')}`;
};

/** The example files, then the same with the hosts of the lab and a password for each name. These open nothing. */
const FILES = `
import json, re, uuid, yaml
def lab_files(groups):
    share = "/kolla/share/kolla-ansible"
    inventory = open(f"{share}/ansible/inventory/multinode").read()
    heads = "".join(f"[{name}]\\n" + "".join(f"{host}\\n" for host in hosts) + "\\n" for name, hosts in json.loads(groups).items())
    example = {name: open(f"{share}/etc_examples/kolla/{name}.yml").read() for name in ("globals", "passwords")}
    def fake(name, value):
        if isinstance(value, dict):
            return {key: f"{name}_{key}" for key in value}
        # libvirt wants this shape for the number of a secret.
        if name.endswith("secret_uuid"):
            return str(uuid.uuid5(uuid.NAMESPACE_DNS, name))
        return "lab" if name == "keystone_admin_password" else f"lab_{name}"
    passwords = {name: fake(name, value) for name, value in yaml.safe_load(example["passwords"]).items()}
    ready = {"inventory": heads + inventory[inventory.index("[deployment]"):], "passwords": yaml.safe_dump(passwords, explicit_start=True)}
    return json.dumps({"example": {"inventory": inventory, **example}, "ready": ready})
lab_files
`;

async function make(description: CloudDescription): Promise<KollaStart> {
  const { servers = 'deployed', kolla_ansible: tools = 'system', interfaces = ['eth0', 'eth1'], inventory = 'ready', configuration = 'ready', files: more = {}, commands = [], prepared, deployed, in_service, certificate, globals: other = {} } = description.deploy_host ?? {};
  const state = buildCloud(description);
  const names = state.hosts.map((h) => h.name);
  state.deployment = newDeployment(names, { tools, interfaces, ...(servers === 'empty' ? { commands: prepared ? ['bootstrap-servers', 'deploy', 'post-deploy'] : commands } : {}) });
  if (servers === 'empty') for (const name of names) emptyHost(state.deployment, name);
  const cloud = new Cloud(state);
  const { python, client } = await startClient(cloud);
  const hosts = (role: string) => state.hosts.filter((h) => h.role === role).map((h) => h.name);
  const control = hosts('control');
  const groups = { control, network: control, compute: hosts('compute'), monitoring: control, storage: [] };
  const { example, ready } = JSON.parse(python.runPython(FILES)(JSON.stringify(groups)));

  let files: Record<string, string> = Object.fromEntries(Object.entries(more).map(([name, text]) => [`${HOME}/${name}`, text]));
  if (inventory !== 'none') files[`${HOME}/multinode`] = { example, ready }[inventory].inventory;
  if (configuration === 'example') Object.assign(files, { [`${ETC}/globals.yml`]: example.globals, [`${ETC}/passwords.yml`]: example.passwords });
  if (configuration === 'ready') Object.assign(files, { [`${ETC}/globals.yml`]: globals(interfaces, other), [`${ETC}/passwords.yml`]: ready.passwords });

  if (certificate) for (const [name, text] of Object.entries(deployedCertificates())) files[`${ETC}/certificates/${name}`] = text;

  const run = (program: string, args: string[], env: Record<string, string>) => {
    files = play(client, files, program, args, env).files;
  };
  if (tools === 'active') {
    const env = { HOME, VIRTUAL_ENV: VENV };
    run('python3', ['-m', 'venv', VENV], env);
    run('pip', ['install', 'git+https://opendev.org/openstack/kolla-ansible@stable/2026.1'], env);
    run('kolla-ansible', ['install-deps'], env);
  }
  if (prepared) {
    run('kolla-ansible', ['bootstrap-servers', '-i', 'multinode'], { HOME, VIRTUAL_ENV: VENV });
    if (deployed) run('kolla-ansible', ['deploy', '-i', 'multinode'], { HOME, VIRTUAL_ENV: VENV });
    if (in_service) run('kolla-ansible', ['post-deploy', '-i', 'multinode'], { HOME, VIRTUAL_ENV: VENV });
    Object.assign(cloud.state.deployment!, { commands, passed: [] });
    for (const name of names) cloud.state.deployment!.hosts[name]!.reached = false;
  }
  if (servers === 'deployed') run('kolla-ansible', ['deploy', '-i', 'multinode', '-t', 'nova'], openrc(cloud));
  return { deployment: longAgo(cloud), files };
}

const YESTERDAY = 14 * 3_600_000;

/** What a colleague did on the cloud before the learner came: the real program plays it. */
async function replay(description: CloudDescription, base: KollaStart, past: PastStep[]): Promise<KollaStart> {
  const cloud = new Cloud(buildCloud(description, Date.now(), base));
  const { client } = await startClient(cloud);
  let files = { ...base.files };
  for (const { write = {}, new_passwords, replace = [], append = {}, run, output, lost, fails = false } of past) {
    Object.assign(files, write);
    for (const { file, from, to } of replace) {
      if (files[file]?.split(from).length !== 2) throw new Error(`${file} does not hold "${from}" once.`);
      files[file] = files[file]!.replace(from, () => to);
    }
    for (const [name, text] of Object.entries(append)) files[name] = (files[name] ?? '') + text;
    if (new_passwords) {
      const name = `${ETC}/passwords.yml`;
      Object.assign(files, { [`${name}.old`]: files[name], [name]: files[name]!.replace(/: lab_/g, ': other_') });
    }
    if (!run) continue;
    const [program = '', ...args] = run.split(' ');
    if (lost) cloud.state.deployment!.leaving = { ...lost };
    const result = play(client, files, program, args, { HOME, VIRTUAL_ENV: VENV }, fails);
    delete cloud.state.deployment!.leaving;
    files = result.files;
    if (output) files[`${HOME}/${output}`] = result.stdout;
  }
  // Without VMs, the cloud is one of yesterday evening.
  Object.assign(cloud.state.deployment!, { passed: [], ...(description.deploy_host?.in_service ? {} : { age: YESTERDAY }) });
  return { deployment: longAgo(cloud), files };
}

async function startClient(cloud: Cloud) {
  const python = await loadPyodide({ stdout: () => {}, stderr: () => {} });
  return { python, client: new OpenStackClient({ python, ...clientFiles(true) }, cloud) };
}

function play(client: OpenStackClient, files: Record<string, string>, program: string, args: string[], env: Record<string, string>, fails = false) {
  const request = { cwd: HOME, home: HOME, folders: [HOME, ETC], stdin: '', terminal: false, columns: 200, live: false };
  const result = client.run({ program, args, env, files, ...request });
  if ((result.code !== 0) !== fails) throw new Error(`${program} ${args.join(' ')} ${fails ? 'did not fail' : 'failed'}.\n${result.stdout.slice(-4000)}\n${result.stderr.slice(-4000)}`);
  return result;
}

/** It happened long before the learner came. */
function longAgo({ state }: Cloud) {
  for (const host of Object.values(state.deployment!.hosts)) for (const container of Object.values(host.containers)) {
    container.started_at = null;
    delete container.created_at;
    delete container.log;
  }
  return state.deployment!;
}

/** The start of a cause that has a past of its own. The other causes take the start of the lab. */
export const causeStart = async (lab: CloudDescription, changes: CloudChanges = {}) => (changes.deploy_host?.past ? kollaStart(changeCloud(lab, changes)) : undefined);

/** All that counts for the deployment of a cloud in service. What the lab adds to it comes later: these labs share one. */
function beforeService({ release, project, user, admin, quota, control_hosts, hosts, ceph, array, deploy_host = {} }: CloudDescription): CloudDescription {
  // The dates count from the start of the lab, and not here.
  const { past, registry, new_builds, new_disks, edited, containers, files, strangers, clock_stopped, other_interfaces, ...shared } = deploy_host;
  const plain = (h: CloudDescription['hosts'][number]) => ({ name: h.name, vcpus: h.vcpus, ram_mb: h.ram_mb, disk_gb: h.disk_gb });
  // What a colleague did may use the storage, as it was then. Its files only name the three monitors, which are always the same.
  const storage = past ? { ...(ceph ? { ceph: { prepared: true } } : {}), ...(array ? { array: array.token ? { token: array.token } : {} } : {}) } : {};
  return { ...storage, title: 'The start', release, project, user, admin, quota, hosts: hosts.map(plain), control_hosts: control_hosts!.map((h) => plain(h as never)), deploy_host: shared, flavors: [], images: [], networks: [] };
}

const withPast = async (description: CloudDescription, past: PastStep[]) => replay(description, (await kollaStart(description))!, past);

/** The deployments in progress: two labs may ask for the same one at the same time. */
const making = new Map<string, Promise<KollaStart>>();

/** What a start is made from, and the file that keeps it as long as nothing that it depends on changes. */
export function plan(lab: CloudDescription) {
  const { past, ...deploy_host } = lab.deploy_host ?? {};
  const description = deploy_host.in_service ? beforeService(lab) : past ? { ...lab, deploy_host } : lab;
  const digest = createHash('sha256').update(JSON.stringify(past ? [description, past] : description));
  const engine = ['array', 'backends', 'build', 'ceph', 'certificates', 'cluster', 'containers', 'deployed', 'hosts', 'kolla', 'netplan', 'node', 'services', 'system'].map((name) => `src/engine/${name}.ts`);
  for (const file of ['.cache/client/kolla.zip', '.cache/client/client.zip', 'client/bootstrap.py', 'client/kolla.py', 'tools/kolla-start.ts', ...engine]) digest.update(read(file));
  const kept = path.join(ROOT, `.cache/kolla/${digest.digest('hex').slice(0, 16)}.json`);
  return { description, past, kept };
}

/** A deployment takes half a minute: kept in `.cache`. */
export async function kollaStart(lab: CloudDescription): Promise<KollaStart | undefined> {
  if (!lab.control_hosts) return undefined;
  const { description, past, kept } = plan(lab);
  if (existsSync(kept)) return JSON.parse(readFileSync(kept, 'utf8'));
  const start = await (making.get(kept) ?? making.set(kept, past ? withPast(description, past) : make(description)).get(kept)!);
  mkdirSync(path.dirname(kept), { recursive: true });
  writeFileSync(kept, JSON.stringify(start));
  return start;
}
