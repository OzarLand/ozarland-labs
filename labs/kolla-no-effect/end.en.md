**Both settings have arrived.** They had stopped at two different steps.

| | On the deploy host | On the server | In the service | What was missing |
| --- | --- | --- | --- | --- |
| Port 8088 | yes | yes | **no** | HAProxy had not started again. The tag `horizon` writes its file, and the task that restarts it has other tags, such as `loadbalancer` |
| 4 GB | **in the wrong place** | no | no | Kolla-Ansible never reads `config/nova-compute.conf`. It reads `config/nova/nova-compute.conf` |

```diagram
alt: "A setting goes from the deploy host to the server, then into the service. The setting of 4 GB was cut at the first step, the port 8088 at the second."
rows:
  - { box: "The deploy host", note: "`/etc/kolla/config/`, `globals.yml`", kind: file }
  - { arrow: "4 GB stopped here", way: cut }
  - { box: The file on the server, kind: file }
  - { arrow: "Port 8088 stopped here", way: cut }
  - { box: The service that runs, kind: service }
```

**Kolla-Ansible did not complain about the file in the wrong place.** It looks for the names that it knows, and does not look at the others.
A file with a typing mistake in its name is a file that does not exist.

**`failed=0` means: no task failed.** It does not mean: what you wanted is there. After each change, ask the service itself.

**Without a tag, the first setting would have worked.** A whole `reconfigure` reaches the task that restarts HAProxy. Tags are faster and
quieter, and each one leaves something out. When a change touches the address of a service, think of `loadbalancer`.

**What is different on a real cloud.** The runs were the real ones, and so were the files. The answer of the dashboard is imitated: only its
first lines. Your browser would also keep the old address in its history. We have not compared this lab with a real cloud.
