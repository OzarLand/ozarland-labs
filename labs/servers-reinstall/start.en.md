This morning, the log of `compute-2` has a new line:

```
ipmitool -H compute-2-bmc sel list
```

`Predictive Failure`: the disk of the system says that it will soon stop. You change it, and **everything on it goes away**: Ubuntu,
Docker, the containers, the files of Kolla-Ansible. The machine is the same. The system is new, and it keeps its name and its address.

What does the rest of the island know of all this? **Nothing.** Four memories of `compute-2` are elsewhere:

```diagram
alt: "The disk of compute-2 is new and empty. Four memories of it are elsewhere: its line in Nova and Neutron, its line in the inventory, and its old SSH key on your computer."
rows:
  - { box: "`compute-2`", note: "a new disk, an empty Ubuntu", kind: server }
  - { arrow: "what others remember" }
  - - box: "`control-1`"
      kind: server
      in: [{ box: Nova, note: "its service, its status", kind: service }, { box: Neutron, note: "its agent", kind: service }]
    - box: Your computer
      kind: person
      in: [{ box: "`multinode`", note: "its line", kind: file }, { box: "`known_hosts`", note: "its old key", kind: file }]
```

One of these memories stops you. The others help you.

The way is one that you know: empty the server, turn it off, call `remote-hands`. Then `compute-2` is like a new compute, and
Kolla-Ansible gives it back its place:

| Step | Command |
| --- | --- |
| Prepare | `kolla-ansible bootstrap-servers -i multinode --limit compute-2` |
| Check | `kolla-ansible prechecks -i multinode --limit compute-2 --use-test-images` |
| Download | `kolla-ansible pull -i multinode --limit compute-2` |
| Deploy | `kolla-ansible deploy -i multinode --limit compute-2` |

After `deploy`, **look at the service of `compute-2` before you change anything**: a question is about it.
