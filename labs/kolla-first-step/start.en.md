Ilyan has left a setting for you on the deploy host, and a note:

> Each compute host must keep **4 GB** of memory for itself. The file is ready: `/etc/kolla/config/nova/nova-compute.conf`. It only needs a run.
> I did not try it.

The file is for **all** the compute hosts. Here there are two. In a big cloud there are two hundred, and a mistake would reach all of them in
one run.

So do it in two steps. `--limit` keeps a run on the servers that you name:

```diagram
alt: "First a run with --limit compute-1. Then you look at compute-1. Only when it is right, a run for all the servers."
rows:
  - { box: "A run with `--limit compute-1`", note: one server, kind: server }
  - { arrow: "then" }
  - { box: You look, note: "at the service, and not only at the run", kind: person }
  - { arrow: "only when it is right" }
  - { box: A run without `--limit`, note: all the servers, kind: group }
```

Read the file, then start with `compute-1`. `shop` runs there, and it must answer all the time.
