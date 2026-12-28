Your files are ready: `multinode` and `/etc/kolla`. The three servers are still empty. Before OpenStack, each one needs the
same things: Docker, a few packages, and the addresses of the two others. You could log in three times and type it all.
Or give one command, on the deploy host:

```
kolla-ansible bootstrap-servers -i multinode
```

While it runs, look at what it writes. Every command of Kolla-Ansible speaks like this, so you learn to read it once:

| You see | It means |
| --- | --- |
| `TASK` | One small job, done on every server that needs it |
| `ok` | It was already as it should be. Nothing was touched |
| `changed` | Ansible has just changed something there |
| `skipping` | This job is not for this server, or not for your settings |
| `fatal` | It failed, and this server stops here. The others go on |
| `RECAP` | The end: one line for each server, with the totals |

The lines `[WARNING]` about host patterns are normal: they only name options that you did not choose.

**Start with the end.** Go to `PLAY RECAP` first. If a server has `failed=1`, look for `fatal` above it.

Then look for yourself: `ssh compute-1 docker ps`.
