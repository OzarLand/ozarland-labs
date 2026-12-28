The island makes its own images now, and keeps them in its own registry. Each delivery has **a tag with a date**. The last one went to all the
servers, and since then nobody can start a VM:

```
openstack image list
```

Glance answers with an error 500. Keystone, Nova and Neutron are fine: only the new build of Glance is bad. Its authors look for the reason.
They need days, and the island needs its images today.

**Go back, for Glance only.** The former build ran well for two weeks. The notes of Safa are in `deliveries.txt`.
