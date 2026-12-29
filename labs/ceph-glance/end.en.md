**The new images have three copies.** `control-1` can burn, and `cirros-ceph` stays.

**The trap without a noise.** With `glance_backend_ceph`, Kolla-Ansible turns the store of files off. The run is green, `openstack image list`
shows all the images as `active`, and the old ones cannot be read any more. You would learn it days later, from a VM that does not start.

**The trap of the tabs.** `generate-minimal-conf` starts its lines with a tab. For the tool of Kolla-Ansible that reads `ceph.conf`, such a line
continues the line above, and it gives up. The guide of Kolla-Ansible says it in one sentence that everybody misses.

**Why raw?**

| Format | What Ceph can do |
| --- | --- |
| `raw` | A new disk points to the image and keeps only the differences. Ready in one second |
| `qcow2` | The compute server downloads it all, unpacks it, and sends it back. Minutes, and three times the space |

For the first line, the other services must also see where the image is. Glance hides it by default. One more setting shows it:
`show_image_direct_url = True`, in the section `[DEFAULT]` of `/etc/kolla/config/glance.conf`. Use it when only your own services reach Glance.

**What is left.** To empty the store of files, download each old image, convert it, and create it again. The VMs keep the ID of the old
image, so keep it until no VM uses it.

**What is different on a real cloud.** The run of Kolla-Ansible was the real one. Glance and Ceph were simulated, and we have not compared
the result with a real cloud. A real image has gigabytes: `qemu-img convert` needs the space and the time.
