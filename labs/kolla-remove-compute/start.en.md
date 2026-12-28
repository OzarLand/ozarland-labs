Winter is quiet on the island. Jo needs a server for the harbour, and takes `compute-2` back. Two VMs run on it, `db` and `report`,
and the shop on `compute-1` needs `db`. **Nobody may notice.**

A server has a place in four lists: the VMs that run on it, its containers, your inventory, and what Nova and Neutron remember. You
take it out of each of them, **from the one that hurts the most to the one that hurts the least**:

| Step | Command |
| --- | --- |
| 1. No new VM | `openstack compute service set --disable compute-2 nova-compute` |
| 2. No VM left | `openstack server migrate --live-migration`, then the ID of each VM |
| 3. No container left | `kolla-ansible stop`, **for this server only** |
| 4. Out of the inventory | Remove its line in `multinode` |
| 5. Out of the lists | `openstack network agent delete`, then `openstack compute service delete` |

The third step is a dangerous one. The command wants a long option, and its help says why:

```
kolla-ansible stop --help
```

Write the command, then stop, and read it again. Which word keeps the rest of the island running?

To see the VMs of a server:

```
openstack server list --all-projects --host compute-2
```

The account of the administrator is loaded. After each step, look at the result before you start the next one.
