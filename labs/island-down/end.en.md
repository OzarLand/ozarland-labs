**The village is open again.** Four things were broken:

| What | How you see it | The repair |
| --- | --- | --- |
| `nova-compute` on `compute-2` lost RabbitMQ | `down`, but the container runs and `school` answers | Restart the service |
| The DHCP agent lost RabbitMQ at the same minute | `XXX` in the list of agents | Restart the service |
| `cinder-volume` was stopped | `down`, and its container is `Exited` | Start the service |
| `compute-1` has no power, and does not come back | `ipmitool` says `off`, after `power on` too | Evacuate its VM |

**The order counts, because the repairs need one another.**

1. The services that everybody shares come first: here the storage, the network, and one host that can take VMs.
2. Then the VMs that are lost. To evacuate `library`, Nova needed `compute-2` alive, and Cinder to move the volume. Without
   the first, the answer is `No valid host was found`. Without the second, Nova insists for five minutes, then puts the VM
   in `ERROR`.
3. New VMs come last. `market`, created before the DHCP agent was back, would have been `ACTIVE` with no address.

**`school` needed nothing.** Its host looked `down` in Nova, like the other one. Evacuating or rebooting "all that is `down`"
would have closed the only thing that worked.

**What to do next, on a real cloud.** Two agents lost RabbitMQ at the same minute: read the log of RabbitMQ, not only theirs.
Leave `compute-1` disabled until someone has repaired it. And write what happened while you remember it: what broke, in which
order you repaired, and what you would check first next time.

**What is different on a real cloud.** After a storm there are more than three VMs, and the services come back more slowly.
RabbitMQ and the database have their own order of repair, before everything here. This lab has them in good health.
