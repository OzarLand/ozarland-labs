**The host runs its new kernel, and the shop sold all along.** Two ways to move a VM, for two needs:

| | Live migration | Cold migration |
| --- | --- | --- |
| The VM | Runs, and goes on running | Is off, or is turned off |
| The command | `server migrate --live-migration` | `server migrate` |
| At the end | Nothing to do | You confirm, or you go back |

And one habit: after `openstack server migrate`, read `openstack server migration list`. A cold migration that finds no
host prints no error: only this list says it.

**What is different on a real cloud.** A live migration takes from seconds to many minutes, and the VM pauses at the end:
on a small lab, between 2 and 9 seconds without an answer to `ping`. A VM that writes to its memory faster than the
network copies it may never finish. If the disks are on the hosts themselves, they travel too, with `--block-migration`.
A VM with a graphics card or a direct network card often cannot move live at all: agree on a time with its owner.

With many hosts, keep the order in mind: a VM can move to a host with a **newer** hypervisor, but not back to an older one.
Here the simulation moves every VM in a few seconds, and never gets stuck.
