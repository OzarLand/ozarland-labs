In the first part of this path, the three servers came ready. Someone had prepared their system and their network. In this part,
that someone is you.

Kolla-Ansible installs OpenStack **on** a server. It does not make the server right: it uses what it finds.

```diagram
alt: "OpenStack runs in containers. Under the containers, the system of the server, then its network, then the machine. Kolla-Ansible takes care of the containers. You take care of what is under them."
rows:
  - { box: OpenStack in its containers, note: Kolla-Ansible does it, kind: service }
  - { arrow: stands on, way: on }
  - box: The server
    note: you do it
    kind: server
    in:
      - { box: Its system, note: "kernel, memory, clock", kind: file }
      - { box: Its network, note: "bond, VLANs, size of packets", kind: network }
      - { box: Its firmware, note: what the processor may do, kind: group }
```

Start by comparing a control host and a compute host. The loop asks the same question to the three servers:

```
for h in control-1 compute-1 compute-2; do ssh $h "hostname; nproc; free -h"; done
```

| To see | Type, on a server |
| --- | --- |
| the processor | `lscpu` |
| what the kernel said at its start | `dmesg` |
| a setting of the kernel | `sysctl net.ipv4.ip_forward` |

One of the servers has a problem that no check of Kolla-Ansible will tell you.
