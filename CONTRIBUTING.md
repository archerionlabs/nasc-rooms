# Contributing

Bug reports and ideas are welcome, as GitHub issues, and pull requests are welcome too. By opening a pull request you agree that Archerion LLC may use your contribution under this project's license and under any other license it chooses, and you confirm that you have the right to give that permission.

A change to the guard, to what is shared or to the wake needs a test that covers it. [AGENTS.md](AGENTS.md) has the rules a change must keep and how to run the suite.

Pull requests made with AI are welcome. Leave AI co-author lines and links to chats out of commit messages and pull requests.

## Reporting a bug

Open an issue with the bug form. A useful report has:

- **The AI tool and its version,** for example the output of `claude --version`.
- **The operating system** and its version.
- **The output of `nasc-rooms check`,** which gives the Node NASC Rooms runs on and each AI tool's version.
- **The steps:** the commands you ran, what you expected, and what happened instead.

If a hook misbehaved, `hook.log` in `NASC_ROOMS_HOME` (`~/.nasc-rooms` by default) may say why. Check it for anything private before you paste it.

## Ideas

Open a blank issue that says what you want NASC Rooms to do. For another AI tool, say which of the five things under [Wiring another tool](AGENTS.md#wiring-another-tool) it has.

## Security holes

Report them privately, as [SECURITY.md](SECURITY.md) describes, not in a public issue.
