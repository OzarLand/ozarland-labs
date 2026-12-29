The shop created `batch` 40 minutes ago. This VM must fetch the prices from `mirror.example.com`, on the Internet, and it
cannot. `shop`, on the same network, has no such trouble.

```
openstack server list
ssh ubuntu@203.0.113.50
```

This time you can go **inside** the VMs: `shop` lets you in. From there, `ssh 10.0.0.20` opens `batch`, which has no
address outside. `exit` goes one step back. To go straight to `batch`, or to run one command there:

```
ssh -J ubuntu@203.0.113.50 ubuntu@10.0.0.20 curl -I https://mirror.example.com/
```

**A download is a chain, and each command tests one link of it.** In `batch`:

| Command | What it tests |
| --- | --- |
| `ping -c 2 10.0.0.1` | Does a packet leave the VM, and reach the router? |
| `ping -c 2 192.0.2.53` | Does it cross the router? This is the DNS server of the provider |
| `getent hosts mirror.example.com` | Does a name become an address? |
| `curl -I https://mirror.example.com/` | Does the site answer? |

```diagram
alt: "The way of a download: batch, its router, the provider with its DNS server, then the site."
rows:
  - { box: "`batch`", note: "`10.0.0.20`", kind: vm }
  - { arrow: "" }
  - { box: The router, note: "`10.0.0.1`", kind: server }
  - { arrow: "" }
  - { box: The DNS server, note: "`192.0.2.53`, at the provider", kind: network }
  - { arrow: "" }
  - { box: "`mirror.example.com`", note: on the Internet, kind: network }
```

The first link that fails tells you where to look. The repair is done from your computer, with `openstack`. You are the
administrator when you need it: `source admin-openrc`, and `source openrc` to come back.

Two rules. `batch` must not get a floating IP: nobody outside has any business there. And `shop` never stops: customers
are on it. **This lab has several possible causes, and the page picks one.**
