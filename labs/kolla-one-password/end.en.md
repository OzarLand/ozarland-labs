**The old password opens nothing any more**, and one container restarted.

```diagram
alt: "The run writes the new password in the file of Glance, then gives it to MariaDB, then restarts Glance. Between the last two, some requests may fail."
rows:
  - { box: "The file of Glance changes", note: Glance has not read it yet, kind: file }
  - { arrow: "" }
  - { box: MariaDB takes the new password, kind: service }
  - { arrow: "some requests may fail" }
  - { box: "`glance_api` restarts", note: and enters with the new password, kind: vm }
```

**Choose the hour.** During these seconds, someone who creates a VM or sends an image may get an error. The VMs that run notice nothing.

**Not every password is so easy.** This way works for the password of one service in the database. Three others need more care:

- `database_password` opens the whole database, and the run itself needs it to enter;
- the password of RabbitMQ is shared by all the services: they all restart;
- `keystone_admin_password` is used by the run, and by every `admin-openrc.sh` that someone has copied.

Look for each one in the guide of your release before you touch it.

**And the file on the screen?** Lock it: [Lock the passwords](../kolla-vault/).

We have not compared this lab with a real cloud.
