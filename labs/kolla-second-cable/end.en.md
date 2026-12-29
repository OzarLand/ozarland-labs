**The harbour reaches its crane**, by its own cable.

```diagram
alt: "Two roles. openvswitch makes the bridge br-ex2 and plugs ens5. neutron writes that physnet2 is br-ex2. The agent looks for the bridge when it starts, and stops if it is missing."
rows:
  - - { box: "The role `openvswitch`", note: "makes `br-ex2`, plugs `ens5`", kind: service }
    - { box: "The role `neutron`", note: "writes `physnet2:br-ex2`", kind: service }
  - - { arrow: first }
    - { arrow: then }
  - { box: The Open vSwitch agent, note: "looks for the bridge when it starts, and stops if it is not there", kind: network }
```

**A new cable needs two tags.** With `-t neutron` alone, the run ends with `failed=0`, and the agent of `control-1` stops again and again:

```
Bridge br-ex2 for physical network physnet2 does not exist. Agent terminated!
```

What already worked goes on, so nobody calls you. But no new router and no new network works on this server, until a run with
`-t openvswitch,neutron`.

**The lists go together**, first with first. With `"ens5,ens4"`, the run fails: `ens4` is already in `br-ex`. And before it fails, it puts
`ens5` in `br-ex` too: the harbour and the outside are then on the same switch. Kolla-Ansible does not remove it. Do it by hand, at once.

**Do not give another name to the first bridge** on a cloud in use. Many guides show `br-ex1,br-ex2`. Here, everything already goes through `br-ex`.

We have not compared this lab with a real cloud.
