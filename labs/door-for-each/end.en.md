**The website is open, and the database is not.** If someone breaks into `test` tomorrow, the names of the customers are still behind a door.

**Why a group, and not the address of `web`?** Tomorrow there may be three websites. Each one gets the group `web`, and the database lets it in
without any change. A rule with the address `10.0.0.11` would have to be written again each time.

**Look at who uses a group before you change it.** A rule applies at once to all the VMs that have it. `everything` still belongs to `test`:

```
openstack server show test -c security_groups
```

**An open port is not a service.** The group lets everyone in on the port 80, and a web server must still run in the VM to answer. On a real
cloud, the two problems do not look the same: `Connection refused` means that you arrived and nothing listens, and a long silence often
means that a group stopped you.

**What is different on a real cloud.** There is no database in the VM `db`, so the page checks the rules, and not a real conversation. A
conversation that is already open can also last for a while after its rule is gone.
