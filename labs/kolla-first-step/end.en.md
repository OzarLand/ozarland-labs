**The mistake stayed on one server**, and the others never saw it.

**`failed=0` speaks of Ansible, not of the service.** The file was copied and the container restarted: for Ansible, all went well. Only the log of
Nova said that the value was wrong. This is why you look, between the two runs.

**What to look at**, on the first server:

- the log of the service, since its restart;
- what the setting was for: here, the memory that Placement counts;
- a new VM on this server, when the setting touches the VMs.

**Do not stop half-way.** After the first run, the deploy host already says 4096 for everyone. The next run of anybody brings it to the
others.

**Which server first?** One that is like the others, with few VMs, or with VMs that can wait. Not the only one of its kind.

**When this is a bad idea.** Some settings must be the same on both sides: the network of the tunnels between the servers, for example. With
half of the servers on the new value, the two halves no longer speak to each other. Ask first: do my servers use this setting to talk to
each other?

We have not compared this lab with a real cloud.
