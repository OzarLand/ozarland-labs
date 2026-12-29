A fan of `ceph-3` makes the noise of a plane. Jo wants to open the server: 25 minutes, with the power off. The cluster has grown, and has
four servers now.

Ceph can live without one server. But it does not know that this one comes back.

```diagram
alt: "When a server is silent, Ceph marks its disks down after some seconds. After ten minutes, it marks them out and copies all their data elsewhere. The flag noout stops it before this last step."
rows:
  - - { box: The server is silent, kind: fault }
    - { arrow: "20 seconds" }
    - { box: "Its disks are `down`", note: "two copies are left", kind: service }
    - { arrow: "10 minutes" }
    - { box: "Its disks are `out`", note: "Ceph copies all their data elsewhere", kind: network }
  - { box: "The flag `noout`", note: "forbids the last step", kind: person }
```

This is exactly what you want when a server dies at night. For a planned stop, it is a waste: hundreds of gigabytes leave, then come
back, and the VMs share the disks with all this traffic.

| Flag | What it says to Ceph |
| --- | --- |
| `noout` | "If a disk is silent, wait. Do not replace it" |

You set a flag with `ceph osd set noout`, and you remove it with `ceph osd unset noout`.

**Before you stop a server, ask if you may.** `ceph osd ok-to-stop` answers for a list of disks.
