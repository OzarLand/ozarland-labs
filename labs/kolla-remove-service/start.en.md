**Heat** builds groups of VMs from a file. Kolla-Ansible installs it by default, so it has been running since the first day. Nobody on the
island uses it. Jo says:

> A service that nobody uses is a service that nobody watches. Please take it away.

One word in `globals.yml`, `enable_heat: "no"`, and a `reconfigure`? The run would end without an error. And something would stay.

A service leaves traces in several places:

```diagram
alt: "Heat is in four places: its setting on the deploy host, and on control-1 its ports in HAProxy, its containers and its name in Keystone."
rows:
  - box: The deploy host
    kind: server
    in:
      - { box: A setting, note: it can bring Heat back, kind: file }
  - { arrow: "" }
  - box: "`control-1`"
    kind: server
    in:
      - - { box: HAProxy, note: opens its ports, kind: network }
        - { box: Heat, note: its containers, kind: service }
        - { box: Keystone, note: keeps its name, kind: service }
```

Go through them. The order matters: think of [One compute less](../kolla-remove-compute/).
