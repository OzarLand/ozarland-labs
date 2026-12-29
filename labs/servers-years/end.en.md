**Five years, and nobody noticed anything.** `compute-1` worked, was repaired, and left. `compute-3` has its place. The VMs `shop` and `db`
have lived on several machines, and never stopped.

**Look back at your work: it was always the same circle.**

```diagram
alt: "The circle of each piece of work: read the warning, empty the server, work on it, prove that it is well, put it back, write it down."
rows:
  - - { box: Read, note: "the warning", kind: fault }
    - { arrow: "" }
    - { box: Empty, note: "close, then move", kind: vm }
    - { arrow: "" }
    - { box: Work, note: "a part, a system", kind: server }
  - { arrow: "" }
  - - { box: Prove, note: "it is well", kind: service }
    - { arrow: "" }
    - { box: Open, note: "enable", kind: service }
    - { arrow: "" }
    - { box: Write, note: "the register", kind: file }
```

| Rule | Why |
| --- | --- |
| Always have room for one server less | Without it, you cannot empty a server: no maintenance is possible |
| Do not buy all the servers on the same day | They would grow old, and fail, together |
| Bring the new one before the old one leaves | The cloud never gets smaller than its needs |
| Erase the disks before a server leaves | They hold passwords, and pieces of the VMs |

**What is different on a real cloud.** Parts do not follow a calendar, and many fail without a warning. The rule of this lab, two months between a
warning and the end, is invented. A real server whose system disk is dead can still turn on: it only has no system to start. Here, it stays off.
OpenStack also gets old: in five years, you would have upgraded it several times. And this path never
touched `control-1`: with one control server only, its maintenance stops the APIs. A cloud that must last has three of them. We have not compared
this lab with a real cloud.
