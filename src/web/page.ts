/** The HTML around the labs. Used by the build only. */
import { STAGES, bar, turn } from './stages.ts';
import type { Place } from './stages.ts';

export const escape = (text: string) =>
  text.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

/** Where the site is published: search engines want whole addresses. */
export const ADDRESS = 'https://labs.ozarland.com/';

const REPOSITORY = 'https://github.com/OzarLand/ozarland-labs';

export interface Layout {
  /** From the page to the root of the site, such as `../../`. */
  root: string;
  /** The page from the root of the site, such as `labs/first-vm/`; empty for the home page. */
  place: string;
  title: string;
  description: string;
  body: string;
  bodyClass: string;
  styles: string[];
  /** Scripts of the page, as modules. */
  scripts: string[];
}

// `unsafe-inline` for styles only: the terminal writes its own style elements.
const POLICY = [
  "default-src 'none'",
  "script-src 'self' 'wasm-unsafe-eval'",
  "worker-src 'self'",
  "connect-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self'",
  "font-src 'self'",
  "base-uri 'none'",
  "form-action 'none'",
].join('; ');

export function layout({ root, place, title, description, body, bodyClass, styles, scripts }: Layout): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${POLICY}">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escape(title)}</title>
<meta name="description" content="${escape(description)}">
<link rel="canonical" href="${ADDRESS}${place}">
<meta name="theme-color" content="#04101e">
<meta property="og:site_name" content="OzarLand labs">
<meta property="og:type" content="website">
<meta property="og:title" content="${escape(title)}">
<meta property="og:description" content="${escape(description)}">
<meta property="og:url" content="${ADDRESS}${place}">
<link rel="icon" href="${root}assets/favicon.svg" type="image/svg+xml">
${styles.map((s) => `<link rel="stylesheet" href="${root}${s}">`).join('\n')}
${scripts.map((s) => `<script type="module" src="${root}${s}"></script>`).join('\n')}
</head>
<body class="${bodyClass}">
${body}
</body>
</html>
`;
}

/** What stays at the old address of a lab. */
export const movedTo = (lab: string) => `<!doctype html>
<html lang="en">
<meta charset="utf-8">
<title>This lab has moved · OzarLand labs</title>
<meta name="robots" content="noindex">
<link rel="canonical" href="${ADDRESS}labs/${lab}/">
<meta http-equiv="refresh" content="0; url=../${lab}/">
<p><a href="../${lab}/">This lab has moved.</a></p>
</html>
`;

export interface LabSummary {
  id: string;
  title: string;
  summary: string;
  level: string;
  minutes: number;
  releases: string[];
}

export const facts = (lab: LabSummary) =>
  (lab.level === 'playground' ? 'no exercise' : `${lab.level} · about ${lab.minutes} minutes`) +
  ` · OpenStack ${lab.releases.join(', ')}`;

/** A path as its page shows it. */
export interface PathSummary {
  id: string;
  order: number;
  title: string;
  for: string;
  summary: string;
  intro: string;
  real: string;
  parts: { title: string; stage: string; summary: string; labs: { number: number; title: string; lab?: string }[] }[];
}

const labsOf = (parts: PathSummary['parts']) => parts.flatMap((p) => p.labs.flatMap(({ lab }) => (lab ? [lab] : [])));

/** How many labs there are. The script of the page adds how many are done. */
const size = (parts: PathSummary['parts']) => {
  const labs = labsOf(parts);
  return `<p class="facts" data-labs="${labs.join(' ')}">${labs.length} labs</p>`;
};

const card = (lab: LabSummary, root = '', number = '') => `<li><a class="card" data-lab="${lab.id}" href="${root}labs/${lab.id}/">
<h3>${number}${escape(lab.title)}</h3>
<p>${escape(lab.summary)}</p>
<p class="facts">${escape(facts(lab))}</p>
</a></li>`;

/** `art` gives the address of a picture of the site. */
export function homeBody(all: LabSummary[], paths: PathSummary[], art: (name: string) => string): string {
  const ways = STAGES.flatMap(({ id, name, can, number }) =>
    paths.flatMap((path) => {
      const parts = path.parts.filter((part) => part.stage === id);
      if (!parts.length) return [];
      return `<li><a class="way" href="paths/${path.id}/#${id}">
<p class="for">Stage ${number}</p>
<h3>${name}</h3>
<p>${escape(can)}</p>
<ol>${parts.map((part) => `<li>${escape(part.title)}</li>`).join('')}</ol>
${size(parts)}
</a></li>`;
    }),
  );
  const free = all.filter((lab) => lab.level === 'playground').map((lab) => card(lab));
  return `${bar('')}
<main class="home wrap prose">
<div class="hero">
<div>
<h1>Practise OpenStack in your browser</h1>
<p class="lead">Type real <code>openstack</code> commands on a small cloud that lives in this page. Nothing to install, no
account, no bill. The labs are <a href="#what-is-real">in beta</a>.</p>
</div>
<img src="${art('services')}" alt="The services of OpenStack, such as Nova, Neutron and Keystone, linked by lines of light above a dark data centre, with four compute servers below." width="1300" height="866">
</div>
<section>
<h2>The labs, stage by stage</h2>
<p>They follow <a href="https://ozarland.com/#path">the path of OzarLand</a>. Start with the first one if you are new to OpenStack.</p>
<ul class="ways">
${ways.join('\n')}
</ul>
</section>
<section>
<h2>Or do as you like</h2>
<ul class="cards">
${free.join('\n')}
</ul>
</section>
<section>
<h2 id="what-is-real">What is real, and what is not</h2>
<ul class="truth">
<li><strong>The client is real.</strong> It is <code>python-openstackclient</code>, the one operators use, running in your
browser.</li>
<li><strong>The cloud is simulated.</strong> It follows the rules and the messages read in the code of OpenStack. It has
not been compared with a real cloud yet.</li>
<li><strong>The VMs are empty.</strong> <code>ping</code> and <code>ssh</code> tell you if the way to a VM is open, but
there is no system inside to log in to.</li>
</ul>
<p>Your progress stays in this browser. The page sends nothing about you to anyone.</p>
</section>
</main>
<footer class="home-footer"><div class="wrap">${links('')}</div></footer>`;
}

/** The page of a path: its labs in their order, those to come included. */
/** The page GitHub Pages serves for an address that does not exist. It can be asked from any depth: its links start at `/`. */
export function lostBody(): string {
  return `${bar('/')}
<main class="home wrap prose">
<h1>This page does not exist</h1>
<p class="lead">The address may have changed, or the link may be wrong.</p>
<ul>
<li><a href="/">All the labs</a></li>
<li><a href="https://ozarland.com/path/">The path, stage by stage</a></li>
<li><a href="https://ozarland.com/search/">Search the OzarLand sites</a></li>
</ul>
</main>`;
}

export function pathBody(path: PathSummary, labs: LabSummary[]): string {
  const root = '../../';
  const step = ({ number, title, lab }: PathSummary['parts'][number]['labs'][number]) => {
    const found = labs.find((l) => l.id === lab);
    return found ? card(found, root, `${number}. `) : `<li class="soon"><h3>${number}. ${escape(title)}</h3>\n<p class="facts">Not written yet</p></li>`;
  };
  const sections = STAGES.flatMap(({ id, name, number, url }) => {
    const parts = path.parts.filter((part) => part.stage === id);
    if (!parts.length) return [];
    const inside = parts.map(
      (part) => `<h3>${escape(part.title)}</h3>
<p>${escape(part.summary)}</p>
${part.labs.length ? `<ul class="cards">\n${part.labs.map(step).join('\n')}\n</ul>` : ''}`,
    );
    return `<section id="${id}">
<h2>${name}</h2>
<p><a href="${url}">Stage ${number} of the path</a>: these labs, with the pages to read between them.</p>
${inside.join('\n')}
</section>`;
  });
  return `${bar(root, new Set(path.parts.map((part) => part.stage)).size === 1 ? path.parts[0]!.stage : undefined)}
<main class="home wrap prose">
<p class="crumb"><a href="${root}">All the labs</a></p>
<h1>${escape(path.title)}</h1>
${size(path.parts)}
<div class="intro">
${path.intro}</div>
${sections.join('\n')}
<section>
<h2>What is real, and what is not</h2>
<div class="truth">
${path.real}</div>
</section>
</main>
<footer class="home-footer"><div class="wrap">${links(root)}</div></footer>`;
}

const links = (root: string) => `<div class="links">
<a href="${root || './'}">All the labs</a>
<a href="${REPOSITORY}">Source and issues</a>
<a href="${root}licences.txt">Licences of the software used</a>
<span>OzarLand is a community project, not affiliated with the OpenInfra Foundation.</span>
</div>`;

export interface LabPage extends LabSummary {
  start: string;
  end: string;
  objectives: unknown[];
  solution: string[];
  causes: { id: string; explain: string; solution: string[] }[];
  learn_more: { title: string; url: string }[];
  /** The lab to propose after this one. */
  next: LabSummary | undefined;
  /** The path that it belongs to, and its place there. */
  path?: { id: string; title: string; number: number };
  /** Its place in the path of OzarLand. */
  place?: Place;
  /** What the terminal starts. */
  program: string;
  /** Title of the drawing. */
  drawing: string;
  /** Megabytes to download the first time, as sent over the network. */
  megabytes: number;
  data: unknown;
}

const commands = (lines: string[]) => `<pre><code>${lines.map(escape).join('\n')}</code></pre>`;

/** The objectives, then the help in the order a learner should ask for it: hints, reading, solution. */
function exercise(lab: LabPage): string {
  const links = lab.learn_more.map((l) => `<li><a href="${escape(l.url)}" target="_blank" rel="noopener">${escape(l.title)}</a></li>`);
  const academy = lab.learn_more.every((l) => l.url.startsWith('https://academy.ozarland.com/'));
  const reading = links.length ? `<details><summary>${academy ? 'Read about it in the Academy' : 'Read more about it'}</summary>\n<ul>${links.join('')}</ul>\n</details>` : '';
  // With several causes, the script shows the part of the one that is hidden in this cloud.
  const solutions = lab.causes.length
    ? lab.causes.map((c) => `<div data-cause="${c.id}" hidden>${commands(c.solution)}</div>`).join('\n')
    : lab.solution.length
      ? commands(lab.solution)
      : '';
  const next = lab.place
    ? `<p class="next">Next: <a href="${escape(lab.place.after.url)}">${escape(lab.place.after.title)}</a></p>`
    : lab.next
    ? `<p class="next">Next: <a href="../${lab.next.id}/">${escape(lab.next.title)}</a></p>`
    : lab.path
      ? `<p class="next">The next lab is not written yet. <a href="../../paths/${lab.path.id}/">Back to the path</a></p>`
      : '';
  const naming = `<div id="naming">
<h2>It works again. Which cause was it?</h2>
<div id="causes" class="choices"></div>
</div>
<div id="lesson" hidden>
${lab.causes.map((c) => `<div data-cause="${c.id}" hidden>\n${c.explain}</div>`).join('\n')}
${lab.end}
<p><button type="button" class="primary" id="another">Try again with another cause</button></p>
${next}
</div>`;
  return `<h2>Your objectives <span id="count" class="count"></span></h2>
<ul id="objectives" class="objectives"></ul>
${reading}
${solutions && `<details id="solution"><summary>Show the solution</summary>\n${solutions}\n</details>`}
<section id="end" class="end" hidden>
${lab.causes.length ? naming : `${lab.end}\n${next}`}
</section>`;
}

export function labBody(lab: LabPage): string {
  const root = '../../';
  // `<` is written so that no text of a lab can close the script element.
  const data = JSON.stringify(lab.data).replaceAll('<', '\\u003c');
  const tabs =
    '<nav class="tabs"><button type="button" data-show="lab">Lab</button><button type="button" data-show="terminal">Terminal</button></nav>';
  const erase = (id: string, text: string) => `<button type="button" class="link" id="${id}">${text}</button>`;
  return `${bar(root, lab.place?.stage.id)}
${tabs}
<main class="lab">
<article class="text prose">
${lab.place ? `<p class="crumb"><a href="${lab.place.stage.url}">Stage ${lab.place.stage.number}, ${lab.place.stage.name}</a>${lab.place.subject ? ` · ${escape(lab.place.subject)}` : ''} · step ${lab.place.step} of ${lab.place.of}</p>` : lab.path ? `<p class="crumb"><a href="${root}paths/${lab.path.id}/">${escape(lab.path.title)}</a> · lab ${lab.path.number}</p>` : ''}
<h1>${escape(lab.title)}</h1>
<p class="facts">${escape(facts(lab))}</p>
${lab.start}
${lab.objectives.length ? exercise(lab) : ''}
<p class="again">${erase('again', 'Start over')}
<span id="sure" hidden>Erase this cloud and your progress?
${lab.causes.length ? `${erase('sure-yes', 'Yes, with the same cause')} ${erase('sure-other', 'Yes, with another cause')}` : erase('sure-yes', 'Yes, erase')}
${erase('sure-no', 'No')}</span></p>
${lab.place ? turn(lab.place) : ''}
<footer>${links(root)}</footer>
</article>
<section class="bench" aria-label="Terminal and cloud">
<div class="screen">
<div class="scroll"><div id="terminal"></div></div>
<form id="editor" class="editor" hidden>
<p id="editor-path" class="path"></p>
<textarea id="editor-text" aria-labelledby="editor-path" spellcheck="false" autocapitalize="off" autocomplete="off" wrap="off"></textarea>
<p><button type="submit" class="primary">Save and close</button> <button type="button" id="editor-close" class="link">Close without saving</button></p>
</form>
<div id="start" class="start">
<p>${lab.program === 'the terminal' ? 'A simulated terminal starts inside this page.' : `The real <code>${lab.program}</code> starts inside this page.`}</p>
<button type="button" id="start-button" class="primary" disabled>Start</button>
<progress id="start-bar" max="1" value="0" hidden></progress>
<p id="start-status" class="small">About ${lab.megabytes} MB to download the first time. Your browser keeps it for the next visits.</p>
<p id="slow" class="slow" hidden>This is slower than usual. The connection may be slow, or the browser may be slowing down
the kind of code this page needs. In Microsoft Edge, that is the setting “Enhance your security on the web”: open
Settings, then Privacy, search, and services, and add this site to its exceptions.</p>
</div>
</div>
<div class="keys-row" aria-label="Keys that a phone keyboard does not have">
<button type="button" data-key="tab">Tab</button><button type="button" data-key="up" aria-label="Previous command">↑</button><button type="button" data-key="down" aria-label="Next command">↓</button><button type="button" data-key="left" aria-label="Left">←</button><button type="button" data-key="right" aria-label="Right">→</button><button type="button" data-key="stop">Ctrl-C</button>
</div>
<h2 class="map-title">${lab.drawing}</h2>
<div id="map" class="map"></div>
<p class="small">Simulated cloud: not yet compared with a real one. <a href="${REPOSITORY}/issues">Tell us what differs.</a></p>
</section>
</main>
<button type="button" id="toast" class="toast" hidden>All objectives met. See what happened</button>
<p id="announce" class="unseen" role="status"></p>
<script type="application/json" id="lab-data">${data}</script>`;
}
