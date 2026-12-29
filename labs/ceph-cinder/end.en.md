**The orders have three copies, in three servers.** `shop` can move, and its volume does not have to: every compute server can open it.

| With LVM on one server | With Ceph |
| --- | --- |
| One server keeps the volume. It stops, the volume stops | Three copies. One server may stop |
| The data goes through this server | Each compute server talks to all the disks |
| `iscsid` and `tgtd` carry the disk | Nothing to add: the hypervisor speaks to Ceph itself |

**`cinder-volume` does not see the data.** It makes volumes, removes them, and makes them bigger. If it stops, nobody can create a volume,
and the VMs go on writing.

**Then why only one `cinder-volume`?** Two of them for the same pool must agree on who does what. They need a small extra service for this,
such as Valkey or etcd, and Kolla-Ansible refuses to deploy two without it. Clouds with three controllers do that.

**What is different on a real cloud.** The runs of Kolla-Ansible were the real ones. Cinder, Nova and Ceph were simulated, and we have not
compared the result with a real cloud. Between the compute servers and Ceph, real clouds have a network of their own, at 25 Gbit/s or more:
each write of a VM goes there, three times.
