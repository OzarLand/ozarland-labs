The shop has a website, `web`, and a database, `db`. A third VM, `test`, is on the same network. To go fast, someone made one security group,
`everything`, and gave it to all of them:

```
openstack server list
openstack security group rule list everything
```

The name says it: anyone, from anywhere, on any port. The website must be open, but the database holds the names of the customers.

**A security group is a role.** What may enter a website is not what may enter a database. This is the plan:

```diagram
alt: "Anyone reaches web on port 80, and only your computer on port 22. Only web reaches db, on port 3306. test does not reach db."
rows:
  - - { box: Anyone, kind: person }
    - { box: Your computer, kind: person }
  - - { arrow: "port 80" }
    - { arrow: "port 22" }
  - { box: "`web`", note: "group `web`", kind: vm }
  - { arrow: "port 3306" }
  - { box: "`db`", note: "group `db`: only the VMs of the group `web`", kind: network }
```

Three things to know:

- **Rules only open.** There is no rule that says no. What no rule lets in stays out.
- **Groups add up.** A VM with two groups lets in what one of them lets in.
- A rule can name an address, with `--remote-ip`, or **another group**, with `--remote-group`.

The shop sells while you work. So add the new door first, and close the old one after.
