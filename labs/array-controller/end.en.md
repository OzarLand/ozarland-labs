**The array has new software, and the shop saw nothing.** At each moment, one way was open.

**Why was the setting not enough?** Nova opens a volume once, when the VM starts or takes it. The ways are chosen at that moment. These three
open it again:

| What | Does the VM stop? |
| --- | --- |
| A live migration | No |
| `openstack server reboot --hard` | Yes, for a moment |
| Take the volume out of the VM, and plug it again | The VM runs, without its disk for a moment |

So turn `multipathd` on **the day you connect the array**, before the first volume. It costs one line. Later, it costs one migration for each VM.

**Before each restart**, look at the ways of all the volumes, not of one. A single VM with one way is one customer who calls.

**The array refuses two restarts at the same time**, but it does not know that a server has only one way. This part of the check is yours.

**The first disk of `shop` was in Ceph**, so the live migration had nothing to copy. The two storages helped each other.

**What is different on a real cloud.** The run of Kolla-Ansible was the real one. The array is invented, and the compute servers are
simulated: we have not compared them with real ones. There, look at the ways from the server too:
`docker exec multipathd multipath -ll`. A real array often checks the ways of its servers before it accepts to restart.
