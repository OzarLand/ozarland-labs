Ansible works on many servers, so it needs a list of them: the **inventory**. It is a text file. A name between brackets, such
as `[control]`, opens a **group**, and the servers of this group come below, one on each line.

Kolla-Ansible is installed, and its example is already in your home folder. It was copied there with
`cp ~/kolla-venv/share/kolla-ansible/ansible/inventory/multinode ~`. It describes a big cloud that is not yours. Ask Ansible to
speak to its servers, and read what comes back:

```
ansible -i multinode all -m ping
```

Nobody has a server named `control01`. Your part: make this file tell the truth. Jo's plan is still in `request.txt`.

| Group | What its servers do |
| --- | --- |
| `[control]` | Answer the commands, keep the databases |
| `[network]` | Carry the traffic of the VMs to the outside |
| `[compute]` | Run the VMs |
| `[monitoring]` | Watch the others. Put `control-1` there |
| `[storage]` | Keep volumes. Jo wants none for now |

```diagram
alt: "An invented example. The group control holds server-a, the group compute holds server-b and server-c. A service goes to the servers of its group."
caption: "An invented cloud: a service goes to the servers of its group."
rows:
  - - { box: "`[control]`", note: the databases, kind: file }
    - { box: "`[compute]`", note: the VMs, kind: file }
  - - { arrow: "" }
    - { arrow: "" }
  - - { box: "`server-a`", kind: server }
    - { box: "`server-b` `server-c`", kind: server }
```

Open the file with the editor. Only these five groups are for you: everything from `[deployment]` to the end stays as it is.

```
nano multinode
```

Then ask Ansible again. Every server must answer `pong`. The warning about `Invalid characters` in group names is normal: the
file of Kolla-Ansible uses names such as `tls-backend`, with a dash.
