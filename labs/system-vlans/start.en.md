By default, all that the servers say to each other uses one network: the commands of the cloud, the packets of the VMs, and the memory of the VMs
that move from a server to another. When a big VM moves, everybody waits.

You have no more cards. A **VLAN** puts several networks on the same cables: each packet carries a number, and only the interfaces with this
number see it.

```diagram
alt: "On bond0, three networks. Without a number, the services of the cloud. With the number 20, the tunnels of the VMs. With the number 30, the VMs that move."
rows:
  - box: "`bond0`, on each server"
    kind: server
    in:
      - - { box: "`bond0`", note: "no number: the services, `192.0.2.0/24`", kind: service }
        - { box: "`bond0.20`", note: "20: the tunnels, `10.20.0.0/24`", kind: vm }
        - { box: "`bond0.30`", note: "30: the VMs that move, `10.30.0.0/24`", kind: vm }
  - { arrow: the same two cables, way: both }
  - { box: The switch, note: "lets 20 and 30 pass", kind: network }
```

`control-1` and `compute-1` are ready. `compute-2` came yesterday, and only has `bond0`:

```
for h in control-1 compute-1 compute-2; do ssh $h ip -br a; done
```

Prepare `compute-2`. Then say it to Kolla-Ansible in `/etc/kolla/globals.yml`: `tunnel_interface` for the tunnels, `migration_interface` for the VMs
that move. Check, then deploy:

```
kolla-ansible prechecks --use-test-images -i multinode > checks.txt
kolla-ansible deploy -i multinode > deploy.txt
```

The first one takes about half a minute here, and the second one more than a minute. The images are those of the Kolla project: they are made
for tests, and `--use-test-images` says that you know it.
