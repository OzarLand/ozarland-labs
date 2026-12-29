**The fan is silent, and no data travelled.** While `ceph-3` was away, the other servers wrote two copies. When it came back, it only took
what it had missed.

**Your four gestures, for each server of storage:**

1. Ask: `ceph osd ok-to-stop`, and `ceph -s` in good health.
2. `ceph osd set noout`
3. One server, never two. Then wait for `active+clean` before the next one.
4. `ceph osd unset noout`

**The fourth is the one that people forget.** With `noout` left on, everything works, until a disk dies. Then Ceph waits for ever, with two
copies, and nobody repairs. This is why it stays in `HEALTH_WARN` as long as the flag is there.

**With only three servers**, the copies of the third one have no other server to go to, because each server has one copy. Ceph would stay
`degraded` and wait. The fourth server is what lets a cluster repair the loss of a whole server.

**What is different on a real cluster.** `ceph orch host maintenance enter ceph-3` does the first two gestures at once, for one server. We
kept them apart, to see them. Ceph is simulated here, and we have not compared it with a real cluster.
