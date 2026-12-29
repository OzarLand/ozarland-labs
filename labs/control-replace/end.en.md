**The shop waited for two commands, and not for a new machine.** Then you put a server back in a group that works, without stopping the group.

Who did what, when the new `control-1` arrived empty:

| What | Who brought it back |
| --- | --- |
| Its containers and its files | Kolla-Ansible |
| The database | Galera: the new server asked the others for a copy of everything |
| Its place in RabbitMQ | RabbitMQ: a new node joins alone |
| **The copies of the queues** | **You**, with `rabbitmq-queues grow` |
| Its agents of Neutron | They reported again under the same name |
| The router | Nobody. It works on `control-2`, and it can stay there |

**The trap is the line of the queues.** Everything is green, `cluster_status` shows three nodes, and yet each queue has two copies, or counts
on a copy that does not exist any more. You discover it the day another server stops. So look at `members` and `online`, side by side.

**Why `--limit control`, and not `--limit control-1`?** The settings of each control server hold the names of the others. A run that sees only
one of them writes a file where it is alone.

**What is different on a real cloud.** The copy of the database takes minutes or hours, and the server that gives it works harder meanwhile.
Take a backup before you start. If your cloud has other services on the control servers, such as volumes, images on a local disk or
certificates, each of them has its own step. The real `rabbitmq-queues grow` takes time when the queues are full. We have not compared this
lab with a real cloud.
