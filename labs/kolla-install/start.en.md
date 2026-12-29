**Ansible** is a program that logs in to many servers and does the same work on each. **Kolla-Ansible** is a set of
instructions for Ansible: they install OpenStack. Both live on the deploy host. The servers need nothing yet.

Kolla-Ansible is written in Python. It goes in a **virtual environment**: a folder with its own Python programs, apart from
those of the system. Make one:

```
python3 -m venv ~/kolla-venv
source ~/kolla-venv/bin/activate
```

The second command enters it. Look at the prompt: it starts with `(kolla-venv)`. If you reload this page, or open another
terminal on a real computer, enter it again.

```diagram
alt: "Three steps fill two folders. pip puts Kolla-Ansible in kolla-venv, install-deps adds the collections, and you copy the examples to /etc/kolla."
rows:
  - box: The deploy host
    kind: server
    in:
      - - { box: "`~/kolla-venv`", note: "Kolla-Ansible, by `pip`", kind: service }
        - { box: "`/etc/kolla`", note: "your choices, copied from the examples", kind: file }
      - { box: "The collections of Ansible", note: "by `install-deps`", kind: service }
```

Then three steps are yours:

1. **Install Kolla-Ansible with `pip`**, the program that installs Python software. Its address is
   `git+https://opendev.org/openstack/kolla-ansible`, followed by `@stable/` and a release. Each release of Kolla-Ansible
   deploys **one** release of OpenStack. Which one does Jo want? Read `request.txt`.
2. **Bring what it needs.** Ansible keeps some of its instructions in *collections*, which come apart. The command is
   `kolla-ansible install-deps`.
3. **Copy the example files.** Your choices for the cloud will be in `/etc/kolla`, a folder that does not exist yet. The
   examples are in `~/kolla-venv/share/kolla-ansible/etc_examples/kolla`.
