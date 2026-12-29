Your team has a project on a cloud. It is empty: no key, no VM. You are going to start the first machine.

A cloud does not guess. To create a VM, you answer four questions:

| Question | Name in OpenStack | Where to look |
| --- | --- | --- |
| Which system does it start from? | image | `openstack image list` |
| How big is it? | flavor | `openstack flavor list` |
| Which network is it plugged into? | network | `openstack network list` |
| Who can log in? | key pair | `openstack keypair list` |

Start by looking around:

```
openstack image list
```

The project has no key pair yet, so make one. The cloud keeps the **public** half and puts it in the VM. The **private**
half stays with you: anyone who has it can log in.

```diagram
alt: "A key pair has two halves. The public one goes to the cloud, which puts it in the VM. The private one stays on your computer and opens the VM."
rows:
  - - { box: Your computer, note: "keeps the **private** half", kind: person }
    - { arrow: "public half" }
    - { box: The cloud, note: "keeps the **public** half", kind: network }
    - { arrow: "" }
    - { box: The VM, note: "lets in who has the private half", kind: vm }
```

Then create the VM. The command answers at once, with the status `BUILD`: the cloud has accepted the work, it has not
finished it. Look again a few seconds later:

```
openstack server list
```
