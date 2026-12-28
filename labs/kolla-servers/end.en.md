**You know your three servers.** Keep this table, the next labs use it:

| Server | Its role | Memory | Card with the address | Free card |
| --- | --- | --- | --- | --- |
| `control-1` | Control, network | 16 GB | `ens3` | `ens4` |
| `compute-1` | Runs VMs | 16 GB | `ens3` | `ens4` |
| `compute-2` | Runs VMs | 32 GB | `ens3` | `ens4` |

**The habit to keep:** ask each server, do not trust the list that came with it. Here the cards have the same names
everywhere. On real servers from different years, they often do not, and that is a classic reason for a failed deployment.

**What is different with real servers.** Someone must first install Ubuntu and give you an access with `ssh`. The outputs that
you read here were rebuilt by hand, and a real server says more.
