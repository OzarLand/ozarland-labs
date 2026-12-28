From the lookout, LUMO and Neri saw the storm come. It went through the village twenty-five minutes ago. Now people knock
at the door of the town hall, all at once:

| Who | What they say | Address |
| --- | --- | --- |
| The library | "Nobody can read us any more." | `203.0.113.50` |
| The school | "We are open. Please do not close us." | `203.0.113.51` |
| The market | "We wanted to open this morning. The cloud said no." | `203.0.113.52` |

**Several things are broken, and some repairs need others.** So do not start with the one who knocks the loudest. First walk
around the village, and write down what you see:

```
source admin-openrc
openstack compute service list
openstack network agent list
openstack volume service list
openstack server list --all-projects --long -c Name -c Status -c Host
```

What Nova says about a VM is the last thing it heard. `ping` tells you what is true now.

The village has two compute hosts, `compute-1` and `compute-2`, one host for the network, `network-1`, and one for the
volumes, `storage-1`. `ssh` and the name of a host makes you `root` on it. OpenStack was installed with Kolla-Ansible: each
service runs in a container. `ipmitool -H compute-1-bmc power status` asks the small computer that manages the power of
`compute-1`.

`library` has a volume, `archives`: it must keep it. `source openrc` brings you back to your own account.

**Before your first repair, write the order on a piece of paper.** What does each repair need, to work?
