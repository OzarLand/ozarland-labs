Each service of your cloud runs from an **image**: a frozen copy of the program and all that it needs. When a fault of OpenStack
or of Ubuntu is corrected, someone builds the images again. The correction reaches your cloud only when your containers run the
new build.

A message waits for you:

```
cat message.txt
```

An image has a name, a tag and an ID. **Two builds can have the same name and the same tag.** Only the ID tells one from the other:

```
ssh control-1 docker images | grep glance
```

```diagram
alt: "The registry keeps the builds. pull brings one to the server. The container runs a build that is on the server."
rows:
  - - { box: Registry, note: every build, kind: network }
    - { arrow: "`pull`" }
    - { box: The server, note: one build for each tag, kind: server }
    - { arrow: "`deploy`" }
    - { box: The container, note: the build it started with, kind: service }
```

Three commands of Kolla-Ansible do not do the same thing:

| Command | What it does with the images |
| --- | --- |
| `deploy` | Downloads those that are absent, then replaces the containers that do not run the image of the server |
| `pull` | Asks the registry for the last build of each one, and touches no container |
| `reconfigure` | The same work as `deploy` |

Start with `deploy` alone, and look at what does not happen. Keep the ID of the image: you will compare.

```
kolla-ansible deploy -i multinode -t glance > run.txt
grep -A3 HANDLER run.txt
```

`grep` prints nothing when nothing restarted. How to read a run: see [Prepare the servers](../kolla-bootstrap/).

While `glance_api` restarts, nobody can create a VM or send an image, for some seconds. The VMs that run do not notice. **Only
Glance moves today.**
