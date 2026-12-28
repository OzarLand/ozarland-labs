**The shop has its host.** One word, `down`, hid three situations that need three different actions:

| The host answers? | `nova_compute` | What you do |
| --- | --- | --- |
| Yes | Stopped | Start it |
| Yes | Runs, but reaches nobody | Restart it |
| No, and its power is off | Gone with the host | Evacuate |

What if the host does not answer, but its power is **on**? Its VMs may still run. Turn the power off first, check that it
is off, then evacuate. This is called **fencing**.

**What is different on a real cloud.** `ipmitool` also needs an address, an account and a password. With Ceph, you also
block the lost host from the storage. If the disks are on the host itself and not in shared storage, evacuation builds the
VM again from its image, and **its data is lost**. And after the repair, look for what stopped the service: it may happen
again tonight.

This lab simulates one service on the hosts, `nova-compute`. The other containers are listed, but nothing happens in them.
