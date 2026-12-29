The shop moves its prices from `shop` to a new VM, `shop-2`. They are on a volume, `prices`: a disk that lives outside the
VMs, and goes from one to the other. Someone asked to detach it from `shop` 25 minutes ago. Since then:

```
openstack volume list
openstack volume show prices -c status -c attachments
```

`detaching` should last a few seconds. As long as it lasts, nobody can attach the volume anywhere.

**Three services take part, and each one has its own idea of the volume.**

| Who | Where to ask |
| --- | --- |
| Cinder, which keeps the volumes | `openstack volume show prices` |
| Nova, which plugs them into the VMs | `openstack server volume list shop` |
| The hypervisor, which gives the disk to the VM | `virsh domblklist`, on the host of the VM |

**The hypervisor is the one to believe.** It shows what the VM really has. The two others only have records.

```diagram
alt: "Cinder and Nova each keep a record of the volume. The hypervisor holds the real plug between the volume and the VM."
rows:
  - - { box: Cinder, note: a record, kind: file }
    - { box: Nova, note: a record, kind: file }
  - { arrow: "should say the same" }
  - box: The hypervisor
    note: the real plug
    kind: server
    in:
      - - { box: "`shop`", kind: vm }
        - { arrow: "", way: both }
        - { box: "`prices`", note: the volume, kind: network }
```

You are the administrator: `source admin-openrc`, and `source openrc` to come back. `ssh compute-1` makes you `root` on the
host of `shop`, and `ssh storage-1` on the host of the volumes, where `cinder-volume` works. OpenStack was installed with
Kolla-Ansible: each service runs in a container, and `virsh` is in the one named `nova_libvirt`.

Finish the detach, then attach `prices` to `shop-2`. `shop` must not stop. **This lab has several possible causes, and the
page picks one.**
