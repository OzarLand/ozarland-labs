**One command, three servers, the same result everywhere.** On each of them, `bootstrap-servers` did this:

| What | Why |
| --- | --- |
| The names of the three servers in `/etc/hosts` | The services find each other by name |
| Docker, and its settings in `/etc/docker/daemon.json` | Each service of OpenStack runs in a container |
| `python3-docker` and `python3-dbus` | Ansible needs them to give orders to Docker and to the system |
| The folder `/etc/kolla` | The settings of each service will come there |
| Two packages of Ubuntu less, `open-iscsi` among them | The containers bring their own, and two would fight |

`docker ps` shows an empty list: **there is no OpenStack yet**. The ground is flat, and nothing is built on it.

**Run it again, and compare.** The first time, each server had about twenty `changed`. The second time, two are left, about the
unit of Docker, and all the rest says `ok`. Ansible does not repeat its work: it looks, and changes only what differs. So
when a run stops in the middle, you repair the cause and give the same command again.

**Take care with a cloud in service.** This command can also bring a newer Docker, and that restarts the containers. On the
day you add a server, limit it to the new one: `--limit compute-3`.

**What is different on a real server.** The work was that of the real `kolla-ansible`, and the servers were simulated: no
package was downloaded. Count several minutes. We have not compared this run with one on real servers.
