**The name is the same, and everything behind it is new.** The shop waited for the first half of your work only.

| | Planned work | A server that died |
| --- | --- | --- |
| The VMs | Move while they run | Are built again elsewhere, and restart |
| The command | `server migrate --live-migration` | `server evacuate`, then `server start` |
| What you prove first | The server is empty | The server is **off** |
| The hurry | None | For the VMs. Not for the machine |

**The same name, or a new one?** Both work.

- **The same name**: nothing to change in the inventory, in the settings and in the monitoring. The history of the two machines is mixed: only the
  register tells them apart.
- **A new name**: you take the old one out of Nova, Neutron and the inventory, and add the new one, as in the labs
  [One compute less](../kolla-remove-compute/) and [One more compute](../kolla-add-compute/). It is longer, and clearer.

**The new server took VMs at once**: its service was still `enabled`. When you are not sure of a machine, disable the service before `deploy`, and
enable it after your own tests.

**What is different on a real cloud.** Another model often gives other names to its network cards, and `network_interface` must then have a
value for this server alone. Its processor is newer: a VM that started on it may refuse to go back to an old server while it runs. The
storage also has a list of the servers that may connect. And the best day to buy a spare server is not the day when you need it. We have not
compared this lab with a real cloud.
