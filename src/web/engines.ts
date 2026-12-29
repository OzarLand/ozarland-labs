/** What search engines and assistants read: `robots.txt`, `sitemap.xml` and `llms.txt`. Used by the build only. */
import { ADDRESS, facts } from './page.ts';
import type { LabSummary, PathSummary } from './page.ts';

/** The same welcome as on the Academy. */
export const robots = () => `# OzarLand labs is open content (Apache-2.0): search engines, AI search and
# answer engines, and AI training crawlers are all welcome.

User-agent: *
Allow: /

Sitemap: ${ADDRESS}sitemap.xml
`;

/** `places` are the pages from the root of the site, such as `labs/first-vm/`. */
export const sitemap = (places: string[]) => `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${places.map((place) => `<url><loc>${ADDRESS}${place}</loc></url>`).join('\n')}
</urlset>
`;

export function llms(labs: LabSummary[], paths: PathSummary[]): string {
  const line = (lab: LabSummary) => `- [${lab.title}](${ADDRESS}labs/${lab.id}/): ${lab.summary} (${facts(lab)})`;
  const ways = paths.map((path) => {
    const parts = path.parts.flatMap((part) => {
      const found = part.labs.flatMap((step) => labs.filter((lab) => lab.id === step.lab));
      return found.length ? [`### ${part.title}\n\n${part.summary}\n\n${found.map(line).join('\n')}`] : [];
    });
    return [`## ${path.title}`, `${path.summary} Path: ${ADDRESS}paths/${path.id}/`, ...parts].join('\n\n');
  });
  const placed = new Set(paths.flatMap((path) => path.parts.flatMap((part) => part.labs.map((step) => step.lab))));
  const others = labs.filter((lab) => !placed.has(lab.id));
  return `# OzarLand labs

> Free OpenStack and Kolla-Ansible labs that run in the browser: type real commands on a small simulated cloud, with
> nothing to install and no account. Apache-2.0, by OzarLand (https://ozarland.com/).

The clients are the real ones: python-openstackclient, and kolla-ansible in the labs that deploy. The cloud is simulated:
it follows the rules and the messages read in the code of OpenStack, and has not been compared with a real cloud yet.
The lessons behind the labs are in the OzarLand Academy: https://academy.ozarland.com/llms.txt

${ways.join('\n\n')}
${others.length ? `\n## Other labs\n\n${others.map(line).join('\n')}\n` : ''}`;
}
