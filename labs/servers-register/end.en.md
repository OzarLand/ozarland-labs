**You know what you have.** It looks like office work. Then a server dies at night, the maker asks for its serial number, and the right
number brings a new part in the morning.

| Question | Who answers |
| --- | --- |
| Which machine is it? Is it under warranty? | The register |
| Is a part about to fail? | The log of its BMC |
| Who suffers if it stops? | OpenStack: `openstack server list --all-projects --host` |

**You need the three of them** before each piece of work on a server.

**What is different on a real cloud.** Nobody reads the logs of 200 BMCs by hand: a monitoring tool does it, and sends an alert. The register
is often a program, such as NetBox. `ipmitool` also needs an address, an account and a password. The words in the log change from one
maker to another. Here, the machines, their maker and their numbers are invented, and we have not compared this lab with real servers.

**Next:** the memory module of `compute-2` gave three warnings. You change it.
