**You have started a VM.** Here is what your command set in motion.

1. **Keystone** checked who you are and gave the client a token.
2. **Nova** checked your quota, then looked for a compute host with enough room.
3. **Neutron** gave the VM a port on `private`, with an address.
4. **Glance** provided the image, and the host started the VM.

You can see the traces of that work:

```
openstack server show vm-demo
openstack port list
openstack server event list vm-demo
openstack console log show vm-demo
```

**Try to break it.** Nothing here costs anything. Create a VM from `ubuntu-24.04` with the flavor `m1.tiny`, or plug one
into the network `public`, and read what the cloud answers. The same refusals exist on a real cloud.

**What is different on a real cloud.** The VM would really run, and you would log in with `ssh`. Here there is no system
inside it, and its address only exists inside the cloud. Build times and the text of the console are invented.
