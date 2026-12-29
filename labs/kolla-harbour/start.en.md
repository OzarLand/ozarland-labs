Last night a colleague plugged the second cable of the harbour into the cloud: the bridge, the network, the router, and a first VM, `crane`. The
message this morning:

> All the commands went well at the end. I am on the boat until Friday. Linh, from the harbour, says that `crane` never answered.

Linh is right:

```
ping -c 2 172.16.50.150
```

This is the way that must exist. **One link is wrong**, and it is not the same one each time you start:

```diagram
alt: "The crane, then its router. The network harbour is on physnet2, which the agent maps to the bridge br-ex2, which holds the card ens5, on the cable of the harbour."
rows:
  - { box: "`crane`, then `harbour-router`", kind: vm }
  - { arrow: "" }
  - { box: "The network `harbour`", note: "on a physical network", kind: network }
  - { arrow: "" }
  - box: "`control-1`"
    kind: server
    in:
      - - { box: The agent, note: "physical network to bridge", kind: service }
        - { box: A bridge, note: "bridge to card", kind: network }
  - { arrow: a cable }
  - { box: The harbour, note: "`172.16.50.0/24`", kind: group }
```

`harbour.txt` says how it should be. The shop goes through the same server, and it must answer all the time.
