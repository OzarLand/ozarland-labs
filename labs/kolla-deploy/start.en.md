The servers are ready and the checks pass. This is the day: **one command builds the whole cloud**. First bring the images to
the servers. An *image* is the box that a service comes in, with all its programs:

```
kolla-ansible pull -i multinode
```

Nothing runs yet: the boxes are only on the shelf. Look with `ssh control-1 docker images`, then `ssh control-1 docker ps`.
Now the deployment. Keep its output in a file, you will need it:

```
kolla-ansible deploy -i multinode > deploy.txt
```

**It takes about a minute here**, and nothing shows while it works. On real servers it is much longer. For each
service, Ansible does the same four things:

1. It writes the settings of the service on the servers, in `/etc/kolla`.
2. It makes its database and its password.
3. It starts its containers.
4. It tells **Keystone**, the service of the accounts, that the new one exists.

Then read the end, and see in which order the services came:

```
tail -7 deploy.txt
grep 'Apply role' deploy.txt
```

Many names in this list were skipped, because you did not ask for them. The ones that matter are on the servers:
`ssh control-1 docker ps`.
