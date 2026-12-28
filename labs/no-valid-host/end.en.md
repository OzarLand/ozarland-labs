**`report` has its host.** You turned a vague message into a precise cause, with three questions:

| Question | Command |
| --- | --- |
| What was asked for? | `openstack server show report -c flavor` |
| Which hosts are in service? | `openstack compute service list` |
| Which hosts have room? | `openstack --os-compute-api-version 2.87 hypervisor list --long` |

The option `--os-compute-api-version 2.87` asks for an older version of the API. Since the version 2.88, Nova no longer
shows what a host has left: Placement does.

**What is different on a real cloud.** There are more tests: availability zones, GPUs, rules that keep two VMs apart. The
log of `nova-scheduler` names the test that failed. This lab has no logs and no Placement commands.
