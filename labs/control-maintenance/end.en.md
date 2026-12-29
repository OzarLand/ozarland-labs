**Two servers were opened in one day, and the cloud answered all the time.** The rule fits in one line: one at a time, and never the next one
before the last one has caught up.

| Before you turn a control server off | How you know |
| --- | --- |
| The two others are there, and up to date | `wsrep_cluster_size` is `3`, each one says `Synced` |
| The queues can do without it | `check_if_node_is_quorum_critical` says so |
| It carries no router | `openstack network agent list --router demo-router` |

**`poweroff`, and not `power off`.** With `poweroff`, the database says goodbye to the two others, and they count again: two out of two. When
the power is cut, they must decide whether you are dead. With three servers, both ways end well. With two servers left, the database survives only the first one.

**The queues never count again alone.** Each one has three copies, even when a server is off. That is why the second `poweroff` came too early for them
if the first server was not back, even after a clean stop.

**And the DHCP service?** Neutron moves it alone, about two and a half minutes after the death of its server. A VM that has its address
keeps it. If you also move it by hand, a new VM does not wait: `network agent add network --dhcp`, then `remove network --dhcp`.

**What is different on a real cloud.** The move of a router cuts the open connections, so tell the customers, or choose the hour. With many
routers, people write a loop, and check it twice. The same order serves for a new kernel, or a new system disk. We have not compared this lab
with a real cloud.
