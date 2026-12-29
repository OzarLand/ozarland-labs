**Two networks share one cable**, and you plugged nothing.

```diagram
alt: "ml2_conf.ini on the deploy host gives the range. Neutron then accepts the VLAN 120 on physnet1. The agent already knows that physnet1 is br-ex, with the card ens4."
rows:
  - { box: "`network_vlan_ranges`", note: "in `config/neutron/ml2_conf.ini`", kind: file }
  - { arrow: "read by the API of Neutron" }
  - - { box: "`public1`", note: no number, kind: network }
    - { box: "`town`", note: VLAN 120, kind: network }
  - - { arrow: "" }
    - { arrow: "" }
  - { box: "`physnet1`, `br-ex`, `ens4`", note: nothing changed here, kind: server }
```

**Why was `-t neutron` enough?** The bridge and the card were there. Only the API of Neutron had something to learn, so only its three
containers restarted. The agents did not, and the VMs noticed nothing.

**Your file holds two lines.** Kolla-Ansible merges them with its own `ml2_conf.ini`. Never copy the whole file: you would keep its old values at
the next release.

**OpenStack never checks the switch.** When a VLAN is missing there, every command succeeds and no packet passes. After each new network, try
`ping`.

**The numbers belong to someone.** Neutron takes numbers in your range when a project asks for a VLAN without choosing. Give it a range that
the network team keeps for you.

We have not compared this lab with a real cloud.
