**The way in is open again.** You did not need luck: each step of the road has a command that shows it.

| Step | Command |
| --- | --- |
| Where does the address point? | `openstack server list` |
| Does the VM run? | `openstack server list` |
| What may come in? | `openstack security group rule list web` |

**What is different on a real cloud.** Two more things can stop the packet: the system inside the VM (a firewall, a
service that is not started), and the nodes that carry the network. This lab has neither. Both are in the runbook below.
