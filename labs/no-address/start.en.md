The shop needed a second server. Someone created `shop-2` ten minutes ago, with the same image, the same network and the
same security group as `shop`. `openstack` says `ACTIVE` and shows an address. Yet nobody can reach it.

```
openstack server list
ping -c 2 203.0.113.50
ping -c 2 203.0.113.51
```

- `203.0.113.50` leads to `shop`, and it answers.
- `203.0.113.51` leads to `shop-2`, and it does not.

**The address that `openstack` shows is the one that Neutron reserved.** The VM does not know it yet. When it starts, it
asks for it on its network: this is called DHCP. Without an answer, it runs with no address.

```diagram
alt: "The VM asks who it is on its network. The DHCP service, on network-1, answers with the address that Neutron reserved."
rows:
  - box: A compute host
    kind: server
    in: [{ box: "`shop-2`", note: "starts, with no address", kind: vm }]
  - { arrow: "“Who am I?” and the answer", way: both }
  - box: "`network-1`"
    kind: server
    in: [{ box: The DHCP service, note: "one for each network", kind: network }]
```

You are the administrator: `source admin-openrc`, and `source openrc` to come back. This cloud has a new host,
`network-1`. It runs no VM: it carries the routers and gives the addresses. `ssh network-1` makes you `root` on it. OpenStack
was installed there with Kolla-Ansible, so each service runs in a Docker container.

Repair the service, **then** `shop-2`. Do not stop `shop`: customers are on it. **This lab has several possible causes, and
the page picks one.**
