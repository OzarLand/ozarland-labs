The town hall already has its network in your cloud: `town`, the VLAN 120 of the cable. Now it wants a printer server **directly on it**,
with an address of the town hall. No router, no floating IP: the printers do not like them.

A colleague tried:

> I created `printer` on the network `town`. It went to `ERROR`. I tried twice.

```diagram
alt: "The shop goes out through control-1, by a tunnel and a router. The printer should go straight from its compute host to the cable."
rows:
  - - { box: "`shop`", note: "today", kind: vm }
    - { box: "`printer`", note: "what we want", kind: vm }
  - - { arrow: a tunnel }
    - { arrow: straight to the cable }
  - - { box: "`control-1`", note: its router, kind: server }
    - { box: The cable, note: VLAN 120, kind: network }
  - - { arrow: "" }
    - { arrow: "" }
  - - { box: The outside, kind: group }
    - { box: The town hall, kind: group }
```

Find why no host takes `printer`. Then change the cloud, and create it again.

```
openstack server show printer -c status -c fault
```

The shop is open: it must answer all the time.
