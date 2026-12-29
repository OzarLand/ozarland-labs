Monday, 9:00. The shop's web server, `web`, should answer at `203.0.113.50`. A colleague writes: "I cannot log in to `web`
any more. Nobody touched anything."

Check for yourself:

```
ping 203.0.113.50
ssh ubuntu@203.0.113.50
```

Do not change anything yet. A packet that comes from your computer goes through these steps, in this order:

1. the floating IP, which points to a VM;
2. the VM, which must be running;
3. its security group, which must have a rule that lets the packet in.

```diagram
alt: "When all is well, a packet goes from your computer to the floating IP, passes the security group, and reaches the VM, which runs."
caption: When all is well.
rows:
  - { box: Your computer, kind: person }
  - { arrow: "" }
  - { box: "`203.0.113.50`", note: "the floating IP: does it lead to `web`?", kind: network }
  - { arrow: "" }
  - { box: The security group, note: does a rule let it in?, kind: server }
  - { arrow: "" }
  - { box: "`web`", note: does it run?, kind: vm }
```

Look at each step, and stop at the first one that is wrong. **This lab has several possible causes, and the page picks
one.** Your neighbour may have another.
