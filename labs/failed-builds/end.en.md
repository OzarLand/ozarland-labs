**New VMs start again.** You followed the error down to the place that knew:

| Where | What it said |
| --- | --- |
| The VM | Nova has tried, and has no other host to try |
| The log of `nova-compute`, on the host | `Binding failed for port …`: Neutron refused |
| `openstack network agent list` | The Open vSwitch agent of the host is dead |

**`shop` and `db` never noticed.** The agent writes the paths of the packets, and the switch keeps them. Without the agent,
the old VMs go on. Only the new ones fail. That is why this fault can stay hidden for days.

**What is different on a real cloud.** Neutron needs up to 75 seconds to see that an agent is dead. A VM created during that
time does not fail at once: it stays in `BUILD` for five minutes, then goes to `ERROR` with `Failed to allocate the
network(s), not rescheduling`. The cloud of this page does the same, if you want to try. The log is longer there: the error
comes with a full Python traceback. Other faults give the same message too: a bad image property, or a full disk. The logs
of the hosts tell them apart.
