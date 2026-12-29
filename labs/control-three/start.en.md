Until now, the island had one control server. The day it stops, nobody can ask anything to the cloud. So Jo has added two others, and a run of
Kolla-Ansible made **three servers that do the same work**.

```
openstack compute service list
```

Four things hold them together, and each one has its own rule:

```diagram
alt: "You talk to one address, which one of the three control servers has. Behind it, the database and the queues are on the three servers, and the router is on one only."
rows:
  - { box: You, note: "`openstack ...`", kind: person }
  - { arrow: "`192.0.2.5`" }
  - box: Three control servers
    kind: group
    in:
      - { box: The shared address, note: "on **one**, and it moves alone", kind: network }
      - [{ box: The database, note: "on the **three**", kind: service }, { box: The queues, note: "on the **three**", kind: service }]
      - { box: The router of the shop, note: "on **one**, and it does not move alone", kind: network }
```

Ask the database how many they are. Its password is in `/etc/kolla/passwords.yml`, on the line `database_password`:

```
ssh control-1 'docker exec mariadb mariadb -uroot -plab_database_password -e "SHOW STATUS LIKE \"wsrep_cluster_size\""'
```

Read first, and answer the three questions. Then stop the server that has the address, as an accident does. **Look before you cut: one of
the three is not like the others.**
