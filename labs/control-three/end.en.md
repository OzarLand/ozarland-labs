**A server died, and nobody saw it.** Here is what happened, and who decided:

| What | Who decides | What you saw |
| --- | --- | --- |
| The shared address | `keepalived`, on each server | It went to `control-2` in a few seconds |
| The database | Galera: the servers that are left count themselves | Two out of three: it goes on |
| The queues | RabbitMQ: each queue counts its copies | Two out of three: it goes on |
| The router of the shop | You | Nothing: it was on `control-1` |

**The address did not come back.** `control-3` is there again, and `control-2` keeps the address. Kolla-Ansible wants it so (`nopreempt`):
one short cut is enough.

**Three servers do not mean "two may fall".** They mean one. With one server left, the cloud prefers silence to a mistake: it cannot tell
two dead servers from a cut cable. That is also why nobody has two control servers: with two, any of them stops the cloud.

**After a failure, you have no margin.** With one server off, ask before you touch another one:

```
ssh control-1 docker exec rabbitmq rabbitmq-queues check_if_node_is_quorum_critical
```

**What is different on a real cloud.** For some seconds, some requests fail, and the services write many errors while they look for another
server. With `enable_neutron_agent_ha: true`, the routers are on several servers, and move alone: choose it before the first deployment,
because a router that exists does not change by itself. We have read these rules in the code of Kolla-Ansible, Galera and RabbitMQ. We have
not compared this lab with a real cloud: how long each step takes here is invented.
