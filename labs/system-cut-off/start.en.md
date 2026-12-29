Monday morning. On Friday evening, someone "cleaned the network" of `compute-1` and went home. Now:

```
ping -c 2 compute-1
ssh compute-1
```

Nothing. Is the server dead? Ask the small computer that manages it, its BMC:

```
ipmitool -H compute-1-bmc chassis power status
```

It is on. So the machine works, and its network does not. `ssh` needs this network. The **console** does not:

```diagram
alt: "ssh goes through the switch and the network of the system, which is broken. The console goes through the BMC, straight into the machine."
rows:
  - { box: You, kind: person }
  - - { arrow: "`ssh`, by the network of the system", way: cut }
    - { arrow: "the console, by the BMC", way: on }
  - { box: "`compute-1`", note: it runs, kind: server }
```

```
ipmitool -I lanplus -H compute-1-bmc sol activate
```

Two more things that you know: `compute-2` works, and its network is made in the same way. And each server has this table on its door:

| Card | Its cable goes to |
| --- | --- |
| `ens3` and `ens5` | The switch of the servers. It lets the VLANs 20 and 30 pass, besides the packets without a number |
| `ens4` | The outside, for the VMs |

**This lab has several possible causes, and the page picks one.**
