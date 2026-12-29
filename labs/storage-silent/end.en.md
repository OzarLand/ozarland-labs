**The old VMs told you nothing, and this was the trap.** They had opened their disks before Saturday. A connection that is open does not show
its key again. So a cloud can look healthy for weeks, until the first restart of a server.

| The fault | Who sees it | Where to look |
| --- | --- | --- |
| Another key | Every new connection, from Nova and from Cinder | `ceph auth get`, and the keyrings of Kolla-Ansible |
| A right is missing | One service, in one pool | `ceph auth get`, the line `caps osd` |
| Not enough copies | Everybody, for a part of the data | `ceph -s`: `inactive`, `undersized` |

**After any work on the storage**, create a VM, plug a volume into it, and delete both. It takes one minute. It is the only proof that the
whole way is open.

**Changing a key without a cut** is possible: give the new key to Kolla-Ansible, run `reconfigure`, and check. Do it at a quiet hour, because
between the two, nothing new can start.

**What is different on a real cloud.** The run of Kolla-Ansible was the real one. Nova, Cinder and Ceph were simulated, and we have not
compared them with a real cloud. There, the errors of a client of Ceph often go to the log of `libvirt` too:
`/var/log/kolla/libvirt/libvirtd.log`.
