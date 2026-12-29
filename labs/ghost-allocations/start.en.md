The shop wants its yearly report. It needs a VM with 8 GB of memory, and the cloud refuses:

```
openstack server show report -c status -c flavor -c fault
```

`No valid host was found`. Yet `compute-2` is almost empty. It has 16 GB, and only one small VM. As the administrator:

```
source admin-openrc
openstack server list --all-projects --long -c Name -c Status -c Flavor -c Host
openstack --os-compute-api-version 2.87 hypervisor list --long
```

**Two services count the room, each in its own book.**

| Who | What it counts | Where to read it |
| --- | --- | --- |
| Nova, on each host | The VMs that are there | `openstack hypervisor list --long` |
| Placement | The **allocations**: who holds how much, and on which host | `openstack resource provider …` |

```diagram
alt: "Two books. Each host counts the VMs that it has. Placement counts the allocations. To place a new VM, only the book of Placement is read."
rows:
  - { box: "`report`", note: a new VM of 8 GB, kind: vm }
  - { arrow: "is there room?" }
  - { box: Placement, note: "the allocations: **this book decides**", kind: file }
  - { box: The host, note: "counts its VMs, in its own book", kind: server }
```

To choose a host, Nova asks Placement, and only Placement. For Placement a host is a *resource provider*, and it is named by
its ID. These two commands give you the IDs, then what is counted on one of them:

```
openstack resource provider list
openstack resource provider usage show $(openstack resource provider list --name compute-2 -f value -c uuid)
```

`source openrc` brings you back to your own account, and `ssh compute-2` makes you `root` on the host.

Find what is counted for nothing, correct it, then create `report` again. `shop`, `db` and `mail` must not stop. **This lab has
several possible causes, and the page picks one.**
