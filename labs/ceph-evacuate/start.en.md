It is 3 in the morning. `compute-2` lost its power supply, and `db` was running there. The customers of the shop see an error.

A month ago, the disk of `db` was a file inside `compute-2`. You would have built the VM again from its image, without its data.

Today, all the storage of the island is in Ceph.

```diagram
alt: "compute-2 is dead. The root disk of db and its volume orders are in Ceph, which works. compute-1 works too, and can open them."
rows:
  - - { box: "`compute-2`", note: "dead", kind: fault }
    - { box: "`compute-1`", note: "works", kind: server }
  - box: Ceph
    kind: network
    in: [[{ box: "Root disk of `db`", note: "pool `vms`", kind: file }, { box: "`orders`", note: "pool `volumes`", kind: file }]]
```

The command is `openstack server evacuate`: Nova starts the VM again on another server.

**One rule first: prove that the old server is dead.** If `compute-2` still ran `db`, two VMs would write to the same disk, and destroy it.
You have two proofs. The power of the server, that you know:

```
ipmitool -H compute-2-bmc power status
```

The second one is new. Ceph knows who has a disk open:

```
ssh ceph-1 rbd status vms/ID_disk
```
