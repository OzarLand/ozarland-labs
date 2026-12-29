A bookshop opens next to the shop, and it wants its own website. You have all the pieces: you have used each of them in this path. **Today you put them
together, and nobody gives you the commands.**

This is what the bookshop asks for:

```diagram
alt: "Anyone enters books-web on port 80, and only you on port 22. books-web speaks to books-db on port 3306. books-db has the volume books-data. All of it is on books-net, behind books-router."
rows:
  - { box: "`books-router`", note: "joins `public` and `books-net`", kind: server }
  - { arrow: "ports 80 and 22" }
  - box: "`books-net`"
    note: a network of its own
    kind: network
    in:
      - { box: "`books-web`", note: "with a floating IP", kind: vm }
      - { arrow: "port 3306" }
      - box: "`books-db`"
        note: "no way in from outside"
        kind: vm
        in: [{ box: "`books-data`", note: "a volume of 10 GB", kind: file }]
```

A way to work that does not fail:

1. Write the order on paper. What must exist before what?
2. Do one thing, then look at it: `list`, `show`, or the picture under the terminal.
3. When something does not answer, follow the packet from your computer, step by step.

Your computer is `198.51.100.10`. The key pair `team` is ready. `shop` is on the network `private`, and it sells: leave it alone.

You may go back to the other labs at any time. That is not cheating, it is how everybody works.
