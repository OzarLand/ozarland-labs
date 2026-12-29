The shop needs a safe place for its orders: a **volume**, a disk that lives beside the VM. Cinder gives volumes, and your cloud does not
have Cinder yet.

You could keep the volumes in a disk of one compute server. Then this server would become the most precious of the island. You have Ceph
now: put them there.

```diagram
alt: "Cinder on control-1 asks Ceph to make a volume. The VM on compute-1 then opens this volume in Ceph."
rows:
  - - box: "`control-1`"
      kind: server
      in: [{ box: Cinder, note: "gives the order", kind: service }]
    - { arrow: "make a disk of 10 GB" }
    - { box: "Ceph, pool `volumes`", kind: network }
  - - box: "`compute-1`"
      kind: server
      in: [{ box: "`shop`", kind: vm }]
    - { arrow: "opens the disk", way: both }
    - { box: The volume, note: "`orders`", kind: file }
```

Two services need Ceph this time. Cinder makes the disks, and Nova opens them for the VMs. Nova learns the address of Ceph from Cinder, so it
only needs the key.

| File, in `/etc/kolla/config/` | For whom |
| --- | --- |
| `cinder/ceph.conf` | Cinder |
| `cinder/cinder-volume/ceph.client.cinder.keyring` | Cinder |
| `nova/ceph.client.cinder.keyring` | Nova. Yes, the same key |

The user `client.cinder` and the pool `volumes` are there. Remember the tabs that Ceph puts in `ceph.conf`: remove them.

**This change is for a quiet hour.** It restarts Nova, Glance and HAProxy. The VMs that run do not feel it.

The runs are long. Send them to a file, and read the end:

```
kolla-ansible deploy -i multinode > deploy.txt
tail -6 deploy.txt
```
