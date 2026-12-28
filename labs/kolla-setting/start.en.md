The island's cloud was built with Kolla-Ansible. Until now you worked **on** the cloud. Today you sit at the **deploy host**:
the computer that writes the configuration of every other one.

Jo looks at the two compute hosts and worries: "They keep almost no memory for themselves." It is true. Nova gives the memory
of a host to the VMs, except 512 MB. Jo asks you to keep **4 GB** on each host. The setting is `reserved_host_memory_mb`, in
the section `[DEFAULT]` of `nova.conf`, for `nova-compute` only.

| On the deploy host | What it holds |
| --- | --- |
| `~/multinode` | The inventory: which host does what |
| `/etc/kolla/globals.yml` | The choices of this cloud |
| `/etc/kolla/passwords.yml` | The passwords |
| `/etc/kolla/config/` | **Your own settings.** Empty today |

Look around first:

```
head -20 multinode
cat /etc/kolla/globals.yml
ssh compute-1 cat /etc/kolla/nova-compute/nova.conf
```

Nobody wrote that last file by hand. Kolla-Ansible made it, and it makes it again at each run. So you do not change it there:
you write **a small file that holds only your setting**, and Kolla-Ansible adds it to its own. There is no editor in this
terminal: `echo` with `>` writes the first line of a file, and `>>` adds the next ones.

Then two commands. The first one writes the files on the hosts and restarts nothing. The second one also restarts what must
restart:

```
kolla-ansible genconfig -i multinode -t nova
kolla-ansible reconfigure -i multinode -t nova
```

`-t nova` limits the work to Nova. This is the real `kolla-ansible`: each command takes about half a minute here, and more on a
slow computer. The shop is open while you work. **Nobody but `nova_compute` should restart.**
