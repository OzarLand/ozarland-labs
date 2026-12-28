# OzarLand labs

Practise OpenStack in your browser: the real `openstack` client, in front of a simulated cloud. Nothing to install, no
account, no server.

**Status: prototype.** One lab, [Create your first VM](labs/first-vm/). The simulated cloud follows rules and messages
read in the code of OpenStack 2026.1. It has not been compared with a real cloud yet.

## How it works

```
page ── terminal ── simulated bash ──┐
  │                                  │  web worker
  │                          the real openstack client (Python, in WebAssembly)
  │                                  │  HTTP requests that never leave the page
  └── objectives ◄── state ◄── simulated cloud (TypeScript)
```

- **The client is real.** `python-openstackclient` 9.0.0 runs in [Pyodide](https://pyodide.org/). Its commands, options,
  tables and errors are its own.
- **The cloud is simulated.** [`src/engine/`](src/engine/) answers the API of Keystone, Glance, Nova and Neutron from a
  state kept in memory. A request it does not know gets an error that says so; it never invents an answer.
- **Objectives look at the cloud, not at the keyboard.** Any way to reach the result is right.
- **Nothing is sent.** Progress stays in the browser. The site is a set of files on GitHub Pages.

| Folder | What it holds |
| --- | --- |
| `labs/` | The labs: YAML and Markdown, no code |
| `clouds/` | The clouds the labs start from |
| `schemas/` | The shape of those files |
| `client/` | The pinned client, and what makes it run in a browser |
| `src/engine/` | The simulated cloud |
| `src/shell/` | The shell and the command line |
| `src/checker/` | The objectives |
| `src/web/` | The page |

## What it does not do

- The VMs have no system inside: no `ssh`, no `ping`. The console text and the build times are invented.
- Key pairs, VMs, networks and subnets can be created. Images, flavors, routers and security groups can only be read.
  Volumes and floating IPs do not exist yet.
- On a line with several commands, the errors are shown after the results.

## Run it on your machine

You need Node.js 22.18 or later.

```
npm ci
npm run client    # downloads the pinned client, once
npm run build
npm run serve     # http://localhost:8080/ozarland-labs/
```

To change something, see [CONTRIBUTING.md](CONTRIBUTING.md).

## Licence

[Apache 2.0](LICENSE). The published site also carries the software listed in its `licences.txt`.

OzarLand is a community project. It is not affiliated with the OpenInfra Foundation or the OpenStack project.
