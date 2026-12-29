Last night, the network team put a new switch between the servers. This morning:

> `shop` answers to `ping`, and the monitoring is green. But `ssh` hangs, and the copy of a big file never ends. Nobody has touched the cloud.

Try the two yourself:

```
ping -c 2 203.0.113.150
ssh ubuntu@203.0.113.150
```

A packet of a VM does not travel alone between two servers. It goes in a **tunnel**: another packet around it, with headers of its own.

```diagram
alt: "The packet of the VM is inside a bigger packet. The tunnel adds 50 bytes. The whole must fit in what the switch lets pass."
rows:
  - box: What the switch sees
    note: "how much does it let pass?"
    kind: server
    in:
      - - { box: Tunnel, note: 50 bytes, kind: service }
        - { box: The packet of the VM, note: "up to the MTU of its network", kind: vm }
```

The size limit of a network is its **MTU**. When a switch meets a bigger packet, it throws it away and tells nobody.

Measure the road between the servers. Then tell the truth to Neutron, and to the VMs.
