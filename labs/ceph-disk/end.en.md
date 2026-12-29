**A new disk, the same number, and nobody woke up.**

**Why was there no hurry?** A dead disk is dangerous only while copies are missing. Ceph waited ten minutes, because most silent disks come
back. Then it put the disk *out*, and made the copies again on the other disks of `ceph-2`.

**Is this always possible?** The other disks need the room. In this cluster, the copies of `ceph-2` must stay in `ceph-2`: each server has
one copy. With fuller disks, they would not fit, and Ceph would stay `degraded`. So keep some free space in every server: at least one disk.

**The order matters.** Change the disk first, and the orchestrator sees an empty disk. It takes it at once, under a new number, and the
old one stays in the list as `down`.

**Before you pull a disk that still works**, ask:

```
ssh ceph-1 ceph osd safe-to-destroy 4
```

**What is different on a real cluster.** `remote-hands` only exists in these labs. In the room, make the light of the disk blink before you
pull it: `ceph device light on` and its name. A new disk fills for hours, not minutes. Ceph is simulated here, and we have not
compared it with a real cluster.
