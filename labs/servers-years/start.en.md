A cloud lives longer than its servers. In this lab, **time passes when you say so**:

```
calendar
```

`calendar next` goes to the day of the next event, some months or some years later. Something happens on that day, and you do the work. Then
you turn the next page. There are four events.

```diagram
alt: "A line of time. An alert on compute-2, an alert on compute-1, the delivery of compute-3, then the end of the warranty of compute-1."
rows:
  - - { box: First, note: "an alert, compute-2", kind: fault }
    - { arrow: "" }
    - { box: Second, note: "an alert, compute-1", kind: fault }
    - { arrow: "" }
    - { box: Third, note: "a delivery, compute-3", kind: server }
    - { arrow: "" }
    - { box: Fourth, note: "a departure, compute-1", kind: file }
```

**Nothing waits for you.** If you turn the page before the work is done, the calendar goes on, and the part that gave a warning fails, with the VMs
that are there. Before each `calendar next`, look around: is the work over, are all the servers `enabled`?

```
openstack compute service list --long
```

You know every command: each event has its lab, and the hints name it. The shop is open all these years. It must not stop, and `db` must not
either.

This lab is long, about an hour. Your progress stays in this browser: you can close the page and come back.
