**A cable can die, and the server goes on.** Four things make the difference between a bond and the picture of a bond:

| Look at | Why |
| --- | --- |
| `mode: active-backup` | One card works, one waits. The switch has nothing to know. Without a mode, you get `balance-rr`, which sends the packets by both cards in turn |
| `mii-monitor-interval: 100` | It looks at the cables ten times in a second. **The default is `0`: never.** The bond then keeps a dead card |
| Two switches | Two cables in the same switch die together with it |
| Someone who watches | A bond hides the first fault. Without an alert, you learn it with the second one |

**A bond keeps what it was made with.** `netplan apply` changes its addresses, and not its mode nor its interval. For these, delete it from the
console with `ip link delete bond0` and apply again, or restart the server. The file `/proc/net/bonding/bond0` tells what is really in use.

**For Kolla-Ansible,** a bond is a card like another: `network_interface: "bond0"`. This is also a good way to give the same name to cards that are
different from one server to another.

**The other usual mode is `802.3ad`,** or LACP: both cards work at the same time. The network team must configure the ports of the switch for it, so
do it with them.

**What is different with real servers.** Ubuntu often puts its first network in `50-cloud-init.yaml`, a file that `cloud-init` can write again. Files are
read in the order of their names, and all of them count: do not leave the address on `ens3` in one, and on `bond0` in another. We have not
compared this lab with real servers.
