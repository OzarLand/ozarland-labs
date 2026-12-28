**The cloud is complete**, and what worked yesterday did not move.

| What you read | What it says |
| --- | --- |
| The recap | **Who**: the server with `failed` or `unreachable` |
| The first `fatal` without `...ignoring` | **Why** |
| `ok` in the second run | What was already done |

**You did not start from nothing.** There is a command that removes everything, `kolla-ansible destroy`. It is tempting after a run that
stopped. It is almost never the repair: the cause stays, so the next run stops at the same place. And on a cloud that people use, it takes
their data away.

**On a real cloud**, the run lasts from many minutes to an hour, so it is better to launch it in `tmux` or `screen`: a laptop that closes does
not stop it. Always keep the output in a file, as Ilyan did. Without `yesterday.txt`, you would have had to guess.

We have not compared this lab with a real cloud. The text of the two errors comes from the modules of Ansible and from the messages of SSH
and MariaDB, and a real one may have more words around it.
