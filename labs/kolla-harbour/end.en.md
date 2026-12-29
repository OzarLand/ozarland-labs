**The harbour speaks to its crane.**

The three faults of this lab have the same symptom, and none of them makes `openstack` complain. Only the way, link by link, tells them apart:

| Link | Question | Where to look |
| --- | --- | --- |
| Network to physical network | Which cable does Neutron want? | `openstack network show` |
| Physical network to bridge | Does the agent know the bridge, and does it work? | `openstack network agent list`, its log |
| Bridge to card | Which card is in it? | `ovs-vsctl show` |
| Card to cable | Is it the right cable? | the network team |

**`failed=0` was true each time.** The last run ended well, and the crane was silent. After a change of the network, `ping` is the only proof.

Start over, and you may meet another of the three.

We have not compared this lab with a real cloud.
