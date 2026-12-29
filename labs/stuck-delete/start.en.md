The shop has moved to a new VM, and `old-shop` was deleted about half an hour ago. It is still in the list, it still takes
8 GB of memory, and it still answers for the shop inside the network.

```
openstack server list --long -c Name -c Status -c "Task State"
openstack server event list old-shop
```

A delete has two halves:

1. Nova writes that the VM is `deleting`, and sends an order to its host.
2. On the host, `nova-compute` stops the VM, removes it, and gives back its address and its place.

```diagram
alt: "Nova writes that the VM is deleting and puts an order in the queue. nova-compute, on the host, should take the order and remove the VM."
rows:
  - - { box: Nova, note: "writes `deleting`", kind: service }
    - { arrow: "order" }
    - { box: The host, note: "`nova-compute` takes the order", kind: server }
    - { arrow: "" }
    - { box: "`old-shop`", note: "stopped, then removed", kind: vm }
```

The second half never came. The first idea is to type `openstack server delete` again. **Before you do, find out who had to
obey, and why it did not.**

You are the administrator: `source admin-openrc`, and `source openrc` to come back. `ssh compute-1` makes you `root` on the
host. OpenStack was installed there with Kolla-Ansible, so each service runs in a Docker container. To see the VMs that
really run on it, ask the hypervisor:

```
ssh compute-1 docker exec nova_libvirt virsh list
```

`shop` is on the same host, and it is open. **This lab has several possible causes, and the page picks one.**
