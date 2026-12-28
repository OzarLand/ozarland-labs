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
  `${lab.level} · about ${lab.minutes} minutes · OpenStack ${lab.releases.join(', ')}`;

export function homeBody(labs: LabSummary[]): string {
  const cards = labs
    .map(
      (lab) => `<li><a class="card" href="labs/${lab.id}/">
<h2>${escape(lab.title)}</h2>
<p>${escape(lab.summary)}</p>
<p class="facts">${escape(facts(lab))}</p>
</a></li>`,
    )
    .join('\n');
  return `<header class="top"><a class="brand" href="https://ozarland.com/">OzarLand</a><span class="tag">Prototype</span></header>
<main class="home prose">
<h1>OpenStack labs, in your browser</h1>
<p>Type real <code>openstack</code> commands on a small cloud that lives in this page. Nothing to install, no account, no
bill.</p>
<ul class="cards">
${cards}
</ul>
<h2>What is real, and what is not</h2>
<ul>
<li><strong>The client is real.</strong> It is <code>python-openstackclient</code>, the one operators use, running in your
browser.</li>
<li><strong>The cloud is simulated.</strong> It follows the rules and the messages read in the code of OpenStack. It has
not been compared with a real cloud yet.</li>
<li><strong>The VMs are empty.</strong> There is no system inside, so you cannot log in to them.</li>
</ul>
<p>Your progress stays in this browser. The page sends nothing about you to anyone.</p>
</main>
${footer('')}`;
}

export const footer = (root: string) => `<footer>
<a href="${REPOSITORY}">Source and issues</a>
<a href="${root}licences.txt">Licences of the software used</a>
<span>OzarLand is a community project, not affiliated with the OpenInfra Foundation.</span>
</footer>`;

export interface LabPage extends LabSummary {
  start: string;
  end: string;
  solution: string[];
  /** Megabytes to download the first time, as sent over the network. */
  megabytes: number;
  data: unknown;
}

export function labBody(lab: LabPage): string {
  const root = '../../';
  // `<` is written so that no text of a lab can close the script element.
  const data = JSON.stringify(lab.data).replaceAll('<', '\\u003c');
  return `<header class="top">
<a class="brand" href="${root}">OzarLand labs</a><span class="tag">Prototype</span>
<nav class="tabs"><button type="button" data-show="lab">Lab</button><button type="button" data-show="terminal">Terminal</button></nav>
</header>
<main class="lab">
<article class="text prose">
<h1>${escape(lab.title)}</h1>
<p class="facts">${escape(facts(lab))}</p>
${lab.start}
<h2>Your objectives <span id="count" class="count"></span></h2>
<ul id="objectives" class="objectives"></ul>
<details><summary>Show the solution</summary>
<pre><code>${lab.solution.map(escape).join('\n')}</code></pre>
</details>
<section id="end" class="end" hidden>
${lab.end}
</section>
<p class="again"><button type="button" class="link" id="again">Start over</button>
<span id="sure" hidden>Erase this cloud and your progress?
<button type="button" class="link" id="sure-yes">Yes, erase</button>
<button type="button" class="link" id="sure-no">No</button></span></p>
${footer(root)}
</article>
<section class="bench" aria-label="Terminal and cloud">
<div class="screen">
<div class="scroll"><div id="terminal"></div></div>
<div id="start" class="start">
<p>The real <code>openstack</code> client starts inside this page.</p>
<button type="button" id="start-button" class="primary">Start the lab</button>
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
<h2 class="map-title">Your cloud</h2>
<div id="map" class="map"></div>
<p class="small">Simulated cloud: not yet compared with a real one. <a href="${REPOSITORY}/issues">Tell us what differs.</a></p>
</section>
</main>
<button type="button" id="toast" class="toast" hidden>All objectives met. See what happened</button>
<p id="announce" class="unseen" role="status"></p>
<script type="application/json" id="lab-data">${data}</script>`;
}
