**The array obeys.** Look at what Cinder did there, without you: it made the volume, and it wrote the name of `compute-1` in the list of
the servers that may open it.

```
ssh admin@array-1 array volumes
ssh admin@array-1 array hosts
```

The long name, `iqn…`, is the identity card of a server in iSCSI. The array opens a volume only for the names in its list.

**Three traps of every array**, whatever its maker:

| Trap | What you see |
| --- | --- |
| The image has no library for it. The maker gives it, and it is not in the images of Kolla | `cinder-volume` is `down`, and its log says `Missing … python module` |
| The token was made again, for a test | It works until the next restart of `cinder-volume` |
| Nobody plugs the disks on the compute servers | The volume is `available`, and no VM can take it |

**The last line is a wart of Kolla-Ansible 22.2.0.** `enable_cinder_backend_iscsi` should be enough. But the calculation that decides where
`iscsid` runs only thinks of LVM, and gives nothing for an array. We read it in the code, and saw it in the run. A correction is proposed
(change 994883 of the project), and was not merged when we wrote this lab.

**The token is in clear in `globals.yml`.** Treat this file as a secret, or encrypt it with `ansible-vault`.

**What is different on a real cloud.** The runs of Kolla-Ansible were the real ones, with the driver of a Pure Storage FlashArray, because
Kolla-Ansible knows it. The array itself is invented, and so is its program `array`: each maker has its own. We have not compared this with a
real array. There, the iSCSI traffic has its own network, and `kolla-build` makes the image with the library.
