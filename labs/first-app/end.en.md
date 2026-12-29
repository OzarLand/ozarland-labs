**The bookshop is open.** You went from nothing to a website with its database, and you decided each step.

This is most of what the users of a cloud do. What comes next is to do it **without typing**: the same commands in a file are already a program. Try it
here, with a loop:

```
for i in 1 2; do openstack server create --image ubuntu-24.04 --flavor m1.small --network books-net --security-group books-web books-web-$i -f value -c name; done
```

Tools such as Terraform or Ansible go further: you describe what you want, and they create what is missing.

**Now you know how to use a cloud. Who keeps it alive?** The other path begins with three empty servers:
[Deploy and run OpenStack](../../paths/kolla-ansible/).

**What is different on a real cloud.** You would still install the website and the database inside the VMs. The rules and the messages of this lab were
read in the code of OpenStack, and we have not compared it with a real cloud.
