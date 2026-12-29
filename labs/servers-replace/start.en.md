The phone rings: the shop has lost its database. `db` was on `compute-2`, and `compute-2` says nothing.

```
openstack compute service list
ipmitool -H compute-2-bmc power status
ipmitool -H compute-2-bmc sel list
```

You planned the last two pieces of work. **Nobody plans this one.** So the order changes: the customer comes first, the machine after.

```diagram
alt: "First the VM db: prove that the server is off, evacuate, start. Then the machine: replace it, deploy, prove that it works, write it down."
rows:
  - box: Now, for the customer
    kind: group
    in: [[{ box: Prove, note: "it is off", kind: server }, { arrow: "" }, { box: Evacuate, note: "on another server", kind: vm }, { arrow: "" }, { box: Start, note: "`db`", kind: vm }]]
  - { arrow: "then, without hurry" }
  - box: Today, for the cloud
    kind: group
    in: [[{ box: Replace, note: "the machine", kind: server }, { arrow: "" }, { box: Deploy, note: "`--limit`", kind: service }, { arrow: "" }, { box: Write, note: "the register", kind: file }]]
```

**An evacuation is dangerous if the server still runs**: `db` would exist twice, and write twice to the same disk. Nova only sees that the
service is silent. You prove that the power is off.

Another machine waits on the shelf:

```
remote-hands shelf
```

It takes the name and the address of the old one. The inventory does not change, and the disks of the VMs are in shared storage.
