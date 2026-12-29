**The three servers have one time again.** The question was not "is this clock synchronized?", but "with whom?".

What a clock that is away can do to a cloud:

| How far | Who suffers |
| --- | --- |
| Less than a second | Ceph, if you add it: its monitors warn from 0.05 second |
| Some seconds | You: the logs of two servers no longer tell the story in the right order |
| More than 75 seconds | Neutron: when an agent starts, it writes an error with both times |
| Some minutes | Everybody: certificates that are "not valid yet", tokens that end too early |

**The habit to keep:** choose the time servers once, for all the machines of the cloud, and check the **source** and not only the word `yes`:

```
for h in control-1 compute-1 compute-2; do ssh $h "hostname; timedatectl timesync-status | head -1"; done
```

On a big change of time, a database or a VM does not like to see the clock go back. Do it before the deployment, as today. On a cloud in service,
empty the server first.

**What is different with real servers.** Many teams install `chrony` in place of `systemd-timesyncd`, with several time servers: it compares them,
and ignores the one that is wrong. Then `chronyc sources` shows where the time comes from. The 75 seconds are read in the code of Neutron 28.0.2
(`agent_down_time`). We have not compared this lab with real servers.
