The three servers of Ceph work. The store is empty, and OpenStack does not know it.

Kolla-Ansible will plug OpenStack into Ceph, but **it will not prepare Ceph**. This part is yours, once: some pools, and some users.

```diagram
alt: "Glance writes the images in the pool images. Cinder writes the volumes in the pool volumes, and Nova the disks of the VMs in the pool vms. Cinder and Nova share one user, client.cinder."
rows:
  - - { box: Glance, note: "`client.glance`", kind: service }
    - { arrow: "" }
    - { box: "`images`", note: "models of disks", kind: file }
  - - { box: Cinder, note: "`client.cinder`", kind: service }
    - { arrow: "" }
    - { box: "`volumes`", note: "extra disks", kind: file }
  - - { box: Nova, note: "`client.cinder`", kind: service }
    - { arrow: "" }
    - { box: "`vms`", note: "first disks of the VMs", kind: file }
```

**A user of Ceph** has a name, a key, and *caps*: what it may do. The caps have two parts here:

| Part | What it says |
| --- | --- |
| `mon 'profile rbd'` | It may ask the monitors where things are |
| `osd 'profile rbd pool=images'` | It may read and write disks, in this pool only |

RBD is the name of the disks that Ceph gives.

Give each user what it needs, and nothing more. Its key will sit in a file on several servers of the cloud, so it can leak.

Cinder and Nova also **read** the images. A new disk starts as a copy of an image.
