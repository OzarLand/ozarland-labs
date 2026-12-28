**The correction is in service, and only Glance moved.**

| After | The image on `control-1` | The container `glance_api` |
| --- | --- | --- |
| `deploy` alone | The old one | The old one |
| `pull -t glance` | **The new one.** The old one has lost its tag | The old one |
| `deploy -t glance` | The new one | **The new one** |

**`pull` changes nothing that runs, and it loads the next run.** Pull only what you are ready to restart. When you pull everything,
choose the hour of the `deploy` too, and tell the others who use this deploy host.

**Keep a way back.** The old image is still on the server, without a tag. But the next cleaning of Docker takes it away, and with a
tag that moves, the registry does not have it any more. This is why many teams have a registry of their own, with a tag for each
delivery: `openstack_tag` in `globals.yml` says which one the cloud runs, and going back is one line.

**A new build is not a new release.** The version of OpenStack stays the same here. Going from one release to the next one is an
upgrade: another command, and another preparation.

**What is different on a real cloud.** Here no image was downloaded, and the IDs are invented. On a real cloud, a `pull` of all the
images moves several gigabytes for each server. The images of `quay.io/openstack.kolla` are made for tests: for a cloud that
people count on, build your own.
