Some VMs land on a server that Jo did not expect. To see how Nova chooses, Jo wants the **debug messages of `nova-scheduler`**, for
one hour. The shop is open. So one container may restart, `nova_scheduler`, and no other.

Kolla-Ansible restarts a container when its files have changed. **So the question "who restarts?" has an answer before the run**,
and this is the habit of this lab: look, predict, change, verify.

The name of the file that you write in `/etc/kolla/config/` says who gets the setting:

```diagram
alt: "Three circles, one in the other. global.conf reaches all the services. nova.conf reaches the services of Nova only. nova/nova-scheduler.conf reaches nova-scheduler alone."
rows:
  - box: "`global.conf`"
    note: Nova, Neutron, Glance, Keystone… all the services of OpenStack that read this format
    kind: network
    in:
      - box: "`nova.conf`"
        note: all the services of Nova
        kind: server
        in:
          - { box: "`nova/nova-scheduler.conf`", note: "`nova-scheduler`, and nobody else", kind: vm }
```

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
