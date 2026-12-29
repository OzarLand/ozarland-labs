The shop sells well, and the two compute servers are filling up. Jo has bought a third one, and leaves you a message:

```
cat new-server.txt
```

You know the way: it is the one of the first deployment. **What is new is that people work on the cloud while you do it.**

| Step | Command | For the new server |
| --- | --- | --- |
| 1. Tell Kolla-Ansible | Add the line `compute-3` under `[compute]`, in `multinode` | |
| 2. Prepare | `kolla-ansible bootstrap-servers -i multinode` | `--limit compute-3` |
| 3. Check | `kolla-ansible prechecks -i multinode --use-test-images` | `--limit compute-3` |
| 4. Download | `kolla-ansible pull -i multinode` | `--limit compute-3` |
| 5. Deploy | `kolla-ansible deploy -i multinode` | `--limit compute-3` |

```diagram
alt: "With limit compute-3, the work of the deploy host goes to the new server only. control-1, compute-1 and compute-2 are left alone."
rows:
  - { box: The deploy host, note: "`--limit compute-3`", kind: person }
  - { arrow: "" }
  - { box: "`compute-3`", note: "prepare, check, download, deploy", kind: server }
  - box: Left alone
    kind: group
    in: [[{ box: "`control-1`", kind: server }, { box: "`compute-1`", kind: server }, { box: "`compute-2`", kind: server }]]
```

**Why `--limit`?** Without it, each command goes to all the servers. If something waits on the deploy host, a setting or an image,
it goes out too. And `bootstrap-servers` can restart Docker, with all its containers, when its own settings have changed. With
`--limit`, the run is for one server.

Keep the output of the last command: a question is about it.

```
kolla-ansible deploy -i multinode --limit compute-3 > deploy.txt
```

Then prove that the new server works, with a VM that runs on it. You have the account of the administrator: it is loaded.
