The maker of the array calls: the software must go from 6.6.10 to 6.7.2, this week. It is loaded already. Each controller takes it when it
restarts, and is away for five minutes.

An array has two controllers for exactly this reason: one restarts, the other works. But this only helps the servers that **know both ways**.

```diagram
alt: "The VM shop on a compute server reaches its volume orders in the array. One way goes through the controller CT0, the other through the controller CT1."
rows:
  - box: The compute server
    kind: server
    in: [{ box: "`shop`", kind: vm }]
  - { arrow: "one way, or two?" }
  - box: "`array-1`"
    kind: network
    in: [[{ box: "`CT0`", note: "192.0.2.41", kind: service }, { box: "`CT1`", note: "192.0.2.42", kind: service }], { box: "`orders`", note: "the same disk behind both", kind: file }]
```

By default, a compute server takes one way. A small program, `multipathd`, lets it take several, and see one disk at the end. Kolla-Ansible
has it, and it is off.

The order of the work:

1. Look: `ssh admin@array-1 array paths`
2. Give `shop` its second way.
3. Restart one controller. Wait until it is `ready`. Then the other.

`shop` is open, and sells. It must not stop.
