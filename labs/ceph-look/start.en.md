On the island, the disk of a VM is a file in one server. The day this server dies, the file dies with it.

So the island bought three more servers, full of disks, and Jo installed **Ceph** on them. Ceph makes one big store out of many disks.
It has one strong habit: **it writes everything three times, on three servers.**

```diagram
alt: "You send a letter to Ceph. Ceph writes one copy in each of the three servers ceph-1, ceph-2 and ceph-3. Each server has three disks."
rows:
  - { box: Your letter, kind: file }
  - { arrow: "written three times" }
  - - { box: "`ceph-1`", note: "3 disks, 1 copy", kind: server }
    - { box: "`ceph-2`", note: "3 disks, 1 copy", kind: server }
    - { box: "`ceph-3`", note: "3 disks, 1 copy", kind: server }
```

Three words are enough to start:

| Word | What it is |
| --- | --- |
| **Object** | A piece of data with a name. Ceph cuts a big disk of a VM into objects of 4 MB |
| **Pool** | A drawer for objects, with its rules: how many copies, who may open it |
| **OSD** | One disk, with the small service that looks after it. Here, `osd.0` to `osd.8` |

OpenStack does not use this store yet. This is the best moment to touch it. You are on your usual computer, and `ceph-1` has the commands:

```
ssh ceph-1 ceph -s
ssh ceph-1 ceph df
```

`ceph -s` is the first command of every day with Ceph. `HEALTH_OK` is what you want to read.
