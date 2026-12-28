`/etc/kolla/passwords.yml` holds every password of the cloud: the database, the messages between the services, the user `admin`. Anyone who
reads it can do anything.

Safa wants to save the deploy host every night on another server. A good idea, and a risk: the passwords would lie there too, in clear.

**Lock the file first.** Ansible has a tool for this, `ansible-vault`. The file stays in its place, encrypted, and Kolla-Ansible opens it with
a key that you give at each run.

Look at what is there, before you start:

```
ls /etc/kolla
```
