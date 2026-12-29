You join a team that runs a small shop on OpenStack. Nobody has time to explain. You have a terminal, and that is enough:
a cloud can describe itself.

Almost every command has the same shape: `openstack`, then a **thing**, then what to do with it.

| To see | Type |
| --- | --- |
| everything of a kind | `openstack server list` |
| one of them, in detail | `openstack server show web-1` |
| what a command can do | `openstack server list --help` |

```diagram
alt: "A VM starts from an image, has the size of a flavor, is plugged into a network, and a security group says who may enter."
rows:
  - box: "A VM, or `server`"
    kind: vm
    in:
      - - { box: "`image`", note: the system it starts from, kind: file }
        - { box: "`flavor`", note: its size, kind: service }
      - - { box: "`network`", note: what it is plugged into, kind: network }
        - { box: "`security group`", note: who may enter, kind: server }
```

The things have names you will meet every day: `server` is a VM, `image` is the system it starts from, `flavor` is its
size, `network` is what it is plugged into.

```
openstack server list
openstack flavor list
openstack network list
```

Now answer the questions. They are about this cloud, so the answer is always one or two commands away.
