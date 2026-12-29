**The database is back, with all its orders.** Nothing was copied: `compute-1` opened the same disks.

| Where the root disk was | What an evacuation gives back |
| --- | --- |
| A file in the dead server | A new disk, made from the image. The data is out of reach |
| Ceph | The same disk, as it was when the power went out |

It was as if someone pulled the plug of a computer: the system inside checks its disk when it starts, and a good database repairs itself.

**The lock is a help, not a proof.** Ceph gives the disk to one writer at a time. But a server that is only cut from the network
comes back, and would like to go on. Always cut its power before you evacuate.

**When `compute-2` comes back**, its `nova-compute` sees that `db` lives elsewhere, and removes what is left there. Do not delete anything by
hand.

**What is different on a real cloud.** Nova and Ceph are simulated here, and we have not compared them with a real cloud. There, the
watcher of a dead client leaves after about 30 seconds, and the lock of the disk goes to the new one.
