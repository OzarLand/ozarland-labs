**Ceph is ready.** Three drawers, two people, and each one opens only its own.

**Why does Nova not have its own user?** It opens two sorts of disks: the first disk of a VM, in `vms`, and its volumes, in `volumes`. By
default, Kolla-Ansible gives it the user of Cinder for both. A cloud with stricter rules changes `ceph_nova_user`.

**Why must Cinder read the images?** With Ceph, a disk made from an image is not a copy. It is a new disk that points to the image, and
only keeps the differences. It is ready in one second. For this, the user must see both.

**The quotes.** `ssh ceph-1 ceph auth … 'profile rbd'` does not work: your shell removes the quotes, and the other side receives two words.
Ceph answers `odd number of arguments`. Open a shell on the server, or put the whole command between double quotes.

**There is often a third user**, `client.cinder-backup`, with a pool `backups`. The island does not use the backups of Cinder: copies in the
same Ceph would burn with it.

**What is different on a real cluster.** Ceph is simulated here, with the messages of version 20.2.4, and we have not compared it with a
real one. There, a new pool starts small, and Ceph cuts it in more groups as it grows.
