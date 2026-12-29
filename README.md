# OzarLand labs

Practise OpenStack in your browser: the real `openstack` client, in front of a simulated cloud. Nothing to install, no
account, no server.

**Status: beta.** It is online at <https://labs.ozarland.com/>. The simulated cloud follows rules and
messages read in the code of OpenStack 2026.1. It has not been compared with a real cloud yet:
[a recording of yours](CONTRIBUTING.md#record-a-real-cloud) would help.

The labs follow [the path of OzarLand](https://ozarland.com/#path), in stages: Use, then Deploy, Operate, Repair, and
Advanced. Two files put them in order, and a [playground](labs/playground/) has the same cloud without an exercise.

**[Use OpenStack](paths/use-openstack.yaml)**, for people who are new to it:

| Lab | What you do |
| --- | --- |
| 1. [Look around a cloud](labs/look-around/) | Answer five questions about a cloud you have never seen |
| 2. [Create your first VM](labs/first-vm/) | A key pair, a VM, and what the cloud did for you |
| 3. [Create a private network and its router](labs/private-network/) | A network, its addresses and its way out |
| 4. [Reach a VM from outside](labs/floating-ip/) | A floating IP and the security group rules that go with it |
| 5. [Give a VM a disk of its own](labs/own-disk/) | Volumes: plug one, make one bigger, and move it to another VM |
| 6. [A door for each role](labs/door-for-each/) | Two security groups instead of one that lets everyone in |
| 7. [The project is full](labs/over-quota/) | `Quota exceeded`: read the numbers, and find what nobody uses |
| 8. [Leave nothing behind](labs/tidy-up/) | Remove an application in an order that the cloud accepts |
| 9. [The cloud refuses your VM](labs/refused-vm/) | One command, four mistakes, and the messages as only help |
| 10. [A VM that nobody can reach](labs/unreachable-vm/) | Follow the packet; the page hides one of three faults |
| 11. [No valid host was found](labs/no-valid-host/) | As the administrator; one of three faults again |
| 12. [Open a bookshop, alone](labs/first-app/) | A network, two VMs, a volume and three doors, without the commands |

**[Deploy and run OpenStack](paths/kolla-ansible.yaml)**, for those who look after the servers. It uses Kolla-Ansible:

| Lab | What you do |
| --- | --- |
| 1. [Three empty servers](labs/kolla-servers/) | Look at what you have before you install anything |
| 2. [Install Kolla Ansible](labs/kolla-install/) | A virtual environment, the right release, its collections, the example files |
| 3. [Write the inventory](labs/kolla-inventory/) | Which server does what, and can Ansible speak to it |
| 4. [Choose the settings of the cloud](labs/kolla-configuration/) | Four settings of `globals.yml`, and the passwords |
| 5. [Prepare the servers](labs/kolla-bootstrap/) | Docker on three servers with one command, and how to read what Ansible says |
| 6. [The checks say no](labs/kolla-prechecks/) | `prechecks` refuses to go on: find why, and repair it. One of four faults |
| 7. [Deploy the cloud](labs/kolla-deploy/) | The whole cloud with one command, and the order that holds it together |
| 8. [Open the cloud](labs/kolla-open/) | The account of the administrator, a first image and network, and a VM that answers from outside |
| 9. [The morning tour](labs/kolla-morning/) | Four looks at a cloud in use, and one sick container. One of two faults |
| 10. [Change one setting of Nova](labs/kolla-setting/) | Write one setting, bring it to the hosts, check what restarted |
| 11. [Who restarts?](labs/kolla-restarts/) | A setting for one service only, with a prediction and a proof |
| 12. [Give the VMs disks of their own](labs/kolla-cinder/) | Add Cinder to a cloud in use: a service is more than its containers |
| 13. [Update one image](labs/kolla-image/) | What `pull` and `deploy` do with a new build under the same tag |
| 14. [Back up the database](labs/kolla-backup/) | A command that ends well and saves nothing, then a real backup and its copy |
| 15. [The certificate ends in five days](labs/kolla-certificate/) | Put a new certificate in HAProxy, and look at the one that is served |
| 16. [One more compute](labs/kolla-add-compute/) | A new server joins a cloud in use, and `--limit` does not mean what it seems |
| 17. [One compute less](labs/kolla-remove-compute/) | Empty it, stop it, forget it, in this order |
| 18. [See before you change](labs/kolla-preview/) | `--check --diff`: what the next run would change, before it writes |
| 19. [One server is different](labs/kolla-one-server/) | An exception for one compute host, and which file wins |
| 20. [Go back to the last image](labs/kolla-go-back/) | A bad build of Glance, a registry with dated tags, and one line |
| 21. [Take a service away](labs/kolla-remove-service/) | One word in `globals.yml` removes nothing: stop first, then forget |
| 22. [Lock the passwords](labs/kolla-vault/) | `ansible-vault`, a key, and a copy that somebody forgot |
| 23. [Try on one server first](labs/kolla-first-step/) | `--limit`: a mistake stays on one server, and only its log tells you |
| 24. [Change one password](labs/kolla-one-password/) | The same password in three places, and one service that restarts |
| 25. [Know your servers](labs/servers-register/) | A register, a label and the log of the BMC: which machine is it, and which part fails next |
| 26. [Change a memory module](labs/servers-memory/) | Empty a server, turn it off, change a part, and put it back to work |
| 27. [Install a server again](labs/servers-reinstall/) | A new disk under the same name, and what the cloud remembers of the old one |
| 28. [The server that does not come back](labs/servers-replace/) | An evacuation, then another machine in the same place |
| 29. [Five years in the racks](labs/servers-years/) | A calendar brings the events: repairs, an arrival, a departure, and the VMs never stop |
| 30. [Stopped in the middle](labs/kolla-half/) | A first deployment that did not end: read why, repair one thing, run it again. One of two faults |
| 31. [The change that does not arrive](labs/kolla-no-effect/) | Two runs without an error, and no effect: follow a setting to the service |
| 32. [The database is down](labs/kolla-database/) | Every service complains, and one is sick. One of two faults |
| 33. [A week without Jo](labs/kolla-week/) | Four jobs alone, in the right order, while the shop sells |
| 34. [A compute host is down](labs/compute-down/) | On the host itself: containers, services, logs. One of three faults, and one of them needs an evacuation |
| 35. [Every VM of one host is silent](labs/silent-host/) | Nova finds the host well. Do its VMs run, and who carries their packets? One of two faults |
| 36. [Restart two services, and cut nobody](labs/restart-services/) | Read what a service carries before you restart it. One of two situations |
| 37. [Empty a host before its maintenance](labs/drain-host/) | Live migration, cold migration, a restart, and back in service. One of three situations |
| 38. [Every new VM fails](labs/failed-builds/) | `Exceeded maximum number of retries`: the hosts that tried know why. One of two faults |
| 39. [A VM that will not go away](labs/stuck-delete/) | A delete that never ends, and why asking again is a trap. One of two faults |
| 40. [New VMs get no address](labs/no-address/) | From the console of a VM to the DHCP agent, on the network host. One of three faults |
| 41. [A new VM refuses your key](labs/refused-key/) | From `Permission denied` to the metadata service, on the network host. One of two faults |
| 42. [A VM that cannot reach the Internet](labs/no-internet/) | Inside the VM: test the way out link by link. One of three faults |
| 43. [A volume stuck in detaching](labs/stuck-volume/) | Cinder, Nova and the hypervisor disagree. Find who is right, then repair. One of three faults |
| 44. [The cloud says it is full](labs/ghost-allocations/) | A host is almost empty and gets no VM: Placement counts one that is not there. One of two faults |
| 45. [After the storm](labs/after-the-storm/) | The power went off for a moment, and four things are broken at once. Look at everything, then repair in the right order |
| 46. [The way of a packet](labs/kolla-packet/) | Bridges, tunnels and a router: follow the answer of a VM from server to server |
| 47. [The names do not answer](labs/kolla-names/) | Whom does a VM ask for a name? One setting for all the networks |
| 48. [One cable, two networks](labs/kolla-vlan/) | A VLAN on the cable that you have, and what Neutron must know first |
| 49. [A second cable](labs/kolla-second-cable/) | A bridge, a card and a physical network: two roles, and two tags |
| 50. [A VM on the cable](labs/kolla-cable-vm/) | No router: each compute host gets its own bridge |
| 51. [Small packets pass, big ones do not](labs/kolla-mtu/) | The size of a packet, a tunnel around it, and a switch that says nothing |
| 52. [The harbour is silent](labs/kolla-harbour/) | The exam of the network: one of three faults, link by link |
| 53. [Three copies of everything](labs/ceph-look/) | Ceph writes everything three times. Silence a disk, and read your letter anyway |
| 54. [Prepare Ceph for OpenStack](labs/ceph-prepare/) | Three pools and two users, each with the rights that it needs and nothing more |
| 55. [Put the images in Ceph](labs/ceph-glance/) | New images in Ceph, the old ones still readable: two traps, and one makes no noise |
| 56. [Volumes that no server owns](labs/ceph-cinder/) | Cinder makes the disks, Nova opens them, and no compute server keeps them |
| 57. [The first disk of a VM, in Ceph](labs/ceph-nova/) | The root disk of the VMs in Ceph, one empty server at a time |
| 58. [A server dies, the disk stays](labs/ceph-evacuate/) | A server is dead. Its VM starts elsewhere, with all its data |
| 59. [Replace a dead disk](labs/ceph-disk/) | Find the dead disk, tell Ceph, change it, and leave no ghost |
| 60. [Stop a storage server, and move nothing](labs/ceph-maintenance/) | `noout`: a server of storage stops for half an hour, and nothing is copied |
| 61. [The storage is full](labs/ceph-full/) | All the VMs are `ACTIVE`, and all wait: make room, and they wake up alone |
| 62. [Connect a storage array](labs/array-connect/) | A token, an address, a library: Cinder gives orders to a storage array |
| 63. [A disk for the system, a disk for the data](labs/array-types/) | Types of volumes: the system of a VM in Ceph, its data in the array |
| 64. [Two ways to the same disk](labs/array-controller/) | `multipathd`: the controllers of the array restart, and the VM feels nothing |
| 65. [No new VM, and nobody knows why](labs/storage-silent/) | The exam of the storage: every new VM fails. One of three faults |
| 66. [Same rack, different jobs](labs/system-roles/) | What a control host and a compute host need, and a processor that cannot run VMs |
| 67. [Three servers, two times](labs/system-clock/) | A clock that says it is right, and follows the wrong time server |
| 68. [Pull the cable, and nothing stops](labs/system-bond/) | Two cables that act as one, tested with a cable in the hand |
| 69. [Three networks on one bond](labs/system-vlans/) | VLANs for the tunnels and for the VMs that move, then a deployment that uses them |
| 70. [Nine thousand bytes, everywhere or nowhere](labs/system-mtu/) | Jumbo frames, and the server that loses them in silence |
| 71. [Memory set aside for the big VMs](labs/system-hugepages/) | Huge pages, the options of the kernel, and a restart to prove it |
| 72. [The server that nobody can reach](labs/system-cut-off/) | A network change went wrong: enter by the console, and repair |
| 73. [Three control servers](labs/control-three/) | Turn one off, and see what moves alone, what holds, and what does not |
| 74. [One control server at a time](labs/control-maintenance/) | Repair two of them in one day, and the cloud answers all the time |
| 75. [A control server is dead](labs/control-replace/) | Give the shop its road, then put a new machine in the group |
| 76. [The night without power](labs/control-blackout/) | The three were turned off with care, and the cloud does not start |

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
- **Some labs hide a fault.** The page picks one of several causes with the same symptom, and asks which one it was once
  the cloud is repaired.
- **Nothing is sent.** Progress stays in the browser. The site is a set of files on GitHub Pages.

| Folder | What it holds |
| --- | --- |
| `labs/` | The labs: YAML and Markdown, no code |
| `paths/` | Labs in an order, with a page of their own |
| `clouds/` | The clouds the labs start from |
| `schemas/` | The shape of those files |
| `client/` | The pinned client, and what makes it run in a browser |
| `recordings/` | Answers of real clouds, to compare |
| `src/engine/` | The simulated cloud |
| `src/shell/` | The shell and the command line |
| `src/checker/` | The objectives |
| `src/web/` | The page. Its look is the one of ozarland.com and book.ozarland.com: palette, header, painted scenes |

## What it does not do

- `kolla-ansible` is the real one, 22.2.0, with ansible-core: its playbooks, roles and templates run in the page. The
  hosts behind it are simulated. On empty servers it can run `bootstrap-servers`, `prechecks`, `pull`, `deploy` and
  `post-deploy`, in full: the files are the real ones, and a container is only a name that is there or not. On the cloud of
  the city, in use, `genconfig`, `reconfigure`, `deploy-containers`, `check`, `mariadb-backup` and `stop` run in full too, and the commands of the empty servers bring in a new one.
  `stop` only stops whole servers, a backup is a file with nothing to restore inside, and `scp` only copies from a server to your computer.
  Cinder can join that cloud, on a second disk of a server; `vgs` and `pvs` say what is on it.
  A cloud can answer in HTTPS: its certificates are stand-ins, and `openssl` only reads their dates and names. HAProxy stops when a key is missing. A VM takes a volume only when Cinder is deployed in full. There, only `nova_scheduler`,
  `nova_compute`, libvirt, Open vSwitch, its agent and the metadata agent can stop, start, or fall sick. In the lab "Change one setting of
  Nova", the hosts only know Nova, always with `-t nova`.
  Of the settings that you write, only `reserved_host_memory_mb` and the `debug` of `nova-scheduler` change how the cloud works; a run writes the others in
  the files, and that is all. `ansible`, `ansible-inventory` and `kolla-genpwd` are real too, with shorter SSH keys.
  `pip`, `python3 -m venv` and the download of the collections are imitated, and the files they leave are the real ones. The result and
  the times have not been compared with a run on real hosts.
- New servers only know `ip`, `free`, `lsblk`, `nproc`, `uptime`, `timedatectl`, two
  units for `systemctl` and, once it is installed, the lists of Docker. Their text is rebuilt by hand.
- The VMs have no system inside. `ping`, `ssh` and `nc -z` follow the packet through the floating IP, the router, the
  state of the VM and its security groups, then stop: nobody can log in. The console text, the answer times and the
  build times are invented.
- Images can only be read, but in the cloud that you deploy: there, `init-runonce` runs as it is, `curl` brings a stand-in for the
  image of CirrOS, and Glance knows no other file. An external network leads outside when it describes the one of the lab.
  Volumes are empty disks that a VM takes and gives back,
  without snapshots or images. In Placement, only the allocations
  can be changed. There are no load balancers, no Heat, no dashboard.
- On a host, the main agent lives (`nova-compute`, `neutron-dhcp-agent` or `cinder-volume`): its container, its unit,
  its log, its place in the journal. `nova_libvirt`, Open vSwitch and its agent on a compute host, and the metadata
  agent can be restarted, without a log. A resize, a cold migration and an evacuation leave out a host whose Open vSwitch
  agent is dead; on a real cloud they may choose it, and fail. The other containers are listed, and refuse any order. The layout is the one of Kolla-Ansible 22.2.0 with Docker on Ubuntu; the
  exact text of `docker`, `systemctl` and `virsh` is rebuilt by hand and has not been compared with a real host.
- Networks are IPv4 only. A router has no static routes, and a VM plugs into a network, not into a port made before.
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

[Apache 2.0](LICENSE), except [`client/kolla.py`](client/kolla.py): it works inside Ansible, so it has Ansible's licence, the
GNU General Public License, version 3 or later. The published site also carries the software listed in its `licences.txt`.

OzarLand is a community project. It is not affiliated with the OpenInfra Foundation or the OpenStack project.
