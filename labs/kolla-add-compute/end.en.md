**The cloud has grown, and nobody noticed.** Same steps as on the first day, for one server.

| What you saw | What it means |
| --- | --- |
| `openstack compute service list` | `nova-compute` started on `compute-3`, and made its own line in the list of Nova |
| `compute-3 -> control-1` in the run | The control server must learn about the new one: `--limit` does not forbid this |
| The first VM went to `compute-3` | Nova prefers the server with the most free memory |

**The old VMs did not move.** Nova never moves a VM on its own because a server has more room. All the new VMs now go to `compute-3`
until it is as full as the others. If you want to balance the cloud, you move some VMs yourself, with a live migration.

**The names.** `bootstrap-servers --limit compute-3` writes `/etc/hosts` on `compute-3` only: the other servers do not have the name of
the new one in this file. A run without `--limit`, at a quiet hour, puts it right. Read first what else it would change.

**What is different on a real cloud.** The runs were the real ones. The server was simulated, and we have not compared the result with
a real cloud. There, the image download takes minutes. Check the processor too: a live migration can fail between two
servers whose processors are too different. And test the new server with a VM of your own, for a day, before the customers get it:
a disabled service receives no VM, and `openstack server create --host` still lets the administrator choose it.
