The library wants a wiki. A colleague sends you the command, "it should work":

```
openstack server create --image ubuntu --flavor m1.tiny --key-name teem wiki
```

It does not. There are **four mistakes** in this line, and the cloud tells you about one at a time.

Several programs read your command, one after the other. The first ones answer at once, and the last ones answer later:

```diagram
alt: "The client looks for the names. Nova then checks the order and answers at once. A few seconds later a host builds the VM, and a refusal there shows as the status ERROR."
rows:
  - { box: "The client, `openstack`", note: "does the image exist? the network?", kind: person }
  - { arrow: "" }
  - { box: Nova, note: "is the flavor big enough? is the key known?", kind: service }
  - { arrow: "the command ends here" }
  - { box: A host builds the VM, note: "a refusal here shows as `ERROR` in the list", kind: server }
```

**Read the end of a message first.** The beginning says who answers, and the end says why. In this one, only the last five words matter to you:

> BadRequestException: 400: Client Error for url: http://cloud.lab/compute/v2.1/servers, Invalid key_name provided.

Correct, try again, and go on until `wiki` runs. A command that brings back a line of the history: the arrow ↑.
