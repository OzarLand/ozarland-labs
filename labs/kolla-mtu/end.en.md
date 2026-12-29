**The big packets pass again.** The sum was:

```diagram
alt: "The road carries 1400 bytes. The tunnel takes 50. The network of the VMs has 1350. A ping has 28 bytes of headers, so its data can be 1322."
rows:
  - { box: The road between the servers, note: "1400: `path_mtu`", kind: server }
  - { arrow: "less 50 for the tunnel" }
  - { box: The network of the VMs, note: "1350: `mtu`", kind: network }
  - { arrow: "less 28 for the headers" }
  - { box: The data of a `ping`, note: "1322: `ping -s`", kind: vm }
```

**Three places, in this order**, because each one learns from the one before:

1. the setting `path_mtu`, for the networks that someone will create;
2. each network that exists: `openstack network set --mtu`;
3. each VM that runs: with its next DHCP answer, or a restart.

**The other cure** is on the switch: ask for 1500 there, as before, and nothing changes in the cloud. It is the better one when the network team
can do it. All the ports of the road must have it. With bigger packets still, 1550 or more, on the switch and on the cards of the servers, the
VMs can even have a full 1500, once Neutron knows it.

**The sign to remember:** `ping` works, the connection opens, and then nothing. Think of the size.

We have not compared this lab with a real cloud.
