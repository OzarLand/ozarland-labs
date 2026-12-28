**You said who would restart, and you were right.** One container, on one server, for a few seconds. The VMs did not notice.

| Moment | What you did |
| --- | --- |
| Look | `ls -R /etc/kolla/config`: what waits here, and whose is it? |
| Predict | `genconfig`, then `grep changed:`. A file that changes is a container that will restart |
| Change | `reconfigure -t nova` |
| Verify | `grep -A3 HANDLER run.txt`, and `docker ps`: the column `STATUS` says since when |

`genconfig` has a trap: the new files are on the servers now, and the containers have not read them. **If one of them restarts for
another reason, it takes the new setting.** Do not leave this state for tomorrow.

**The tag protects you from what others left.** Without `-t nova`, Ilyan's change would have gone out in the middle of the day,
with a restart of the network agents. Better still: keep `/etc/kolla/config/` in Git, with one change at a time.

**The hour is over?** Debug messages fill the disk, and hide the important lines. Remove your file, and run the same command again:

```
rm /etc/kolla/config/nova/nova-scheduler.conf
kolla-ansible reconfigure -i multinode -t nova
```

This is a second restart of `nova_scheduler`. Tell Jo before, not after.

**What is different on a real cloud.** The run was the real one, with the files that Kolla-Ansible 22.2.0 makes. The servers were
simulated: the debug messages here are a few of the real ones, and a real scheduler writes many more. On a cloud with other
services, `genconfig` may restart a container: a few optional roles do it. Read the handlers of this run too.
