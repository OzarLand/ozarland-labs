Monday, 9 o'clock. The shop works, the database too. But since this weekend, nobody can create a VM: each one ends in `ERROR`.

"We did a little work on the storage on Saturday," says a colleague, who is on holiday now. "Nothing important."

```diagram
alt: "A new VM needs four things in a row: Nova accepts it, a compute server prepares it, Ceph accepts the user and its key, and Ceph writes the disk."
rows:
  - - { box: Nova, note: "chooses a server", kind: service }
    - { arrow: "" }
    - { box: "`nova-compute`", note: "asks for a disk", kind: server }
    - { arrow: "" }
    - { box: The door of Ceph, note: "who are you, and what may you do?", kind: person }
    - { arrow: "" }
    - { box: The pool, note: "are there enough copies?", kind: network }
```

One link is broken. The lab chooses one fault among three, and does not tell you which.

A good way to look:

1. **Make it fail yourself**, and read the error.
2. **Read the log** of the service that failed.
3. **Ask Ceph**: its health, then the user of OpenStack.

Then repair, and prove it with a new VM and a new volume.
