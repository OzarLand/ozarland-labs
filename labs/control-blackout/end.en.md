**Nothing was broken, and nothing could start.** Somebody had to say: "there is no other group, start from this one". The three servers
could not know it. You could.

```diagram
alt: "Three databases, on three servers. Each one asks the two others if they have a group that works. The three of them wait."
rows:
  - box: What each database does when it starts
    kind: group
    in:
      - { box: Start, kind: service }
      - { arrow: "" }
      - { box: "Is there a group that works?", note: "it asks the two others", kind: network }
      - { arrow: "" }
      - - { box: "Yes", note: "join it, and copy what is missing", kind: file }
        - { box: "No", note: "stop, and try again", kind: fault }
```

What `mariadb-recovery` did:

1. It stopped the database on the three servers.
2. It asked each one for the number of its last change. You see these numbers after `Recovered position`.
3. It started a new group, alone, on the server with the biggest number.
4. It started the two others, which copied what they missed, one after the other.
5. It started the first one again, as a normal member.

**Never choose the first server by hand, by habit.** The command compares. If you start from an old copy, the last writes are lost, and
nobody tells you.

**The strange thing: a real power cut may end better.** When the three servers lose their power at the same second, each one keeps on its disk the
list of the others (`gvwstate.dat`). When the three are back, they find each other and start alone. A clean stop erases this list. This is
in the code of Galera (`pc.recovery`). Do not count on it: one server missing, and they wait.

**How to avoid this morning.** Turn off one control server at a time, as in [One control server at a time](../control-maintenance/). If all
must stop, plan `mariadb-recovery` in the work, write down the order, and take a backup before
([Save the database](../kolla-backup/)).

**What is different on a real cloud.** RabbitMQ also needs its nodes: with most of them back, its queues work again. After a long stop, other services may
need a restart, because they have lost their connections. Look at the containers that are not healthy, with `docker ps`. And the numbers
are sometimes `-1` after a crash: the command then reads them again from the data. We have not compared this lab with a real cloud.
