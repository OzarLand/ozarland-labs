On Friday you prepared the three servers, and all went well. Today you want to deploy. Before that, Kolla-Ansible has a
command that **looks at everything and changes nothing**: the names, the addresses, the ports, the clocks, the passwords.

```
kolla-ansible prechecks -i multinode
```

It says no, and the first reason is always the same: the public images of Kolla are made for tests, and it wants to be sure
that you know it. For a cloud that matters, you build your own images. Here, tell it that you agree:

```
kolla-ansible prechecks -i multinode --use-test-images
```

**It still says no.** Something changed since Friday. Find what, repair it, and run the checks again until they pass.

The output is long. Keep it in a file, then read only what failed:

```
kolla-ansible prechecks -i multinode --use-test-images > checks.txt
grep -A12 ERROR checks.txt
```

- The name of the `TASK` says what was checked. The line `fatal` or `failed` says on which server.
- `Could not match supplied host pattern` is normal: it only names services that you did not choose.
- If the answer fills the screen, scroll up to the name of the `TASK`.
- The recap at the end tells which server stopped early.

The checks take about half a minute here. **This lab has several possible causes, and the page picks one.**
