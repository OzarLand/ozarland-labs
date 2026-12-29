The images and the volumes of the island are in Ceph. One thing is left.

A VM has a first disk, with its system inside: the *root disk*. On the island, it is a file in the compute server where the VM runs.

If this server dies, the file is out of reach. You can build the VM again elsewhere, but from its image: an empty shop, on its first day.

Put this disk in Ceph, and any compute server can start the VM again, with all its data.

```diagram
alt: "Today, the root disk is a file in the compute server, beside the VM. Tomorrow, the VM runs in the compute server, and its root disk is in the pool vms of Ceph."
rows:
  - - box: Today
      kind: group
      in: [{ box: "A compute server", kind: server, in: [{ box: The VM, kind: vm }, { box: Its root disk, kind: file }] }]
    - box: Tomorrow
      kind: group
      in: [{ box: "A compute server", kind: server, in: [{ box: The VM, kind: vm }] }, { arrow: "", way: both }, { box: "Ceph, pool `vms`", kind: network, in: [{ box: Its root disk, kind: file }] }]
```

**Here is the danger.** The setting tells `nova-compute` where the disks are: all of them, old and new. Nova does not move the old files.
A VM that runs goes on. But on its next start, Nova looks for its disk in Ceph, and finds nothing.

So change **an empty server**, one at a time:

1. Empty `compute-2`. The disk of `db` moves with it, as a file.
2. Change the setting for `compute-2` only.
3. Open it again, and prove it with a new VM.

The pool `vms` and the user `client.cinder` are ready. Nova already has the key, for the volumes.
