Last night, electricians worked in the room of the control servers. Jo turned the three of them off, with care, and left a note:

```
cat evening.txt
```

This morning, the three servers are on. The compute servers never stopped, and the shop sells. But:

```
openstack server list
```

**The VMs do not need the control servers to run. You do, to ask for anything.**

```diagram
alt: "Two rooms. In the first one, three control servers are on, and the cloud does not answer you. In the second one, the compute servers run the VMs, and the customers reach the shop."
rows:
  - box: The room of the control servers
    kind: group
    in:
      - [{ box: control-1, note: "on", kind: server }, { box: control-2, note: "on", kind: server }, { box: control-3, note: "on", kind: server }]
      - { box: The cloud, note: "does not answer", kind: fault }
  - box: The other room
    kind: group
    in:
      - [{ box: compute-1, note: "never stopped", kind: server }, { box: compute-2, note: "never stopped", kind: server }]
      - { box: The VMs, note: "they run, and the shop sells", kind: vm }
```

The machines are on, so look at what runs on them. Find what does not start, and read what it says:

```
ssh control-1 docker ps -a --filter status=exited
```
