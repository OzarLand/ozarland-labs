**The report runs, and nobody had to buy anything.** A project that is full is often full of forgotten things.

| The message | Who says no | What to do |
| --- | --- | --- |
| `Quota exceeded` | The limit of **your project** | Clean up, or ask the administrator for a bigger quota |
| `No valid host was found` | **The cloud**: no machine can take the VM | Tell the administrator. It is another lab: [No valid host was found](../no-valid-host/) |

The first one comes at once, and no VM is made. The second one comes later: the VM exists, in `ERROR`.

**Name your VMs so that a stranger can decide.** `test-1` says nothing about its owner, nor its end. On a real cloud, you can write it
with the VM: `openstack server set --property owner=safa report`. This page does not know that command yet.

**What is different on a real cloud.** An administrator can give a different quota to each project. Volumes, networks and floating IPs have
their own limits: `openstack quota show --usage` lists them all.
