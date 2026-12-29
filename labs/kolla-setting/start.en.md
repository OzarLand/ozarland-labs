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
you write **a small file that holds only your setting**, and Kolla-Ansible adds it to its own. **The name of this
file decides which services get the setting**, and each service that gets it restarts. Write it with `nano` and the name of the
file, or with `echo`: `>` writes the first line, and `>>` adds the next ones.

```diagram
alt: "Your file is on the deploy host. genconfig writes nova.conf on the server. reconfigure does this too, then restarts the container, which reads the new file."
rows:
  - { box: "`/etc/kolla/config/`", note: "your file, on the deploy host", kind: file }
  - { arrow: "`genconfig` stops after this step" }
  - { box: "`/etc/kolla/nova-compute/nova.conf`", note: "on each compute host", kind: file }
  - { arrow: "`reconfigure` does both steps" }
  - { box: "`nova_compute`", note: "the container starts again, and reads the file", kind: service }
```

Then two commands. The first one writes the files on the hosts and restarts nothing. The second one also restarts what must
restart:

```
kolla-ansible genconfig -i multinode -t nova
kolla-ansible reconfigure -i multinode -t nova
```

`-t nova` limits the work to Nova. This is the real `kolla-ansible`: each command takes about half a minute here, and more on a
slow computer.

**How to read what it prints.** It is long, and most of it is not for you: `skipping: no hosts matched` only means that a part
of Kolla-Ansible has nothing to do here. Look at the end, `PLAY RECAP`: one line for each host, with `failed=0` when all is
well. To see what restarted, keep the output in a file and search it for the handlers, the tasks that restart. Do it at your
first `reconfigure`: the second one restarts nothing, because nothing changed. The screen stays empty until the run ends, then
shows warnings that are normal here:

```
kolla-ansible reconfigure -i multinode -t nova > run.txt
grep -A3 HANDLER run.txt
```

 The shop is open while you work. **Nobody but `nova_compute` should restart.**
