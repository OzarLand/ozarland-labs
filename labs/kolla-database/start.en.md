It is nine o'clock, and three people call at the same time. The dashboard shows an error. The commands too:

```
openstack server list
```

And yet the shop sells: `ping 203.0.113.150` answers. The VMs run. **It is the cloud that has lost its memory.**

Every service of OpenStack keeps what it knows in one place, the database **MariaDB**, on `control-1`: the users, the networks, the list of the
VMs. When it stops, all of them complain at the same time. So you will read many errors, and most of them come from services that are well.

```diagram
alt: "You ask Nova, Neutron, Glance or Horizon. They ask Keystone who you are. All of them, Keystone too, keep what they know in MariaDB."
rows:
  - { box: You, kind: person }
  - { arrow: "" }
  - - { box: Nova, kind: service }
    - { box: Neutron, kind: service }
    - { box: Glance, kind: service }
  - { arrow: "who is asking?" }
  - { box: Keystone, note: the accounts, kind: service }
  - { arrow: "" }
  - { box: MariaDB, note: "keeps what **all** of them know", kind: network }
```

Go from the symptom to its origin:

1. Who does not run? Look at **all** the containers of `control-1`, also those that are stopped.
2. Why? Read the last lines of its log, in `/var/log/kolla/`. Each service has its folder there.
3. Repair the cause, and only this. Then look again.

Two rules for today. Do not restart the services that complain: they will find their database again. And do not remove anything: the
data is in a volume of Docker, and there is no other copy than your last backup.

**This lab has several possible causes, and the page picks one.**
