/**
 * Prepares the real `openstack` client for the browser: `.cache/client/client.zip` and `commands.json`. Then the real
 * `kolla-ansible`: `kolla.zip`.
 *
 * The versions and their hashes are pinned in `client/requirements.txt` and `client/kolla-requirements.txt`. Packages with compiled code come from
 * Pyodide, which builds them for WebAssembly; the others come from PyPI. Every file is checked before use.
 */
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { loadPyodide } from 'pyodide';

const ROOT = path.resolve(import.meta.dirname, '..');
const WHEELS = path.join(ROOT, '.cache/wheels');
const OUT = path.join(ROOT, '.cache/client');

/** Built for WebAssembly by Pyodide. Their version is Pyodide's, not the one of the requirements file. */
const FROM_PYODIDE = ['cffi', 'cryptography', 'msgpack', 'pyyaml', 'wrapt'];
/** The same, for Ansible. */
const FOR_ANSIBLE = ['bcrypt', 'jinja2', 'markupsafe'];
/** `psutil` cannot run in a browser: `client/bootstrap.py` stands in for it. `setuptools` is a build tool. */
const LEFT_OUT = ['psutil', 'setuptools'];

/** The collection `openstack.kolla`, which is not on PyPI: the branch stable/2026.1, as it was on 1 December 2026. */
const COLLECTION = 'd391697ea4a0d3a5e421c0685e7156ddf6165646';
const ROLES: Wheel = {
  file: `ansible-collection-kolla-${COLLECTION}.tar.gz`,
  url: `https://codeload.github.com/openstack/ansible-collection-kolla/tar.gz/${COLLECTION}`,
  sha256: 'f3f3be8e96020223f509f7211f2612c910576fcefa7499c08943766d6434294b',
};

interface Wheel {
  file: string;
  url: string;
  sha256: string;
}

function pinned(list: string): { name: string; version: string; hashes: Set<string> }[] {
  const text = readFileSync(path.join(ROOT, 'client', list), 'utf8').replaceAll('\\\n', ' ');
  return text.split('\n').flatMap((line) => {
    const match = /^([\w.-]+)==(\S+)/.exec(line);
    if (!match) return [];
    const hashes = new Set([...line.matchAll(/sha256:([0-9a-f]{64})/g)].map((m) => m[1]!));
    return [{ name: match[1]!, version: match[2]!, hashes }];
  });
}

async function get(url: string): Promise<Buffer> {
  for (let attempt = 1; ; attempt++) {
    try {
      const answer = await fetch(url);
      if (!answer.ok) throw new Error(`${url}: HTTP ${answer.status}`);
      return Buffer.from(await answer.arrayBuffer());
    } catch (error) {
      if (attempt === 4) throw error;
      await new Promise((r) => setTimeout(r, 1000 * 2 ** attempt));
    }
  }
}

async function onPypi({ name, version, hashes }: ReturnType<typeof pinned>[number]): Promise<Wheel> {
  const { urls } = JSON.parse((await get(`https://pypi.org/pypi/${name}/${version}/json`)).toString());
  const wheel = urls.find((u: any) => u.filename.endsWith('-none-any.whl') && hashes.has(u.digests.sha256));
  if (!wheel) throw new Error(`${name} ${version} has no pure Python wheel with a pinned hash`);
  return { file: wheel.filename, url: wheel.url, sha256: wheel.digests.sha256 };
}

function inPyodide(names: string[]): Wheel[] {
  const require = createRequire(import.meta.url);
  const lock = require('pyodide/pyodide-lock.json');
  const base = `https://cdn.jsdelivr.net/pyodide/v${require('pyodide/package.json').version}/full`;
  return names.map((name) => {
    const { file_name, sha256 } = lock.packages[name];
    return { file: file_name, sha256, url: `${base}/${file_name}` };
  });
}

async function download({ file, url, sha256 }: Wheel): Promise<string> {
  const target = path.join(WHEELS, file);
  const digest = (data: Buffer) => createHash('sha256').update(data).digest('hex');
  if (existsSync(target) && digest(readFileSync(target)) === sha256) return target;
  const data = await get(url);
  if (digest(data) !== sha256) throw new Error(`${file}: the file received is not the one that was pinned`);
  writeFileSync(target, data);
  return target;
}

mkdirSync(WHEELS, { recursive: true });
mkdirSync(OUT, { recursive: true });
const pure = pinned('requirements.txt').filter(({ name }) => !FROM_PYODIDE.includes(name) && !LEFT_OUT.includes(name));
const wheels = [...(await Promise.all(pure.map(onPypi))), ...inPyodide(FROM_PYODIDE)];
const files = await Promise.all(wheels.map(download));

const python = await loadPyodide();
python.FS.mkdirTree('/wheels');
for (const file of files) python.FS.writeFile(`/wheels/${path.basename(file)}`, new Uint8Array(readFileSync(file)));
python.runPython(readFileSync(path.join(ROOT, 'client/pack.py'), 'utf8'));
const commands = python.runPython('import glob; pack(sorted(glob.glob("/wheels/*.whl")))');
const archive: Uint8Array = python.FS.readFile('/client.zip');
writeFileSync(path.join(OUT, 'client.zip'), archive);
writeFileSync(path.join(OUT, 'commands.json'), commands);
console.log(`client.zip: ${files.length} packages, ${(archive.length / 1e6).toFixed(1)} MB; ${JSON.parse(commands).length} commands`);

const ansible = [...(await Promise.all(pinned('kolla-requirements.txt').map(onPypi))), ...inPyodide(FOR_ANSIBLE)];
const parts = await Promise.all(ansible.map(download));
python.FS.writeFile('/roles.tar.gz', new Uint8Array(readFileSync(await download(ROLES))));
for (const file of parts) python.FS.writeFile(`/wheels/${path.basename(file)}`, new Uint8Array(readFileSync(file)));
const pack = python.globals.get('pack_kolla');
pack(python.toPy(parts.map((file) => `/wheels/${path.basename(file)}`)), '/roles.tar.gz');
const kolla: Uint8Array = python.FS.readFile('/kolla.zip');
writeFileSync(path.join(OUT, 'kolla.zip'), kolla);
console.log(`kolla.zip: ${parts.length} packages, ${(kolla.length / 1e6).toFixed(1)} MB`);
