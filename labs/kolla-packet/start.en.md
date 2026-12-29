`shop` answers at `203.0.113.150`. Its answer crosses several switches and two servers before it leaves the cloud. In the next labs you will
change this way. First, see it.

These are the pieces, without the names of the servers:

```diagram
alt: "On the server of the VM: the VM, br-int, then br-tun. A tunnel goes to another server, with br-tun, br-int, the router, br-ex and a card. Behind the card is the outside."
rows:
  - box: The server of the VM
    kind: server
    in:
      - - { box: The VM, kind: vm }
        - { box: "`br-int`", note: joins the VMs, kind: network }
        - { box: "`br-tun`", note: sends to the others, kind: network }
  - { arrow: a tunnel, way: both }
  - box: The server of the router
    kind: server
    in:
      - - { box: "`br-tun`", kind: network }
        - { box: "`br-int`", kind: network }
        - { box: The router, kind: service }
      - - { box: "`br-ex`", note: a door, kind: network }
        - { box: A card, note: of the server, kind: file }
  - { arrow: a cable, way: both }
  - { box: The outside, kind: group }
```

A **bridge** is a switch made of software. Open vSwitch makes them, in the container `openvswitch_vswitchd` of each server. This command shows
them:

```
ssh control-1 docker exec openvswitch_vswitchd ovs-vsctl show
```

Look, and answer the questions. There is nothing to repair here, and nothing to change.
