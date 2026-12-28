**The report has its VM, and the two books agree.** You compared them line by line:

| What you look at | What it says |
| --- | --- |
| `openstack resource provider usage show` | How much Placement counts on a host |
| `openstack resource provider show --allocations` | Who holds it |
| `openstack server list --all-projects --long` | Where the VMs really are |
| `openstack resource provider allocation show` | Every host where one VM holds something |

**The message already gave a clue.** `No valid host was found.` with nothing after it means that Placement proposed no host at
all. With `There are not enough hosts available.`, Placement had proposed some, and Nova refused them.

**A line on two hosts is not always a fault.** While a VM moves, both places are held, on purpose. Look at `Task State` and at
`openstack server migration list` first: an allocation removed during a move leaves the VM with no place in the book.

**What is different on a real cloud.** `nova-manage placement audit --verbose` compares the two books for you, on every host. Read
its list before you add `--delete`. When it is the other way round, a VM that runs and holds nothing, `nova-manage placement
heal_allocations` writes the line again. This lab has neither. And save an allocation before you remove it: `-f json` on
`allocation show`.
