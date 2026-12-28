**You knew what would change before it changed.** This is a good reflex on a cloud that several people look after: something always waits on a
deploy host.

| The command | What it does |
| --- | --- |
| `genconfig --check --diff` | Shows the lines. Writes nothing |
| `genconfig` | Writes the files. Restarts nothing |
| `reconfigure` | Writes the files, and restarts the containers that must read them |

**The second line is a trap.** `genconfig` without `--check` seems to do nothing. But the files wait on the servers, and a container reads them
the day it restarts, perhaps at night, perhaps in a month.

**Do not paste a preview in a chat.** `--diff` shows the lines around the change too, and the files of OpenStack hold passwords. Look above the
`debug` lines: the address of RabbitMQ is there, with its password.

**Safa's file still waits.** You left it alone, and you told nobody else to send it. Better: ask Safa to keep it in another folder until Monday.
The next run without a tag takes it to the servers.

We have not compared this lab with a real cloud.
