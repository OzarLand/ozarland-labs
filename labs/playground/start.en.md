This cloud is yours. There is no exercise and nothing to win. Break it, then start over.

You have two accounts. You start with the one of a user; the other is the administrator:

```
source admin-openrc
openstack compute service list
source openrc
```

**Ideas**

- Ask for more than the quota allows: `openstack server create --image cirros --flavor m1.tiny --network private --min 20 --max 20 many`
- Delete a network while a VM uses it, and read who refuses.
- Take both compute hosts out of service, then create a VM.
- Write a small script: loops, pipes, `jq` and variables work.

```
for i in 1 2 3; do openstack server create --image cirros --flavor m1.tiny --network private vm$i -f value -c name; done
openstack server list -f json | jq -r '.[] | .Name + " " + .Status'
```

**What this cloud knows**

| Kind | What you can do |
| --- | --- |
| VMs | create, stop, start, reboot, delete, console text, events |
| Key pairs | create, import, delete |
| Networks, subnets, routers | create, connect, delete |
| Floating IPs, security groups | create, attach, delete |
| Compute hosts | see their room, disable and enable them (administrator) |
| Volumes | create, attach, detach, delete |
| Images, flavors | read only |

Snapshots, load balancers, Heat and the dashboard are not here. When the cloud does not know something, it says so with an
error 501: it never makes up an answer.
