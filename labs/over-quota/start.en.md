The shop wants its yearly report. It needs a big VM. Create it:

```
openstack server create --image ubuntu-24.04 --flavor m1.large --network private report
```

The cloud refuses. The end of the message is the interesting part: `Quota exceeded for cores, ram`.

A **quota** is a limit for your project, not for the cloud. The machines may have plenty of room: your project has used its share.

```diagram
alt: "The cloud has room for many projects. Your project has a share of 8 cores and 16 GB. Every VM of the project counts in this share."
rows:
  - box: The cloud
    note: "shared by many projects"
    kind: network
    in:
      - - box: Your project
          note: "at most 8 cores and 16 GB"
          kind: server
          in: [{ box: Its VMs, kind: vm }]
        - { box: Other projects, note: you do not see them }
```

You could ask the administrator for more. First look at what you have:

```
openstack server list
openstack quota show --usage
openstack flavor list
```

You ask around, and this is what people say:

| VM | What its owner says |
| --- | --- |
| `shop` | "It sells. Do not touch it." |
| `archive` | "Stopped for a year. The law says to keep it." |
| `old-report` | "The one of last year. It can go." |
| `test-1`, `test-2` | "Our tests ended in spring. Sorry!" |

**A deleted VM does not come back.** Read a name twice before you press Enter.
