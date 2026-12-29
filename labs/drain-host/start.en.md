A new kernel is installed on `compute-1`. It only runs after a restart, and a restart stops every VM on the host. **So the
host must be empty first.**

```
source admin-openrc
openstack server list --all-projects --host compute-1
openstack compute service list --long
```

| VM | What the customer says |
| --- | --- |
| `shop` | Sells day and night. It must not stop |
| `db` | The database of `shop`. It must not stop either |
| `archive` | Off for months. Nobody waits for it, but nobody wants to lose it |

You are the administrator. Yours is the **only maintenance planned today**.

The work has six steps, always in this order:

1. **Disable** `compute-1`, so that no new VM arrives.
2. **Move** its VMs. One that runs moves live, one that is off moves cold.
3. **Check** that they left. A command that prints nothing only says that Nova accepted the work.
4. **Restart**: `ssh compute-1`, then `reboot`.
5. **Check** that the host is back.
6. **Enable** it.

```diagram
alt: "The VMs of compute-1 go to the other hosts. compute-1 restarts while it is empty."
rows:
  - - box: "`compute-1`"
      note: disabled
      kind: server
      in: [{ box: "`shop` `db`", kind: vm }, { box: "`archive`", note: off }]
    - { arrow: "live, or cold" }
    - { box: The other hosts, note: "with enough room", kind: server }
```

The VMs belong to another project than the administrator's: name them by their `ID`. Their disks are in shared storage that
all hosts can read, so only the memory travels. **This lab has several possible situations, and the page picks one.**
