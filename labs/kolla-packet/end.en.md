**You know the way**, with the names this time:

```diagram
alt: "The shop on compute-1 sends to br-int, then br-tun. A tunnel goes to control-1, where demo-router sends the packet to br-ex and to the card ens4, then outside."
rows:
  - box: "`compute-1`"
    kind: server
    in:
      - - { box: "`shop`", kind: vm }
        - { box: "`br-int`", kind: network }
        - { box: "`br-tun`", kind: network }
  - { arrow: "a tunnel, by `ens3`", way: both }
  - box: "`control-1`"
    kind: server
    in:
      - - { box: "`br-tun`", kind: network }
        - { box: "`br-int`", kind: network }
        - { box: The router, note: "`demo-router`", kind: service }
      - - { box: "`br-ex`", kind: network }
        - { box: "`ens4`", kind: file }
  - { arrow: a cable, way: both }
  - { box: The outside, kind: group }
```

**Two roles of Kolla-Ansible build it.** The role `openvswitch` makes `br-ex` and plugs the card. The role `neutron` tells the agent which bridge
leads where. Remember it: some changes need both.

**The control host is on the way.** In the inventory, it is in the group `[network]`. A bigger cloud gives this work to other servers.

**When a VM does not answer from outside**, you can now stop at each step: the VM, its server, the tunnel, the router, the door, the cable.

We have not compared this lab with a real cloud. Here `ovs-vsctl` shows less than the real one.
