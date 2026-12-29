**`wiki` runs, and you did not need anybody.** The messages were enough.

| The end of the message | What it means | Where to look |
| --- | --- | --- |
| `No Image found for …` | This name does not exist, or you may not see it | `openstack image list` |
| `Flavor's memory is too small` | The image asks for more than the flavor has | `openstack flavor list` |
| `Invalid key_name provided` | You have no key pair of this name | `openstack keypair list` |
| `Multiple possible networks found` | You have several networks, and gave none | `openstack network list` |

**A refusal that comes at once costs nothing**: no VM was made. A refusal that comes later leaves a VM in `ERROR`. It counts in your quota until you
delete it. Its reason is in the field `fault`:

```
openstack server show try -c status -c fault
```

**What is different on a real cloud.** The names are often longer, and there are many more of them. `openstack image list` and `grep` go well
together.
