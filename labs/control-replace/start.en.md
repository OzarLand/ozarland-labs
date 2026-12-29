Seven in the morning. The shop does not answer:

```
ping -c 1 203.0.113.150
openstack server list
openstack network agent list
```

The cloud answers, and says that the VM runs. **Only one server is missing: `control-1`.** The two others hold the database, the queues and
the shared address. But `control-1` carried the router of the shop, and a router does not move alone.

```diagram
alt: "First the shop: move the router to a server that is alive. Then the machine: forget the old one, replace it, deploy, give it the queues, write it down."
rows:
  - box: Now, for the customer
    kind: group
    in: [{ box: Move the router, note: "to a server that is alive", kind: network }]
  - { arrow: "then, without hurry" }
  - box: Today, for the cloud
    kind: group
    in:
      - - { box: Forget, note: "the dead node", kind: service }
        - { arrow: "" }
        - { box: Replace, note: "the machine", kind: server }
        - { arrow: "" }
        - { box: Deploy, note: "`--limit control`", kind: service }
      - { arrow: "" }
      - - { box: Share, note: "the queues", kind: service }
        - { arrow: "" }
        - { box: Write, note: "the register", kind: file }
```

**Until this evening, you have two servers and no margin.** Do not restart anything on the two others.

RabbitMQ keeps the name of the dead server, and waits for it. Before the new machine comes, tell it that the old one is gone for ever:

```
ssh control-2 docker exec rabbitmq rabbitmqctl forget_cluster_node rabbit@control-1
```

The new machine takes the same name and the same address, so the inventory does not change:

```
remote-hands shelf
```
