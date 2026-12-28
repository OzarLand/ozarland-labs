**Two lines on the deploy host changed two servers, and the shop sold all along.** A setting goes through three places:

| Where it is | Command that shows it | What puts it there |
| --- | --- | --- |
| On the deploy host | `cat /etc/kolla/config/nova/nova-compute.conf` | You |
| On the compute host | `ssh compute-1 grep reserved /etc/kolla/nova-compute/nova.conf` | `genconfig` |
| In the running service | `ssh compute-1 docker exec nova_compute grep reserved /etc/nova/nova.conf` | The restart, with `reconfigure` |

A container copies its files when it starts. That is why `genconfig` alone changes nothing for Nova.

And Nova tells Placement, which counts the memory for the scheduler. Look at `reserved`, on the line `MEMORY_MB`:

```
source admin-openrc
openstack resource provider inventory list $(openstack resource provider list --name compute-1 -f value -c uuid)
```

**The name of your file says who gets the setting.**

| File in `/etc/kolla/config/` | Who gets it |
| --- | --- |
| `nova.conf` | Every service of Nova, so all of them restart |
| `nova/nova-compute.conf` | `nova-compute`, on every compute host |
| `nova/compute-1/nova.conf` | The services of Nova on `compute-1` |

And `globals.yml`? It holds the variables of Kolla-Ansible, not the settings of Nova. A name that Kolla-Ansible does not know
is ignored, without a word.

**The lesson:** change the deploy host, never the file on a server. The next run would erase it, months later, and nobody
would know why.

**What is different on a real cloud.** The command, its roles and its templates were the real ones, from Kolla-Ansible 22.2.0.
The hosts behind them were simulated, and only know Nova. On real hosts, a run can also
fail on the way: a host that does not answer, an image that is missing. Read the end of the output, `failed=0` for each host. Keep
`/etc/kolla/config/` in Git, and try the change on a test cloud first.
