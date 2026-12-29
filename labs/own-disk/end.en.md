**The old VM is gone, and its orders are not.** This is the reason why volumes exist.

| Status of a volume | What you can do |
| --- | --- |
| `available` | Plug it, make it bigger, delete it |
| `in-use` | Unplug it. A VM holds it |

**A bigger volume is not yet a bigger file system.** The VM sees a disk of 10 GB with a file system of 5 GB on it. Inside a real VM, you would
extend it with a tool such as `resize2fs`. A new volume is empty: you would create a file system on it, once.

**A volume only grows.** There is no command to make it smaller.

**Before you unplug a volume from a VM that runs**, unmount it inside the VM. OpenStack takes the disk away whatever the VM is writing.

**What is different on a real cloud.** There is no system inside the VMs of this lab, so you did not see the disk from the inside. The seconds of
waiting are invented. A recent cloud can also make a volume bigger while a VM uses it.
