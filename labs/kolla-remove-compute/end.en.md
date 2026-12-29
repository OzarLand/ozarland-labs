**`compute-2` can leave, and the shop never lost its database.** Each step made the next one safe:

```diagram
alt: "The order: empty the server, stop its containers, then take it out of the inventory and of the lists."
rows:
  - - { box: Empty it, note: "disable, then move the VMs", kind: vm }
    - { arrow: "" }
    - { box: Stop it, note: "`stop --limit`", kind: service }
    - { arrow: "" }
    - { box: Forget it, note: "the inventory, the lists", kind: file }
```

| If you skip or swap | What happens |
| --- | --- |
| The disabling | A new VM can arrive while you empty the server |
| The migration before the stop | The VMs lose their network, and Nova can no longer move them while they run |
| `--limit` in `stop` | The whole cloud stops |
| The stop before the inventory | The containers run on, and nobody looks after them |
| The stop before the lists | The agent of Neutron says that it is alive, and comes back in the list |

**`kolla-ansible stop` removes nothing.** The containers, the images and the files are still on `compute-2`: `docker ps -a` shows them. This
is good for a week, if you change your mind. Before the server leaves for good, erase its disks: it holds passwords, in
`/etc/kolla`, and pieces of the VMs.

**Is there room?** The first question of the day should have been: can the others take these VMs? Here the answer was yes. If not,
the migration says `No valid host was found`, and the server stays.

**What is different on a real cloud.** The runs were the real ones, and the servers were simulated. A live migration of a VM that writes a
lot in its memory takes minutes, or never ends. A real server can also carry more than VMs: check that it is in no other group of
the inventory. We have not compared this lab with a real cloud.
