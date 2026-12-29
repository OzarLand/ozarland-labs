**The disk of `proof` belongs to no server.** `compute-2` only runs it.

**`db` cannot come back to `compute-2`.** Its disk is a file, and `compute-2` now works with Ceph: a live migration does not cross this line.
How does a cloud finish this change?

| VM | How it goes to Ceph |
| --- | --- |
| Easy to make again | Make a new one on a server that uses Ceph, and delete the old one |
| With precious data | `openstack server image create` makes an image of its disk, and a new VM starts from it. The VM must be quiet meanwhile |

When `compute-1` is empty at last, change it in the same way. Then move the setting from `multinode` to `globals.yml`, for everybody.

**A line in the inventory or in `globals.yml`?** What you write in `globals.yml` wins over the inventory, on all the servers. If
`nova_backend_ceph` is in both, the line of `compute-2` does nothing.

**The disk was ready very fast.** `rbd ls -l vms` shows a `PARENT`: the image. The new disk is only a pointer to it, plus the differences.
Nothing was copied. This works because the image is a raw disk in Ceph, and because Glance shows where it is.

**Do it after Cinder, not before.** Kolla-Ansible 22.2.0 stops with an error when Nova goes to Ceph and Cinder does not:
`cinder_backend_ceph` must be `yes`.

**What is different on a real cloud.** The run of Kolla-Ansible was the real one. Nova and Ceph were simulated, and we have not compared the
result with a real cloud. A root disk in Ceph is a little slower than a good local disk for small writes. Measure before you promise.
