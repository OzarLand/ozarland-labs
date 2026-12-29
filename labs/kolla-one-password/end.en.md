**The old password opens nothing any more**, and one container restarted.

```diagram
alt: "The run first gives the new password to MariaDB. Then it writes the file of Glance and restarts it. Between the two, Glance cannot enter the database for a few seconds."
rows:
  - { box: MariaDB takes the new password, kind: service }
  - { arrow: "some seconds without images" }
  - { box: "The file of Glance changes, and `glance_api` restarts", kind: file }
  - { arrow: "" }
  - { box: Glance enters with the new password, kind: vm }
```

**Choose the hour.** During these seconds, nobody can create a VM or send an image. The VMs that run notice nothing.

**Not every password is so easy.** This way works for the password of one service in the database. Three others need more care:

- `database_password` opens the whole database, and the run itself needs it to enter;
- the password of RabbitMQ is shared by all the services: they all restart;
- `keystone_admin_password` is used by the run, and by every `admin-openrc.sh` that someone has copied.

Look for each one in the guide of your release before you touch it.

**And the file on the screen?** Lock it: [Lock the passwords](../kolla-vault/).

We have not compared this lab with a real cloud.
