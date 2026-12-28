**The island has its cloud, and you built it.** You started with three empty servers. Now a VM answers from outside, on a cloud
whose every step you know.

| What you used | What it is for |
| --- | --- |
| `kolla-ansible post-deploy` | Writes the files of the administrator, from `passwords.yml`. You can run it again at any time |
| `/etc/kolla/admin-openrc.sh` | The account of the administrator, for `source`. **It holds the password: keep it for yourself** |
| `/etc/kolla/clouds.yaml` | The same account, for the programs that read this format |
| `init-runonce` | A first image, sizes of VM, a private network, the outside network, a router, a key, and rules |

**`init-runonce` is for a demonstration.** For a cloud that people use, you make your own images, sizes and networks, and a
project for each team. Its rules let everyone in on ports 22, 8000 and 8080 of the VMs of the administrator.

**The outside network is only a description.** OpenStack believes what you tell it. If the addresses are not those of the cable,
every command succeeds, and no packet comes back.

**Do it for real.** Here the servers were simulated: no image was downloaded, and we have not compared the run with a real one.
The [Quick lab](https://academy.ozarland.com/lab/) builds the same kind of cloud on virtual machines, with the same tool.
You know the commands now: go and see how they behave on a machine that can really break.
