**You lost a disk, and nobody lost a letter.** Two copies were enough to read and to write.

| What you saw | What it means |
| --- | --- |
| `4.4 TiB` and `1.4 TiB` | The raw space, and what you can store. Count with the second |
| `acting ([…])` | The three disks of an object, one in each server |
| `1 osds down` | A disk is silent. Its data lacks a copy, and still answers |
| `active+clean` | All the copies are there, in their places |

**What if two copies are gone?** With one copy left, Ceph stops the writes, and even the reads, of this data. It prefers a VM that waits to
a VM that writes in one place only. This is the rule `min_size 2`. Leave it alone: many people have lost data after changing it to 1.

**Nobody asked where the letter is.** The place comes from a calculation on its name, and every client can do it. So there is no central
server that all the traffic must cross.

**What is different on a real cluster.** The servers and Ceph are simulated, with the messages of Ceph Tentacle 20.2.4. We have not compared
them with a real cluster. There, `ceph` often runs in a container: `cephadm shell -- ceph -s`.
