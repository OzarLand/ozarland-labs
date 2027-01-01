/** Builds the whole site in `site/`: plain files, for GitHub Pages or any web server. */
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { gzipSync } from 'node:zlib';
import { build } from 'esbuild';
import type { Metafile } from 'esbuild';
import { homeBody, labBody, layout, lostBody, movedTo, pathBody } from '../src/web/page.ts';
import { MOVED } from '../src/web/progress.ts';
import { llms, robots, sitemap } from '../src/web/engines.ts';
import { placeInPath } from '../src/web/stages.ts';
import { ROOT, readLabs, readPaths } from './content.ts';
import type { Lab } from './content.ts';
import { DAILY } from '../src/engine/deployed.ts';
import { causeStart, kollaStart } from './kolla-start.ts';
import { makeStarts } from './starts.ts';

const SITE = path.join(ROOT, 'site');
const from = (file: string) => path.join(ROOT, file);
const write = (file: string, data: string | Uint8Array) => {
  mkdirSync(path.dirname(path.join(SITE, file)), { recursive: true });
  writeFileSync(path.join(SITE, file), data);
};

if (!existsSync(from('.cache/client/client.zip'))) {
  console.error('Run "npm run client" first: it prepares the openstack client.');
  process.exit(1);
}
const labs = readLabs();
const paths = readPaths(labs);
rmSync(SITE, { recursive: true, force: true });

// The client and its Python, in a folder named after their content: a browser can keep them for ever.
const runtimeFiles = [
  ...['pyodide.mjs', 'pyodide.asm.mjs', 'pyodide.asm.wasm', 'python_stdlib.zip', 'pyodide-lock.json'].map((f) =>
    from(`node_modules/pyodide/${f}`),
  ),
  from('.cache/client/client.zip'),
  from('client/bootstrap.py'),
];
/** Only for the labs with a deploy host. */
const kollaFiles = [from('.cache/client/kolla.zip'), from('client/kolla.py')];
const digest = createHash('sha256');
const allFiles = [...runtimeFiles, ...kollaFiles];
for (const file of allFiles) digest.update(readFileSync(file));
const runtime = digest.digest('hex').slice(0, 12);
for (const file of allFiles) write(`runtime/${runtime}/${path.basename(file)}`, readFileSync(file));
const size = (files: string[], count: (file: string) => number) => files.reduce((sum, file) => sum + count(file), 0);
/** What the worker reads through `fetch`; the two modules are loaded by the browser itself. */
const download = (files: string[]) => size(files, (f) => (f.endsWith('.mjs') ? 0 : statSync(f).size));
const megabytes = (files: string[]) => Math.ceil(size(files, (f) => gzipSync(readFileSync(f)).length) / 1e6);

const common = {
  bundle: true,
  minify: true,
  format: 'esm' as const,
  target: 'es2023',
  metafile: true as const,
  legalComments: 'none' as const,
  logLevel: 'warning' as const,
  outdir: SITE,
};
const app = await build({
  ...common,
  entryPoints: {
    'assets/home': from('src/web/home.ts'),
    'assets/lab': from('src/web/main.ts'),
    'assets/worker': from('src/web/worker.ts'),
  },
  entryNames: '[dir]/[name]-[hash]',
  conditions: ['browser'],
  alias: { 'node:zlib': from('src/web/no-zlib.ts') },
});
const styles = await build({
  ...common,
  entryPoints: { 'assets/style': from('src/web/style.css'), 'assets/xterm': from('node_modules/@xterm/xterm/css/xterm.css') },
  entryNames: '[dir]/[name]-[hash]',
  loader: { '.woff2': 'file' },
  assetNames: 'assets/[name]-[hash]',
});
await build({
  ...common,
  entryPoints: { 'service-worker': from('src/web/service-worker.ts') },
  define: { RUNTIME: JSON.stringify(runtime) },
});
const built = (meta: Metafile, name: string) =>
  Object.keys(meta.outputs)
    .map((file) => path.relative(SITE, path.resolve(file)))
    .find((file) => file.startsWith(`assets/${name}-`))!;
const style = built(styles.metafile, 'style');

cpSync(from('src/web/favicon.svg'), path.join(SITE, 'assets/favicon.svg'));
cpSync(from('src/web/ozarland-logo.svg'), path.join(SITE, 'assets/ozarland-logo.svg'));
/** A picture of the page itself, named after its content like those of the style. */
function art(name: string): string {
  const data = readFileSync(from(`src/web/art/${name}.webp`));
  const file = `assets/${name}-${createHash('sha256').update(data).digest('hex').slice(0, 8)}.webp`;
  write(file, data);
  return file;
}
write(
  'index.html',
  layout({
    root: '',
    place: '',
    title: 'OzarLand labs: OpenStack in your browser',
    description: 'Practise OpenStack with the real client on a simulated cloud, in your browser.',
    body: homeBody(labs, paths, art),
    bodyClass: 'page-home page-front',
    styles: [style],
    scripts: [built(app.metafile, 'home')],
  }),
);
write(
  '404.html',
  layout({
    root: '/',
    place: '',
    title: 'Page not found · OzarLand labs',
    description: 'This page does not exist on OzarLand labs.',
    body: lostBody(),
    bodyClass: 'page-home',
    styles: [style],
    scripts: [],
  }),
);
for (const way of paths) {
  write(
    `paths/${way.id}/index.html`,
    layout({
      root: '../../',
      place: `paths/${way.id}/`,
      title: `${way.title} · OzarLand labs`,
      description: way.summary,
      body: pathBody(way, labs),
      bodyClass: 'page-home',
      styles: [style],
      scripts: [built(app.metafile, 'home')],
    }),
  );
}

/** Where a lab is in a path, and the lab that follows it there, or on the home page. */
function placeOf(lab: Lab) {
  for (const { id, title, parts } of paths) {
    const steps = parts.flatMap((p) => p.labs);
    const at = steps.findIndex((s) => s.lab === lab.id);
    if (at < 0) continue;
    return { path: { id, title, number: steps[at]!.number }, next: labs.find((l) => l.id === steps[at + 1]?.lab) };
  }
  return { next: undefined };
}

const commands = JSON.parse(readFileSync(from('.cache/client/commands.json'), 'utf8'));
await makeStarts(labs);
for (const lab of labs) {
  const kolla = await kollaStart(lab.cloud);
  const tools = kolla?.deployment.tools ?? 'none';
  const files = tools === 'none' ? runtimeFiles : allFiles;
  const empty = lab.cloud.deploy_host?.servers === 'empty';
  const program = !empty ? 'openstack' : tools === 'none' ? 'the terminal' : 'kolla-ansible';
  const causes = await Promise.all(lab.causes.map(async ({ id, label, changes }) => ({ id, label, changes, kolla: await causeStart(lab.cloud, changes) })));
  const data = {
    id: lab.id,
    version: lab.version,
    cloud: lab.cloud,
    objectives: lab.objectives,
    causes,
    program,
    commands: {
      openstack: commands,
      ...(tools === 'none' ? {} : { 'kolla-ansible': empty ? ['install-deps', ...(lab.cloud.deploy_host?.in_service ? DAILY : (lab.cloud.deploy_host?.commands ?? []))] : ['deploy', 'genconfig', 'reconfigure'], ansible: [], 'ansible-inventory': [], 'ansible-vault': ['encrypt', 'decrypt', 'view', 'rekey'], 'kolla-genpwd': [] }),
      ...(tools === 'venv' ? { pip: ['install'], python3: ['-m venv'], deactivate: [] } : {}),
    },
    // Nobody needs the start of the lab when each cause has its own.
    kolla: causes.length && causes.every((c) => c.kolla) ? undefined : kolla,
    urls: {
      worker: `../../${built(app.metafile, 'worker')}`,
      runtime: `../../runtime/${runtime}/`,
      service: '../../service-worker.js',
    },
    download: download(files),
  };
  write(
    `labs/${lab.id}/index.html`,
    layout({
      root: '../../',
      place: `labs/${lab.id}/`,
      title: `${lab.title} · OzarLand labs`,
      description: lab.summary,
      body: labBody({ ...lab, ...placeOf(lab), place: placeInPath(lab.id), program, drawing: empty && !lab.cloud.deploy_host?.deployed ? 'Your servers' : 'Your cloud', megabytes: megabytes(files), data }),
      bodyClass: 'page-lab',
      styles: [built(styles.metafile, 'xterm'), style],
      scripts: [built(app.metafile, 'lab')],
    }),
  );
}

for (const [old, now] of Object.entries(MOVED)) write(`labs/${old}/index.html`, movedTo(now));

/** The licence of every npm package that ends up in the site. The Python ones are inside `client.zip` and `kolla.zip`. */
function licences(): string {
  const inputs = [...Object.keys(app.metafile.inputs), ...Object.keys(styles.metafile.inputs)];
  const names = new Set(['pyodide']);
  for (const file of inputs) {
    const match = /node_modules\/((?:@[^/]+\/)?[^/]+)\//.exec(file);
    if (match) names.add(match[1]!);
  }
  // just-bash is published in one piece: what it is made of is listed in its own dependencies.
  for (const name of [...names]) {
    const { dependencies = {} } = JSON.parse(readFileSync(from(`node_modules/${name}/package.json`), 'utf8'));
    for (const used of Object.keys(dependencies)) if (existsSync(from(`node_modules/${used}/package.json`))) names.add(used);
  }
  const parts = [...names].sort().map((name) => {
    const folder = from(`node_modules/${name}`);
    const { version, license } = JSON.parse(readFileSync(path.join(folder, 'package.json'), 'utf8'));
    const file = readdirSync(folder).find((f) => /^licen[cs]e/i.test(f));
    const text = file ? readFileSync(path.join(folder, file), 'utf8') : `Licence: ${license}`;
    return `${name} ${version} (${license})\n${'='.repeat(60)}\n${text.trim()}`;
  });
  const pinned = (file: string) => readFileSync(from(file), 'utf8').match(/^[\w.-]+==\S+/gm)!;
  const intro = [
    'Software used by the OzarLand labs, with its licences.',
    '',
    'The Python packages below run in the page. Their licence texts are in runtime/<version>/client.zip,',
    'in the folder "<package>.dist-info" of each. psutil and setuptools are not included.',
    'Pyodide is distributed under the Mozilla Public License 2.0; its source is at https://github.com/pyodide/pyodide.',
    '',
    ...pinned('client/requirements.txt'),
    '',
    'The labs with a deploy host also run the packages below, from runtime/<version>/kolla.zip, with their licence texts',
    'beside them. ansible-core and the Ansible collections are distributed under the GNU General Public License, version 3',
    'or later, and so is runtime/<version>/kolla.py, which makes them run in a browser. The archive holds their source',
    'files as their authors published them; only the parts that no lab uses are left out, such as tests and other',
    'collections. The complete sources are at https://pypi.org/project/ansible-core/ and',
    'https://pypi.org/project/ansible/. What prepares the archive is client/pack.py, in',
    'https://github.com/OzarLand/ozarland-labs. The collection openstack.kolla comes from',
    'https://github.com/openstack/ansible-collection-kolla, whose licence is the same.',
    '',
    ...pinned('client/kolla-requirements.txt'),
    '',
    'The fonts of the pages:',
    '',
    readFileSync(from('src/web/fonts/LICENSE.txt'), 'utf8').trim(),
  ].join('\n');
  return [intro, ...parts].join('\n\n\n');
}
write('licences.txt', licences());
write('robots.txt', robots());
write('sitemap.xml', sitemap(['', ...paths.map((way) => `paths/${way.id}/`), ...labs.map((lab) => `labs/${lab.id}/`)]));
write('llms.txt', llms(labs, paths));
write('.nojekyll', '');
console.log(`site/: ${labs.length} lab(s), client ${runtime}, about ${megabytes(runtimeFiles)} MB for a first visit, ${megabytes(allFiles)} MB with kolla-ansible`);
