**`batch` fetches its prices.** You tested the chain link by link, from the VM:

| What fails first | Where to look |
| --- | --- |
| `ping` to the gateway | The security group: does it let the VM **out**? |
| `ping` beyond the router | The router: has it a gateway, and does it lend its address (SNAT)? |
| The name only | The DNS servers of the subnet, and those the VM received |

**`shop` was a trap.** It worked, so the network looked fine. But a VM with a floating IP goes out with its own address,
with its own security group, and with the DNS servers it received long ago. It does not test the road of the others.

**What is different on a real cloud.** Other faults look the same: a firewall of the provider, a proxy that the VM must use,
an MTU that is too large (small packets pass, downloads hang). A VM renews its lease after half of its length, 12 hours by
default: it then learns the new DNS servers without a restart. And this lab checks neither the keys nor the accounts of
`ssh`.
