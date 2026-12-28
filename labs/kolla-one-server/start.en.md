Each compute host keeps some memory for itself, and gives the rest to the VMs. In [Change one setting of Nova](../kolla-setting/), a file
on the deploy host gave **4 GB** to both servers. This file is still there.

Jo has a new request:

> I will run a backup tool on `compute-2`. It needs memory. Please keep **8 GB** there. `compute-1` is fine as it is.

One file for all the servers is not enough any more: `compute-2` becomes an exception. Kolla-Ansible has a place for exceptions.

Look at what is there first:

```
ls -R /etc/kolla/config
```
