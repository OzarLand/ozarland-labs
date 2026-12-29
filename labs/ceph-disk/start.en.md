The morning coffee, and a first look at the storage:

```
ssh ceph-1 ceph -s
```

Something died in the night. With nine disks, this happens every year or two. With nine hundred, it happens every week, and nobody runs any more.

```diagram
alt: "Two lives of a dead disk. Alone, Ceph waits ten minutes, then makes the missing copies again on the other disks. With you, Ceph forgets the old disk, someone changes it, and Ceph fills the new one."
rows:
  - box: Ceph does it alone
    kind: group
    in: [[{ box: Waits, note: "ten minutes", kind: service }, { arrow: "" }, { box: Copies again, note: "on other disks", kind: service }]]
  - box: You do it, when you have time
    kind: group
    in: [[{ box: Tell Ceph, note: "this disk leaves", kind: person }, { arrow: "" }, { box: Change it, note: "in the server", kind: server }, { arrow: "" }, { box: Check, note: "three copies", kind: person }]]
```

**Each OSD has a number, and lives on one disk.** You want the new disk to take the same number. If not, the list keeps a ghost: a disk
that will never come back.

The program that looks after the services of Ceph is the *orchestrator*. Its orders start with `ceph orch`:

| Order | What it does |
| --- | --- |
| `ceph orch osd rm N --replace --zap` | Lets the disk go, keeps its number, and wipes it |
| `ceph orch device ls` | Shows the disks of all the servers |

New disks are on the shelf. `remote-hands disk SERVER sdX` asks Jo to change one, while the server runs.
