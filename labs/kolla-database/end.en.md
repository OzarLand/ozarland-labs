**The cloud remembers everything again.** Nothing was lost: a stopped database keeps its data in the volume `mariadb`.

| What you saw | What it meant |
| --- | --- |
| `HTTP 500` in each command | The service answers, and something behind it does not |
| The shop answers | The VMs do not need the database to run |
| One container that is not `Up` | The origin |

**You did not restart the others.** They open a new connection when they need one.

**And with three controllers?** Then MariaDB runs three times, and the three copies must agree: this is a **cluster**. When all of them
stop, none of them may start alone, because it could have old data. Kolla-Ansible refuses too, and gives you the command:
`kolla-ansible mariadb-recovery`. It asks each server how far its data goes, starts the one that is ahead, then the others. This cloud has
one controller, so a simple start is enough. If you like, start this lab over and try the command: read in its output how it looks for this number.

`mariadb-recovery` repairs the **order** of the start. It does not repair a setting, and it does not bring back data that is gone. For
that, there is the backup of the lab [Back up the database](../kolla-backup/).

**What is different on a real cloud.** Here all the commands fail at once, with the same message. On a real one, some wait for a long
time before they fail, and the logs of all the services fill with errors. The number after `Exited` can be another one. We have not compared
this lab with a real cloud.
