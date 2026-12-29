Jo looked for the cause of a slow night in the logs of two servers. On `compute-2`, the answer came before the question. "Are your clocks
right?"

Everything says yes:

```
for h in control-1 compute-1 compute-2; do ssh $h timedatectl | grep synchronized; done
```

A server alone always drifts, a little each day. So it asks the time to another machine, the **time server**, and corrects itself. On Ubuntu,
the service `systemd-timesyncd` does it.

```diagram
alt: "The island has one time server, 192.0.2.1. The three servers should ask it the time."
rows:
  - { box: The time server of the island, note: "`192.0.2.1`", kind: network }
  - { arrow: what time is it?, way: back }
  - - { box: "`control-1`", kind: server }
    - { box: "`compute-1`", kind: server }
    - { box: "`compute-2`", kind: server }
```

For a cloud, the exact time matters less than the **same** time everywhere. Look for the server that does not have it.
