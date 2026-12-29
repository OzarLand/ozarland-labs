**The VMs of the market find the names**, and you touched neither the VMs nor their network.

```diagram
alt: "The till asks the DHCP service of its network, on control-1. This service used to ask 1.1.1.1, which the island cannot reach. Now it asks 192.0.2.53, which answers."
rows:
  - { box: "`till`", note: on `market-net`, kind: vm }
  - { arrow: "who is `mirror.example.com`?" }
  - { box: The DHCP service of `market-net`, note: "on `control-1`", kind: network }
  - - { arrow: "before", way: cut }
    - { arrow: "now" }
  - - { box: "`1.1.1.1` and two others", note: out of reach, kind: fault }
    - { box: "`192.0.2.53`", note: the DNS server of the island, kind: service }
```

**The subnet speaks first.** With `--dns-nameserver` on the subnet, the VM asks this server directly. Without it, the VM asks the DHCP
service of its network, which sends the question to `neutron_dnsmasq_dns_servers`.

**The default servers are on the Internet**: `1.1.1.1`, `8.8.8.8` and `8.8.4.4`. In a company, a firewall often stops them. Set this
variable the day you deploy.

**Why did the VMs not need a restart?** They ask the same address as before. Only the one who answers has changed. A new DNS server on the
subnet is different: a VM learns it with its next lease, or when it starts.

**A variable, or a file?** `/etc/kolla/config/neutron/dhcp_agent.ini` works too. When Kolla-Ansible has a variable, prefer it: the next person
looks in `globals.yml` first.

We have not compared this lab with a real cloud.
