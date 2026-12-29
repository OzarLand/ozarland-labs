**They woke up alone.** A write that waits is not lost: the VM asked, and Ceph answers when it can. A restart would have been worse.
The VM would have waited for the same disk, and lost what it had in memory.

**One full disk stops everybody.** Ceph does not fill the disks equally. It stops all the writes when the *first* disk reaches 95 %,
because a disk that is really full cannot even repair itself.

| Level | What Ceph does |
| --- | --- |
| 85 %, `nearfull` | It warns. **This is your alarm**, not the next one |
| 90 %, `backfillfull` | It no longer copies data to this disk |
| 95 %, `full` | It stops the writes of all the pools |

The warning had been there for days, in `ceph -s`. Nobody was reading it: send `HEALTH_WARN` to a person.

**So that it does not come back**, give the pool of the backups a limit: `ceph osd pool set-quota backups max_bytes` and a number. Then the
backups stop, and the shop goes on.

**You are really stuck, with nothing to remove?** `ceph osd set-full-ratio 0.96` gives a little air, for some minutes: the time to remove
or to add disks. It is not a solution.

**What is different on a real cluster.** Ceph takes some time to free the space of a big object: watch `ceph df` go down. Ceph is simulated
here, and we have not compared it with a real cluster.
