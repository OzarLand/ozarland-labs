The town hall wants VMs that people reach on **its own network**, and not on the outside of everyone. Kest looks after the switch of the
island:

> No new cable needed. The network of the town hall now arrives on the cable that you already have, as **VLAN 120**. I wrote the rest in
> `town.txt`.

A **VLAN** is a number written on each packet. The switch reads it, and keeps the networks apart on the same cable:

```diagram
alt: "Two networks on one cable. The outside, 203.0.113.0/24, has no number. The town hall, 172.16.120.0/24, has the number 120. Both arrive on the card ens4 of control-1, in the bridge br-ex."
rows:
  - - { box: The outside, note: "`203.0.113.0/24`", kind: group }
    - { box: The town hall, note: "`172.16.120.0/24`", kind: group }
  - - { arrow: no number, way: both }
    - { arrow: number 120, way: both }
  - { box: The switch of the island, kind: network }
  - { arrow: one cable, way: both }
  - box: "`control-1`"
    kind: server
    in:
      - { box: "`ens4`, in `br-ex`", note: "`physnet1` for Neutron", kind: file }
```

Neutron calls this cable `physnet1`. Today it uses it for one network, `public1`, without a number. Make a second one, `town`, then a router
on it.

```
cat town.txt
openstack network show public1
```

The shop is open: it must answer all the time.
