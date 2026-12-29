Ilyan showed a screen to the whole room, and `glance-api.conf` was open on it. Everyone has seen this line:

> `connection = mysql+pymysql://glance:lab_glance_database_password@192.0.2.5/glance`

With this password, someone inside the network could read and change the list of the images. Give Glance a new one.

The same password is in three places, and they must agree:

```diagram
alt: "The password of Glance is in passwords.yml on the deploy host, in MariaDB for the user glance, and in glance-api.conf that Glance reads when it starts."
rows:
  - { box: "`/etc/kolla/passwords.yml`", note: on the deploy host, kind: file }
  - { arrow: "a run of Kolla-Ansible" }
  - - { box: MariaDB, note: "the user `glance`", kind: service }
    - { box: "`glance-api.conf`", note: read by Glance when it starts, kind: file }
```

Change the first, and let Kolla-Ansible do the rest. Only Glance may restart.
