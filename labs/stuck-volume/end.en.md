**The prices are on `shop-2`.** You looked for the truth before you touched the records:

| What you look at | What it says |
| --- | --- |
| `openstack volume service list`, `openstack compute service list` | Is a service of the chain down? |
| `openstack server event show` | Did the detach end, and how? |
| `virsh domblklist` | Does the VM still have the disk? |

**`openstack volume set --state` repairs nothing.** It writes a word in the records of Cinder. Use it only to make them say
what the hypervisor shows, so that a normal detach can start again. The word `available`, on a disk that a VM still has, is
the dangerous one: a second VM could write on it, and two writers destroy a file system. Here Nova refused, because it had
its own record. Do not count on it: other tools ask Cinder alone.

**What is different on a real cloud.** A guest that still uses the disk does not let it go: Nova tries for a few minutes,
then puts the volume back to `in-use` by itself. Ask the owner of the VM to unmount it first. And the disk of a volume has
another name in `virsh domblklist` with Ceph or NFS.
