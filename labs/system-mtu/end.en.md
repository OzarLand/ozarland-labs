**The same size, on all the road.** The file of `compute-2` asked for 9000 on the VLANs. But a VLAN stands on the bond, and the bond had no `mtu:`, so it had 1500.
The kernel never gives to a VLAN more than what is under it.

**How to test a size:** from each server to each other, and in both directions. One direction is not enough: the side that knows its limit complains, the other one loses
packets in silence.

```
for h in control-1 compute-1; do ssh $h ping -c 1 -M do -s 8972 10.20.0.12; done
```

**The order for a change on servers in use:** the switch first, then all the servers, then the VMs. To go back to small packets, do the opposite.

**The VMs do not get more by themselves.** Neutron believes that the cards have 1500, and gives 1450 to its networks. It must be told: `global_physnet_mtu` in `neutron.conf`,
and `path_mtu` in `ml2_conf.ini`. The networks that exist keep their old size. The lab *Small packets pass, big ones do not* shows this side of the story.

**What is different with real servers.** Here, the deploy host has 1500 and speaks to servers that have 9000 in the same network. With TCP, both sides agree at the start, and it works.
To be strict, all the machines of one network should have one size. We have not compared this lab with real servers.
