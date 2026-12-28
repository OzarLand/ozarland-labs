**The two sites are back.** One question had cut the search in two: do the silent VMs run?

| `openstack server list` says | Where to look |
| --- | --- |
| `SHUTOFF` | Who stopped them, and when: `openstack server event list`, then `uptime` on the host |
| `ACTIVE` | They run. What is missing is their network: the containers `openvswitch_…` of the host |

**`compute service list` shows the health of `nova-compute`, not the one of the host.** Both faults left it `up`.

**What is different on a real cloud.** When the switch stops, the VMs may still answer for a while: 6 to 25 seconds on the
lab of the Academy. And their network came back between 3 and 30 seconds after the start; here it takes 10. After a restart
of a host, Nova may show the VMs as `ACTIVE` for one more minute. Look also for a network card that did not come back up. If
your VMs must start again with their host, set `resume_guests_state_on_host_boot`. With OVN, the switch is the same, but
another agent writes its paths.
