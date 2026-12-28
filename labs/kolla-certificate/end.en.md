**The cloud is good for one year.** Write the next date in the calendar of the team, one month before the end.

| What you did | Why |
| --- | --- |
| You asked the cloud for its date, before and after | A new file proves nothing. Only the certificate that is served counts |
| You wrote the two files | The internal one is in use here. The day the cloud gets an external address, the other one is right too |
| You used the tag `loadbalancer` | It is one of the few that reach the task that restarts HAProxy |

**Do not change the file on `control-1`.** It would work until the next run. Kolla-Ansible would then bring back the old one from this
computer, on a day when nobody thinks of certificates.

**The authority is the same.** So the clients and the containers trust the new certificate at once. With another authority, you would
give them its certificate first, in `/etc/kolla/certificates/ca/`, and reconfigure all the services.

**`kolla-ansible certificates`** makes certificates for tests, and its own help says so. From its code, a second run does not renew one that
has ended. Do not count on it.

**Other certificates may wait on your cloud.** With the default settings, the database has its own pair behind HTTPS: `proxysql-cert.pem` and
its key. Here, `globals.yml` turns this off. Look at every date, not only at this one.

**What is different on a real cloud.** The run was the real one. The certificates are stand-ins, and `openssl` is imitated for these two
commands. We have not compared the result with a real cloud. A real file often has a third block, the certificate of an intermediate
authority: put it between the certificate and the key.
