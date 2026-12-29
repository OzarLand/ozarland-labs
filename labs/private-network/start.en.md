Your team starts a new application. It must not share a network with the others. You are going to build one for it.

Three pieces make a private network that works:

| Piece | What it does |
| --- | --- |
| network | The cable. VMs plug into it. Alone, it gives no address. |
| subnet | The addresses. Each VM of the network receives one. |
| router | The door. It joins the private network and the outside one. |

```diagram
alt: "The outside network and the private one are joined by a router. The private network has a subnet, which gives an address to each VM."
rows:
  - { box: The outside network, note: "`public`", kind: network }
  - { arrow: "", way: both }
  - { box: The router, note: the door, kind: server }
  - { arrow: "", way: both }
  - box: Your network
    note: the cable
    kind: network
    in:
      - { box: The subnet, note: "the addresses, such as `192.168.10.0/24`", kind: file }
      - - { box: A VM, kind: vm }
        - { box: Another VM, kind: vm }
```

This project already has a network that works, `private`, with its router `router1`. Look at it: yours will have the same
shape.

```
openstack network list
openstack subnet list
openstack router show router1
```

The picture under the terminal draws your network as you build it.
