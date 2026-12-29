A VM starts with one disk, which holds its system. **When you delete the VM, this disk goes too.** So nothing that matters should live there.

A **volume** is a disk that lives beside the VMs. You plug it into one, you unplug it, you give it to another. OpenStack calls the service that
keeps the volumes **Cinder**.

```diagram
alt: "The disk of the system is inside the VM and dies with it. The volume is beside the VM, and can be plugged into another one."
rows:
  - - box: "`old-shop`"
      kind: vm
      in: [{ box: Disk of the system, note: dies with the VM, kind: file }]
    - box: "`shop`"
      kind: vm
      in: [{ box: Disk of the system, note: dies with the VM, kind: file }]
  - - { arrow: "today", way: both }
    - { arrow: "tomorrow", way: both }
  - { box: "The volume `orders`", note: "stays when a VM goes", kind: network }
```

The shop moves to a new VM. `old-shop` still runs, with the volume `orders`. `shop` is ready, and it is empty. Look:

```
openstack server list
openstack volume list
```

Three things to do:

1. Give `shop` a new volume, `photos`.
2. Move `orders` from the old VM to the new one. It is almost full, so make it bigger on the way.
3. Delete `old-shop`, and check that the orders are still there.

Each command answers at once, and the work takes a few seconds. **Look at the status before the next step**: `available` means free, `in-use`
means plugged into a VM.
