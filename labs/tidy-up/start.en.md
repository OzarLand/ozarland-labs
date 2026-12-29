The summer festival is over. For three weeks it had its own website on your cloud, and now it must go. Beside it, in the same project, the
shop sells every day.

Everything of the festival has its name in it, except its address, `203.0.113.60`:

```
openstack server list
openstack volume list
openstack floating ip list
openstack router list
openstack network list
openstack security group list
```

**Things hold each other.** A VM is plugged into a network, and so is a router. The cloud does not let you remove what something else still uses:

```diagram
alt: "The VMs use the volume, the floating IP, the security group and the network. The router uses the network too. What uses something goes first."
rows:
  - box: The VMs
    note: "`festival-web`, `festival-db`"
    kind: vm
  - { arrow: "use" }
  - - { box: Volume, kind: file }
    - { box: Floating IP, kind: person }
    - { box: Security group, kind: server }
  - { arrow: "" }
  - box: The network
    note: "`festival-net`"
    kind: network
    in: [{ box: The router, note: "plugged in, `festival-router`", kind: server }]
```

Try to begin with the end, and read who refuses. It breaks nothing:

```
openstack network delete festival-net
```

Then find the right order. When you are done, nothing of the festival is left, and the shop has noticed nothing.
