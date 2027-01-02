#!/usr/bin/env node
// nasc-rooms serve | start | join | undo | check | invite | open (the page, alone or for a room link), and with nothing after it the guided start
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync, rmSync } from 'node:fs';
import { isBuiltin } from 'node:module';
import { homedir } from 'node:os';
import { delimiter, dirname, isAbsolute, join, resolve } from 'node:path';
import { POWERSHELL, recordFile, SWEEP_MS } from '../hook/hook.mjs';
import { invitation, LOOPBACK, OFFICIAL } from './rooms.js';
import { singleProgram } from './runtime.js';
import {
  fail, HOME, HOOK, slash, COMMAND, TOOLS, DEFAULT_PORT, LOCAL, TYPED_CODE, DEFAULT_SERVER, TESTED, CLAUDE_MIN,
  older, runningIn, onPath, version, serverOf, cliArgs,
} from './cli-env.js';
import { cleanups, putAllBack, writeJson, installHook, undo } from './folder.js';
import { askLine, stopTool, run, openUrl, guide, LINK_MAX, showJoin, desktopSession, startHidden } from './terminal.js';
import { setupTool, firstPrompt } from './tools.js';
import { leave, leaveRoom, readRecent, savedRoom, knownRooms, joinServer, rememberJoin, wireChat, watchRoom } from './room-client.js';
import { preflight } from './preflight.js';
import { enter, openLink } from './link.js';
import { VERSION } from './version.js';

const [cmd, ...rest] = process.argv.slice(2);
// Anything after a bare -- goes to the AI tool that join starts, untouched.
const cut = rest.indexOf('--');
const own = cut === -1 ? rest : rest.slice(0, cut);
const extra = cut === -1 ? [] : rest.slice(cut + 1);
const flag = (name) => {
  const i = own.indexOf(`--${name}`);
  return i === -1 ? undefined : own[i + 1];
};

// The tool's own headless flag, passed after --: one turn and no window, as the live tests run it.
const headless = (tool) =>
  (tool === 'claude' && extra.some((a) => /^(-p|--print)$/.test(a))) || (tool === 'codex' && extra[0] === 'exec') || (tool === 'copilot' && /^(-p|--prompt)$/.test(extra.at(-1) ?? ''));

process.on('exit', putAllBack);
// A person who types start while a room of theirs is open most likely wants another tool in that room,
// and a second start would leave it alone in a new one. So they are asked. --new skips the question.
async function openRoom() {
  if (own.includes('--new') || !process.stdin.isTTY || !process.stdout.isTTY || runningIn !== undefined) return;
  // Only the server this start would use is asked, all its rooms at once: a start tells no other server
  // that this person is here, and a server that does not answer costs four seconds, not four each.
  const want = serverOf(own.includes('--local') ? LOCAL : (flag('server') ?? DEFAULT_SERVER));
  const open = (
    await Promise.all(
      knownRooms()
        .filter((r) => r.server === want)
        .map(async (r) => {
          const now = (await fetch(`${r.server}/api/rooms/${r.room}`, { signal: AbortSignal.timeout(4000) }).then((x) => (x.ok ? x.json() : null)).catch(() => null))?.state;
          const chats = Array.isArray(now?.chats) ? now.chats.length : undefined;
          // A locked room takes no one new, and a room of the other sharing mode or without requested voice/notes is not the one this start asks for.
          return chats === undefined || now.locked || now.limit?.over || (now.share ?? 'auto') !== (own.includes('--post') ? 'post' : 'auto') || (own.includes('--voice') && !now.voice) || (own.includes('--voice-notes') && !now.voice?.transcribe) ? undefined : { ...r, chats };
        }),
    )
  ).filter(Boolean);
  if (!open.length) return;
  const options = [...open.map((o) => `Add a tool to room ${o.room.match(/.{4}/g).join(' ')} on ${new URL(o.server).host}, with ${o.chats} in it now`), 'Start a new room'];
  console.log(`\nYou have ${open.length > 1 ? 'rooms' : 'a room'} open.\n${options.map((o, i) => `  ${i + 1}  ${o}\n`).join('')}`);
  let n;
  do n = (await askLine(`Type a number from 1 to ${options.length}, then Enter: `)).trim();
  while (!options[n - 1]);
  if (open[n - 1]) return [open[n - 1].room, open[n - 1].server];
}

const lastRoom = () => savedRoom() ?? fail(`No room was started on this machine yet. Start one with ${COMMAND} start, or join one by its code: ${COMMAND} join CODE`);

function prepareLaunch() {
  installHook(HOME, HOOK); // every check is done: from here on things are written, and put back at the end
  process.on('SIGINT', () => process.exit(130)); // until the tool starts, Ctrl+C cancels and still puts things back
  const launchDir = join(HOME, 'launch');
  mkdirSync(launchDir, { recursive: true });
  // A join that was killed leaves its files here. They are swept after two days. Another join may
  // remove one of them at the same moment.
  for (const f of readdirSync(launchDir)) {
    try {
      if (Date.now() - statSync(join(launchDir, f)).mtimeMs > SWEEP_MS) rmSync(join(launchDir, f), { recursive: true, force: true }); // a Copilot plugin folder too
    } catch {}
  }
  const seat = randomBytes(4).toString('hex'); // marks this join's chat, so this command can take it out of its room
  return { launchDir, seat };
}

function finishChat({ app, posting }, room, record, trusted) {
  // The chat's first prompt hook takes this record as the chat joins. One still here means it never
  // did, say because the tool ran no hook, while the tool itself may have said it was sharing.
  if (existsSync(record)) {
    const shared = posting ? 'room messages did not wake it, and only what its AI posted reached the room' : 'nothing was shared';
    const review = trusted && !app
      ? " Codex runs NASC Rooms' hooks only once you trust the folder and choose \"Trust all and continue\" on its \"Hooks need review\" screen."
      : '';
    console.log(`NASC Rooms: this chat never connected to room ${room}, so ${shared}.${review}`);
  } else if (trusted && !app) {
    try {
      mkdirSync(join(HOME, 'trusted'), { recursive: true });
      writeFileSync(trusted, ''); // this chat connected, so Codex trusts these hooks: the next join here does not stop to say so
    } catch {}
  }
}

// One command from a project folder: joins the room, then opens the person's AI tool there, already in it.
async function joinRoom(code, saved) {
  const options = await preflight(code, saved, { cmd, own, flag, extra, headless });
  const { launchDir, seat } = prepareLaunch();
  const setup = await setupTool({ ...options, launchDir, seat, extra, headless });
  const reply = await joinServer(code, options);
  rememberJoin(options, reply);
  const joined = await wireChat(options, reply, seat, setup.wire);
  const timed = watchRoom(joined, reply.limit, options.app ? (line) => stopTool(line) : undefined);
  const prompt = firstPrompt(options, reply);
  const record = recordFile(setup.launch, prompt);
  writeJson(record, joined, true);
  cleanups.push(() => rmSync(record, { force: true })); // a tool that never took it

  const page = showJoin(options, reply, setup.notes, timed);
  // Run from nasc-rooms open's page, which waits for the room to send its tab to. With the callback, a page program gone
  // by now does not end this join; letting the channel go lets this command end when its tool does.
  process.send?.({ room: reply.room, admin: reply.admin }, () => process.connected && process.disconnect());
  const closing = () => leaveRoom(joined);
  if (options.app) await desktopSession(options, reply, { prompt, record, page, closing });
  else await run(options.tool, setup.argsFor(prompt), setup.cwd, closing);
  finishChat(options, reply.room, record, setup.trusted);
}

async function serve() {
  const { createApp } = await import('./server.js');
  // --solo: the server nasc-rooms start brings up for this machine. It takes no settings from the
  // environment, and it stops once it has held no rooms at two checks in a row, a minute apart, so a
  // chat woken just as the last room ended still gets a plain answer from it.
  const solo = own.includes('--solo');
  const env = solo ? {} : process.env;
  const port = Number(flag('port') ?? env.PORT ?? DEFAULT_PORT);
  const host = flag('host') ?? env.HOST ?? '127.0.0.1';
  // A site whose own name points at 127.0.0.1 is the same origin to a browser, but its requests still
  // name its host, so the solo server answers only to its own address.
  const mine = [`127.0.0.1:${port}`, `localhost:${port}`, ...(port === 80 ? ['127.0.0.1', 'localhost'] : [])]; // port 80 goes unnamed
  const policy = solo ? { serve: (req, res) => !mine.includes(req.headers.host) && (res.writeHead(421).end(), true) } : {};
  const { http, rooms } = createApp(env, policy);
  http.listen(port, host, () => console.log(`NASC Rooms is listening on http://${host}:${port}`));
  let empty = 0;
  if (solo) setInterval(() => (rooms.rooms.size ? (empty = 0) : ++empty > 1 && process.exit(0)), 60_000);
}

// nasc-rooms invite: the invitation for the room this computer started last, to send to someone: its code,
// its server and what they type (invitation, in rooms.js). With email, and only for a person at a
// terminal, the computer's email app is asked to open a new message with it written: nothing is sent.
async function invite(email = own.includes('--email')) {
  const [code, saved] = lastRoom();
  const server = serverOf(saved);
  if (LOOPBACK.includes(new URL(server).hostname))
    fail(
      `Room ${code} is on this computer only, so nobody on another computer can join it. To invite someone, ` +
      `run a room server they can reach (${COMMAND} serve --host with this computer's address) ` +
      `and start the room there with ${COMMAND} start --server and that address.`,
    );
  const res = await fetch(`${server}/api/rooms/${code}`).catch(() => null);
  if (!res) fail(`No room server answered at ${server}.`);
  if (!res.ok) fail(res.status === 404 ? `Room ${code} has ended. Start a new one with ${COMMAND} start.` : `The room server at ${server} refused (${res.status}).`);
  const { subject, body } = invitation(code, server, (await res.json().catch(() => ({}))).state?.share);
  console.log(`${subject}\n\n${body}`);
  if (!email) return;
  const link = `mailto:?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
  const opened = process.stdout.isTTY && runningIn === undefined && link.length < LINK_MAX && openUrl(link);
  console.log(opened ? '\nNASC Rooms asked your email app to open a new message with this written. Add who it goes to and send it yourself.' : '\nNo email app was opened. Copy the lines above into a message yourself.');
}

// nasc-rooms install, and the program from the release opened with no words by a double-click, which Windows gives a
// console window of its own titled with the program's own path (`clicked`; from a terminal the title is the terminal's):
// installs this program for this account by install.ps1's own steps, run from the copy this program carries, with this
// file in place of the download, so the two cannot drift. Run again, it updates or repairs. After a double-click it then
// starts the installed program's page with no console window, as the Start Menu entry does, hands it what the installer
// said, and this window closes.
async function install(clicked) {
  if (process.platform !== 'win32') fail(`${COMMAND} install is for Windows. On a Mac or Linux, run: curl -fsSL ${OFFICIAL}/install.sh | sh`);
  // From source, only the suite's stand-in is installed: an npm install updates with npm.
  const from = singleProgram ? process.execPath : process.env.NASC_ROOMS_TEST_FROM;
  if (!from) fail(`${COMMAND} install installs the NASC Rooms program from the release. This one runs with npm, which updates it: npm.cmd i -g nasc-rooms`);
  // PowerShell 7's module path would lead Windows PowerShell to modules it cannot load (see check).
  const env = { ...process.env, PSModulePath: undefined, NASC_ROOMS_FROM: from, NASC_ROOMS_INSTALLER: readFileSync(new URL('../public/install.ps1', import.meta.url), 'utf8') };
  if (singleProgram) for (const k of Object.keys(env)) if (k.startsWith('NASC_ROOMS_TEST_')) delete env[k];
  const r = spawnSync(POWERSHELL, ['-NoProfile', '-NonInteractive', '-Command', 'iex $env:NASC_ROOMS_INSTALLER'], { env, encoding: 'utf8', windowsHide: true });
  console.log(`${r.stdout ?? ''}${r.stderr ?? ''}`.trim());
  if (r.status !== 0) {
    if (r.error) console.error(`NASC Rooms could not run Windows PowerShell, which installs it, so nothing was installed: ${r.error.message}`);
    process.exitCode = 1;
    if (clicked) await enter();
    return;
  }
  if (!clicked) return;
  const dir = env.NASC_ROOMS_TEST_DIR || join(process.env.LOCALAPPDATA, 'Programs', 'NASC Rooms');
  const [exe, words] = singleProgram ? [join(dir, 'nasc-rooms.exe'), []] : [process.execPath, cliArgs]; // from source, this same program
  startHidden(exe, [...words, 'open', '--hidden'], dir, { ...process.env, NASC_ROOMS_INSTALLED: r.stdout });
  console.log('NASC Rooms: its page opens in your browser now, and this window closes.');
}

// For check: the lines that say so when the program and an npm copy are both installed, none otherwise. Typing nasc-rooms
// runs the one whose folder comes first on the PATH: on Windows the computer's, then this account's, as stored for new
// terminals, since this one's can differ. Added last, as they may be on no PATH: this program's own folder, and install.sh's.
// In the suite NASC_ROOMS_TEST_PATH stands in for all of it. The program carries Node, and npm's command is a small file.
function twoCopies(quiet) {
  const windows = process.platform === 'win32';
  const stored = () => spawnSync(POWERSHELL, ['-NoProfile', '-NonInteractive', '-Command', "[Console]::OutputEncoding = [Text.Encoding]::UTF8; 'Machine', 'User' | ForEach-Object { [Environment]::GetEnvironmentVariable('Path', $_) }"], quiet).stdout?.trim().replace(/\r?\n/g, ';');
  const path = (!singleProgram && process.env.NASC_ROOMS_TEST_PATH) ||
    [(windows && stored()) || process.env.PATH, singleProgram ? dirname(process.execPath) : '', windows ? '' : join(homedir(), '.local', 'bin')].join(delimiter);
  const dirs = path.split(delimiter).map((d) => d.trim().replace(/^"(.*)"$/, '$1')).filter(isAbsolute).map((d) => resolve(d));
  const size = (...f) => {
    try {
      return statSync(join(...f)).size;
    } catch {
      return 0;
    }
  };
  const small = (n) => n > 0 && n < 1e6;
  const program = dirs.find((d) => size(d, windows ? 'nasc-rooms.exe' : 'nasc-rooms') >= 1e6);
  const npm = dirs.find((d) => small(size(d, windows ? 'nasc-rooms.cmd' : 'nasc-rooms')) && size(d, windows ? '.' : '../lib', 'node_modules', 'nasc-rooms', 'package.json'));
  if (!program || !npm) return [];
  return [
    `NASC Rooms is installed twice: the program in ${program}, and an npm copy in ${npm}. In a new terminal, nasc-rooms runs ${dirs.indexOf(npm) < dirs.indexOf(program) ? 'the npm copy' : 'the program'}.`,
    `To remove the npm copy: ${windows ? 'npm.cmd' : 'npm'} uninstall -g nasc-rooms --prefix "${windows ? npm : dirname(npm)}"`,
  ];
}

// nasc-rooms check: which of the tools are on this computer, each one's version next to the one the
// release was run with, and what it does in a room. It asks each tool for its version and nothing
// else: no chat starts, no room is joined and nothing is written, so an AI may run it too.
// Also where npm puts global packages, as npm itself says, run by its full path with no shell: npm.cmd would need one
// on Windows, so node runs the npm-cli.js beside it, as npm.cmd does. --logs-max=0 keeps npm from writing its log of
// the run. And on Windows, whether Windows PowerShell would refuse npm's PowerShell scripts for npm and nasc-rooms:
// its policy for this account, read by its full path and changing nothing. A policy an outer PowerShell set for its
// own run (PSExecutionPolicyPreference) is not the person's, so it is left out. So is the module path PowerShell 7
// sets for what it starts (PSModulePath): Windows PowerShell would load PowerShell 7's own copy of the module that
// reads the policy, fail, and answer nothing. In the suite NASC_ROOMS_POLICY stands in for PowerShell's answer.
function check() {
  const node = process.versions.node;
  const lines = [];
  const quiet = { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 10_000, windowsHide: true };
  if (singleProgram) {
    lines.push(`NASC Rooms is installed at ${process.execPath}. It includes Node ${node}.`);
  } else {
    lines.push(`Node ${node}: ${Number(node.split('.')[0]) >= 22 ? 'fine' : 'too old'}. NASC Rooms needs 22 or newer.`);
    const npm = onPath('npm');
    const prefixArgs = ['prefix', '-g', '--logs-max=0'];
    const asked = npm && (/\.(cmd|bat)$/i.test(npm) ? spawnSync(process.execPath, [join(npm, '..', 'node_modules', 'npm', 'bin', 'npm-cli.js'), ...prefixArgs], quiet) : spawnSync(npm, prefixArgs, quiet));
    const prefix = asked?.status === 0 && asked.stdout.trim();
    lines.push(prefix ? `npm i -g puts packages under ${slash(prefix)}, and their commands in ${slash(process.platform === 'win32' ? prefix : join(prefix, 'bin'))}.` : 'npm: not found, or it did not say where it puts global packages.');
  }
  lines.push('NASC Rooms itself needs no admin rights.', ...twoCopies(quiet));
  if (!singleProgram && process.platform === 'win32') {
    const policy = process.env.NASC_ROOMS_POLICY ?? spawnSync(
      POWERSHELL, ['-NoProfile', '-NonInteractive', '-Command', 'Get-ExecutionPolicy'],
      { ...quiet, env: { ...process.env, PSExecutionPolicyPreference: undefined, PSModulePath: undefined } },
    ).stdout?.trim();
    lines.push(
      !/^[A-Za-z]{1,20}$/.test(policy ?? '')
        ? 'Whether Windows PowerShell blocks the npm and nasc-rooms scripts could not be read. If it says running scripts is disabled, type npm.cmd and nasc-rooms.cmd, or use Command Prompt.'
        : /^(Restricted|AllSigned|Undefined)$/i.test(policy)
          ? `Windows PowerShell blocks the npm and nasc-rooms scripts here (execution policy ${policy}). Type npm.cmd and nasc-rooms.cmd in their place, or use Command Prompt.`
          : `Windows PowerShell runs the npm and nasc-rooms scripts here (execution policy ${policy}).`,
    );
  }
  let found = 0;
  for (const [t, name] of Object.entries(TOOLS)) {
    const v = version(t);
    if (v === undefined) {
      lines.push(`${name}: not found on this computer.`);
      continue;
    }
    found++;
    const [have, tested] = [v, TESTED[t]].map((x) => x.split('.').slice(0, 2).join('.')); // the first two numbers
    const fit = !v
      ? 'found, but its version could not be read.'
      : older(have, tested)
        ? `found, but older than the ${TESTED[t]} NASC Rooms was tested with. Update it before you join.`
        : t === 'claude' && older(v, CLAUDE_MIN)
          ? `found, but older than ${CLAUDE_MIN}, the first Claude Code that blocks a tool call when NASC Rooms' guard cannot run. A join refuses it: update it first.`
          : older(tested, have)
            ? `found, and newer than the ${TESTED[t]} NASC Rooms was tested with, so one of its hooks may have changed.`
            : `found. Tested with ${TESTED[t]}.`;
    let more = '';
    if (t === 'copilot') more = ' Room messages wake it once you let Copilot launch its extension, named nascrooms.';
    else if (t === 'codex') more = " The first join in a folder asks you to trust the folder, then NASC Rooms' hooks.";
    else if (t === 'devin') {
      more = isBuiltin('node:sqlite')
        ? ' Room messages wake it when idle. While it waits for them it shows as working, and what you type still runs within about a second.'
        : ' Room messages do not wake it with this Node, which has no node:sqlite: it reads the room when you ask.';
    }
    lines.push(`${name}${v && ` ${v}`}: ${fit}${more}`);
  }
  console.log(
    [
      'NASC Rooms check: the AI tools on this computer that NASC Rooms can open.',
      ...lines.map((l) => `  ${l}`),
      found ? 'A tool that was found shares what you type in it and its answers with the room.' : 'None of them was found. Install one, then run this again.',
      'This reads versions and starts no chat, so it cannot show that a hook still fires. A join does: a chat that never connected is named when it closes.',
    ].join('\n'),
  );
  if (!found) process.exitCode = 1;
}

const USAGE = `nasc-rooms join [CODE] [--server URL | --local] [--name NAME] [--tool claude|codex|opencode|copilot|devin] [--guest] [--app] [--ignore-page]
                                                  join the room and open your AI tool in this folder, already in it
                                                  with no CODE: the room nasc-rooms start started last on this machine
                                                  with a CODE and no --server, and for start: the official hosted
                                                  server, ${new URL(OFFICIAL).host}, or the one NASC_ROOMS_SERVER
                                                  names. --local: this computer only
                                                  --guest: for rooms with strangers. Empty folder, room tools only
                                                  --app: for a chat in the Codex desktop app, or with --tool claude
                                                  in the Claude Code desktop app's Code tab. Sets this folder up,
                                                  shows a line to paste into a new chat there, and waits
                                                  --ignore-page: room_read gives your AI only what joined
                                                  chats post and the server's notices, no message typed on
                                                  the room page, where anyone with the code can type any name
                                                  Your tool's own flags after --, bypass among them, pass
                                                  through with a warning
nasc-rooms start [same options] [--wake everyone|people|quiet] [--post] [--voice] [--voice-notes]
                                                  start a room, show its page link, and the same
                                                  --wake: who the room wakes. everyone (the default) costs
                                                  the most: every message is a paid turn on every AI
                                                  --post: a post room. Nothing is shared by itself: each AI
                                                  posts to the room only when its person asks. Every chat
                                                  that joins follows the room's mode
                                                  --voice: start the room with voice on
                                                  --voice-notes: start with voice and voice notes on (where
                                                  the server has a speech model)
                                                  --local: the room stays on this computer. With no server
                                                  answering on 127.0.0.1, starts one there
                                                  NASC_ROOMS_PASS: a pass, sent only to the server it names
nasc-rooms serve [--port ${DEFAULT_PORT}] [--host 127.0.0.1] [--solo]
                                                  run a room server
                                                  --solo: stop once it holds no rooms, as nasc-rooms start's does
nasc-rooms undo [--dir FOLDER] [--all]            after a crash: remove NASC Rooms' files from a folder,
                                                  and with --all from NASC_ROOMS_HOME too
nasc-rooms invite [--email]                       show an invitation to the room nasc-rooms start started last here, to
                                                  send to someone. --email: open your email app with it written
nasc-rooms check                                  say which AI tools on this computer NASC Rooms can open, each one's
                                                  version, and what it does in a room. Starts no chat
nasc-rooms open                                   ask what nasc-rooms alone asks on a page in your browser, shown by
                                                  this computer only, then run the start or join here
nasc-rooms install                                on Windows: install this program for your account, as the installer
                                                  does, with nasc-rooms:// links and a Start Menu entry. Again: update
nasc-rooms --version                              say which NASC Rooms this is
nasc-rooms start asks first when a room from this computer is still open: add a tool to it, or start a new one. --new skips that.
--tool takes several with commas, for example --tool claude,codex: the first opens here, each other in a new terminal.
Anything after -- goes to the AI tool, for example: nasc-rooms join CODE -- --continue`;

if (cmd === 'serve') await serve();
else if (cmd === 'start') await joinRoom(...((await openRoom()) ?? []));
else if (cmd === 'join' && TYPED_CODE.test(own[0] ?? '')) await joinRoom(own[0].toUpperCase());
// With no code, the last room. A code anywhere but first is refused, never passed over.
else if (cmd === 'join' && own.every((w, i) => w.startsWith('--') || ['--server', '--name', '--tool', '--wake'].includes(own[i - 1]))) await joinRoom(...lastRoom());
// A word that is no room code, or a code where none can go: one line on what was wrong, not the whole list.
else if (cmd === 'join') {
  const stray = own.find((w, i) => !w.startsWith('--') && !['--server', '--name', '--tool', '--wake'].includes(own[i - 1]));
  fail(
    TYPED_CODE.test(stray)
      ? `${stray} is not where a room code goes. Put the code right after join, as in: ${COMMAND} join ${stray} --tool claude`
      : `Not a room code: ${stray}. A room code is 12 letters and numbers, typed with no spaces, as in: ${COMMAND} join ABCD2345EFGH`,
  );
} else if (cmd === 'open') await openLink(rest); // the words as they came, read by none of the flag parsing above
else if (cmd === 'undo') await undo(HOME, flag('dir'), own.includes('--all'), readRecent, leave);
else if (cmd === 'check') check();
else if (cmd === 'invite') await invite();
else if (cmd === 'install') await install(false);
else if (cmd === '--version' || cmd === '-v') console.log(VERSION);
// Only the program from the release: from source, node's own console can carry node's path as its title (the suite's
// does), so there only the suite's NASC_ROOMS_TEST_CLICKED asks for it.
else if (!cmd && process.platform === 'win32' && runningIn === undefined && (singleProgram || process.env.NASC_ROOMS_TEST_CLICKED) && process.title.toLowerCase() === process.execPath.toLowerCase()) await install(true);
else if (!cmd && process.stdin.isTTY && process.stdout.isTTY && runningIn === undefined) await guide({ check, invite, usage: USAGE });
else {
  console.log(USAGE);
  process.exitCode = cmd && !['help', '--help', '-h'].includes(cmd) ? 1 : 0;
}
