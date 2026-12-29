The VM `web` runs on the network `private`. Its address is `10.0.0.14`. From your computer, try it:

```
ping 10.0.0.14
```

Nothing answers. That address only exists inside the cloud. Two things stand between you and the VM:

1. **An address.** A **floating IP** is an address of the outside network, which the router sends on to your VM.
2. **A permission.** A **security group** is the list of what may enter a VM. By default, nothing from outside may.

```diagram
alt: "A packet leaves your computer for the floating IP. The router sends it on to the private address. The security group lets it in or not. Then comes the VM."
rows:
  - { box: Your computer, kind: person }
  - { arrow: "" }
  - { box: "1. The floating IP", note: "an address of the outside, on the router", kind: network }
  - { arrow: "" }
  - { box: "2. The security group", note: "lets in what a rule allows", kind: server }
  - { arrow: "" }
  - { box: "`web`", note: "`10.0.0.14`, inside the cloud", kind: vm }
```

Take them in that order, and try again after each step. Seeing what still fails tells you what is left to do.

```
openstack server list
openstack network list --external
```
