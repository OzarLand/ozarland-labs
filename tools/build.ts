/** Builds the whole site in `site/`: plain files, for GitHub Pages or any web server. */
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { gzipSync } from 'node:zlib';
import { build } from 'esbuild';
import type { Metafile } from 'esbuild';
import { homeBody, labBody, layout } from '../src/web/page.ts';
import { ROOT, readLabs } from './content.ts';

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
rmSync(SITE, { recursive: true, force: true });

// The client and its Python, in a folder named after their content: a browser can keep them for ever.
const runtimeFiles = [
  ...['pyodide.mjs', 'pyodide.asm.mjs', 'pyodide.asm.wasm', 'python_stdlib.zip', 'pyodide-lock.json'].map((f) =>
    from(`node_modules/pyodide/${f}`),
  ),
  from('.cache/client/client.zip'),
  from('client/bootstrap.py'),
];
const digest = createHash('sha256');
for (const file of runtimeFiles) digest.update(readFileSync(file));
const runtime = digest.digest('hex').slice(0, 12);
for (const file of runtimeFiles) write(`runtime/${runtime}/${path.basename(file)}`, readFileSync(file));
const size = (count: (file: string) => number) => runtimeFiles.reduce((sum, file) => sum + count(file), 0);
/** What the worker reads through `fetch`; the two modules are loaded by the browser itself. */
const download = size((f) => (f.endsWith('.mjs') ? 0 : statSync(f).size));
const megabytes = Math.ceil(size((f) => gzipSync(readFileSync(f)).length) / 1e6);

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
  loader: { '.webp': 'file' },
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
    title: 'OzarLand labs: OpenStack in your browser',
    description: 'Practise OpenStack with the real client on a simulated cloud, in your browser.',
    body: homeBody(labs, art),
    bodyClass: 'page-home',
    styles: [style],
    scripts: [built(app.metafile, 'home')],
  }),
);
const commands = JSON.parse(readFileSync(from('.cache/client/commands.json'), 'utf8'));
for (const [i, lab] of labs.entries()) {
  const data = {
    id: lab.id,
    version: lab.version,
    cloud: lab.cloud,
    objectives: lab.objectives,
    causes: lab.causes.map(({ id, label, changes }) => ({ id, label, changes })),
    commands,
    urls: {
      worker: `../../${built(app.metafile, 'worker')}`,
      runtime: `../../runtime/${runtime}/`,
      service: '../../service-worker.js',
    },
    download,
  };
  write(
    `labs/${lab.id}/index.html`,
    layout({
      root: '../../',
      title: `${lab.title} · OzarLand labs`,
      description: lab.summary,
      body: labBody({ ...lab, next: labs[i + 1], megabytes, data }),
      bodyClass: 'page-lab',
      styles: [built(styles.metafile, 'xterm'), style],
      scripts: [built(app.metafile, 'lab')],
    }),
  );
}

/** The licence of every npm package that ends up in the site. The Python ones are inside `client.zip`. */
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
  const python = readFileSync(from('client/requirements.txt'), 'utf8').match(/^[\w.-]+==\S+/gm)!;
  const intro = [
    'Software used by the OzarLand labs, with its licences.',
    '',
    'The Python packages below run in the page. Their licence texts are in runtime/<version>/client.zip,',
    'in the folder "<package>.dist-info" of each. psutil and setuptools are not included.',
    'Pyodide is distributed under the Mozilla Public License 2.0; its source is at https://github.com/pyodide/pyodide.',
    '',
    ...python,
  ].join('\n');
  return [intro, ...parts].join('\n\n\n');
}
write('licences.txt', licences());
write('.nojekyll', '');
console.log(`site/: ${labs.length} lab(s), client ${runtime}, about ${megabytes} MB for a first visit`);
