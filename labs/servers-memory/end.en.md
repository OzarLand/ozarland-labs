**The part was changed in the day, and the island saw nothing.** The same six steps work for every part that needs the server to be off:
memory, a processor, a card, a power supply that cannot be changed while it runs.

| If you forget | What happens |
| --- | --- |
| To close the door | Nova may send a new VM to the server that you empty |
| To check that it is empty | You turn it off with a customer on it |
| The name of the slot | A good module goes away, and the bad one stays |
| To clear the log | In a month, nobody knows if the warning is old or new |
| To open the door | The server runs for nothing, and no alarm says so |

**Look at the memory after the work.** `free -h` must show all of it. A module that is not pushed in well is a common mistake: the server
starts with less, and nobody is told.

**What is different on a real cloud.** Turning off with `poweroff` lets the system close its files. `ipmitool ... power off` cuts the power at
once: keep it for a server that no longer answers. Many disks, fans and power supplies are changed while the server runs. The maker may ask
for its own report before it sends a part. And test a new module for some hours before the customers come back. We have not compared this
lab with real servers.
