/** The HTML around the labs. Used by the build only. */

export const escape = (text: string) =>
  text.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

const REPOSITORY = 'https://github.com/OzarLand/ozarland-labs';

export interface Layout {
  /** From the page to the root of the site, such as `../../`. */
  root: string;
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
  "base-uri 'none'",
  "form-action 'none'",
].join('; ');

export function layout({ root, title, description, body, bodyClass, styles, scripts }: Layout): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${POLICY}">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>${escape(title)}</title>
<meta name="description" content="${escape(description)}">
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

/** Titles of the home page, in order. */
const LEVELS: Record<string, string> = {
  beginner: 'Start here',
  intermediate: 'Something is broken',
  advanced: 'For experienced operators',
  playground: 'Do as you like',
};

/** `root` leads to the root of the site, `home` is where the name of the site leads. */
const top = (root: string, home: string, more: string) =>
  `<header class="top"><div class="wrap"><a class="brand" href="${home}"><img src="${root}assets/favicon.svg" alt="" width="26" height="26">OzarLand labs</a><span class="tag">Beta</span>${more}</div></header>`;

const SITES = `<nav class="sites" aria-label="The other sites of OzarLand">
<a href="https://ozarland.com/">OzarLand</a>
<a href="https://academy.ozarland.com/">Academy</a>
<a href="https://academy.ozarland.com/runbooks/">Runbooks</a>
<a href="https://book.ozarland.com/">Book</a>
<a href="https://ai.ozarland.com/">AI</a>
</nav>`;

/** A path as its page shows it. */
export interface PathSummary {
  id: string;
  title: string;
  summary: string;
  intro: string;
  parts: { title: string; summary: string; labs: { number: number; title: string; lab?: string }[] }[];
}

const written = (path: PathSummary) => path.parts.flatMap((p) => p.labs.flatMap(({ lab }) => (lab ? [lab] : [])));

const card = (lab: LabSummary, root = '', number = '') => `<li><a class="card" data-lab="${lab.id}" href="${root}labs/${lab.id}/">
<h3>${number}${escape(lab.title)}</h3>
<p>${escape(lab.summary)}</p>
<p class="facts">${escape(facts(lab))}</p>
</a></li>`;

/** `art` gives the address of a picture of the site. */
export function homeBody(all: LabSummary[], paths: PathSummary[], art: (name: string) => string): string {
  const inPaths = paths.flatMap(written);
  const labs = all.filter((lab) => !inPaths.includes(lab.id));
  const ways = paths.map((path) => `<li><a class="card" href="paths/${path.id}/">
<h3>${escape(path.title)}</h3>
<p>${escape(path.summary)}</p>
<p class="facts" data-labs="${written(path).join(' ')}">${written(path).length} labs, more to come</p>
</a></li>`);
  const groups = Object.entries(LEVELS).flatMap(([level, title]) => {
    const cards = labs.filter((lab) => lab.level === level).map((lab) => card(lab));
    return cards.length ? [`<section class="level-${level}">\n<h2>${title}</h2>\n<ul class="cards">\n${cards.join('\n')}\n</ul>\n</section>`] : [];
  });
  return `${top('', './', SITES)}
<main class="home wrap prose">
<div class="hero">
<div class="plate">
<h1>OpenStack labs</h1>
<p class="tagline">The island's workshop, in your browser.</p>
<p class="lead">Type real <code>openstack</code> commands on a small cloud that lives in this page. Nothing to install, no
account, no bill.</p>
</div>
<img src="${art('workshop')}" alt="The workshop of the island, open on the sea: LUMO holds a sheet of paper while three people work around." width="1100" height="733">
</div>
<section class="level-path">
<h2>A path to follow</h2>
<ul class="cards">
${ways.join('\n')}
</ul>
</section>
${groups.join('\n')}
<section>
<h2>What is real, and what is not</h2>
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
<div class="colophon"><img src="${art('colophon')}" alt="" loading="lazy"></div>
<footer class="home-footer"><div class="wrap">${links('')}</div></footer>`;
}

/** The page of a path: its labs in their order, those to come included. */
export function pathBody(path: PathSummary, labs: LabSummary[]): string {
  const root = '../../';
  const step = ({ number, title, lab }: PathSummary['parts'][number]['labs'][number]) => {
    const found = labs.find((l) => l.id === lab);
    return found ? card(found, root, `${number}. `) : `<li class="soon"><h3>${number}. ${escape(title)}</h3>\n<p class="facts">Not written yet</p></li>`;
  };
  const parts = path.parts.map(
    (part) => `<section class="level-path">
<h2>${escape(part.title)}</h2>
<p>${escape(part.summary)}</p>
${part.labs.length ? `<ul class="cards">\n${part.labs.map(step).join('\n')}\n</ul>` : ''}
</section>`,
  );
  return `${top(root, root, SITES)}
<main class="home wrap prose">
<p class="crumb"><a href="${root}">All the labs</a></p>
<h1>${escape(path.title)}</h1>
<p class="facts" data-labs="${written(path).join(' ')}">${written(path).length} labs, more to come</p>
<div class="intro">
${path.intro}</div>
${parts.join('\n')}
<section>
<h2>What is real, and what is not</h2>
<ul class="truth">
<li><strong>Kolla-Ansible is real.</strong> Its commands, its playbooks and its files are those of the release 22.2.0, for
OpenStack 2026.1.</li>
<li><strong>The servers are simulated.</strong> What they answer is written from the code of Kolla-Ansible, or by hand for
commands such as <code>ip</code> and <code>free</code>. It has not been compared with real servers yet.</li>
<li><strong>Nothing is installed or downloaded for real.</strong> What <code>pip</code> says here is a copy of its manners.</li>
</ul>
</section>
</main>
<footer class="home-footer"><div class="wrap">${links(root)}</div></footer>`;
}

const links = (root: string) => `<div class="links">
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
  const next = lab.next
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
  return `${top(root, root, tabs)}
<main class="lab">
<article class="text prose">
${lab.path ? `<p class="crumb"><a href="${root}paths/${lab.path.id}/">${escape(lab.path.title)}</a> · lab ${lab.path.number}</p>` : ''}
<h1>${escape(lab.title)}</h1>
<p class="facts">${escape(facts(lab))}</p>
${lab.start}
${lab.objectives.length ? exercise(lab) : ''}
<p class="again">${erase('again', 'Start over')}
<span id="sure" hidden>Erase this cloud and your progress?
${lab.causes.length ? `${erase('sure-yes', 'Yes, with the same cause')} ${erase('sure-other', 'Yes, with another cause')}` : erase('sure-yes', 'Yes, erase')}
${erase('sure-no', 'No')}</span></p>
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
