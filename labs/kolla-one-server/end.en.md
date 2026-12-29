**One server has its own value**, and the others did not notice.

```diagram
alt: "The files are read from general to particular: global.conf, nova.conf, nova/nova-compute.conf, then nova/compute-2/nova.conf. The last value wins."
rows:
  - { box: "`global.conf`", note: every service that Kolla-Ansible merges this way, kind: file }
  - { arrow: "then" }
  - { box: "`nova.conf`", note: all of Nova, kind: file }
  - { arrow: "then" }
  - { box: "`nova/nova-compute.conf`", note: "`nova_compute`, on all the servers", kind: file }
  - { arrow: "then" }
  - { box: "`nova/compute-2/nova.conf`", note: "Nova, on `compute-2` only: **it wins**", kind: vm }
```

They are read in this order, and the last value wins.

**An exception is easy to make and easy to forget.** In a year, someone will ask why `compute-2` takes fewer VMs. Write the reason in the
file: a line that starts with `#` is enough. And when the backup tool leaves, remove the file and run `reconfigure` again.

**A folder with a wrong name says nothing.** After each change, look at the server, and not only at the end of the run.

Many exceptions are a sign: if five servers have the same one, they deserve a group in the inventory.

We have not compared this lab with a real cloud.
