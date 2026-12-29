The BMC of `compute-2` has written the same line three times:

```
ipmitool -H compute-2-bmc sel list
```

`Correctable ECC` means that a memory module made an error, and repaired it alone. Nobody noticed. **The day it cannot repair, the server
stops at once, with its VMs.** You choose the day before it does.

To change a module, somebody opens the server. So it must be off, and before that, empty.

```diagram
alt: "Six steps: close the door, move the VMs, turn off, change the part, turn on and check, open the door."
rows:
  - - { box: Close, note: "disable the service", kind: service }
    - { arrow: "" }
    - { box: Empty, note: "live migration", kind: vm }
    - { arrow: "" }
    - { box: Turn off, note: "`poweroff`", kind: server }
  - { arrow: "remote-hands" }
  - - { box: Turn on, note: "`power on`", kind: server }
    - { arrow: "" }
    - { box: Check, note: "memory, log, service", kind: file }
    - { arrow: "" }
    - { box: Open, note: "enable the service", kind: service }
```

You are at your desk, and the server is in another building. A person there works for you:

```
remote-hands
```

This program only exists in these labs. In real life, it is a ticket, or you with a screwdriver.

**Say exactly which server and which slot.** The person does what you ask, not what you meant. The account of the administrator is loaded.
