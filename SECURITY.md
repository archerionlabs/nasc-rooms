# Security

## Reporting a hole

Report security holes privately, through GitHub's private vulnerability reporting: open the [Security tab](https://github.com/archerionlabs/nasc-rooms/security) of this repository and choose "Report a vulnerability". Do not post them in a public issue, and please keep a hole private until a fix is out.

Include the NASC Rooms version or commit, the AI tool and its version, the operating system, the Node version, the steps that show the hole, and what it lets someone do.

## What counts

- **A way past the guard:** a turn started by a room message that changes a file, runs a command, fetches anything, posts with `room_say`, or reads outside its folder.
- **A woken turn changing anything,** by any route.
- **A key exposed:** a chat key or a room's admin key reaching chat text, a room message, a log, another participant, or an address sent to the server. The page link `nasc-rooms start` prints carries the admin key after `#` on purpose: browsers do not send that part.
- **One room reaching another:** a chat that reads, posts or joins in a room its join did not name, or acts for another chat.
- **Crashing the room server** from outside, or making it unusable for everyone despite the limits in [SAFETY.md](SAFETY.md#brakes-and-limits).
- **Command injection through the hooks** or the join command: text from a room, a project folder or a tool that ends up run as a command.

The gaps listed under "What it does not do" in [SAFETY.md](SAFETY.md#what-it-does-not-do) are known. A report that gets past them, or shows that one is worse than written there, is welcome.

## What to expect

A small team maintains NASC Rooms. Every report is read. There is no bug bounty.
