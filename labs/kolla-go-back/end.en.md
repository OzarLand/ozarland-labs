**Glance is back on the former build, and nobody else moved.**

```diagram
alt: "openstack_tag gives the build of all the services. glance_tag gives another build to Glance alone."
rows:
  - - { box: "`openstack_tag`", note: "the new build", kind: file }
    - { box: "`glance_tag`", note: "the former build", kind: file }
  - - { arrow: "" }
    - { arrow: "" }
  - - { box: "Keystone, Nova, Neutron…", kind: service }
    - { box: Glance, kind: vm }
```

| The tags | Going back |
| --- | --- |
| One tag that moves, as in [Update one image](../kolla-image/) | The former build has lost its name. The registry gives the new one only |
| One tag for each delivery, as here | One line, as long as the registry keeps the former build |

**One line is easy to forget.** Write above it why it is there. When the next delivery is good, remove the line, then `pull` and `deploy` for
Glance. Otherwise Glance stays behind for ever, without its security corrections, and nothing says so.

**This works between two builds of the same release.** An upgrade of OpenStack is another thing: the new release changes the tables of its
database, and the old one cannot read them any more. There, you go back with a backup, and not with a tag.

The fault of the build is invented for this lab: a real one is seldom so clear. The registry is invented too. We have not compared this lab
with a real cloud.
