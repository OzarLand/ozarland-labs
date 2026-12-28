**You have a backup, and you have seen it.** This morning the cloud had none, and a note said that it had.

| What you did | What it changed |
| --- | --- |
| `enable_mariabackup: "yes"` | Kolla-Ansible now cares about the backup |
| `reconfigure -t mariadb` | A user for the backup in the database, and the folder `/etc/kolla/mariabackup`. MariaDB did not restart |
| `mariadb-backup` | A short-lived container copied the database while it worked |
| `scp -r` | The copy no longer dies with `control-1` |

**A command without an error is not a proof.** `skipping` on every line is a success for Ansible. The proof is the file. Even the
copy can lie: `last_full_file` is small, it is there, and it only holds a name. We fell into this trap ourselves, on a test cloud:
our script copied this file, and nothing else, without an error.

**And the way back?** Restoring is not one command. It is done by hand, with MariaDB stopped, and this lab does not play it. The
first link below gives the steps, tested on a cloud of tests. Do them once, on a cloud that does not matter, before the day
you need them. A backup that nobody has ever restored is a hope.

**Save with it:** `/etc/kolla/passwords.yml`, `/etc/kolla/globals.yml`, `/etc/kolla/config/` and the inventory. The passwords open
the whole cloud, so keep this copy locked.

**What is different on a real cloud.** The run was the real one, and the names of the files are those that the real script gives. The
servers were simulated: the file here is a stand-in, without a database inside. A real backup takes time and space: plan
it every night, delete the old ones, and send an alert when the newest file is too old.
