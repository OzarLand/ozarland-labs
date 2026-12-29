Two control servers give warnings, both about their memory:

```
for n in 1 2 3; do echo control-$n; ipmitool -H control-$n-bmc sel list; done
```

On a compute server, you move the VMs, and you turn it off. **A control server has no VM.** So what do you empty? One thing: the road of the
shop. The router `demo-router` is on one of the three, and it does not move alone.

```diagram
alt: "Five steps for each control server: move the router, turn off, change the part, turn on, wait until the three work together. Then the next server."
rows:
  - - { box: Move, note: "the router", kind: network }
    - { arrow: "" }
    - { box: Turn off, note: "`poweroff`", kind: server }
    - { arrow: "" }
    - { box: Change, note: "the part", kind: person }
  - { arrow: "" }
  - - { box: Turn on, note: "`power on`", kind: server }
    - { arrow: "" }
    - { box: Wait, note: "until they are three again", kind: service }
  - { arrow: "and only then, the next server" }
```

**The step that people forget is the last one.** A server that is on is not yet a server that works with the others. How many are they, and
is this one up to date?

```
ssh control-1 'docker exec mariadb mariadb -uroot -plab_database_password -e "SHOW STATUS LIKE \"wsrep_%\""'
```

You want `wsrep_cluster_size` at `3` and `wsrep_local_state_comment` at `Synced`. The queues have a question made for you: "if this server
stops, does something stop with it?"

```
ssh control-2 docker exec rabbitmq rabbitmq-queues check_if_node_is_quorum_critical
```

When you move the router, the shop is cut for the time between your two commands. Prepare the second one before you type the first.
And keep the order: while the router is on one agent, a second one refuses it, and the client says nothing about it. So look after each move.
