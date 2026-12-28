Jo asked for two things. Ilyan did both yesterday, and wrote: "Done, no error."

1. The dashboard on port **8088**, in place of port 80.
2. **4 GB** of memory kept for each compute server, as in the lab [Change one setting of Nova](../kolla-setting/).

This morning, Jo opens `http://192.0.2.5:8088`: nobody answers. And the compute servers still keep 512 MB. Ilyan's two runs are here, in
`run-dashboard.txt` and `run-memory.txt`. Both end with `failed=0`.

**A setting makes a journey of three steps.** Follow it, and stop at the first "no": the change stopped just before.

| Step | Question | Where to look |
| --- | --- | --- |
| 1. The deploy host | Is the setting there, in a file that Kolla-Ansible reads? | `/etc/kolla/globals.yml`, `/etc/kolla/config/` |
| 2. The server | Is it in the file that Kolla-Ansible wrote? | `ssh control-1 cat /etc/kolla/…` |
| 3. The service | Is it in the file that the container has read? | `ssh control-1 docker exec haproxy cat /etc/haproxy/…` |

The two settings do not stop at the same step. To see if the dashboard answers:

```
curl -I http://192.0.2.5:8088
```

Do not run the same command again to see: it would do the same thing. Find the step first, then choose one command for each setting.
The shop is open: restart only what must restart.
