The VM `web` runs on the network `private`. Its address is `10.0.0.14`. From your computer, try it:

```
ping 10.0.0.14
```

Nothing answers. That address only exists inside the cloud. Two things stand between you and the VM:

1. **An address.** A **floating IP** is an address of the outside network, which the router sends on to your VM.
2. **A permission.** A **security group** is the list of what may enter a VM. By default, nothing from outside may.

Take them in that order, and try again after each step. Seeing what still fails tells you what is left to do.

```
openstack server list
openstack network list --external
```
