Some VMs land on a server that Jo did not expect. To see how Nova chooses, Jo wants the **debug messages of `nova-scheduler`**, for
one hour. The shop is open. So one container may restart, `nova_scheduler`, and no other.

Kolla-Ansible restarts a container when its files have changed. **So the question "who restarts?" has an answer before the run**,
and this is the habit of this lab: look, predict, change, verify.

The name of the file that you write in `/etc/kolla/config/` says who gets the setting:

| File in `/etc/kolla/config/` | Who gets it |
| --- | --- |
| `global.conf` | Nova, Neutron, Glance, Keystone… all the services of OpenStack that read this format |
| `nova.conf` | All the services of Nova |
| `nova/nova-scheduler.conf` | `nova-scheduler`, and nobody else |

Look first: you are not alone on this deploy host.

```
ls -R /etc/kolla/config
```

Then the first command writes the files and restarts nothing here: it is your proof before the change. The second one restarts:

```
kolla-ansible genconfig -i multinode -t nova > gen.txt
grep changed: gen.txt | cut -c 1-120
kolla-ansible reconfigure -i multinode -t nova > run.txt
grep -A3 HANDLER run.txt
```

Each run takes about half a minute. How to read it: see [Prepare the servers](../kolla-bootstrap/). To write your file, use
`nano`, or `echo` with `>` for the first line and `>>` for the next.

To read the debug messages, give the scheduler something to choose: create a VM, then read
`/var/log/kolla/nova/nova-scheduler.log` on `control-1`.
