Three colleagues left a file in `/etc/kolla/config/`. Jo wants to send one of them today, and asks you first:

> If I run Kolla-Ansible now, **what changes, and where?** I want to know it before anything is written.

You could read the three files and guess. There is something better: Kolla-Ansible can play a run **without writing**, and show each line that
it would change.

Two options, which work together:

- `--check`: do everything, and write nothing
- `--diff`: show the lines, the old ones and the new ones

Then send only what Jo asked for: the setting of Nova.
