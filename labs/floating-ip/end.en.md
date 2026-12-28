**The way in is open.** A packet from your computer now goes through four steps:

1. It is sent to the floating IP, an address of `public`.
2. `router1` holds that address. It replaces it with `10.0.0.14` and sends the packet to `private`.
3. The security group of the VM looks for a rule that lets it in.
4. The VM receives it, and the answer takes the same way back.

```
openstack floating ip list
openstack security group rule list default
```

**You opened the door to everyone.** Without `--remote-ip`, a rule lets in the whole world (`0.0.0.0/0`). On a real cloud,
an open port 22 is found by robots within minutes. Let in only the addresses you know. In this lab, your computer is
`198.51.100.10`:

```
openstack security group rule create --protocol tcp --dst-port 22 --remote-ip 198.51.100.10/32 default
```

**The group `default` is shared.** Every VM created without another group uses it, so your two rules opened all of them.
A group for each role, such as `web`, is safer: `openstack security group create web`.

**What is different on a real cloud.** `ssh` would ask for your key and log you in. Here, the lab stops at the open port,
because there is no system inside the VM.
