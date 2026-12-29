A mouse ate a cable last month, and `compute-1` was gone for two hours with all that ran on it. Each server has a third card, `ens5`, on the
same switch as `ens3`. On `compute-1`, nobody uses it.

A **bond** makes one card out of two. The address is on the bond, and no longer on a card.

```diagram
alt: "The address of the server is on bond0. Under it, ens3 carries the packets, and ens5 waits. Both go to the switch of the servers."
rows:
  - box: "`compute-1`"
    kind: server
    in:
      - { box: "`bond0`", note: "`192.0.2.11`", kind: network }
      - - { box: "`ens3`", note: works, kind: file }
        - { box: "`ens5`", note: waits, kind: file }
  - { arrow: two cables, way: both }
  - { box: The switch of the servers, kind: network }
```

On Ubuntu, the network of a server is described in `/etc/netplan/`. Compare the two compute hosts:

```
ssh compute-1 cat /etc/netplan/60-island.yaml
ssh compute-2 cat /etc/netplan/60-island.yaml
```

**You are going to change the road on which you stand.** One mistake, and `ssh` no longer answers. So take the other door first: the
**console**, which goes through the BMC, the small computer that manages the machine. It needs no network in the system.

```
ipmitool -I lanplus -H compute-1-bmc sol activate
```

There, `netplan generate` checks the file, and `netplan apply` uses it. You will also hear of `netplan try`, which goes back by itself after two
minutes. Try it: with a bond like this one, it refuses.
