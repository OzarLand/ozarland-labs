The market of the island has its own network now, `market-net`, with two VMs: `till` and `stock`. Safa writes:

> The till has an address, and it reaches the Internet. But it finds nothing by its name. The shop, on the old network, has no problem.

Safa is right. Try both, from here:

```
ssh ubuntu@203.0.113.160 ping -c 2 192.0.2.53
ssh ubuntu@203.0.113.160 ping -c 2 mirror.example.com
```

When a VM looks for a name, somebody must answer. This is the way of the question for `shop`, which works:

```diagram
alt: "The shop asks 192.0.2.53, the DNS server of the island, which knows the names."
rows:
  - { box: "`shop`", note: on `demo-net`, kind: vm }
  - { arrow: "who is `mirror.example.com`?" }
  - { box: "`192.0.2.53`", note: the DNS server of the island, kind: service }
```

What is different for `till`? Find it, then repair it **for all the networks to come**. More networks will be made this year, and nobody
will think of the names each time.

One thing to know: the firewall of the island lets the questions about names go to `192.0.2.53`, and to no other server.

The market is open: do not stop the VMs.
