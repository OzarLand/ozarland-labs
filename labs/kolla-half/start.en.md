Ilyan launched the first deployment of the cloud yesterday evening, and went home. **It did not end well.** Nobody has touched anything
since.

What you have:

- the output of the run, in `yesterday.txt`
- the servers, as the run left them
- the deploy host, with its files in `/etc/kolla`

One method works for almost every run that stops:

1. **Where did it stop?** The recap, at the end, says on which server.
2. **Why?** One line in the output says it.
3. **Repair one thing**, the cause. Not ten things.
4. **Run the same command again.**

This lab has two possible faults, and you get one of them. No list of commands this time: the hints have them if you need them.
