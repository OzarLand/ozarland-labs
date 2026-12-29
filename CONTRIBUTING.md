# Contributing

Thank you for helping. The most useful contribution today needs no code.

## Tell us what differs from a real cloud

Run a command of the lab on your own cloud and in the lab. If the answers differ in a way that would mislead a learner,
open an issue with:

- the command, and both answers;
- your OpenStack release, and the version of your client (`openstack --version`).

Remove addresses, names and identifiers that belong to your organisation.

## Record a real cloud

One recording checks more than thirty answers of the simulated cloud at once. You need the `openstack` command, signed in
to a **test** project, and Python 3.9 or later:

```
curl -O https://raw.githubusercontent.com/OzarLand/ozarland-labs/main/tools/record.py
python3 record.py --release 2026.1 --image cirros --flavor m1.tiny --external public
```

Give your own image, flavor and external network. The script shows what it will do and waits for your yes. It creates a
network, a router, a security group, a key pair, a floating IP and a VM, all named `ozl-rec-…`, then removes
them. If something is left, it says what, and how to remove it.

It sends nothing. The file `recording.json` keeps the names of the fields, a few values that are the same everywhere, and
the error messages without addresses, identifiers and account names. **Read it before you share it**, then open a pull
request that adds it to `recordings/`, or attach it to an issue.

To compare a recording with the simulated cloud:

```
npm run compare -- recordings/your-file.json
```

## Write or fix a lab

A lab is a folder of `labs/`, without code:

- `lab.yaml`: title, objectives, hints, solution, and attempts that must not pass. [The schema](schemas/lab.schema.json)
  describes each field. `changes` adapts a cloud of `clouds/` to the lab.
- `start.en.md`: what the learner reads first. Commands in a code block get a button that puts them in the terminal.
- `end.en.md`: what the learner reads once every objective is met.

An objective is either a `check`, a state of the cloud to reach, or a `question`, something to find out. A question names
the command that shows its answer, and the tests run it. An objective with `keep: true` is met from the start, and must
stay so.

To hide a fault, list several `causes`. Each one has its own changes to the cloud, its explanation and its solution. They
must share the same symptom, and `start.en.md` must not favour one of them.

A lab can also break a compute host: give it a `fault` in the list `hosts`. [The schema](schemas/cloud.schema.json) names
the faults. The learner reaches the hosts only when the cloud has `admin: true`. The list `storage_hosts` adds the host of
Cinder, and `volumes` the disks, whose detach can be left unfinished (`detach`). `leftover_allocations` makes Placement
count a VM that is no longer there.

`control_hosts` adds the control host, and makes the terminal a deploy host: `/etc/kolla`, the inventory `multinode` and
the real `kolla-ansible`. The build deploys Nova once on the hosts of the lab, and the learner starts from there.

`deploy_host` says how far this work has gone. With `servers: empty`, the hosts are new and there is no cloud yet;
`commands` lists what `kolla-ansible` can do to them, and `prepared` means that `bootstrap-servers` ran.
`kolla_ansible: venv` lets the learner install it, `active` finds it installed; `inventory` and `configuration` are absent,
the examples, or ready. `clouds/three-servers.yaml` is the start of the path about Kolla-Ansible.

`clouds/city.yaml` is the same cloud in use, with VMs: `in_service` runs `deploy` and `post-deploy`, and all the labs on
this cloud share the result. A lab then adds what happened since: `files` that wait on the deploy host, a file `edited` on a
server, `new_builds` in the registry, `new_disks` in a server, a `certificate` that ends soon, a `past` (files and commands of
colleagues, which the real `kolla-ansible` plays when the site is built), `containers` that someone stopped, the `fault` of a host. `new_servers` are bare servers that wait beside the cloud, and that
`multinode` does not name yet.

This cloud also has the network of a real one: the bridges that Kolla-Ansible makes, the cards that they hold, and what Neutron knows of
them (`src/engine/switches.ts`). `outside` is on the second card of the servers. `cables` adds other networks, on a card or on a VLAN,
and `more_cards` adds a card to a server. A network with a `physical_network`, and a `vlan`, is on a cable. `road_mtu` is the biggest packet that the switch between
the servers lets pass (`src/engine/mtu.ts`).

`hardware` gives the machines behind the hosts: a serial number, memory modules, and `faults` that their BMC writes in its log
(`src/engine/hardware.ts`). The learner calls `remote-hands` to change a part, install a system again or replace a server by one of the `spares`.
`timeline` lists events, days apart: `calendar next` goes to the next one. A part that gave a warning and that nobody changed fails 60 days later.

`ceph` puts a Ceph cluster beside the cloud, on three servers of its own or more (`src/engine/ceph.ts`): with `prepared`, the pools and the users
of OpenStack are there, and `faults` says what went wrong before the learner came. `array` puts a storage array there (`src/engine/array.ts`).
The array and its program `array` are invented, because each maker has its own. Glance, Cinder and Nova use them only as far as the files that
Kolla-Ansible wrote say so (`src/engine/backends.ts`). `clouds/city-ceph.yaml` is the city with its storage in Ceph, and
`clouds/city-storage.yaml` adds the array.

`nodes` gives the system and the network under the servers (`src/engine/node.ts`, `clouds/racked-servers.yaml`): `cards` with the switch
at the end of their cable (`plug: servers` or `outside`, `broken` for a dead cable), `files` such as `/etc/netplan/60-city.yaml`,
`/etc/default/grub` or `/etc/sysctl.conf`, a `drift` of the clock, `virtualization: false` for a firmware that hides it. The files make the network, as `netplan`
does (`src/engine/netplan.ts`): what it cannot simulate is refused. The learner enters by `ssh`, or by the console when the network is gone
(`ipmitool -I lanplus -H compute-1-bmc sol activate`), and pulls cables with `remote-hands unplug`. Kolla-Ansible then finds the interfaces that the learner made.

`clouds/three-controllers.yaml` is the city with three hosts in `control_hosts` (`src/engine/cluster.ts`): one has the shared address, the
database and the queues need a majority, and a router stays where it is. The `fault` of one of them is `no-power` (it is dead) or
`turned-off-and-on`. An objective looks at the resource `control`: who has the `address`, how many servers answer in the `database` and for the
`queues`, and what was `lost` at least once (`api`, `messages`, `router`).

A file of `paths/` puts labs in an order. Each has its own page. Every lab belongs to one, the playground excepted. A step
without `lab` is one to come. The `stage` of a part is its stage in [the path of OzarLand](https://ozarland.com/#path): the
home page shows the labs stage by stage.

The path crosses the five sites and mixes labs with pages to read. It is `src/web/path.json`, a copy of
[`site/path.json`](https://github.com/OzarLand/ozarland/blob/main/site/path.json) of OzarLand/ozarland, as `src/web/bar.css` is
of its bar. To give a new lab its place, change the original, then copy it here. Until then, the lab only knows its neighbours
in its file of `paths/`.

**A diagram** says in one look what a paragraph says slowly. It is a block of code named `diagram` in `start.en.md` or `end.en.md`, in
YAML: rows of boxes and arrows, from top to bottom. A row can hold several boxes side by side, and a box can hold rows. Its shape is
in `schemas/diagram.schema.json`:

```yaml
alt: "ping goes from your computer to the VM."   # the same thing in words, for people who do not see it
rows:
  - { box: Your computer, kind: person }
  - { arrow: "`ping`" }
  - box: The network
    kind: network
    in: [{ box: The VM, note: "`10.0.0.14`", kind: vm }]
```

One diagram, one idea, seven boxes at most. It never gives an answer away: in a lab with causes, it shows the healthy cloud.

The learner can go inside a VM that has `open: true`, with a few commands that look at its network. Outside the cloud,
there are only `mirror.example.com` and a DNS server, `192.0.2.53`.

The rules:

- English, short sentences, one idea per lab.
- An objective describes a result in the cloud, never a command to type.
- Hints go from general to precise. The last one is nearly the answer.
- Say what is different on a real cloud.
- If the lab needs something the cloud does not simulate, open an issue first.

## Change the simulated cloud

- A rule or a message comes from the code or the documentation of the release the cloud plays. Say where in the pull
  request (`nova/exception.py`, for example).
- What is not simulated must be refused with `notSimulated`, or a 501 that names the option.
- Add a test in `tests/unit/`.

## Before a pull request

```
npm run typecheck
npm test
npm run check-labs
npm run build
npm run test:browser
```

The last one uses the Chrome of your machine.

## Update the client

Change `client/requirements.in`, then write the pinned list again. The date keeps the versions of that time together:

```
cd client
uv pip compile requirements.in --python-version 3.14 --exclude-newer 2026-04-15 --generate-hashes -o requirements.txt
```

`kolla-requirements.txt` pins Ansible and Kolla-Ansible. `client/pack.py` keeps only the parts of the collections that
the roles in use need; a role that needs another one says so when it runs. `openstack.kolla` is not on PyPI:
`tools/build-client.ts` pins it to a commit.

`cryptography`, `cffi`, `msgpack`, `pyyaml` and `wrapt` contain compiled code: they come from Pyodide, in its version.
