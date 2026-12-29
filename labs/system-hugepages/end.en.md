**16 GB are waiting for the VMs that ask for them, and they will be there after each restart.** You used three steps, and each one is easy to forget:

1. `/etc/default/grub`: what you want;
2. `update-grub`: what the next start will use;
3. `reboot`, then `/proc/cmdline`: what the kernel really got.

**What comes next, in OpenStack.** A VM gets huge pages when its flavor asks for them:

```
openstack flavor set --property hw:mem_page_size=1GB FLAVOR
```

Nova sees the pages of each compute host, and sends the VM where some are free. It gives all the memory of the VM at once: **no sharing, no overcommit**.

| Keep in mind | Because |
| --- | --- |
| Leave enough of normal memory | The system, the containers and the usual VMs live there. `hugepages=30` on this server would leave them almost nothing |
| Not on a control host | MariaDB and RabbitMQ use normal pages, and would lose this memory |
| Put these servers in a group (host aggregate) | A VM without huge pages could come, and find little room |

**A setting that no restart has tested is only a hope.** Restart the server while it is empty. The other way to know is a power cut.

**What is different with real servers.** A server with two processors has its memory in two halves, and the kernel shares the pages between them. Some images of Ubuntu have other files in
`/etc/default/grub.d/`, which win over this one: `/proc/cmdline` tells the truth. We have not compared this lab with real servers.
