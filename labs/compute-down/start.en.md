An alert arrives: Nova reports the host `compute-1` as `down`. The shop's two production VMs, `shop` and `db`, are on it.

```
source admin-openrc
openstack compute service list
openstack server list --all-projects --long
```

A colleague is already typing `openstack server evacuate`, which builds the VMs again on another host. Stop them. **If the
VMs still run on `compute-1`, each one would exist twice and write twice to the same disk.** Nova does not check that. You
must.

`shop` and `db` belong to another project than the administrator's: name them by their `ID`.

**First find out what is dead:** the service, or the whole host. You are the administrator, and you have three ways in:

```
ping -c 2 203.0.113.50
ssh compute-1
ipmitool -H compute-1-bmc power status
```

```diagram
alt: "compute-1 has three ways in. ping reaches the VM shop, ssh reaches the system of the host, and ipmitool reaches the BMC, a small computer of its own."
rows:
  - { box: You, kind: person }
  - - { arrow: "`ping`" }
    - { arrow: "`ssh`" }
    - { arrow: "`ipmitool`" }
  - box: "`compute-1`"
    kind: server
    in:
      - - { box: "`shop`", note: a VM, kind: vm }
        - { box: The system, note: "and its services", kind: service }
        - { box: The BMC, note: "works when the host is off", kind: network }
```

- `203.0.113.50` is the address of `shop`.
- `ssh` makes you `root` on the host. `exit` brings you back. OpenStack was installed there with Kolla-Ansible, so each
  service runs in a Docker container.
- `ipmitool` asks a small computer in the machine, the BMC, which works even when the host is off.

The disks of the VMs are in shared storage that both hosts can read. **This lab has several possible causes, and the page
picks one.**
