**Four settings and one command, and your cloud is described.** `/etc/kolla` and `multinode` now say everything about it. With
these files, anyone can build the same cloud again.

| If you forget | What happens |
| --- | --- |
| `kolla_base_distro` | The containers are built on Rocky Linux, on servers that run Ubuntu |
| The names of the cards | The checks stop: `eth0` does not exist |
| A free internal address | The checks stop: someone already answers there |
| `kolla-genpwd` | The checks stop: passwords are empty |

You will meet these checks in lab 6. They exist because everyone forgets one of the four, one day.

**Look at the password of the administrator.** You will need it in lab 8:

```
grep keystone_admin_password /etc/kolla/passwords.yml
```

It is not in `globals.yml`, which holds no secret. So the two files do not have the same life: `globals.yml` can go in Git as
it is, and `passwords.yml` must be encrypted first, or stay out of it. Lose it, and you lose the keys of your own cloud.

**What is different on a real computer.** `kolla-genpwd` was the real program. It also makes seven SSH keys, shorter here than
the real ones, which would take the browser forty seconds.
