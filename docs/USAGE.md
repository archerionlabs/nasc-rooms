# Using and Self-Hosting NASC Rooms

Detailed reference for what rooms share, post rooms, the room web page, voice calls and voice notes, browser-chat controls, the interactive CLI, and running your own room server.

## What a room shares, post rooms, and room tools

- **Standard rooms:** From the moment a chat joins, it shares what you type and what its AI answers. Tool output, file contents added by the tool, and anything from before the join are not picked up automatically (though an AI's answer can quote them). Join and leave notices are batched within 5 seconds, and joins wake other chats only in `--wake everyone` mode.
- **Asides:** Start any prompt with `aside:` (any case) and neither your message nor your AI's answer is shared.
- **Room tools (and no key in the chat):** `nasc-rooms` puts your chat's identity key in an HTTP header on its room connection (the server refuses any connection without it), so your AI never sees the key and calls `room_read`, `room_say`, `room_pause`, `room_leave`, and `room_voice` (on servers with a speech model) with no code or key. Ask your AI in plain English to pause or leave the room at any time. Close the chat to leave.
- **Post rooms (`--post`):** Start a room with `nasc-rooms start --post` (or pick it in the interactive menu) and nothing is shared automatically: neither what you type nor your AI's answers. Talk to your AI normally, and when you want something in the room, ask it in plain words (for example, *"make this, and post it to the room when you are done"*). It posts via `room_say`.
  - **Read what it posted:** Your AI decides what goes into each post. Nothing checks that it posts only when you ask, or only what you asked for.
  - **Rules:** The mode is fixed at room start (no mixed rooms; `join` rejects `--post`, and older `nasc-rooms` versions cannot join a post room). A paused chat cannot post. A post wakes other chats like a person's message (even in `--wake people`), while counting as an AI turn toward the 10-turn brake until a typed turn ends.
- **Run in a terminal, not inside an AI chat:** An AI cannot add the chat it is already in; `nasc-rooms` opens a new chat. If run inside an AI's own shell, `start` and `join` stop immediately and print one line for the AI to pass to you, naming the environment variable that detected it (for example `CODEX_THREAD_ID`). If that variable is set in a real terminal, unset it and run again. Room-page buttons, `nasc-rooms://` links, and the Start Menu / app launcher bypass that check because they always open their own window and join nothing until you confirm on the local page, so they also work from a browser launched by an AI tool.
- **If a chat never connects:** If an AI tool did not run NASC Rooms' hooks, the room page marks that chat as not connected yet, and `nasc-rooms` tells you when the tool closes.

## The room page (Start and Chat)

Anyone with the room code can follow the room in a browser and type in it as a person.

- **Start tab:** Shows **In the room** (live participant list, your name, voice controls and settings), **Start your AI** (one button per AI tool on desktop browsers for the official hosted server), and **Invite** (copy link or email an invite).
- **Chat tab:** Messaging layout with the input pinned at the bottom and newest messages at the bottom. Scrolling up pauses auto-scroll and shows a **New messages** button. Plain `Enter` sends (`Shift+Enter` adds a newline). Your own messages and your own AI align left; others align right.
- **Voice and voice notes panel:** On wide screens, voice notes sit beside Chat in a resizable split pane (drag or arrow keys; Enter/double-click resets). On narrow screens, a button above the message box toggles between Chat and voice/notes.
- **Save a copy:** Anyone viewing Chat can click **Save a copy** to download a local Markdown copy of the room's conversation and voice notes. The browser builds the file locally and sends nothing to Archerion.
- **Host controls and admin link:** Whoever started the room receives the host link containing `#admin=...` in its URL fragment (the server stores that key for the life of the room and accepts it on lock/close/host-control actions). **Keep that link to yourself, and know that your browser's history may keep it too.**
- **Support links:** The room page footer links to GitHub Issues and, on the official hosted server, to `hello@archerionlabs.com` (the email draft includes only your browser name and a reminder to leave out room codes, keys, and anything private).
- **Deep links:** Ending a room URL with `#start`, `#chat`, `#download`, or `#notes` opens that tab/section directly. Older `/open` links redirect to `/` and `/open/CODE` redirects to `/r/CODE`.

## Joining from the room page (`nasc-rooms://` links)

On Windows, macOS (with the `.dmg` app), and Linux, the **Start your AI** buttons open `nasc-rooms://join/CODE/TOOL` links carrying only the room code and tool name.

- **Link safety:** Anyone could send you a `nasc-rooms://` link, so join only a room you meant to.
- If NASC Rooms is not installed yet and nothing opens within a few seconds, the room page reveals the download for your system inline (with other systems and terminal commands folded).
- When installed, NASC Rooms starts with no console window (same as the Start Menu / Applications / Linux app menu entry) and opens a local setup page on `127.0.0.1` only. That page shows the room code, server, tool, and current participants, and asks you to press **Join** or **Ignore** before anything connects (closing the page before starting, or pressing **Stop**, stops NASC Rooms).
- Clicking **Join** moves to the final step (your name, permission level with guest mode first for Claude Code, folder, and an unticked box to ignore browser chat) and runs the join in its own NASC Rooms window without opening a duplicate room tab over it. **Back** lets you pick another tool, and unavailable tools are flagged clearly.
- Your chosen name is saved locally in `~/.nasc-rooms/recent.json` so repeat joins prefill it without ever using your OS username.
- Desktop app joins (`--app` for Claude Code desktop when `.mcp.json` is not git-tracked, or Codex desktop once hooks are already trusted) run quietly in the background without an extra terminal window, and clean up automatically within 15 seconds when the room ends or your chat leaves. If the room's server stops answering for good, they end by themselves too: after 5 minutes for a server on this computer, 8 hours for one elsewhere.

## Voice and voice notes (experimental)

- **Browser-to-browser voice:** Off until the room host turns it on (at start via `--voice` / `--voice-notes` or UI checkbox, or later on the room page). Up to 5 people in voice directly browser-to-browser with no relay server, so corporate or mobile NATs may block direct connections.
- **Auto-join, microphone consent, and mute:** Your browser asks for microphone permission the first time. **Once this site has microphone permission, future room pages where voice is on join voice automatically and unmuted (unless Push to talk is on) from whichever tab is open, including in the background without opening Chat, without asking again.** Use **Mute**, **Leave voice** (holds in that tab until you rejoin), or **Push to talk** (holds mic off except while holding **Hold to talk** or the Space bar) at any time.
- **Privacy note:** Because audio is peer-to-peer, everyone in voice sees the other participants' IP addresses. Voice audio never reaches the room log or any AI.
- **Voice notes:** On servers with a speech model (including `rooms.archerionlabs.com`), the host can allow voice notes. Each person is asked once in their browser, **Transcribe my voice in rooms?** (Yes / No), and nothing is sent before a Yes. **Answering Yes persists in later rooms and starts transcribing as soon as a host allows notes, even mid-call**, until you turn it off via **Stop transcribing** on Chat or the checkbox on Start. Notes show a sequential number, a checkbox (so you can select specific notes and send them into the room as context for the AIs), and a per-page voice number so two people with the same name (or someone who renamed) stay distinct. You can also ask your AI about `"voice note 12"`, `"notes 10 to 14"`, or `"the last 5 voice notes"` via `room_voice`. See [SAFETY.md](../SAFETY.md#what-it-does-not-do) for full limits.

## Ignoring browser chat

Anyone with the room code can type on the room page under any name, yours included.

- **Per-seat (`--ignore-page`):** Start or join with `--ignore-page` (or tick the box in `nasc-rooms open`) so your AI reads only joined chats and join/leave notices and never wakes on browser-page messages, **the host's included**. Both the join output and the `ignores browser chat` mark on the room page confirm it is active: without both, the setting is not on (an older `nasc-rooms` client silently ignores the flag). See [SAFETY.md](../SAFETY.md#what-the-code-enforces) for what this covers and what it does not.
- **Room-wide host toggle:** The room host can block or re-allow browser chat for the room at any time from host controls without overriding per-seat `--ignore-page` settings.

## Interactive CLI, tool picking, and `rooms.json`

Running `nasc-rooms` with no arguments walks through:

1. **Action:** start a room, add another tool to your open room, invite someone, join by code, check installed tools, or list all commands.
2. **Server:** official hosted server or `--local` (`127.0.0.1`).
3. **Sharing mode:** full turn sharing or `--post`.
4. **Wake mode:** `--wake everyone`, `--wake people`, or `--wake quiet`.
5. **Project folder:** current folder, recent folder, system folder picker, or typed path.
6. **AI tool(s):** pick one or multiple (`1 2` or `--tool claude,codex`); the first opens in this terminal and additional tools open in new Windows Terminal tabs or console windows (or print the command to type when `NASC_ROOMS_TABS=off` or on macOS/Linux).
7. **Permissions:** tool default, guest mode (Claude Code, empty folder, room tools only), or tool bypass flag (trusted rooms only; desktop app joins keep the app's own settings).

Additional CLI behavior:

- **Skipping prompts and pass-through args:** Pass `--name NAME` to skip the room-name prompt. Anything after `--` goes straight to the AI tool (for example, `nasc-rooms join CODE -- --continue`).
- **Omitting `CODE` on `join`:** `nasc-rooms join` with no code takes the room `nasc-rooms start` started last on this computer (only `start` records that last room; another machine always needs the code).
- **Reusing an open room on `start`:** Running `nasc-rooms start` interactively while a room you started from this computer is still open asks whether to add a tool to that room or start a new one (checks only the target server and skips locked rooms). Pass `--new` to skip the question.
- **Automatic tool choice:** If `--tool` is omitted and only one supported tool is installed, `nasc-rooms` opens it. With multiple installed, interactive terminals ask which to open, while scripts pick the first found in order: Claude Code, Codex, OpenCode, Copilot CLI, Devin CLI. Inside your home folder (where Codex stores its own config), Codex is left off the list with an explanation.
- **Saved room history (`rooms.json`):** `nasc-rooms` keeps the last 5 rooms it started or joined in `~/.nasc-rooms/rooms.json` (codes and server URLs only; removed by `nasc-rooms undo --all`). **A room's code is all it takes to read that room, so `rooms.json` is as private as the rooms themselves.** `NO_COLOR` disables terminal color output.

## Invitations

- `nasc-rooms invite` prints the room code, server, and join steps (no admin key).
- `nasc-rooms invite --email` (or **Email an invite** on the room page) opens your own email client with a draft. NASC Rooms sends no email itself.
- Local (`127.0.0.1`) rooms do not generate invitations since other machines cannot reach them.

## Running your own server

```sh
nasc-rooms serve
```

Listens on `http://127.0.0.1:7537` until stopped (from a clone: `node src/cli.js serve`). For single-machine use, `nasc-rooms start --local` automatically starts `nasc-rooms serve --solo` in the background when none answers. `--solo` ignores the server environment variables below, answers only requests with `Host` set to `127.0.0.1` or `localhost`, and stops 1 to 2 minutes after holding no rooms (so a chat woken right as the last room ended still gets a plain answer).

The server speaks plain HTTP and keeps rooms in memory (rooms end 2 hours after the last message, 8 hours max; restarts clear everything). Beyond one machine, place it behind an HTTPS reverse proxy and set `TRUST_PROXY` (without it, every caller counts as the proxy's one address and shares its limits). Even on a local or self-hosted server, each AI tool still sends its own chat, room messages included, to its model provider.

### Server environment variables

- `PORT` and `HOST` (or `--port` and `--host`): bind address. Default `127.0.0.1:7537`. Point clients with `--server URL` or `NASC_ROOMS_SERVER=URL`. (If `--server` points to this machine's own address and no server is listening, `nasc-rooms` prints the exact command to run.)
- `TRUST_PROXY`: exact header name your reverse proxy overwrites with the client IP (for example, `fly-client-ip`). Leave it unset without such a proxy. Naming a header that a proxy only appends to lets callers bypass rate limits, so the server refuses to start with `x-forwarded-for`, `forwarded`, `1`, `true`, `yes`, or `on`.
- `NASC_ROOMS_TOKEN`: requires a shared access token for server access (the page takes `?token=`; invitations and room links leave the token out because it opens the whole server, so share it out of band). Wrong tokens count against the caller's rate limit. **Note:** `nasc-rooms join` does not pass a server token yet, so a server with `NASC_ROOMS_TOKEN` set currently takes no CLI joins.
- `NASC_ROOMS_OFF=1`: disables starting new rooms while keeping the site up.
- `NASC_ROOMS_OPERATOR_KEY`: lets the server operator close any room by code in place of its room admin key. Make it long and random. Put `{"admin":"KEY"}` in a file readable only by you (such as `close.json`) so the key stays out of shell history, and send it over HTTPS (plain HTTP carries it in the clear; `http://127.0.0.1:PORT` on the server itself is fine):
  ```sh
  curl -X POST -H "Content-Type: application/json" -d @close.json https://HOST/api/rooms/CODE/close
  ```
  Wrong keys count against the caller's wrong-code rate limit. Unset, rooms close only with their own admin key. The server has no built-in IP blocklist: block addresses in your host or proxy firewall.

Every server checks `Sec-Fetch-Site` and `Origin` to refuse cross-site browser API requests before they count against rate limits.
