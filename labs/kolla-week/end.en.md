**Jo comes back on Monday, and there is nothing to say.** This is what a good week looks like.

| The job | What made it safe |
| --- | --- |
| The tour | You found `nova_scheduler` stopped before you needed it |
| The copy of the database | It is older than the first change, so it can bring you back |
| Glance | The same tag on `pull` and on `deploy`: the other new images still wait |
| `compute-3` | `--limit` on each command: nobody else moved |

**Ilyan's file went to `compute-3`.** It does nothing there, but it was not planned. Tell Ilyan: a setting that must wait should not lie in
`/etc/kolla/config/`. The next run without a limit takes it to everybody.

**You have reached the end of the path.** You started with three empty servers. You have deployed a cloud, opened it, changed it, repaired
it, and looked after it alone.

**What this browser did not teach you.** A real run lasts from minutes to an hour. A real network has cables and switches that somebody
plugged wrong. A real cloud often has three controllers, and the database then needs more care. And once or twice a year, the whole cloud
moves to the next release of OpenStack: this is an upgrade, and these labs do not play it.

**The next step is a real one.** The same commands do the same deployment on real machines, and you know them now. The
[deployment patterns](https://academy.ozarland.com/deploy/) of the Academy explain the choices to make first.

If you want more, the last part of the path, **Go further**, has extra labs. Each one stands alone.

We have not compared this lab with a real cloud.
