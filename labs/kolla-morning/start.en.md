The cloud that you built is in use. The shop runs on it, people start VMs, and you look after it. Before the first coffee, you
take a tour. It is short, and always the same: **you know what is normal, so you see what is not.**

Four looks, from the widest to the closest:

| Look | Command | What is normal |
| --- | --- | --- |
| 1. The services of Nova | `openstack compute service list` | `up` on each line |
| 2. The agents of the network | `openstack network agent list` | `:-)` on each line |
| 3. The containers of a server | `ssh control-1 docker ps` | `Up`, and `(healthy)` when it has a health check |
| 4. The log of what is sick | `ssh control-1 tail /var/log/kolla/nova/nova-scheduler.log` | No line with `ERROR` |

The servers are `control-1`, `compute-1` and `compute-2`. You are on the deploy host, and the account of the administrator is
already loaded.

**Today something is sick.** Nobody has called yet. Find what it is and why, repair it, then take the tour again. Do not
restart something to see: a restart erases what you could have read, and it does not repair a cause.

Kolla-Ansible has a command for this too. It takes ten seconds here. Try it, and compare it with your own eyes:

```
kolla-ansible check -i multinode > check.txt
tail check.txt
```

If you must run Kolla-Ansible to repair, `-t nova` keeps the work to Nova. How to read a run: see
[Prepare the servers](../kolla-bootstrap/).

A service takes up to a minute to come back as `up`. **This lab has several possible causes, and the page picks one.**
