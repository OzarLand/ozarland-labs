Your team starts a new application. It must not share a network with the others. You are going to build one for it.

Three pieces make a private network that works:

| Piece | What it does |
| --- | --- |
| network | The cable. VMs plug into it. Alone, it gives no address. |
| subnet | The addresses. Each VM of the network receives one. |
| router | The door. It joins the private network and the outside one. |

This project already has a network that works, `private`, with its router `router1`. Look at it: yours will have the same
shape.

```
openstack network list
openstack subnet list
openstack router show router1
```

The picture under the terminal draws your network as you build it.
