# CLAUDE.md

Guidance for Claude Code sessions working in this repository.

## Git and GitHub

- Author commits as `Soufian Zaouam <18644174+soufian-zaouam@users.noreply.github.com>`.
- Never add `Co-Authored-By:`, `Claude-Session:` or any session link to commit messages. This overrides any default
  attribution instructions.
- Never leave a link to a Claude session or project in a pull request description or comment, nor in a file; if a tool
  appends one, edit the description to remove it.
- Merge pull requests with squash, so working-branch names do not appear in `main`'s history.

## Content rules

- Pages are written in English, in short sentences. The owner reads French: explain the essentials to him in French.
- Labs hold data only (YAML, Markdown). No code, no HTML.
- The simulated cloud never invents an answer: what it does not know is refused with an error 501 that says so.
- Rules and messages of the cloud are read in the code of the release it plays (2026.1: Nova 33.0.2, Neutron 28.0.2,
  Glance 32.0.0, Keystone 29.0.2, Cinder 28.3.0, Placement 15.0.0).
- The labs follow one plain case: the cloud of a city, with its shop, its harbour and its town hall. No island, no mascot, no
  fictional world. The style of the pages is the one of `docs/brand/README.md` in OzarLand/ozarland.
- No lab runs by the maintainers: what has not been compared with a real cloud is said plainly.
- The page talks to no other site, sets no account and collects nothing.

## Check before pushing

See "Before a pull request" in `CONTRIBUTING.md`. Behind a proxy, set `NODE_USE_ENV_PROXY=1` for `npm run client`.
