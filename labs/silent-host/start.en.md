The owners of `shop` and `blog` call at the same minute: both sites are dark. The mail works.

```
ping -c 2 203.0.113.50
ping -c 2 203.0.113.51
ping -c 2 203.0.113.52
```

| Address | VM | It answers |
| --- | --- | --- |
| `203.0.113.50` | `shop` | No |
| `203.0.113.51` | `blog` | No |
| `203.0.113.52` | `mail` | Yes |

Two VMs that fall together rarely have two separate faults. **Look for what they share.**

You are the administrator: `source admin-openrc`, and `source openrc` to come back. Now you see the host of each VM, and the
state of its services:

```
source admin-openrc
openstack server list --all-projects --long -c Name -c Status -c Host
openstack compute service list
```

Nova finds every host `up`. So go and see: `ssh compute-1` makes you `root` on it. OpenStack was installed there with
Kolla-Ansible, so each service runs in a Docker container.

A fourth VM, `archive`, is on the same host. Its owner turned it off months ago, and wants it to stay off. **This lab has
several possible causes, and the page picks one.**
