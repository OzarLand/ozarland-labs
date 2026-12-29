Your cloud speaks HTTPS now. A **certificate** proves to the clients that they talk to the right cloud. It has an end date. After this
date, each client refuses to talk: no command, no dashboard, and the services of OpenStack stop talking to each other.

The date is in five days. Linh, who keeps the authority of the island, has sent the new certificate: it is in `new-certificate`.

**First, look at what is served.** Ask the cloud itself, and not a file:

```
openssl s_client -connect 192.0.2.5:5000 </dev/null 2>/dev/null | openssl x509 -noout -enddate
```

The first command opens a connection to Keystone, and receives the certificate. The second one reads its end date. `date` gives you today.

**Who sends it?** HAProxy, on `control-1`. It is in front of all the services. Kolla-Ansible brings it two files, from this computer:

| File, in `/etc/kolla/certificates/` | For |
| --- | --- |
| `haproxy.pem` | The external address |
| `haproxy-internal.pem` | The internal address |

```diagram
alt: "A client speaks HTTPS to HAProxy, which shows the certificate. Behind it, HAProxy speaks to Keystone, Nova and the others without it."
rows:
  - { box: A client, note: "`openstack`, a browser, another service", kind: person }
  - { arrow: "HTTPS" }
  - { box: HAProxy, note: "shows the **certificate**", kind: network }
  - { arrow: "" }
  - - { box: Keystone, kind: service }
    - { box: Nova, kind: service }
    - { box: "The others", kind: service }
```

Each file holds two blocks: the certificate, then its key. You change the files here. Then the tag `loadbalancer` is for HAProxy and
the two services that work with it:

```
kolla-ansible reconfigure -i multinode -t loadbalancer > run.txt
tail -6 run.txt
```

HAProxy starts again: no service answers for some seconds. The VMs do not notice. Look at the date again at the end.
