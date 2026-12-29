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

```diagram
alt: "For one service, four steps: its settings go to the servers, its database is made, its containers start, and Keystone learns that it exists."
rows:
  - { box: Its settings, note: "files in `/etc/kolla`, on the servers", kind: file }
  - { arrow: "" }
  - { box: Its database, note: and its password, kind: network }
  - { arrow: "" }
  - { box: Its containers, note: "started from the images", kind: service }
  - { arrow: "" }
  - { box: Its name in Keystone, note: "the service of the accounts, where the others look for it", kind: service }
```

Then read the end, and see in which order the services came:

```
tail -7 deploy.txt
grep 'Apply role' deploy.txt
```

Many names in this list were skipped, because you did not ask for them. The ones that matter are on the servers:
`ssh control-1 docker ps`.
