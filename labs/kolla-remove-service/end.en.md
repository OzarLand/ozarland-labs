**Heat is gone, and nothing points to it any more.**

| The trace | Who removes it |
| --- | --- |
| The containers that run | `kolla-ansible stop -t heat`, while Heat is still enabled |
| The stopped containers | You: `docker rm` |
| The files of HAProxy, and its ports | You: remove the files, then restart HAProxy |
| The names in Keystone | You: `openstack service delete` |
| The next run | `enable_heat: "no"` |

**The order is the lesson: stop first, forget afterwards.** Once Kolla-Ansible has forgotten a service, it cannot stop it for you.

**You changed a server by hand**, and this path always tells you not to. This is the exception: Kolla-Ansible does not remove these traces, so
its next run will not undo your work.

**The restart of HAProxy cut every API** for a second or two. The VMs did not notice. On a real cloud, choose a quiet moment.

**The dashboard restarted too**, if you ran `reconfigure -t horizon`: its container knows the list of the services that it shows. The next run
without a tag also restarts `cron` and `fluentd`, which have a line about Heat in their files.

**What still stays**, and this lab does not show it: the database `heat` and its user in MariaDB, the user of Heat in Keystone, the folders
`/etc/kolla/heat-*`, the image files, and one systemd unit for each container, `kolla-heat_api-container.service` for the first one. The
database can wait: it takes little room, and it helps if somebody changes their mind. Disable the units, or the server looks for these
containers at each start.

We have not compared this lab with a real cloud.
