**`compute-1` is back, and you have proved that it holds.** The way that you followed works for any server that disappears:

1. **Is it on?** The BMC says it, without the system.
2. **Enter by the console.** Never repair a network through this same network.
3. **From the bottom to the top:** the cable, the card, the bond, the VLAN, the address, the route.
4. **Compare** with a server that works. A difference of one word is easier to see than a mistake.
5. **Prove it:** pull a cable, and look at the files that the next start will read.

Before you change the network of a server that people use:

| Do | Because |
| --- | --- |
| Open the console first, and test your password there | On the day of the fault, it is too late to look for it |
| Move the VMs away from this server | Your mistake then cuts only you |
| One server, then the next one | The same mistake on all of them is an evening without a cloud |
| Not on Friday evening | You know now |

**What is different with real servers.** The console asks for the password of `root`, or of another account that can log in without the network: check that there is one. The keys to leave it are `~.` in real life, and
they work here too. The causes and the outputs were rebuilt by hand, and not compared with real servers.
