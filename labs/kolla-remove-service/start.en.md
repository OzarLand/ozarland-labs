**Heat** builds groups of VMs from a file. Kolla-Ansible installs it by default, so it has been running since the first day. Nobody on the
island uses it. Jo says:

> A service that nobody uses is a service that nobody watches. Please take it away.

One word in `globals.yml`, `enable_heat: "no"`, and a `reconfigure`? The run would end without an error. And something would stay.

A service leaves traces in several places:

- its **containers**
- its **ports**, which HAProxy opens for it
- its **name** in Keystone, where the clients look for services
- the **settings** on the deploy host, which can bring it back

Go through them. The order matters: think of [One compute less](../kolla-remove-compute/).
