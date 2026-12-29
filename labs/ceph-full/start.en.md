"The shop is frozen. The database too. Did you change something?"

Nobody changed anything. And yet:

```
openstack server list
```

All is `ACTIVE`. The services of Nova are `up`. The servers have power.

What do all the VMs of the island share, now?

```diagram
alt: "The VMs shop and db run on two compute servers. Both write to the same Ceph, where the backups of the island are also kept."
rows:
  - - { box: "`shop`", note: "on `compute-1`", kind: vm }
    - { box: "`db`", note: "on `compute-2`", kind: vm }
    - { box: The backups, note: "every month", kind: file }
  - { arrow: "all write there" }
  - { box: Ceph, note: "nine disks", kind: network }
```

Start with a VM, and go down. What does the system inside `shop` say?

```
openstack console log show shop
```

**A rule of the island:** it keeps the backups of the last two months. We are in December.
