A colleague created a VM for the monthly report, and it went to `ERROR`. A second try gave the same result:

```
openstack server list
openstack server show report -c status -c fault
```

This is not `No valid host was found`. That message comes when Nova finds no host at all. Here Nova did find hosts:

| The message | What happened |
| --- | --- |
| `No valid host was found` | No host passed the tests. None has tried. |
| `Exceeded maximum number of retries` | At least one host tried to build the VM, and all those that tried have failed. |

```diagram
alt: "Nova chooses a host, which tries to build the VM. If it fails, Nova chooses another one, until there is none left to try."
rows:
  - { box: Nova chooses a host, kind: service }
  - { arrow: "it fails? another host", way: both }
  - { box: The host builds the VM, note: "and writes in its log what goes wrong", kind: server }
  - { arrow: "every try has failed" }
  - { box: "`Exceeded maximum number of retries`", kind: fault }
```

The message does not say why they failed. **The hosts know.**

You are the administrator: `source admin-openrc`, and `source openrc` to come back.

```
source admin-openrc
openstack compute service list --long
```

`ssh compute-1` makes you `root` on a host. Each service runs there in a Docker container, and writes its log under
`/var/log/kolla/`.

Take care: `shop` and `db` are in production. **This lab has several possible causes, and the page picks one.**
