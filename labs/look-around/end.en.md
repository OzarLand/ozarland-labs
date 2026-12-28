**You can read a cloud you have never seen.** The method works on any OpenStack: list, show, then follow the names from
one thing to the next. A server names its flavor, its image, its networks and its security groups.

Two habits help from now on:

- **Ask for the columns you need.** `openstack server list -c Name -c Status` is easier to read than the whole table.
- **Let a program read for you.** `-f json` and `-f value` give the same facts without the drawing.

```
openstack server list -c Name -c Status
openstack server list -f json
```

**What is different on a real cloud.** The lists are longer, and you only see your own project. An administrator sees more.
