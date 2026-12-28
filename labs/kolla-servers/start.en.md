Jo has bought three servers for the island and wants a cloud on them. You are the one who builds it. Read what Jo wrote:

```
cat request.txt
```

You sit at a fourth computer, the **deploy host**. Every command of this path starts here, and `ssh` opens a session on a
server:

```
ssh control-1
ip a
exit
```

Nothing is installed on the servers except Ubuntu, a Linux system. Today you change nothing. You look, and you answer five
questions. Good operators start this way: a wrong idea about a server is cheap today, and expensive in lab 7.

| To see | Type, on the server |
| --- | --- |
| its memory | `free -h` |
| its disks | `lsblk` |
| its network cards | `ip a` |
