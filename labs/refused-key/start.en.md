The shop needed a second server. Someone created `shop-2` ten minutes ago. It is `ACTIVE`, it has its address, and it
answers. Yet it does not let you in:

```
openstack server list
ssh cirros@203.0.113.50
ssh cirros@203.0.113.51
```

- `203.0.113.50` leads to `shop`, which accepts your key.
- `203.0.113.51` leads to `shop-2`, which says `Permission denied`.

**OpenStack never enters a VM to put a key there.** The VM asks for it. When it starts, it calls an address that is the same
in every cloud, `169.254.169.254`: this is the **metadata service**. It answers with the name of the VM, its public key, and
the commands to run at the first start.

```diagram
alt: "At its start, the VM asks 169.254.169.254 for its key. A service on network-1 receives the question and asks Nova, which knows the key of the VM."
rows:
  - { box: "`shop-2`", note: "at its start: what is my key?", kind: vm }
  - { arrow: "`169.254.169.254`", way: both }
  - { box: The metadata agent, note: "on `network-1`", kind: network }
  - { arrow: "", way: both }
  - { box: Nova, note: "knows the public key of each VM", kind: service }
```

Your key pair is named `team`. For the services of the cloud, you are also the administrator: `source admin-openrc`, and
`source openrc` to come back. `ssh network-1` makes you `root` on the host that carries the networks. OpenStack was
installed there with Kolla-Ansible, so each service runs in a Docker container.

`shop-2` is empty: nobody uses it yet. Do not stop `shop`: customers are on it. **This lab has several possible causes, and
the page picks one.**
