The **MTU** of an interface is the size of the biggest packet that it takes. The usual value is 1500 bytes.

The VMs speak through tunnels, and a tunnel puts 50 bytes around each packet. If the servers stay at 1500, the VMs only have 1450. So
teams often give 9000 to their servers: people call these packets *jumbo frames*.

There is one rule: **everywhere or nowhere**. The packet meets several interfaces, and the smallest one decides.

```diagram
alt: "From a server to another, a packet meets the VLAN, the bond and the cards of the first server, then the switch, then the same on the second server. The smallest size decides."
rows:
  - box: The first server
    kind: server
    in:
      - { box: "`bond0.20`", note: never bigger than what is under it, kind: network }
      - { box: "`bond0`, and its cards", kind: file }
  - { arrow: "the switch must take it too" }
  - box: The second server
    kind: server
    in:
      - { box: "`bond0`, and its cards", kind: file }
      - { box: "`bond0.20`", kind: network }
```

Jo set 9000 on the three servers, and tested:

```
ssh control-1 ping -c 2 -M do -s 8972 10.20.0.11
```

`-M do` forbids to cut the packet, and `-s` chooses the size of the data. It works. "All good", said Jo.

Is it? Test the third server, `10.20.0.12`, from both sides.
