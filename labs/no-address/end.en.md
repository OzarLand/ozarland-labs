**The two servers of the shop answer.** You followed the address from the VM to the service that gives it:

| What you look at | What it says |
| --- | --- |
| `openstack console log show` | Did the VM get an answer? |
| `openstack network agent list` | Is the DHCP agent alive? |
| `docker ps -a`, and the log | Is it stopped, or cut off? |
| `openstack subnet show` | Was it asked to give addresses? |

**After such a fault, think of every VM created while it lasted.** Nova shows them all as `ACTIVE`. The hour of their
creation gives you the list, and the console of each one gives the answer.

**What is different on a real cloud.** The console prints a full start, with other words for each system: look for `DHCP`
and `lease`. Some systems ask again after a while, others wait for a restart. A lease lasts one day by default, so a long
fault ends up reaching the old VMs too. And with OVN there is no DHCP agent: OVN itself answers the VMs, on each host.
