The kernel cuts the memory in **pages** of 4 kB, and keeps a list of them. For a VM of 8 GB, this is two million pages to follow. A database that jumps all over its memory loses time in this list.

With **huge pages** of 1 GB, eight are enough. The price: this memory is set aside when the server starts, and the usual VMs cannot use it.

```diagram
alt: "The memory of compute-2 is cut in two halves: 16 GB for the system and the usual VMs, and 16 huge pages of 1 GB for the VMs that ask for them."
rows:
  - box: "The memory of `compute-2`, 32 GB"
    kind: server
    in:
      - - { box: Pages of 4 kB, note: the system and the usual VMs, kind: service }
        - { box: 16 pages of 1 GB, note: the VMs that ask for them, kind: vm }
```

Jo will run a big database on `compute-2` and wants half of its memory in huge pages of 1 GB. Today there are none:

```
ssh compute-2 grep Huge /proc/meminfo
```

There are two ways to change the kernel, and they do not last the same time:

| How | Until when |
| --- | --- |
| `sysctl -w vm.nr_hugepages=…` | The next restart |
| An option of the kernel, in `/etc/default/grub`, then `update-grub` | It comes back at each start |

The second way needs a restart. No VM runs here yet: this is the good day for it.
