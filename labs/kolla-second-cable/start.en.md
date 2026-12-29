The harbour has its own network, with its own switch. This morning, Karim pulled a **second cable** to `control-1`. It is in the card `ens5`,
and nothing uses it yet. The rest is in `harbour.txt`.

The first VM of the harbour is ready: `crane`. The people of the harbour must reach it at one of **their** addresses.

This is what must be there at the end:

```diagram
alt: "Two ways out of control-1. physnet1 is the bridge br-ex with the card ens4, for the outside. physnet2 is a new bridge, with the card ens5, for the harbour."
rows:
  - box: "`control-1`"
    kind: server
    in:
      - - { box: "`physnet1`", note: "the name for Neutron", kind: file }
        - { box: "`physnet2`", note: to make, kind: group }
      - - { arrow: "" }
        - { arrow: "" }
      - - { box: "`br-ex`", note: "with `ens4`", kind: network }
        - { box: "`br-ex2`", note: "with `ens5`, to make", kind: group }
  - - { arrow: a cable, way: both }
    - { arrow: the new cable, way: both }
  - - { box: The outside, note: "`203.0.113.0/24`", kind: group }
    - { box: The harbour, note: "`172.16.50.0/24`", kind: group }
```

Two variables of `globals.yml` describe the cables: `neutron_external_interface` and `neutron_bridge_name`. Both can be lists, with commas and
without spaces. Kolla-Ansible then gives the names `physnet1` and `physnet2` by itself.

The shop is open: it must answer all the time. Keep `br-ex` as it is: everything goes through it.
