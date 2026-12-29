**The orders have a disk of their own.** If `shop` breaks, the volume `orders` stays, and you plug it into the next VM.

**A service is more than its containers.** This is what the full `deploy` did for Cinder:

| Where | What | With `-t cinder` |
| --- | --- | --- |
| `control-1` | `cinder_api` and `cinder_scheduler`, the database, the account in Keystone | Done |
| `compute-2` | `cinder_volume`, which cuts the volumes in `sdb` | Done |
| `control-1` | HAProxy starts again, and listens for Cinder | **Not done** |
| Both compute servers | `iscsid`, which plugs a disk that comes through the network | **Not done** |
| `compute-2` | `tgtd`, which sends the disk | **Not done** |
| Nova, everywhere | The section `[cinder]` of `nova.conf` | **Not done** |

So use a tag to change a service that exists. To add one, run `deploy` without a tag, at a quiet hour.

**Why does `vgs` show so little free space?** You made one volume of 10 GB, and 475 GB seem gone. Cinder made a *pool* with 95 % of the
group when it started, and it cuts the volumes in the pool. A volume takes its place there only when data comes in.

**One disk, one server.** If `compute-2` stops, all the volumes stop with it, also for the VMs of `compute-1`. A volume is not a backup.
Clouds that cannot stop use a storage system on several servers, such as Ceph. The part about storage of this path does it.

**Inside the VM**, the volume is an empty disk, `/dev/vdb`. On a real cloud, you would now give it a file system and mount it. The VMs of
this lab have no system inside.

**What is different on a real cloud.** The runs were the real ones. The servers, LVM and the volumes were simulated, and we have not
compared the result with a real cloud. There, `pull` brings the new images first, and this takes minutes.
