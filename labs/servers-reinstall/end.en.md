**The system is one hour old, and the server has kept its place.** What each memory did:

| Memory | Where | What it did |
| --- | --- | --- |
| The old SSH key | Your computer | Stopped you, and Ansible. You removed it because you knew the reason |
| The line in `multinode` | Your computer | Still right: nothing to change |
| The service in Nova | The database | Same line, same status: still `disabled`, until you say so |
| The agent in Neutron | The database | `down`, then alive again, under the same name |

**Never remove an SSH key without a reason.** The warning is the same when somebody has put another machine in the place of yours.

**The identity of a compute.** Nova gives each compute host a number, in a file of the server itself: `compute_id`. It went away with the
disk. When Nova knows a host and the host has lost this file, `nova-compute` refuses to start: `No local node identity found, but this is
not our first startup on this host`. You did not see this, because Kolla-Ansible asks Nova for the old number, and writes the file again
before the first start. With another tool, or by hand, keep this file, or delete the service in Nova before the new start.

**What is different on a real cloud.** Installing a system takes from ten minutes to an hour, and a tool does it through the network. If the disks
of the VMs are on the server itself, and not in shared storage, a reinstallation erases them too: check it before. And the settings that
somebody made by hand on the old system are lost. If you miss one, its place is in your tools, not on the server. We have not compared
this lab with a real cloud.
