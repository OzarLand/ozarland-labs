Until now, a server was a name: `compute-1`. It is also a machine, with an age, a number on its label, and parts that wear out. **OpenStack
knows nothing about that.** You must.

This part of the path follows the servers of the island for years. You will change a part, install a system again, replace a dead
server, and send an old one away. Today, you only look.

```diagram
alt: "The life of a server: it arrives, it works, it is maintained, repaired or reinstalled several times, and it leaves."
rows:
  - - { box: It arrives, note: "in the rack, in the register", kind: server }
    - { arrow: "" }
    - { box: It works, note: "for about five years", kind: vm }
    - { arrow: "" }
    - { box: It leaves, note: "empty, and its disks erased", kind: file }
  - { arrow: "many times in between" }
  - - { box: Maintenance, note: "a part, a kernel", kind: service }
    - { box: Reinstallation, note: "a new disk", kind: service }
    - { box: Replacement, note: "another machine", kind: service }
```

Three places know the machine:

| Where | What it says | Command |
| --- | --- | --- |
| The register | What people wrote | `cat servers.csv` |
| The machine itself | Its model and its number, from its maker | `ssh compute-1 dmidecode -s system-serial-number` |
| Its BMC | What happened to its parts | `ipmitool -H compute-1-bmc sel list` |

The **BMC** is a small computer inside each server. It works even when the server is off. Its log is called the **SEL**, for *system event
log*.

Jo typed the register by hand. One number is wrong.
