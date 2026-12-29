**`printer` is on the cable**, with an address of the town hall.

```diagram
alt: "Each compute host now has its own bridge br-ex, with the card ens4. The VM goes from br-int to br-ex, then to the cable. control-1 is not on the way."
rows:
  - box: A compute host
    kind: server
    in:
      - - { box: "`printer`", kind: vm }
        - { box: "`br-int`", kind: network }
        - { box: "`br-ex`", note: new, kind: network }
      - { box: "`ens4`", note: "this card was there, and unused", kind: file }
  - { arrow: "VLAN 120", way: both }
  - { box: The town hall, kind: group }
```

**One setting gave a door to each compute host**: `enable_neutron_provider_networks`. It needs two things in the real world: a cable in the card
of **every** compute host, and the VLAN on each port of the switch.

**The tags again.** With `-t neutron` alone, it is worse than in the lab about the second cable: the agents of all the compute hosts stop. The
VMs that run go on, and no new VM can start anywhere.

**Router or cable?**

- A private network with a router: each project makes its own, and a floating IP opens what must be open. This is the usual choice.
- A provider network: the VM is on a real network, among real machines. It is simple and fast, and the security group is the only wall. The
  administrator makes it.

We have not compared this lab with a real cloud.
