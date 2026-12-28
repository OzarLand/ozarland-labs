**The checks pass: the deployment can start.** A minute of checks saves you from a deployment that stops in the middle, with half
of a cloud on your servers.

| What the checks look for | What they ask you to repair |
| --- | --- |
| The internal address answers | `/etc/kolla/globals.yml`, or the machine that has it |
| A clock that nobody keeps right | The server |
| Empty passwords | `kolla-genpwd` |
| A network card that does not exist | The inventory, or `globals.yml` |
| Docker is missing, or too old | `bootstrap-servers` |
| A port is already used | The program that uses it |

**They stop at the first bad news.** A server that fails is left out of the rest, so a second fault can hide behind the first.
Run them again after each repair, until every line has `failed=0`.

**Some checks can be switched off**, and the messages even tell you how. Do it only when you know why the check is wrong about
your servers. To hide a fault does not repair it.

**What is different with real servers.** The checks were those of the real Kolla-Ansible, and the answers of the servers were
simulated. We have not compared them with a real cloud. The option `--use-test-images` is new, and the quick start guide does
not speak of it: now you know why it stops there.
