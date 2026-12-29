**The cloud runs, and each kind of traffic has its road.** You made the interfaces, and Kolla-Ansible only uses them. This is the border between your work and its work.

| Setting | What goes there | Default |
| --- | --- | --- |
| `network_interface` | All that has no setting of its own | `eth0` |
| `api_interface` | The services, between them | `network_interface` |
| `tunnel_interface` | The packets of the VMs, in their tunnels | `network_interface` |
| `migration_interface` | The memory of the VMs that move | `api_interface` |
| `neutron_external_interface` | The outside of the VMs. **No address on it** | `eth1` |

**The name must be the same on all the servers,** or go in the inventory, on the line of each server. A name in `globals.yml` counts for everybody.

**A VLAN separates, and does not protect the speed.** The three networks share the same cables. A VM that moves can still fill them. When this hurts, ask the
network team for a priority, or give the biggest traffic cards of its own.

**On a cloud in service,** a change of `tunnel_interface` cuts the VMs from each other until all the servers have it. Decide it before the first
deployment, as here.

**With Ceph,** you would add one or two numbers: the storage often becomes the biggest traffic of all.

**What is different with real servers.** The real Kolla-Ansible 22.2.0 wrote the files of the services. The interfaces and the switch were simulated, and not
compared with real ones.
