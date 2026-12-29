The port has bought a **storage array**: a closed box with fast disks and two small computers inside, its *controllers*. You do not install
anything in it. You give it orders.

Cinder does not keep the volumes itself. It has a *driver* for each sort of storage, and the driver speaks its language. So the shop asks for
a volume with the same command as anywhere else.

```diagram
alt: "Cinder on control-1 gives orders to the array through its management address: make a volume, let compute-1 open it. Then the compute server opens the volume itself, with iSCSI."
rows:
  - - box: "`control-1`"
      kind: server
      in: [{ box: "`cinder-volume`", note: "with the driver", kind: service }]
    - { arrow: "orders, with a token" }
    - box: "`array-1`"
      kind: network
      in: [{ box: "192.0.2.40", note: "its management", kind: service }]
  - - box: "`compute-1`"
      kind: server
      in: [{ box: "`shop`", kind: vm }]
    - { arrow: "the data, with iSCSI", way: both }
    - box: "`array-1`"
      kind: network
      in: [{ box: The volume, note: "through a controller", kind: file }]
```

First, look at the box, and make a token for Cinder:

```
ssh admin@array-1 array status
ssh admin@array-1 array --help
```

`cinder-volume` will run on `control-1`, so `control-1` goes under `[storage]` in `multinode`. Then `globals.yml` gets eight lines:

| Line | Why |
| --- | --- |
| `enable_cinder: "yes"` | The service |
| `enable_cinder_backup: "no"` | No backups for now |
| `enable_cinder_backend_pure_iscsi: "yes"` | The driver of this array |
| `pure_san_ip: "192.0.2.40"` | Where it takes orders |
| `pure_api_token: "…"` | The token that you made |
| `cinder_volume_tag: "2026.1-ubuntu-noble-array"` | An image of Jo, with the library of the maker |
| `enable_cinder_backend_iscsi: "yes"` | The disks come through the network |
| `enable_iscsid_for_cinder: "yes"` | The compute servers can plug them |

**This change is for a quiet hour**, like each new service. Send the long runs to a file: `kolla-ansible deploy -i multinode > deploy.txt`.
