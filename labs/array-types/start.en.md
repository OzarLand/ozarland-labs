The island has two storages now, and Cinder knows both:

| Storage | What it is good for |
| --- | --- |
| Ceph, on three servers | A lot of room, and three copies |
| The array of the port | Small writes that must be very fast, such as those of a database |

A VM can use both. Its **first disk** holds the system: it can be made again from the image. Its **data** goes to another disk, a volume. Then
you can throw the VM away, and keep the data.

```diagram
alt: "The VM till has two disks. The first, with the system, is in Ceph. The second, the volume sales with the data, is in the array."
rows:
  - { box: "The VM `till`", kind: vm }
  - - box: Ceph
      kind: network
      in: [{ box: The system, note: "`/dev/vda`, made from the image", kind: file }]
    - box: The array
      kind: network
      in: [{ box: "The data, `sales`", note: "`/dev/vdb`, a volume", kind: file }]
```

One thing is missing. The people who use the cloud do not know the names of your storages, and should not have to. In Cinder, you offer them
**types of volumes**: a simple name, such as `fast`. Behind the name, a property says which storage it asks for.

The property is `volume_backend_name`. Its value must be, letter for letter, the one of `cinder.conf` on `control-1`.

You are the administrator, so you can make types. First, see what Cinder does without them:

```
openstack volume create --size 1 try
```
