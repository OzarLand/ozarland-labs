**`compute-2` can run VMs.** Without `/dev/kvm`, Kolla-Ansible would have deployed it without a word: `nova_compute_virt_type` is `kvm`
by default, and nobody looks if the server can do it. You would have found out with the first VM.

| | Control host | Compute host |
| --- | --- | --- |
| What it runs | Databases, queues, APIs, in containers | The VMs |
| Virtualization | Not needed | **Needed**: `/dev/kvm` must exist |
| Memory | For the databases and many small services | For the VMs. The more, the better |
| Disk | Must write **fast**: each change waits for the databases | Big, if the disks of the VMs are there |
| If it stops | Nobody can change the cloud. The VMs go on | Its VMs stop |
| How many | Three, so that two can still agree | As many as the VMs need |

**The habit to keep:** write down what you check on a new server, and check the same things on each one. Two machines of the same order can
come with different settings in their firmware.

**What is different with real servers.** `remote-hands` does not exist: you open the firmware yourself, through the console of the BMC, or
with a tool of the maker. A compute host inside a VM, for a test, can have no virtualization at all. Then `nova_compute_virt_type: "qemu"`
works, and its VMs are very slow. The outputs here were rebuilt by hand, and not compared with real servers.
