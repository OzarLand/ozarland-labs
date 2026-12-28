**Both services have restarted, and the shop sold all along.** Before a restart, ask what stops with the service:

| Service | What it carries | What to check |
| --- | --- | --- |
| `nova_libvirt` | Nothing: a VM is a process of the host | `PidMode` is `host` |
| `neutron_openvswitch_agent` | Nothing: Open vSwitch carries the packets | `drop_flows_on_start` is not `True` |
| `openvswitch_vswitchd` | **The packets of every VM** | Empty the host first |

While they restart, orders wait: a new VM is not plugged in, a VM does not start or move. Choose a quiet moment, and check
that no migration is running.

**What is different on a real cloud.** On the lab of the Academy, both restarts lost none of the packets sent every half
second, and the one of the agent took about 70 seconds. The case where the agent erases the flows was read in the code of
Neutron, not tried: here the network comes back after 10 seconds, an invented time. A change of configuration or a new image
is not a plain restart: Kolla-Ansible does it with `deploy` or `upgrade`, and creates the container again. And with OVN,
there is no Open vSwitch agent.
