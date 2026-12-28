**`old-shop` is gone, for Nova and for the host.** These are two different things:

| You delete a VM while its host is | What Nova does |
| --- | --- |
| `up` | Sends the order to the host, and waits |
| `down` | Erases the VM from its books, and frees its address. **The VM goes on running on the host** |

In the second case, a VM that nobody sees keeps running, and its address can be given to another one. When `nova-compute`
comes back, it finds this VM and removes it: 54 seconds after its start on the lab of the Academy, then a round every 30
minutes. If you deleted `old-shop` a second time, that is what happened here.

**What is different on a real cloud.** Other faults leave a VM in `deleting`: a disk that no longer answers, and a VM that
the hypervisor cannot stop. Then read the log of `nova-compute`. Do not remove the VM by hand with `virsh`, and do not edit
the database: Nova, Neutron, Cinder and Placement would each keep a piece of it.
