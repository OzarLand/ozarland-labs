**`shop-2` accepts your key.** `Permission denied` was already good news: the VM ran, its network worked, and its SSH
service answered. Only the key was missing.

| What you look at | What it says |
| --- | --- |
| `openstack console log show` | Did the VM receive its metadata? |
| `openstack server show -c key_name` | Was a key asked for? |
| `openstack network agent list` | Is the metadata agent alive? |

**After such a fault, think of every VM created while it lasted.** They all look `ACTIVE`, and none has its key.

**What is different on a real cloud.** The console prints a full start. CirrOS writes `failed 20/20: up … request failed`,
then `failed to read iid from metadata`, and it waits about three minutes before it goes on. It asks for its key at every
start, so a restart was enough. Other systems use `cloud-init`, and we have not tested if a restart is enough for them. The
agent can also be alive while Nova, behind it, does not answer: read its log. And with OVN, another agent does this work, on
each compute host.
