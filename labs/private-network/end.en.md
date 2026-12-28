**You have built a network from nothing.** Look at what your commands made:

```
openstack port list --router web-router
openstack router show web-router
```

- The router took `192.168.10.1`, the first address of the subnet. The VMs of `web-net` send it everything that is not
  for their own network.
- On the other side, it received an address of `public`. When a VM of `web-net` talks to the outside, that address is the
  one the outside sees.

**The way out is open, the way in is not.** `web` can call the outside; nobody outside can call `web`. For that, it needs
a floating IP. That is the next lab.

**Try to break it.** Delete the network while the VM is on it, or the router while it is plugged in. Neutron refuses, and
says what is still attached.

```
openstack network delete web-net
openstack router delete web-router
```

**What is different on a real cloud.** Your administrator may have chosen the external network and the size of your quota.
Some clouds give every project a network that is already there.
