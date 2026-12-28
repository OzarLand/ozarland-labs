**You changed five groups, and Kolla-Ansible knows what to put on each server.** The rest of the file does it: it places every
service in one of your groups. See where MariaDB, the database of the cloud, will go:

```
ansible-inventory -i multinode --graph mariadb
```

It belongs to the group `control`, so it goes on `control-1`. To move a service one day, you change this file, not the servers.

**What `ping` proves.** It is not the `ping` of the network. Ansible logged in to each server with `ssh`, and ran a small
Python program there. When it says `pong`, the name, the access and Python are all good. `localhost` answers too: it is the
deploy host itself, and the file needs it.

**A mistake that costs a lot:** a compute host in `[control]`. Kolla-Ansible does not complain. It installs a second database
on it, and two databases cannot decide alone who is right when they lose sight of each other. In `[control]`, put one server
for a test, or three for a cloud that matters.

**What is different with real servers.** Ansible must be able to log in: you give it a user and a key, and the names must lead
to the right addresses. Here Jo had prepared all that. `ansible` was the real program, and the servers behind it were
simulated.
