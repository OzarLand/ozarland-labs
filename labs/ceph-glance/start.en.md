An image is the model of a disk. On the island, Glance keeps the images as files, on `control-1` only. If the disk of `control-1` dies,
nobody can create a VM any more.

Ceph is ready: the pools and the users are there. You start with **Glance**, because it is the easiest: no VM depends on it to run.

```diagram
alt: "Today, Glance writes files on control-1. After your change, new images go to the pool images of Ceph, and the old files stay readable."
rows:
  - box: Glance
    note: "on `control-1`"
    kind: service
  - { arrow: "keeps the images in" }
  - - { box: Files, note: "the old images", kind: file }
    - { box: "The pool `images`", note: "the new images, in Ceph", kind: network }
```

Glance needs to know three things:

| What | Where you write it |
| --- | --- |
| Where Ceph is | `/etc/kolla/config/glance/ceph.conf` |
| With which key | `/etc/kolla/config/glance/ceph.client.glance.keyring` |
| That it must use it | `/etc/kolla/globals.yml` |

Ceph writes the first two for you:

```
ssh ceph-1 ceph config generate-minimal-conf
ssh ceph-1 ceph auth get-or-create client.glance
```

**Two traps wait on this road.** One stops the run, and the other makes no noise at all. After the run, check the old images, not only the
new ones.

Send images to Ceph as **raw** disks. A file `qcow2` is a compressed box: Ceph can keep it, but nobody can start a VM straight from it.
