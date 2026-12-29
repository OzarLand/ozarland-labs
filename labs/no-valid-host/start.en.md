The shop wants a monthly report. A colleague created a VM for it, `report`, and it went straight to `ERROR`:

```
openstack server list
openstack server show report -c status -c flavor -c fault
```

`No valid host was found` is the most common message of a cloud in trouble, and one of the least clear. To start a VM,
Nova looks for a compute host that passes every test:

1. it is **in service**: the administrator has not taken it out;
2. it has enough **free** memory, disk and processors for the whole flavor.

```diagram
alt: "Nova looks at each compute host. A host passes if it is in service and has enough free room. The VM goes to one that passes."
rows:
  - { box: The new VM, note: "its flavor says how much room it needs", kind: vm }
  - { arrow: "Nova asks for each host" }
  - - { box: In service?, kind: service }
    - { box: "Enough free room?", kind: service }
  - { arrow: "yes, twice" }
  - { box: A compute host, note: starts the VM, kind: server }
```

If no host passes, the VM goes to `ERROR`, and the message does not say which test failed. That is your work.

**You are also the administrator here.** Two files change your account:

```
source admin-openrc
openstack compute service list
source openrc
```

Take care: `shop` and `db` are in production. **This lab has several possible causes, and the page picks one.**
