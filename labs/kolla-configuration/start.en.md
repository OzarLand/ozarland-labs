The inventory says **where**. Now you say **what**, in `/etc/kolla/globals.yml`. The file is long. See how much of it is really
in use, without the comments and the empty lines:

```
grep -v -e '^#' -e '^$' /etc/kolla/globals.yml
```

Almost nothing! A line that starts with `#` is a comment: it shows the default value. To change a setting, remove its `#` and
write your value after the colon. Most defaults are good. Four are not, because nobody can guess them for you:

| Setting | The question |
| --- | --- |
| `kolla_base_distro` | Which system is inside the containers? The same as on your servers |
| `network_interface` | Which card do the services use? The one with an address |
| `neutron_external_interface` | Which card takes the VMs outside? The free one |
| `kolla_internal_vip_address` | At which address do the services find each other? A new one, that no machine has |

The last one is a **virtual address**. It belongs to the cloud, not to a server: with several control hosts, it moves to
another one when the first dies.

```diagram
alt: "A server has two cards. One leads to the other servers, the other takes the VMs outside. The internal address is above the servers and belongs to none of them."
rows:
  - { box: "`kolla_internal_vip_address`", note: "one address for the whole cloud, on no machine", kind: network }
  - { arrow: "" }
  - box: A server
    kind: server
    in:
      - { box: "`network_interface`", note: "the card with an address, to the other servers", kind: file }
      - { box: "`neutron_external_interface`", note: "the free card, to the outside of the VMs", kind: file }
```

Look at a server and at `request.txt` to find the values. Then edit. The settings are far from each other in the file: `grep -n`
gives their lines, and `nano` opens the file at the line that you name after `+`.

```
grep -n -E '^#(kolla_base_distro|kolla_internal_vip|network_int|neutron_ext)' /etc/kolla/globals.yml
nano +47 /etc/kolla/globals.yml
```

**The passwords** come last. Each service has its own, for the database and for the other services. They are in
`/etc/kolla/passwords.yml`, and today all are empty. One command fills them.
