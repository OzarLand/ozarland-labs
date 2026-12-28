**Kolla-Ansible is ready, and no server knows about it.** You now have two places, and it is good to know which is which:

| Place | What is there | Who changes it |
| --- | --- | --- |
| `~/kolla-venv` | The programs of this release | `pip` only. Never edit a file there |
| `/etc/kolla` | The choices of your cloud | You |

**Why the release matters so much.** Without `@stable/2026.1`, `pip` takes the newest work, or the newest release, and says
nothing. The surprise comes later, when it deploys another OpenStack than the one you planned. When you upgrade the cloud one
day, you make a new virtual environment with the next release beside this one.

**What is different on a real computer.** `pip` and `install-deps` download for several minutes, and here they copied from the
page. Outside a virtual environment, Ubuntu 24.04 really refuses `pip`, with this message. And the guide asks you to install a
few Ubuntu packages first, such as `git` and `python3-venv`.
