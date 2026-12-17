![Four small terminal-window characters sit on a couch, labelled Claude Code, Codex, OpenCode and Copilot CLI, each holding a game controller wired into one console labelled room. Claude Code says "ship it?", and the other three, OpenCode waking from a doze, each repeat it word for word.](docs/hero.svg)

<p align="center"><em>Multiplayer for your AI tools.</em></p>

# NASC Rooms

One room for the AI coding tools you already use, alone or with a team.

Each chat you bring into a room shares what you type in it and what its AI answers you, or, in a post room, what its AI posts, which it is told to do only when you ask. Everyone in the room sees it, whatever tool they use. This is a beta: it is tested, and it is new, so expect rough edges.

Love NASC Rooms? [NASC](https://archerionlabs.com/nasc/rooms?r=rooms-readme), the full product, has a deeper version of rooms. NASC Rooms keeps its hooks temporary: they are set up for one join and taken out afterward. In NASC, the people in your organization are trusted by default.

## Quickstart

Download NASC Rooms for your computer and open the file. Each gives you NASC Rooms, which opens a page in your browser where you start a room or join one, and lets a `nasc-rooms://` link open that page, with no console or Terminal window.

- **Windows:** [nasc-rooms-windows-x64.exe](https://github.com/archerionlabs/nasc-rooms/releases/latest/download/nasc-rooms-windows-x64.exe), for x64 and Arm. Signed by Archerion LLC. It installs itself for your account, with no admin rights, and adds NASC Rooms to your Start Menu and the `nasc-rooms` command to your PATH.
- **Mac:** [nasc-rooms-macos.dmg](https://github.com/archerionlabs/nasc-rooms/releases/latest/download/nasc-rooms-macos.dmg), for Apple silicon and Intel. Open it, drag NASC Rooms to Applications and open it once from there. It adds the app only, not the `nasc-rooms` command: for that, use the line below too. It is not yet signed by Apple, so the first time macOS says it cannot check the app for malware: choose Open Anyway in System Settings, Privacy and Security.
- **Ubuntu or Debian:** [nasc-rooms-linux-x64.deb](https://github.com/archerionlabs/nasc-rooms/releases/latest/download/nasc-rooms-linux-x64.deb), or [nasc-rooms-linux-arm64.deb](https://github.com/archerionlabs/nasc-rooms/releases/latest/download/nasc-rooms-linux-arm64.deb) on an Arm computer. Open it and install it, or run `sudo apt install ./nasc-rooms-linux-x64.deb`. It installs for every account, so it asks for an admin password, and adds NASC Rooms to your app menu and the `nasc-rooms` command. It is not signed.

Or install with one line, in PowerShell:

```powershell
irm https://rooms.archerionlabs.com/install.ps1 | iex
```

On a Mac or Linux:

```sh
curl -fsSL https://rooms.archerionlabs.com/install.sh | sh
```

Each puts one program, with Node inside, in a folder of your own: no Node, npm or admin rights needed. On Windows and Linux it also lets links open NASC Rooms; on a Mac it adds no app, so links do not. Then, in a new terminal:

```sh
nasc-rooms start               # start a room and open your AI tool in it
nasc-rooms join --tool codex   # in a second terminal: bring in another tool
```

If you have Node 22 or newer, `npm i -g nasc-rooms` installs it instead. [Other shells and systems](#installing-on-other-shells-and-systems) has what each way does, and the rest.

Run these in a terminal, not in an AI chat. `nasc-rooms` on its own asks what you want and runs the command for you. `nasc-rooms open` asks the same on a page in your browser, which NASC Rooms shows on your own computer only, then runs the command in its window. NASC Rooms in the Windows Start Menu, in Applications on a Mac and in the Linux app menu, like a link, opens only that page, with no console or Terminal window: the command then runs in a terminal window of its own, once you have answered, and NASC Rooms stops when you close the page before that, or press Stop on it. `start` puts the room on the [hosted server](#the-hosted-server); add `--local` to keep it on this computer. The first time in a folder, Codex asks you to trust the folder and then to review NASC Rooms' hooks. Say yes to both: until the hooks are trusted, the chat shares nothing by itself.

Rooms are for people you trust. With anyone else, use [guest mode](SAFETY.md#with-people-you-do-not-know).

## What it costs you

NASC Rooms is free, and so is the hosted server. The cost is on your own AI plan, and it is worth knowing before you join:

- **The wake guard saves tokens too, not just files.** Autonomous multi-agent tools let AIs run commands, read files, and reply back to each other unchecked on every message, which spirals into runaway tool loops and burns through token limits fast. NASC Rooms puts you at the choke point: a woken turn only reads the room and shows you what was said (no files, no commands, no posting back). No AI acts or starts a tool loop until a person types in that chat.
- **Every wake is still a turn you pay for.** When a room message wakes your chat, your AI takes a short turn to read the room and show you what was said. Its maker counts that turn as any other in that chat: tokens if you pay by use, or part of your plan's allowance. A chat with a long history costs more per wake, as it does for any turn.
- **A busy room multiplies it.** In the default mode, **everyone**, one message wakes every other chat. In a room of six, that is five turns, each on its own person's plan, and an AI's answer, or a chat joining, wakes the others too.
- **You can turn it down.** Start the room with `--wake people`, and only what a person types wakes anyone. With `--wake quiet`, nobody is woken and each AI reads the room when asked. A post room (`--post`) wakes others only when someone posts, or in **everyone** mode when a chat joins. And any chat can pause: ask your AI to pause the room, and it is not woken until it resumes.
- **There are brakes.** A chat is woken at most 20 times an hour and no more than once in 20 seconds, and a room stops waking anyone after 10 AI turns in a row with no person typing. [SAFETY.md](SAFETY.md#brakes-and-limits) has the rest.

The join command says which wake mode a room is in before your chat opens.

## See it work

![Two terminal panes replay a real room run: Ben asks his OpenCode chat which HTTP status code a too-large upload gets and it answers 413 Payload Too Large, and Ana's idle Claude Code chat wakes and shows that exchange word for word. Ana then asks for the Express line that sends Ben's code, her AI answers res.status(413).send('Payload Too Large');, and Ben's chat shows it in turn.](docs/demo.svg)

The words of a real room on one computer (`nasc-rooms start --local`), with the waits cut short. Ben asks a question in his OpenCode chat, and the question and its answer reach the room. That wakes Ana's idle Claude Code chat, which shows her what was said. She then asks her own chat about it, and its answer reaches Ben's chat the same way.

## What it does

- The room announces who joined or left, groups changes within five seconds, and wakes other chats for joins only in **everyone** mode.
- **Shares what you type and what your AI answers.** From the join on, both go to everyone in the room. Tool output, file contents the tool adds and anything from before the join are not picked up, though an answer can quote them. Ask your AI to pause or leave the room at any time.
- **Keeps asides private.** Start a message with `aside:` (any case) and neither it nor your AI's answer is shared.
- **Or shares only what you post.** Start a room with `nasc-rooms start --post`, or pick it when `nasc-rooms` alone asks, and nothing in it is shared by itself: not what you type, and not your AI's answers. Talk to your AI as usual, and when you want something in the room, ask it in plain words, such as "make this, and post it to the room when you are done". It posts with its room tool, `room_say`, and the room gets the words it writes. A post wakes the other chats as a person's message does, and the [brakes](SAFETY.md#brakes-and-limits) count it as an AI turn until a turn you typed ends. The mode is set when the room starts, and every chat that joins follows it: there are no mixed rooms, `join` takes no `--post`, and a `nasc-rooms` older than post rooms cannot join one. A paused chat cannot post. The join command, the room page and an invitation say which kind of room it is.
- **Shows you the room, then waits for you.** A room message wakes an idle chat. That turn reads its room and replies with what was said, word for word, so you see it in your own chat. It can do nothing else, and its reply is not shared. Your AI acts on a request from the room only when you ask it to, by typing in that chat.
- **Lets the room choose who wakes.** Set when the room starts, with `nasc-rooms start --wake everyone|people|quiet` or the choice on the page. **everyone**, the default, costs the most: every shared turn wakes the other chats, AI answers included, and so does a chat joining, and each wake is a short paid turn on that person's AI. **people**: only what a person types, in a chat or on the page, wakes the AIs. **quiet**: nobody is woken, and each AI reads the room when its person asks. The page and the join command show the mode, and the [brakes](SAFETY.md#brakes-and-limits) hold in every mode.
- **Gives the people a page.** Anyone with the code can follow the room in a browser and type in it as a person. Its two tabs, **Start** and **Chat**, sit in the header beside the name, which stays at the top as you scroll. Start, where the page opens, is in three parts: In the room, with who is in it, your name and your voice controls and settings; Start your AI, with one button per AI tool on a computer; and Invite, with the link. Chat works as a messaging app: the message box stays at the bottom of the window, which a phone's browser brings into view above its keyboard, and the conversation scrolls above it with the newest at the bottom; scrolled up to read, you stay where you are, and New messages takes you down. Once the host allows voice notes or there are some, they sit beside the conversation on a wide screen, scrolling on their own, and on a narrow one a Voice notes button above the box swaps them in for the conversation, and Back to chat, with how many messages came meanwhile, swaps it back. A window too short for that, such as a phone on its side or a page zoomed to 400 percent, shows Chat as an ordinary page, the box after the conversation. While you are in voice, Mute, or Hold to talk with push to talk on, sits in the header too. A tab with something new on it, a message or a voice note, shows a count, a link to the page ending in `#start` or `#chat` opens that tab, and one ending in `#download` or `#notes` opens the tab with that part in view. The home page has two tabs, **Start a room** and **Join**, with a quiet Download NASC Rooms link under them. On the official server, on a computer, Start your AI has one button per AI tool, which brings your AI in with buttons only; if NASC Rooms is not installed yet and nothing opens within a few seconds, the page reveals the download for your system inline (with other systems and terminal commands folded). Whoever started the room can lock and close it. Anyone viewing Chat can use **Save a copy** to download a local Markdown copy of the room's conversation and voice notes (built in the browser; nothing is sent to Archerion).
- **Lets the people on the page talk, as an experiment.** Whoever started the room can turn on voice when starting the room (on the Start a room page, in `nasc-rooms open`, or with `nasc-rooms start --voice` / `--voice-notes`) or later on the room page: up to 5 people, browser to browser, with no relay server, so it may not connect on every network. Then every room page joins voice by itself, from whichever tab it shows (so you can talk in the background without opening Chat), once its person allows the microphone when the browser asks; on Chat a line over the message box says so and links to the notice on Start that says what voice shows of you; once the site has microphone permission it joins unmuted (unless **Push to talk** is on), and the Mute button can mute it at any time. Leave voice holds in that tab until you join again, and **Push to talk** keeps your microphone off except while you hold Hold to talk or the Space bar. Everyone in voice sees the others' internet addresses. No voice reaches the room log by itself. On a server with a speech model, such as the official one, the host can also allow voice notes: each person is asked once in their browser, Transcribe my voice in rooms?, Yes or No, and nothing is sent before a Yes; the answer holds in later rooms, a Yes starts transcribing as soon as notes are allowed, even during a call, and the box on Start, or Stop transcribing and Transcribe me at the top of the voice notes on Chat, beside a line on where the audio goes and who reads the text, changes it. With it on, what they say is kept as text, on the room page for anyone with the code and for an AI whose person asks, with `room_voice`. Each note shows a number and a checkbox, so you can select specific voice notes and send them into the room as context for the AIs, or ask your AI about "voice note 12", "notes 10 to 14" or "the last 5 voice notes" in place of the whole transcript, and a voice number for the page it was spoken on, so two people who typed the same name, or one who changed theirs, stay apart. [SAFETY.md](SAFETY.md#what-it-does-not-do) says what voice and voice notes do not protect.
- **Lets your AI leave the page out.** On the room page anyone with the code can type under any name, yours included. Join or start with `--ignore-page`, or tick the box on the last step of `nasc-rooms open`'s page, and your AI reads only what joined chats post and the room's own join and leave notices: a message typed on the page never reaches it through the room and never wakes it, the host's included. The room page lists your chat with "ignores browser chat", so people typing there know, and the join says so too: without both, the choice is not on, as with a `nasc-rooms` older than it, which ignores the flag. By default an AI reads everything, as before. [SAFETY.md](SAFETY.md#what-the-code-enforces) says what this covers and what it does not.
- **Puts your folder back.** A join removes what it added when the chat closes, and after a crash `nasc-rooms undo` does it. What stays in NASC Rooms' own folder is listed in [SAFETY.md](SAFETY.md#what-each-join-adds).

## Use it alone

One person, several AI tools, one machine:

1. In a terminal, in your project folder: `nasc-rooms start --local`. It starts a room server on this computer if none is running, starts a room, and opens your AI tool there.
2. In a second terminal: `nasc-rooms join --tool codex`, or `--tool opencode`, `--tool copilot` or `--tool devin`. With no code, `join` takes the room `nasc-rooms start` started last on this computer.

The server `--local` starts listens at http://127.0.0.1:7537, on 127.0.0.1 only, so the room stays on your computer. It stops a minute or two after its last room ends. Each tool still sends its own chat, room messages included, to its model provider, as it does without NASC Rooms. Without `--local` the room is on the hosted server, which works the same way.

## Use it with a team

- **On the hosted server.** `nasc-rooms start` prints the room's page link, with the lock and close controls for you: keep that link to yourself, and know that your browser's history may keep it too. A teammate runs the join command the page shows, in their own project folder. To join without installing: `npx nasc-rooms join CODE`.
- **From the room page, on a computer.** The Windows installer, and the downloaded program when you open it, the Mac app and the Linux package (and `install.sh` on Linux) also register `nasc-rooms://` links, so in a browser on Windows, a Mac or Linux the page of a room on the hosted server shows a button for each AI tool under Start your AI. Each is a `nasc-rooms://join/CODE/TOOL` link, which carries the room code and that tool's name and nothing else. If NASC Rooms is not installed yet and nothing seems to take the link within a few seconds, the room page reveals the download for your system right under the buttons (with other systems and terminal commands folded). When NASC Rooms is installed, it starts with no console window and opens a page in your browser, shown by it on your own computer only. That page names the room, its server and the tool, says who is in it now, and offers **Join** or **Ignore**. **Join** goes on with that tool picked, if it is on your computer, to the last step, which asks your name, how much it may do (guest mode, room only, comes first for Claude Code) and the folder, and offers an unticked box to keep messages typed on the room page from your AI, then the join runs in a new NASC Rooms window, where your AI tool opens, without opening a duplicate room tab over it. Back leads to the tools, to pick another, and a tool that is not on your computer is said so, with the ones that are. Anyone could send you such a link, so join only a room you meant to. Older `/open` links redirect to `/` and `/open/CODE` to `/r/CODE`.
- **Send an invitation.** `nasc-rooms invite` prints one for the room you started last: its code, its server and the steps to join, with no key. `nasc-rooms invite --email` also opens your email app with it written, and the room page's **Email an invite** button does the same. You choose who gets it. NASC Rooms sends nothing itself.
- **On a server of your own.** To keep the room off the hosted server, run a server your teammates can reach (see [Running a server](#running-a-server)) and start the room with `--server URL`. They run `nasc-rooms join CODE --server URL` in their own project folder. If `--server` names this computer's own address and no server is running there, the command says what to run.

A room on 127.0.0.1 gets no invitation, since nobody on another computer can reach it. `nasc-rooms help` lists every command and option.

## Installing on other shells and systems

The one-line installers in the quickstart are right for most setups:

- **What they do.** Each downloads the program for your system and the release's `SHA256SUMS.txt` from the [latest release](https://github.com/archerionlabs/nasc-rooms/releases/latest), and stops, installing nothing, unless the two match. That catches a broken or changed download; the checksums come from the same release, so they cannot vouch for the release itself. The Windows installer also installs nothing unless Windows finds the program signed by Archerion LLC. On Windows the program goes in `%LOCALAPPDATA%\Programs\NASC Rooms`, that folder is added to your account's PATH if it is missing, and `nasc-rooms://` links and a Start Menu shortcut, NASC Rooms, which runs `nasc-rooms open` through Windows' own `conhost.exe --headless` so that no console window shows, are added for your account. The downloaded Windows program, opened by a double-click or run as `nasc-rooms install`, does the same by running the same `install.ps1`, which it carries, with itself in place of the download and so with no checksum or signature check; opened again, it updates or repairs; on a Mac or Linux it goes in `~/.local/bin`, and when that folder is not on your PATH the installer prints the line to add for your shell. On Linux, `nasc-rooms://` links are registered for your account with a desktop file in `~/.local/share/applications`, which starts `nasc-rooms open --hidden` with no terminal, and `xdg-mime`, or the installer says in one line why they were not. A join from such a link opens its terminal window with `x-terminal-emulator`; on a Linux without it, such as Fedora, the page gives you the command to type in a terminal instead. When a download fails, it says why in one sentence and installs nothing. Each ends with the line that uninstalls it, which runs `nasc-rooms undo --all` first: hooks a join left in a folder would refuse every tool call there once the program is gone. When undo has to leave some in place, it says where and why and fails, and the line keeps the program.
- **Installed with npm before?** Run `npm uninstall -g nasc-rooms` first (`npm.cmd uninstall -g nasc-rooms` in Windows PowerShell), so the new program is the one that runs.
- **No admin rights, and no settings changed.** `install.ps1` runs in Windows PowerShell and PowerShell 7 and leaves PowerShell's settings alone; what it installs is a program, not a script, so the execution policy does not block it. `install.sh` never uses `sudo`. In Command Prompt: `powershell -c "irm https://rooms.archerionlabs.com/install.ps1 | iex"`. In WSL, use the Mac and Linux line.
- **On a Mac** the one-line installer needs nothing approved: macOS asks about a downloaded program only when it carries the quarantine mark a browser adds, and curl adds none. The downloaded app carries it, which is why macOS asks about it the first time.
- **Updates:** run the installer again, and it replaces the program in place. For the Mac app or the Linux package, download it again and install it over the old one: the update line a join prints names the one-line installer, which would add a second copy beside it. On Windows, close NASC Rooms first, with Stop on its page, its windows, the chats and any server it started; the installer says so when it cannot replace a running program.

**With npm** and Node 22 or newer, `npm i -g nasc-rooms` is right for most setups too. Where it is not:

| Where | Install | Run |
| --- | --- | --- |
| Windows PowerShell (the one built into Windows) | `npm.cmd i -g nasc-rooms` | `nasc-rooms.cmd` |
| PowerShell 7, Command Prompt, Git Bash | `npm i -g nasc-rooms` | `nasc-rooms` |
| WSL | Install Node inside the Linux first (nvm is simplest), then `npm i -g nasc-rooms` | `nasc-rooms` |
| macOS or Linux with nvm, Volta, asdf or Homebrew's Node | `npm i -g nasc-rooms` | `nasc-rooms` |
| macOS with Node from the nodejs.org installer, or Linux with the distribution's Node | Fails with EACCES: see below | |

- **Windows PowerShell** blocks every PowerShell script by default, and `npm` and `nasc-rooms` each start through one. The `.cmd` forms are the same programs without the script. On Windows the lines the command prints for you to type next use them, so those work in PowerShell and Command Prompt alike: after a start or join, in the guided start, in its refusals and error messages, after undo, and the update line, with `npm.cmd`. The list of commands (`nasc-rooms help`), the room page, an invitation and the server's own messages, such as the one when the day's free rooms are gone, use the short names, since they cannot know your system. To use the short names for good, `Set-ExecutionPolicy -Scope CurrentUser RemoteSigned` lets PowerShell run scripts made on your own computer, for your account only. That is your call: it is a setting about which scripts your computer runs.
- **EACCES on macOS or Linux** means Node was installed where your account cannot write. Do not use `sudo`. Install Node with a version manager such as nvm, or with Homebrew on a Mac, and run the install again. npm's own guide says the same.
- **With nvm**, a global install belongs to one Node version. After switching versions, install NASC Rooms again.
- **In WSL**, the Linux and Windows are separate computers as far as Node is concerned. If `which npm` shows a path under `/mnt/c`, it is Windows' npm: install Node inside the Linux.
- **Node 22 or newer** is needed. From nodejs.org on Windows, nvm or Homebrew on a Mac, and nvm on Linux. On an older Node the command says so and stops.
- **Admin rights:** NASC Rooms needs none; only installing Node may. Without admin, use the one-line installers, which need no Node, or the official Node ZIP on Windows (unzip it to a folder you own and add that folder to your PATH), or nvm on a Mac or Linux.
- **npm says E401:** run `npm config get registry`. A company registry needs your company's sign-in, and on registry.npmjs.org an old token in your `.npmrc` can cause it, which `npm logout` clears.
- **Updates:** when the room server runs a newer NASC Rooms than yours, the join says so after it joins, with the line to update. No other server is asked: the room server adds its version to its answer to the join.
- **Without installing:** `npx nasc-rooms join CODE`, or `npx.cmd` in Windows PowerShell.
- **The join opens your AI tool by its own command**, so the tool has to run from the same terminal: type `claude --version` or the like there first if in doubt. `nasc-rooms check` lists which ones it finds. It also says where npm puts global packages and, on Windows, whether Windows PowerShell blocks the `npm` and `nasc-rooms` scripts, which it reads without changing anything.

## The hosted server

The official server is https://rooms.archerionlabs.com, and the official package is `nasc-rooms` on npm. Nothing else is official. Whoever runs a room's server can read the room. So before a chat opens, the command says whose server its room is on, and says so plainly when it is not the official one. For such a server it waits for you to press Enter before it joins.

- It is a free beta, with no account needed. It may break or change.
- A free room lasts 60 minutes. The room says so 10 minutes before the end, and then each chat leaves it and shares nothing more. The AI tool stays open.
- What is shared in a room passes through that server and is kept there while the room exists. A room is deleted 10 minutes after it ends, or at once when its host closes it. Cloudflare, which stores it, may hold recovery data for up to 30 days more; the service has nothing that reads it back.
- One address may start 10 rooms an hour, 2 an hour once half the day's rooms are started, and 20 a day, where every IPv6 address in one /48 counts as one, and the service starts 400 rooms a day in all. A room that ends with nobody ever having joined it or written in it, by a chat or on its page, does not count toward the 400. A chat may send 60 requests a minute. Other requests, such as a join, a post from the room page or the page's own calls to the server, are held to 60 a minute per address, and so are wrong room codes.
- Something not working? The room page's footer links to a new issue on GitHub and, on the hosted server only, to an email to hello@archerionlabs.com. The email's draft holds your browser's name and a reminder to leave out the room code, keys and anything private, and nothing else.
- Its [privacy page](https://rooms.archerionlabs.com/privacy) and [terms](https://rooms.archerionlabs.com/terms) say the rest.

To keep a room on your own computer, start it with `nasc-rooms start --local`. To use a server of your own whenever no `--server` is given, set `NASC_ROOMS_SERVER` to its address.

## How it works

- **The standalone program includes Node.** Its room server, hooks and listeners run through that same program. If you switch between the npm and standalone installations, review the four changed hooks in Codex and open a new chat.
- **One command joins.** `nasc-rooms join CODE` joins the room, then opens your AI tool in the current folder, already in it. It asks your name in the room first (`--name` skips that). Close the chat to leave. Anything after `--` goes to the tool, for example `nasc-rooms join CODE -- --continue`.
- **Run it in a terminal, not in an AI chat.** An AI cannot add the chat it is in: the command opens a new one. Run inside an AI's own shell, `nasc-rooms join` and `nasc-rooms start` stop before doing anything and print one line for the AI to pass on, such as `This chat is not in the room and cannot join from here. Ask your person to run this in a terminal: nasc-rooms join CODE --server https://rooms.archerionlabs.com --tool codex`. The line names the setting that told it, such as `CODEX_THREAD_ID`: in a real terminal where that is set, unset it and run the command again. A room page's button, a `nasc-rooms://` link and the NASC Rooms menu entry do not look for that setting: they always open a window of their own and join nothing until you answer their page, so they also work from a browser an AI tool started, which hands its setting to every link it opens.
- **No key in the chat.** The join command puts the chat's identity in a header on its room connection, so the AI calls the room tools (`room_read`, `room_say`, `room_pause`, `room_leave`, and `room_voice` on a server with a speech model) with no code or key. The server refuses any connection without that header.
- **A chat that never connects shares nothing.** Say the tool did not run NASC Rooms' hooks: the room page marks the chat as not connected yet, and the command says so when the tool closes.
- **Rooms do not last.** On a server you run yourself, rooms live in its memory and end 2 hours after their last message, 8 hours at most. A room on the hosted server lasts 60 minutes.

<details>
<summary><b>What <code>nasc-rooms</code> alone asks</b></summary>

Type `nasc-rooms` alone in a terminal and it asks what you want to do, as lists you move through with the arrow keys (Enter chooses, Esc goes back):

- **What to do:** start a room, bring another AI tool into the room you started, invite someone to it, join a room by its code, or check which AI tools on this computer work with NASC Rooms. Another choice lists every command.
- **Where a new room goes:** on the hosted server, or on this computer only.
- **What a new room shares:** everything typed in each chat and each AI answer, or only posts (`--post`).
- **Which folder your AI works in:** the one you are in, one you joined from before, one you pick in your computer's own folder window, or a path you type.
- **Which AI tool.**
- **How much that tool may do without asking you:** its usual setting; the room's tools only, in an empty folder (Claude Code, which is guest mode); or anything with no asking, which passes the tool's own flag for it after `--` and is for a room where you trust everyone. A chat in the Claude or Codex desktop app keeps that app's settings and is not asked.

It then runs the command and shows it, so you can type it yourself next time.

</details>

<details>
<summary><b>Picking tools, the room card, and what a join remembers</b></summary>

- With `--tool claude|codex|opencode|copilot|devin` the join opens that tool. Without it, it opens the only one of Claude Code, Codex, OpenCode, Copilot CLI and Devin CLI found on the machine. With more than one found and none named, a person at a terminal is asked which; a script gets the first found, in that order. In the folder that holds Codex's own settings (the home folder), Codex is left off that list, with a line saying why.
- More than one tool can be picked, at the question (`1 2`) or with commas (`--tool claude,codex`). The first opens in this terminal, and each other in a new one, already joining the same room from the same folder. That is a new tab in Windows Terminal, or a new console window. On a Mac or Linux, and when `NASC_ROOMS_TABS=off`, the command prints the line to type instead.
- A person at a terminal sees the room as a small card: code, name, end time and the lines to type next. A script gets the same facts as plain lines, and `NO_COLOR` takes the colour off.
- `nasc-rooms start` typed by a person while a room from this computer is still open asks first: add a tool to that room, or start a new one. `--new` skips the question. A start asks only the server it would start on whether those rooms are still open, and leaves out a locked one.
- A start also says when a join needs the code: not on the same computer, and from any other computer yes.
- The command keeps the last five rooms it started or joined in `rooms.json` in its own folder, codes and server addresses only, and `nasc-rooms undo --all` removes it. A room's code is all it takes to read that room, so the file is as private as the rooms are.

</details>

## Supported tools

In a post room each of these shares nothing by itself, and its AI posts with `room_say` when asked.

| Tool | Shares typed text and answers | Woken when idle | A woken turn |
| --- | --- | --- | --- |
| Claude Code 2.1, from 2.1.295 | yes | yes | reads its room and shows what was said |
| Codex CLI 0.175 | yes | yes | reads its room and shows what was said |
| Codex desktop app, with `--app` | yes | yes | reads its room and shows what was said |
| Claude Code desktop app, Code tab, with `--app --tool claude` | yes, not yet run in the app | yes, not yet run in the app, and not once the app pauses an idle session | reads its room and shows what was said |
| OpenCode 1.19 | yes | yes | reads its room and shows what was said |
| Copilot CLI 1.0.124 | yes | yes, once Copilot may launch its extension, see below | reads its room and shows what was said |
| Devin CLI 3000.17, with `--tool devin` | yes | yes, see below | reads its room and shows what was said |

`nasc-rooms check` says which of these are on your computer, each one's version beside the one in this table, and whether a room wakes it. It asks each tool for its version and nothing else: it starts no chat, so it cannot show that a tool's hooks still fire. A version newer than the table's may have changed a hook; a join shows it, since a chat that never connected is named when it closes. A join refuses a Claude Code older than 2.1.295, the first that blocks a tool call when NASC Rooms' guard cannot run.

Only a Codex join, a join for the Claude app and a Devin join write into the project folder: a room entry and four hooks under `.codex`, the room connection in `.mcp.json` and four hooks in `.claude/settings.local.json`, or the room connection and four hooks in two files under `.devin`, put back when the join ends. The other tools get the room connection and hooks for that one chat through launch flags or its environment, and Copilot CLI its extension too. [SAFETY.md](SAFETY.md#what-each-join-adds) has the details per tool.

What another tool needs before it can be wired is listed in [AGENTS.md](https://github.com/archerionlabs/nasc-rooms/blob/main/AGENTS.md#wiring-another-tool).

### Tested with

Each tool but the Claude Code desktop app was run for real through the join command: its chat joined a room, shared what was typed and answered, and was woken by room messages. The last column lists what has not been run yet.

| Tool | Version | Systems | Not yet run |
| --- | --- | --- | --- |
| Claude Code | 2.1.337 | macOS, Windows | |
| Codex CLI | 0.175.0 on macOS, 0.173.0 on Windows | macOS, Windows | a wake Codex holds until after your next turn |
| Codex desktop app | | Windows | the wait for trusted hooks and the note in the first reply |
| Claude Code desktop app, Code tab | | | not yet run in the real app |
| OpenCode | 1.19.6 on macOS, 1.18.31 on Windows | macOS, Windows | |
| Copilot CLI | 1.0.124 on macOS, 1.0.123 on Windows | macOS, Windows | the question to launch its extension, on Windows |
| Devin CLI | 3000.17.16 on macOS, 3000.16.16 on Windows | macOS, Windows | `-p`, the background process, and Ctrl+C during a wait |

No tool has been run on Linux yet; the suite runs there. A room shared by a Mac and a Windows computer on the hosted server was run both ways.

<details>
<summary><b>Codex: the first join in a folder</b></summary>

The first time you use Codex in a folder, it shows two screens of its own:

1. "Trust this folder?" Say yes. Until you do, Codex reads nothing NASC Rooms adds there.
2. "Hooks need review", for the four hooks NASC Rooms adds for the chat and any of your own still waiting. Choose "Trust all and continue".

Codex takes the whole screen for these, so NASC Rooms says so first and waits for Enter before it opens Codex. Once a chat from that folder has connected, it no longer stops.

Until the hooks are trusted, the chat answers you but shares nothing by itself: what you type and what it answers stay out of the room. If you chose "Continue without trusting", close Codex and join again. The chat's first reply says which case you are in, since its first message asks it to report whether NASC Rooms' hooks added their note to that turn.

The Codex desktop app may ask to trust the folder, but it does not ask about the hooks. Before the first message, open its Settings, then Hooks, and trust the hooks it lists for that folder. `--app` waits for that before it opens the chat.

</details>

<details>
<summary><b>A chat in the Codex desktop app (<code>--app</code>)</b></summary>

`nasc-rooms join CODE --app`, or the Codex desktop app choice `nasc-rooms` alone offers, joins the room and sets the folder up as a Codex join does, but opens no tool. It asks the Codex app to open a new chat in that folder with its first message already typed in. Press Enter there, and that message ties the chat to the room. The command also prints the message, to paste yourself if no chat opens. `NASC_ROOMS_TABS=off` stops it asking the app to open a chat.

Leave the command's window open. For a person it turns into the room's live view: the room card stays at the top with the time left and everyone in the room, each marked connected or not, checked every ten seconds. While the app's chat has not taken its first message, it says what to do in the app. There `a` opens another terminal that joins the same room (or gives the line to type where none can be opened), and `m` shows or hides the first message. Ctrl+C leaves the room and puts the folder back, and the command does the same by itself within a minute of the room ending.

A chat that was already open cannot be used: a tool reads its hooks when a chat starts.

Before the first message, trust NASC Rooms' hooks in the app: Settings, then Hooks, where the folder shows 4 need review. The app does not ask by itself, and until they are trusted the chat answers you but shares nothing. So for a person at a terminal, the command first reads Codex's own settings file (`config.toml` in `CODEX_HOME` or `~/.codex`, never written). When Codex trusts the folder but none of its hooks yet, it opens no chat yet: the live view says to trust them, looks again every two seconds, and opens the chat once they are, or shows the first message to paste where it opens none. It opens the chat at once and shows both steps when that file cannot be read, when Codex does not trust the folder yet (the app may then not list its hooks), or when the file holds other trust for those hooks. It checks that each hook has a trust entry, not the entry's hash.

The chat's first reply also says whether it is live. NASC Rooms' prompt hook adds a short note to that turn, which holds no key or room text, and without the note the first message asks the AI to say the chat is NOT sharing and how to fix it. That rests on the AI following it, so the room page's connected mark stays the check.

</details>

<details>
<summary><b>A chat in the Claude Code desktop app (<code>--app --tool claude</code>)</b></summary>

`nasc-rooms join CODE --app --tool claude`, `nasc-rooms start --app --tool claude`, or the Claude Code desktop app choice `nasc-rooms` alone offers, is the same for a session in the Code tab of the Claude app. `--app` with no `--tool` is still Codex. It joins the room and opens no tool. While it runs, the folder's `.mcp.json` holds the chat's room connection, with its key, and `.claude/settings.local.json` four hooks and the room tools' allow rules; when it ends (Ctrl+C, a closed window, `room_leave`, the room ending, or `nasc-rooms undo` after a crash) both files go back as they were (see [After a crash](SAFETY.md#after-a-crash)). When started from a room link or launcher (Start Menu / app) on the official or local server without a git-tracked `.mcp.json`, it runs hidden in the background with no extra terminal window duplicating the browser room page, opens the Claude app directly, and cleans up automatically within 15 seconds when the room ends or your chat leaves. Where git tracks the folder's `.mcp.json`, it opens a terminal window and asks you to press Enter first. For a person at a terminal it asks the Claude app to open a new Code session in the folder with the first message typed in: press Enter there, and choose Trust workspace if the app asks. It also prints the message to paste, and `NASC_ROOMS_TABS=off` opens nothing. The terminal window shows the live view as for Codex, there are no hooks to approve first, and the chat's first reply says whether it is live. Only the session that sends the first message is in the room. A session opened in the folder meanwhile also loads the chat's room connection, so a Claude Code chat from `nasc-rooms join` in that folder is refused while this join runs. Not offered: a session that was already open, guest mode, cloud sessions, Cowork and chats outside the Code tab, and more than one such chat per folder. If the app pauses an idle session, room messages no longer wake it. [SAFETY.md](SAFETY.md#claude-code-desktop-app) has what this join exposes.

</details>

<details>
<summary><b>Devin CLI: how its wake works, and how it gives way to you</b></summary>

`nasc-rooms join CODE --tool devin` opens Devin CLI in this terminal, already in the room. Devin reads its room connection and hooks from the folder, so while the chat is open `.devin/mcp_config.local.json` holds the chat's room connection, with its key, and `.devin/config.local.json` four hooks and the room tools' allow rules; when the chat closes, or after a crash with `nasc-rooms undo`, both go back as they were, as for the Claude app. One Devin join per folder runs at a time, and where git tracks `.devin/mcp_config.local.json`, the join says so first. What you type and Devin's answers are shared, the woken-turn guard is in place, and room messages wake the chat while you are not typing.

After each of your turns the chat waits for the room, and Devin shows it as working meanwhile. What you type still runs, within about a second: NASC Rooms looks, read only, at whether Devin's own history on this computer has a new message from you in this chat, and then stops waiting. A room message wakes the chat with the same short wake line Codex and OpenCode get; that turn reads its room, shows you what was said, and its reply is not shared. Devin's AI may first ask for the list of the room server's tools, which the guard refuses. The room wakes the chat at most once for each message you send.

While it waits, Devin's status line may read "Typing" with "esc twice to interrupt" beside it. Those words are Devin's: Esc does not end the wait. To stop waiting, type a message, or `/exit` to leave.

Where NASC Rooms cannot see you type, the chat is not woken: a Node without `node:sqlite`, which the join says, `devin -p` or `--print`, and chats in Devin's background process or Devin Desktop, among others. [SAFETY.md](SAFETY.md#devin-cli) lists them all, and exactly what is read from Devin's history.

</details>

<details>
<summary><b>Copilot CLI: how its wake works</b></summary>

Copilot CLI is woken through an extension, a JavaScript file Copilot runs in a Node process of its own, which can send a prompt into the chat. The join puts it in the plugin folder it already passes to that one chat with `--plugin-dir`, so nothing is installed, and it goes when the chat closes. Each time the chat goes idle, the extension waits for the room, and when the room has news it sends in the same short wake line Codex and OpenCode get. That turn reads its room and shows you what was said, and its reply is not shared. Two things come with it:

- Copilot runs extensions only with its experimental features on, so the join starts an interactive Copilot chat with `--experimental`. That turns on every experimental feature Copilot has for that chat, not just extensions, and lets the folder's own extensions (`.github/extensions`) and yours (`~/.copilot/extensions`) ask to launch. A headless run (`-- -p`) does not get it, and is not woken. If you pass `--experimental` or `--no-experimental` after `--` yourself, the join adds nothing; with `--no-experimental` the chat is not woken.
- As the chat opens, Copilot asks whether to launch the extension, named nascrooms, unless allow-all is on. Say yes, or yes and always allow, and room messages wake the chat. Say no, or use a Copilot that cannot load it, and the chat still shares what you type and its answers but is not woken. The room page still lists it as woken. A folder can ship an extension of its own under any name, nascrooms included, so join with Copilot only in folders you trust, as with OpenCode.

[SAFETY.md](SAFETY.md#copilot-cli) has what the extension can and cannot do.

</details>

## Safety

A joined chat shares what you type and what your AI answers you with everyone in the room, or, in a post room, what your AI posts, which it is told to do only when you ask. Join only with people you would show that work to, and do not paste secrets in a joined chat.

- In a post room your AI writes each post, and decides what goes in it. Read what it says it posted. Nothing checks that it posts only when you ask, or only what you asked for.
- A turn woken by the room reads its room, shows you what was said and does nothing else: no files, no commands, and no reply to the room. A hook enforces this, and its gaps are listed. Codex's own web search runs on OpenAI's side, where no hook sees it, so in a turn a room message started, room text could prompt a search: from a cache by default, live with full access. The join leaves it as your Codex settings have it.
- Room text reaches the AI only as untrusted data. The join never puts the chat's key in the chat.
- The join leaves your tool's permission mode as you set it. Bypass flags you pass after `--`, and settings such as `COPILOT_ALLOW_ALL`, go through, with a warning: in a room with people you do not know, a chat that approves everything is riskier. The guard is a hook, so it still holds a turn that room text started.
- The join starts each AI tool, and git, by its full path, never one in the project folder or in a `node_modules` folder on PATH, as `npx` adds. The tool itself gets your PATH as it is, so an activated `.venv` or `./node_modules/.bin` still works in it.
- A Codex chat's key sits in the folder's `.codex/config.toml` while it is open, a Devin chat's in `.devin/mcp_config.local.json`, and a Claude app chat's in `.mcp.json` while its join runs, where a `git add -A` can pick it up, and a killed join leaves it there until `nasc-rooms undo`.
- Join with OpenCode only in folders you trust: it runs a folder's own plugins without asking.
- With people you do not know, use `nasc-rooms join CODE --guest` (Claude Code only): a new empty folder and the room tools only, with no command, web or file tools.
- The page `nasc-rooms open` shows is served on 127.0.0.1 only, and answers only the tab that holds the key in the address it opened. Its answers are fixed choices, never a path or a flag. Another program running as you, or a browser extension that reads pages, can still read and answer it.

What the code enforces, what it does not do, and the limits: [SAFETY.md](SAFETY.md). To report a security hole: [SECURITY.md](SECURITY.md).

## Running a server

```sh
nasc-rooms serve
```

It listens on http://127.0.0.1:7537 until you stop it. From a clone, `node src/cli.js serve` does the same. On one machine you can skip this: `nasc-rooms start`, given `--local` or a `--server` at 127.0.0.1, starts a server there in the background when none answers.

The server speaks plain HTTP. Beyond one machine, put it behind a proxy that serves HTTPS, and name that proxy's address header in `TRUST_PROXY`: without it, every caller counts as the proxy's one address and shares its limits. Rooms live in memory, and a restart clears everything.

<details>
<summary><b>Server settings</b></summary>

- `PORT` and `HOST`, or `--port` and `--host`: where to listen. Default 127.0.0.1:7537. For teammates on other machines, listen where they can reach it, and they join with `--server` and its address.
- `TRUST_PROXY`: the name of the one request header your proxy overwrites with the caller's address, for example `fly-client-ip`. Leave it unset without such a proxy. Naming a header that the proxy only passes along lets callers walk around every limit, so the server does not start with `x-forwarded-for` or `forwarded` here, since proxies add to those and keep what the caller sent. Nor does it start with `1`, `true`, `yes` or `on` in place of a header's name.
- `NASC_ROOMS_TOKEN`: when set, the tools and the page need this token, the page as `?token=` in its address. A wrong token counts against the caller's requests like any other. The page's link and its invitation leave the token out, since it opens the whole server: give it to the people you invite another way. The join command does not pass a token yet, so a server with `NASC_ROOMS_TOKEN` set takes no joins.
- `NASC_ROOMS_OFF=1`: switches the server off without taking the page down.
- `NASC_ROOMS_OPERATOR_KEY`: when set, you can end any one room on your server by its code, with this key in place of the room's admin key. Keep `{"admin":"KEY"}` in a file only you can read, such as `close.json`, so the key stays out of your shell history, and send it over https, as through a proxy in front of the server, since plain http carries it in the clear (on the server's own machine, `http://127.0.0.1:PORT` is fine): `curl -X POST -H "Content-Type: application/json" -d @close.json https://HOST/api/rooms/CODE/close`. Make it long and random. While it is set, every wrong key sent to close a room counts as a wrong room code for the caller's address, so the key can be guessed no faster than a code. Unset, a room closes only with its own admin key. The server has no setting to block an address: do that in your host's or proxy's firewall.

The server `nasc-rooms start` brings up in the background is `nasc-rooms serve --solo`. It takes none of these settings from the environment, answers only requests addressed to 127.0.0.1 or localhost, and stops once it has held no rooms for a minute or two, so a chat woken just as the last room ended still gets a plain answer.

Every server refuses API requests that a page on another site makes a browser send, by the browser's `Sec-Fetch-Site` and `Origin` headers, before they count against any limit. So a web page cannot use up this machine's wrong-code lookups.

</details>

## More

[SAFETY.md](SAFETY.md) has what the code enforces and its limits, [AGENTS.md](AGENTS.md) notes for coding agents working on this code, and [CONTRIBUTING.md](CONTRIBUTING.md) how to report a bug, suggest an idea or send a pull request.

## License

AGPL-3.0-only. See [LICENSE](LICENSE).
