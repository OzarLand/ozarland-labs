A VM has a disk, and this disk dies with the VM. The shop now keeps its orders there. This worries everybody.

**Cinder** is the service that gives *volumes*: disks that live beside the VMs. You plug one into a VM, you unplug it, you give it to
another one. Your cloud does not have Cinder yet. Jo has plugged a second disk, `sdb`, into `compute-2`: the volumes will live there.

```diagram
alt: "The volume is in the disk sdb of compute-2. A VM on compute-1 reaches it through the network, and keeps it if you move the plug to another VM."
rows:
  - - box: "`compute-1`"
      kind: server
      in: [{ box: A VM, note: "sees a disk", kind: vm }]
    - { arrow: "network", way: both }
    - box: "`compute-2`"
      kind: server
      in: [{ box: "`sdb`", note: "group `cinder-volumes`", kind: file, in: [{ box: A volume, kind: network }] }]
```

| Step | Where |
| --- | --- |
| 1. Give the disk to LVM, in a volume group named `cinder-volumes` | On `compute-2`, with `ssh` |
| 2. Say who keeps the volumes: `compute-2`, in the group `[storage]` | `multinode` |
| 3. Ask for Cinder | `/etc/kolla/globals.yml` |
| 4. `prechecks`, `pull`, `deploy`, then a first volume | Here |

LVM cuts a disk into pieces. `pvcreate` gives it the disk, and `vgcreate` puts the disk in a group. Cinder cuts one piece for each volume.

Three lines go in `globals.yml`:

```
enable_cinder: "yes"
enable_cinder_backend_lvm: "yes"
enable_cinder_backup: "no"
```

The last one matters: the backups of the volumes are on by default, and they go to Ceph, a storage system that the island does not have.

**This change is for a quiet hour.** It also restarts the containers of Nova, Glance and HAProxy: for some seconds, nobody can create
a VM. The VMs that run do not feel it. Say it to the island first.

The long runs write a lot. Send them to a file, and read the end:

```
kolla-ansible prechecks -i multinode --use-test-images > checks.txt
tail -6 checks.txt
```
