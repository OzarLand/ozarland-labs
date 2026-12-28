**You found it before anyone called.** You read first, then you repaired one thing.

| What you see | What it means |
| --- | --- |
| `docker ps` does not show it, `docker ps -a` does | It is stopped. Ask who stopped it, and why |
| `Up … (unhealthy)` | It runs, and its own check fails. Read its log |
| `Up …`, without a word about health | This container has no health check. That is normal for `cron`, `fluentd`, `keepalived` and `kolla_toolbox` |

**Two tours are better than one.** `kolla-ansible check` sees what is missing or stopped on all the servers with one command. In
22.2.0 it does not see a container that is `unhealthy`. `docker ps` does. Use both.

**Who owns what?** The files in `/etc/kolla/` on the servers are written by Kolla-Ansible. If you change one there, your change
works until the next run, or never works, and nobody knows that it exists. Change the deploy host. The next labs do.

**What is different on a real cloud.** The commands are the real ones, and `kolla-ansible` too. The servers were simulated, and
we have not compared these faults with a real cloud. A real log is much longer, and the error is not always in the last lines. With
ten servers, nobody takes this tour by hand: a monitoring tool such as Prometheus takes it every minute. You still need to know
what it looks at.
