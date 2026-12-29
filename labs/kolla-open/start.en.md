The services run on the three servers, and nobody can use them: you have no account, and the cloud is empty. First ask
Kolla-Ansible for the files of the administrator:

```
kolla-ansible post-deploy -i multinode
```

They are on your computer, in `/etc/kolla`. Load the account, then ask Nova who works for it:

```
source /etc/kolla/admin-openrc.sh
openstack compute service list
```

**Your cloud answers.** But `openstack image list` and `openstack flavor list` are empty. A new cloud has no image, no size of VM
and no network. Kolla-Ansible comes with a script that adds a first set, for a demonstration. It is called `init-runonce`:
*once*, because it refuses to work twice.

**Read before you run.** The script must know the network that the cable of the outside leads to. It has values of its own, and
they are not those of your island. Jo wrote the real ones in `outside.txt`:

```
cat outside.txt
grep EXT_NET kolla-venv/share/kolla-ansible/init-runonce
```

Give it the right values, on the same line, before its name:

```
EXT_NET_CIDR=203.0.113.0/24 EXT_NET_GATEWAY=203.0.113.1 EXT_NET_RANGE=start=203.0.113.100,end=203.0.113.199 kolla-venv/share/kolla-ansible/init-runonce
```

```diagram
alt: "From the outside to a VM: the outside network, the router with a floating IP, the private network, then the VM."
caption: What the script makes, and the VM that you add.
rows:
  - { box: The outside, note: "`203.0.113.0/24`, network `public1`", kind: network }
  - { arrow: "" , way: both }
  - { box: "`demo-router`", note: "holds the floating IP of the VM" }
  - { arrow: "", way: both }
  - box: "`demo-net`"
    note: the private network
    kind: network
    in:
      - { box: "`demo1`", note: "yours to create", kind: vm }
```

It says a lot: scroll up to see what it made. Its last lines give you a command to create a VM. **Create
`demo1`, give it an address of the outside, and make it answer.**
