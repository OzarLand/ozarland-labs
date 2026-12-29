**The shop says `fast`, and you decide what is fast.** The day you buy another array, you change the property, and nobody learns a new word.

**A type is a promise for new volumes.** The old ones stay where they are. To move one, `openstack volume set --type safe
--retype-policy on-demand` and its name: Cinder copies the data to the other storage, even while the VM uses it.

**Why keep the data out of the first disk?**

| You want to | With two disks |
| --- | --- |
| Upgrade the system | Make a new VM from a new image, and plug the volume into it |
| Give more room to the data | Make the volume bigger. The system does not move |
| Keep the data when the VM is deleted | It is already so: a volume stays |

**No type, no choice.** A volume without a type takes `__DEFAULT__`, and may land anywhere. On a cloud with two storages, give your own
default: `default_volume_type` in `/etc/kolla/config/cinder.conf`.

**What is different on a real cloud.** The cloud was deployed by the real Kolla-Ansible, before you came. Cinder, Ceph and the array are
simulated, and we have not compared them with real ones. There, a scheduler also looks at what each storage promised already, because
volumes take their room only when data comes in.
