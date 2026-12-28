Two services of `compute-1` are waiting for a restart, to take a security fix. The shop is open, and it runs on that host:

```
ping -c 2 203.0.113.50
source admin-openrc
openstack server list --all-projects --host compute-1
```

| Container on `compute-1` | What it does |
| --- | --- |
| `nova_libvirt` | Starts the VMs and watches them |
| `neutron_openvswitch_agent` | Plugs the VMs into their network |

Said like that, both look dangerous. You could empty the host first, and spend your evening on it. You could also restart
both at once, and hope. **There is a third way: find out what each service carries, then decide.**

`ssh compute-1` makes you `root` on the host. OpenStack was installed there with Kolla-Ansible: each service runs in a Docker
container, and `systemctl` restarts it. The configuration of each container is in `/etc/kolla`.

```
ssh compute-1 docker ps
ssh compute-1 ls /etc/kolla/neutron-openvswitch-agent
```

You are the administrator: `source admin-openrc`, and `source openrc` to come back. **This lab has several possible
situations, and the page picks one.**
