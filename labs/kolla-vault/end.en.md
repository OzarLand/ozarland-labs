**The passwords can travel now.** Whoever finds the file without the key has nothing.

| The command | What it does |
| --- | --- |
| `ansible-vault encrypt` | Locks a file |
| `ansible-vault view` | Shows it, and leaves it locked |
| `ansible-vault rekey` | Changes the key, when a colleague leaves the team for example |
| `kolla-ansible … --vault-password-file` | Opens it for one run |

**Prefer `view` to `decrypt`.** `decrypt` writes the clear file again, and it is easy to forget it there.

**On a real computer**, a deleted file can sometimes be read from the disk, and an old backup may still have the clear one. If a stranger may
have read the passwords, encryption comes too late: they must change, and this is a longer job.

**Without the option**, `ansible-vault` asks for the key on the keyboard. This page cannot do that, so the lab uses a file. Both are fine. A
file must be readable by you only: `chmod 600`.

`ansible-vault` is the real program here, and the file is really encrypted. We have not compared the rest of the lab with a real cloud.
