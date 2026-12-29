All that OpenStack knows is in **one database**: the VMs, the networks, the users, who has which address. If it is lost, the VMs
still run, and nobody can manage them any more. On this cloud, MariaDB runs in one container, on `control-1`.

Tomorrow there is a big change. Today you make a backup. Safa has left a note:

```
cat backup.txt
```

Follow it. Then do what this lab is about: **do not believe the command, look at the file.**

```
kolla-ansible mariadb-backup -i multinode > run.txt
cat run.txt
ssh control-1 ls -R /var/lib/docker/volumes/mariadb_backup/_data
```

A backup counts when three things are true:

| Question | How to know |
| --- | --- |
| Does it exist? | Look at the file, with its date |
| Is it elsewhere? | A copy is on another machine than the database |
| Can you use it? | Someone has restored it, at least once |

```diagram
alt: "Kolla-Ansible copies the database into a volume of control-1. You copy it from there to another machine."
rows:
  - box: "`control-1`"
    kind: server
    in:
      - - { box: MariaDB, kind: service }
        - { arrow: "" }
        - { box: The backup, note: "`mariadb_backup`", kind: file }
  - { arrow: "`scp`" }
  - { box: The deploy host, note: "a copy on another machine", kind: server }
```

You do the first two here. To bring files from a server to this computer: `scp server:/path/of/the/file place`, with `-r` for a
folder.

If you run `reconfigure`, `-t mariadb` keeps the work to the database. How to read a run: see
[Prepare the servers](../kolla-bootstrap/).
