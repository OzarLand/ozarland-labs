**You have a cloud.** Fifty containers on three servers, and you typed two commands.

| Where | What runs there |
| --- | --- |
| `control-1` | The services that answer (`keystone`, `glance_api`, `nova_api`, `neutron_server`, `horizon`), and what they need: `mariadb`, `rabbitmq`, `memcached` |
| `control-1` too | `haproxy` and `keepalived`, which hold the address of the cloud: `ping 192.0.2.5` answers now |
| `compute-1`, `compute-2` | `nova_compute`, which takes the orders, and `nova_libvirt`, which runs the VMs |
| Everywhere | `cron`, `fluentd` for the logs, `kolla_toolbox` for the work of Ansible, and Open vSwitch for the network |

**The order is not a detail.** MariaDB comes before Keystone, and Keystone before all the others. The day a cloud restarts after
a power cut, you look at it in the same order: a broken database makes every service above it look broken.

**Give the command again when it stops in the middle.** What is done stays done, and Ansible goes on. A second `deploy` on a
good cloud restarts nothing. Its recap still says `changed`: it also counts small jobs that are done at each run, such as the
accounts of the services and the tables of the databases. Look at the containers: they have not moved.

**`-t` limits a run to some services**, such as `-t nova`. It is for a cloud that exists. On empty servers, Nova looks for the
tools and the database that nobody has installed, and fails.

**What is different on a real cloud.** The files on the servers are those of the real Kolla-Ansible. The containers are
simulated: none of them does its work in this lab, no image was downloaded, and we have not compared the run with a real one.
