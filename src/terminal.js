import { spawn, spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { isAbsolute, join, resolve } from 'node:path';
import { emitKeypressEvents } from 'node:readline';
import { createInterface } from 'node:readline/promises';
import { setTimeout as sleep } from 'node:timers/promises';
import { noProjectFolder, POWERSHELL } from '../hook/hook.mjs';
import { LIMITS, LOOPBACK, OFFICIAL } from './rooms.js';
import { COMMAND, cliArgs, HOME, onPath, has, serverOf, TOOLS, TYPED_CODE } from './cli-env.js';
import { WINDOWS_FOLDER_WINDOW } from './windows-folder.js';
import { post, readRecent, savedRoom, WAKES } from './room-client.js';
import { cleanups, putAllBack, codexTrusts } from './folder.js';
import { singleProgram } from './runtime.js';

// One line typed by a person at a terminal. Ctrl+C there stops the command, and what was written is put back.
export const askLine = async (question) => {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  rl.on('SIGINT', () => process.exit(130));
  const answer = await rl.question(question);
  rl.close();
  return answer;
};

// Keys pressed before a question showed, such as typing meant for the browser, are no answer to it; a console gives them up only in raw mode.
export async function dropTyped(stdin) {
  const drop = () => {};
  stdin.setRawMode?.(true);
  stdin.on('data', drop).resume();
  await sleep(200);
  stdin.off('data', drop).pause();
  stdin.setRawMode?.(false);
}

// Each tool's own flag for running with nothing asked, from its help.
// The guided start and the page pass it after -- when the person picks that.
const NO_ASKING = { claude: '--dangerously-skip-permissions', codex: '--dangerously-bypass-approvals-and-sandbox', opencode: '--auto', copilot: '--allow-all', devin: '--permission-mode=dangerous' };

// The tools a person can pick, for the guided start and the page: each one found on this computer, then the two desktop
// apps. `may` is how much it may do unasked, by the same flags a person can type, so nothing lifts a check the join
// makes; the first row is the join as it always was. A chat in a desktop app is opened there, with that app's own settings.
export function toolChoices() {
  const may = (t) => [
    { key: 'usual', label: 'The usual: it asks you first, as its own settings say or more often', args: [] },
    ...(t === 'claude' ? [{ key: 'guest', label: "Room only: an empty folder, no tools but the room's (for strangers)", args: ['--guest'] }] : []), // Claude Code only for now
    { key: 'unasked', label: 'No asking: it runs anything unasked. Only with people you trust', args: ['--', NO_ASKING[t]] },
  ];
  return [
    ...Object.keys(TOOLS).filter(has).map((t) => ({ key: t, tool: t, label: TOOLS[t], args: ['--tool', t], may: may(t) })),
    { key: 'codex-app', tool: 'codex', label: 'The Codex desktop app: you open the chat there', args: ['--tool', 'codex', '--app'], may: [] },
    { key: 'claude-app', tool: 'claude', label: 'The Claude Code desktop app: you open the chat in its Code tab', args: ['--tool', 'claude', '--app'], may: [] },
  ];
}

// The start or join a person chose. --new: they chose a new room already. `may` comes last, since it can end with -- and the tool's own flag.
export const joinArgs = ({ act, room, tool, name, may, ignorePage }) =>
  [act === 'start' ? 'start' : 'join', ...room, ...tool, ...(name ? ['--name', name] : []), ...(act === 'start' ? ['--new'] : []), ...(ignorePage ? ['--ignore-page'] : []), ...may];

// Runs it as a child in this console, in the folder chosen, so every check in it still applies. This process stops
// reading the keyboard for good first: a read still pending here takes keys meant for the AI tool, which then looks
// frozen. Ctrl+C belongs to the join and its tool from here on. `ipc`: a channel the join reports its room on.
// The words as a person types them: a name with a space in it stays one word.
export const typed = (args) => args.map((a) => (/^[\w./:=@-]+$/.test(a) ? a : `"${a}"`)).join(' ');
export function launch(args, folder, ipc = false, { background = false } = {}) {
  process.stdin.destroy();
  process.on('SIGINT', () => {});
  if (!background) {
    const here = folder === process.cwd();
    console.log(`\nRunning${here ? '' : ` in ${folder}`}: ${COMMAND} ${typed(args)}\nNext time you can type that yourself${here ? '' : ', from that folder'}.`);
    if (args[0] === 'start') console.log(`To bring a second AI tool into this room, open another terminal window and type ${COMMAND} again.`);
    console.log('');
  }
  const env = background ? { ...process.env, NASC_ROOMS_BACKGROUND: '1' } : process.env;
  return spawn(process.execPath, [...cliArgs, ...args], {
    cwd: folder,
    env,
    stdio: [background ? 'ignore' : 'inherit', background ? 'ignore' : 'inherit', background ? 'pipe' : 'inherit', ...(ipc ? ['ipc'] : [])],
  });
}
// A child's exit code, and 1 when it could not start. 'exit', not 'close', which waits for the page's channel too.
// One that is over by now says so no more, so that is asked first.
export const ended = (child) =>
  new Promise((done) => (child.exitCode === null && child.signalCode === null ? child.on('exit', (c) => done(c ?? 1)).on('error', () => done(1)) : done(child.exitCode ?? 1)));

// Starts an AI tool in this terminal and returns when the person closes it.
// The tools are .cmd files on Windows. Those only start through the shell, which quotes nothing for
// us, so an argument that plain quoting cannot carry safely is refused before anything is written. A percent
// sign alone is only a character there: two, with something between them, even across arguments, can name a variable.
export const unsafe = (args) => process.platform === 'win32' && (args.find((a) => /["\r\n]|\\$/.test(a)) || /%[^%]+%/.exec(args.join(' '))?.[0]);
// Ends a desktop join's wait, as Ctrl+C does there (`hold`).
export let stopTool = () => {};
// `closing` runs once the tool is gone, however it went: closed, crashed, killed, or its window shut.
export function run(bin, args, cwd, closing) {
  const close = () => Promise.resolve().then(closing).catch(() => {});
  const full = onPath(bin); // by its full path, never one inside the project folder
  if (!full) {
    process.exitCode = 1;
    return Promise.resolve(console.error(`Could not start ${bin}: it is not on PATH, outside this folder.`)).then(close);
  }
  const child =
    process.platform === 'win32'
      ? spawn(`"${full}" ${args.map((a) => `"${a}"`).join(' ')}`, { stdio: 'inherit', shell: true, cwd })
      : spawn(full, args, { stdio: 'inherit', cwd });
  // Ctrl+C belongs to the AI tool, which uses it to stop a turn. Without this it would end this
  // command and skip the closing steps. Shutting the window ends both, and the steps still run:
  // the files first, since Windows ends the process about ten seconds after the window closes.
  process.removeAllListeners('SIGINT');
  process.on('SIGINT', () => {});
  for (const signal of ['SIGTERM', 'SIGHUP'])
    process.on(signal, () => {
      putAllBack();
      close().finally(() => process.exit(1));
    });
  return new Promise((done) => {
    child.on('error', (e) => {
      process.exitCode = 1;
      console.error(`Could not start ${bin}: ${e.message}`);
      done();
    });
    child.on('exit', (code, signal) => {
      // Preserve non-zero crashes (ignoring normal Ctrl+C exits: SIGINT, 130, Windows 0xC000013A) so open --plan pauses for Enter instead of closing unread.
      if (code && code !== 130 && code !== 3221225786) {
        process.exitCode = code;
        console.error(`\n${bin} exited with code ${code}.`);
      } else if (signal && signal !== 'SIGINT') {
        process.exitCode = 1;
        console.error(`\n${bin} stopped by signal ${signal}.`);
      }
      done();
    });
  }).then(close);
}

// The folder a person picks in the system's own folder window, or null when they cancel or the system has
// no such window to show. The picking is theirs, on their own computer: nothing a room or a web page says
// reaches it. Each system's own program is run by its full path, with no shell, and not waited on, so the page
// nasc-rooms open shows keeps answering; the window goes when this program ends.
// shortcut: not covered by the suite, which must open no window; the Windows one was opened, used and read
// back by hand, and a person's first use of Browse is the check on Mac and Linux.
export function browseFolder() {
  const title = 'NASC Rooms: pick the folder your AI should work in';
  const [bin, args] =
    process.platform === 'win32'
      ? [
          POWERSHELL,
          // Handed over encoded, so no quote in it is read by anything on the way.
          ['-NoProfile', '-STA', '-EncodedCommand', Buffer.from(WINDOWS_FOLDER_WINDOW(title), 'utf16le').toString('base64')],
        ]
      : process.platform === 'darwin'
        ? ['/usr/bin/osascript', ['-e', `POSIX path of (choose folder with prompt "${title}")`]]
        : [onPath('zenity'), ['--file-selection', '--directory', `--title=${title}`]];
  if (!bin) return Promise.resolve(null);
  return new Promise((done) => {
    const child = spawn(bin, args, { stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true });
    cleanups.push(() => child.kill()); // does nothing once it has ended
    let picked = '';
    child.stdout.setEncoding('utf8').on('data', (d) => (picked += d));
    child.on('error', () => done(null));
    child.on('close', (status) => done(status === 0 && picked.trim() ? picked.trim() : null));
  });
}

// The room a join landed in, as a card for a person at a terminal: a mark, a box of facts, and the lines
// to type next. Colour only adds to it (NO_COLOR turns it off), the box goes when the window is too
// narrow for it, and a console that may not draw line characters gets plus, minus and bar.
function card({ beta, rows, under }) {
  const colour = !('NO_COLOR' in process.env);
  const paint = (n, s) => (colour ? `\x1b[${n}m${s}\x1b[0m` : s);
  const fine = process.platform !== 'win32' || process.env.WT_SESSION || process.env.TERM_PROGRAM;
  const [tl, tr, bl, br, h, v, dot, sq] = fine ? ['\u256d', '\u256e', '\u2570', '\u256f', '\u2500', '\u2502', '\u25cf', '\u25a0'] : ['+', '+', '+', '+', '-', '|', '(o)', '[#]'];
  const label = (pairs) => Math.max(...pairs.map(([k]) => k.length)) + 3;
  const wide = Math.max(40, ...rows.map(([, val]) => label(rows) + val.length)) + 4;
  const boxed = wide + 4 <= (process.stdout.columns || 80);
  const fact = ([k, val], pad) => `${paint(2, k.padEnd(pad))}${k === 'Room' ? paint(1, val) : val}`;
  const width = (k, val, pad) => pad + val.length; // what a fact takes on screen, without its colour codes
  return [
    `  ${paint('38;5;204', dot)}${paint('38;5;80', sq)}  ${paint(1, 'NASC Rooms')}${beta ? paint(2, '   beta') : ''}`,
    '',
    ...(boxed ? [`  ${paint(2, tl + h.repeat(wide) + tr)}`] : []),
    ...rows.map((r) => (boxed ? `  ${paint(2, v)}  ${fact(r, label(rows))}${' '.repeat(wide - 2 - width(...r, label(rows)))}${paint(2, v)}` : `  ${fact(r, label(rows))}`)),
    ...(boxed ? [`  ${paint(2, bl + h.repeat(wide) + br)}`] : []),
    '',
    ...under.map((u) => `  ${fact(u, label(under))}`),
  ].join('\n');
}

// Opens another terminal on this computer that runs this command again, in a folder: a new tab in
// Windows Terminal when this is one, else a console window of its own (`openTerminal`). Full paths.
// shortcut: Windows only, other systems get the line to type; add them when one is run live.
// The suite sets NASC_ROOMS_TABS=off, since it must open no window.
function openTab(args, dir) {
  if (process.platform !== 'win32' || process.env.NASC_ROOMS_TABS === 'off') return false;
  const argv = [process.execPath, ...cliArgs, ...args];
  // Windows Terminal reads a semicolon as the end of its own command. Without its folder there is no full path to it.
  const wt = process.env.LOCALAPPDATA && join(process.env.LOCALAPPDATA, 'Microsoft', 'WindowsApps', 'wt.exe');
  if (
    wt && process.env.WT_SESSION &&
    ![dir, ...argv].some((a) => a.includes(';')) &&
    spawnSync(wt, ['-w', '0', 'new-tab', '--title', 'NASC Rooms', '-d', dir, ...argv], {
      stdio: 'ignore', windowsHide: true, timeout: 15_000
    }).status === 0
  ) return true;
  // This program in a console window of its own. No command shell reads the folder or the address, so an ampersand,
  // caret or percent sign in one is only a character.
  return Boolean(openTerminal(args, dir));
}

// Windows' own programs, by their full paths.
const system32 = (file) => join(process.env.SystemRoot || 'C:\\Windows', 'System32', file);
// Starts a Windows program as a double-click does, through the shell, by rundll32: on Windows 11 here the one way found
// to give it a console window of its own which is also its input and output. A child node starts detached gets no
// console at all, and one started from a program with none gets a window whose input and output are not that window.
// Each argument reaches the program exactly as given, quotes, spaces, ampersands and percent signs included. Detached,
// so rundll32 is not ended with this program, as Windows ends a child that is not, before it has started anything.
// rundll32 has no window of its own, and ShellExec_RunDLL hands the program it starts rundll32's own show state: started
// hidden, the program's console window is made hidden too. So only `hide`, for conhost --headless, which shows nothing
// either way, starts it hidden.
const shellStart = (file, args, cwd, env, hide = false) => {
  const child = spawn(system32('rundll32.exe'), ['shell32.dll,ShellExec_RunDLL', file, ...args], { cwd, env, stdio: 'ignore', windowsHide: hide, detached: true });
  child.unref();
  return child;
};
// A word for sh, in single quotes, so nothing in it is read by the shell.
const shWord = (s) => `'${s.replaceAll("'", "'\\''")}'`;
// The .command file a Mac's Terminal runs for openTerminal: it removes itself, takes the NASC_ROOMS_HOME this program
// has (Terminal starts a shell with its own environment, in the home folder), goes to the folder and runs the words,
// every one quoted.
export const commandFile = (argv, cwd, home) =>
  `#!/bin/sh\nrm -f "$0"\n${home ? `export NASC_ROOMS_HOME=${shWord(home)}\n` : ''}cd ${shWord(cwd)} && exec ${argv.map(shWord).join(' ')}\n`;
// This program, run again with `args` in a terminal window of its own, in `cwd`: on Windows a console window (shellStart),
// on Linux the system's terminal, x-terminal-emulator, and on macOS Terminal, given a .command file only this account
// can read and run, by /usr/bin/open (which needs no permission to control Terminal, as a script telling it would). The
// child, or undefined where no terminal can be opened. The suite (NASC_ROOMS_TABS=off) runs it as a plain child instead,
// in no window. Not waited on.
// shortcut: Linux and macOS not run live yet, only Windows; Linux with no x-terminal-emulator (as on Fedora) gets the
// line to type. Add others when one is run.
export function openTerminal(args, cwd) {
  const argv = [process.execPath, ...cliArgs, ...args];
  let child;
  if (process.env.NASC_ROOMS_TABS === 'off') child = spawn(argv[0], argv.slice(1), { cwd, stdio: 'inherit' });
  else if (process.platform === 'win32') child = shellStart(argv[0], argv.slice(1), cwd);
  else if (process.platform === 'darwin') {
    const file = join(HOME, 'launch', `run-${randomBytes(8).toString('hex')}.command`);
    writeFileSync(file, commandFile(argv, cwd, process.env.NASC_ROOMS_HOME && HOME), { mode: 0o700, flag: 'wx' });
    child = spawn('/usr/bin/open', ['-a', 'Terminal', file], { stdio: 'ignore' });
  } else {
    const term = onPath('x-terminal-emulator');
    if (!term) return undefined;
    // Debian's rule: -e, then the program and its words. A terminal that runs it from a server of its own may not pass
    // this environment on, so NASC_ROOMS_HOME, where the window looks for the file, goes in by env.
    const home = process.env.NASC_ROOMS_HOME ? ['/usr/bin/env', `NASC_ROOMS_HOME=${HOME}`] : [];
    child = spawn(term, ['-e', ...home, ...argv], { cwd, stdio: 'ignore', detached: true });
    child.unref();
  }
  child.on('error', () => {});
  return child;
}
// A program with no console window at all: on Windows conhost.exe in its headless mode, elsewhere detached with stdio
// ignored. The suite runs the program itself in its place.
export function startHidden(exe, args, cwd, env) {
  // This program ends before it: a child not detached would end with it on Windows. Through the shell it is not this
  // program's child at all.
  const child = process.env.NASC_ROOMS_TABS === 'off'
    ? spawn(exe, args, { cwd, env, stdio: 'inherit', detached: true })
    : process.platform === 'win32'
      ? shellStart(system32('conhost.exe'), ['--headless', exe, ...args], cwd, env, true)
      : spawn(exe, args, { cwd, env, stdio: 'ignore', detached: true });
  child.on('error', () => {});
  child.unref();
  return child;
}

// A small page of its own that says one line, as text.
export const messagePage = (text) =>
  `<!doctype html><meta charset="utf-8"><meta name="referrer" content="no-referrer"><title>NASC Rooms</title><h1>NASC Rooms</h1><p>${text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`)}</p>\n`;
// Says a line to a person who has no terminal to read it in and no page to read it on: a plain message box on Windows,
// a desktop notification through notify-send on Linux where there is one, and elsewhere, as on macOS, where the app
// that starts this program shows nothing it prints, a small page in the browser, from a file in NASC_ROOMS_HOME/launch
// that the next such line replaces. The text goes to PowerShell encoded, so no quote in it is read by anything on the
// way. Resolves once it is shown, on Windows once it is closed. The suite opens no window: there the line goes only
// where it was printed.
export function alertPerson(text) {
  if (process.env.NASC_ROOMS_TABS === 'off') return Promise.resolve();
  let child;
  if (process.platform === 'win32') {
    const quoted = `'${text.replace(/['\u2018\u2019\u201a\u201b]/g, '$&$&')}'`; // PowerShell reads the curly ones as quotes too
    const script = `Add-Type -AssemblyName System.Windows.Forms; [void][System.Windows.Forms.MessageBox]::Show(${quoted}, 'NASC Rooms', 'OK', 'Information', 'Button1', 'DefaultDesktopOnly')`;
    child = spawn(POWERSHELL, ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')], { stdio: 'ignore', windowsHide: true });
  } else if (process.platform === 'linux' && onPath('notify-send')) child = spawn(onPath('notify-send'), ['NASC Rooms', text], { stdio: 'ignore' });
  else {
    try {
      const file = join(HOME, 'launch', 'message.html');
      mkdirSync(join(HOME, 'launch'), { recursive: true, mode: 0o700 });
      writeFileSync(file, messagePage(text), { mode: 0o600 });
      openUrl(file);
    } catch {} // nothing more can be shown
    return Promise.resolve();
  }
  return new Promise((done) => child.on('exit', done).on('error', done));
}

// Hands a link to this computer, which opens the app registered for it. No shell: the link is one argument.
// shortcut: not covered by the suite, which must open no window; a person's first run of --app is its check.
export function openUrl(url) {
  const [bin, args] =
    process.platform === 'win32'
      ? [join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'rundll32.exe'), ['url.dll,FileProtocolHandler', url]]
      : process.platform === 'darwin'
        ? ['/usr/bin/open', [url]]
        : [onPath('xdg-open'), [url]];
  return Boolean(bin) && spawnSync(bin, args, { stdio: 'ignore', windowsHide: true, timeout: 15_000 }).status === 0;
}

// A desktop join's terminal has no tool in it, so for a person it shows the room and keeps it current:
// who is in it, whether each chat has connected, the time left. Keys: a opens another terminal that
// joins this room, m shows the first message, Ctrl+C leaves. Names come from the server, which may be
// anyone's, so control characters are dropped before they reach the terminal. Returns what stops it.
// While Codex does not trust the folder's hooks (`trust` false), the chat is not opened yet: the view says to
// trust them, looks at Codex's settings every two seconds, and opens the chat (`open`) once they are, or once
// it can no longer tell, which then shows both steps. A chat in the Claude app (`claude`) has no hooks to trust there.
function liveView({ room, key: seatKey, server, dir, prompt, record, opened, trust, open, page, claude, posting, news, ignorePage }) {
  const clean = (s) => String(s).replace(/\p{Cc}/gu, '').slice(0, 60);
  const again = `${COMMAND} join ${room}${server === OFFICIAL ? '' : ` --server ${server}`}${ignorePage ? ' --ignore-page' : ''}`;
  let last;
  let note = '';
  let stopped = false;
  let message = trust !== false && !opened; // a message sent before the hooks are trusted shares nothing
  // A record already taken means a chat connected, pasted by hand: no second chat is opened then.
  const watch =
    trust === false &&
    setInterval(() => {
      if (!existsSync(record)) return clearInterval(watch);
      const now = codexTrusts(dir);
      if (now === false) return;
      clearInterval(watch);
      trust = now;
      opened = open();
      message = !opened;
      draw();
    }, 2000);
  // The one thing to do next in the app, while no chat there has taken the first message. Trust unknown: both steps.
  const next = () => {
    if (claude) {
      const step = opened
        ? 'press Enter in the new Code session it opened, to send the first message (press m to see it).'
        : 'open a new session in its Code tab, in this folder, and send the first message, shown below.';
      return [`  Next, in the Claude app: ${step}`, '  Choose Trust workspace if the app asks.'];
    }
    if (trust === false) return [
      '  Next, in the Codex app: open Settings, then Hooks. Under From Projects this folder shows 4 need',
      '  review. Open it and trust them. Then this window opens the chat, or shows the first message to send.',
    ];
    if (trust) {
      const step = opened
        ? 'press Enter in the new chat it opened, to send the first message (press m to see it).'
        : 'open a new chat in this folder and send the first message, shown below.';
      return [`  Next, in the Codex app: ${step}`];
    }
    return [
      '  Waiting for the chat in the Codex app. Two steps there:',
      '  1. Once per folder: open Settings, then Hooks. Under From Projects this folder shows 4 need',
      `     review. Open it and trust them. Until then the chat answers you but ${posting ? 'is not woken by the room' : 'shares nothing'}.`,
      '  2. Open a new chat in this folder and send the first message (press m to see it).',
    ];
  };
  // The room is asked for every ten seconds, with the chat's key, so it counts for this chat and not against the 60
  // lookups a minute the official server allows everyone behind an address without one. A key press redraws what is
  // already known.
  let s;
  const look = async () => {
    const r = await post(`${server}/api/rooms/${room}/look`, { key: seatKey }, 4000).catch(() => null);
    const body = await r?.json().catch(() => null);
    const now = r?.ok ? body?.state : undefined;
    if (now && typeof now === 'object') s = now;
    draw();
  };
  const draw = () => {
    if (!s || stopped) return;
    try {
      paint();
    } catch {} // an answer in a shape this cannot draw leaves the last screen up
  };
  const paint = () => {
    const chats = (Array.isArray(s.chats) ? s.chats : []).filter((c) => c && typeof c === 'object' && typeof c.name === 'string');
    const text = [
      card({
        beta: server === OFFICIAL,
        rows: [
          ['Room', room.match(/.{4}/g).join(' ')],
          ...(s.share === 'post' ? [['Shares', 'only what an AI is asked to post']] : []),
          ...(Number.isFinite(s.limit?.endsIn) ? [['Ends', `in ${Math.max(1, Math.ceil(s.limit.endsIn / 60_000))} min`]] : []),
          ['In it', String(chats.length)],
        ],
        under: chats.length ? chats.map((c) => [clean(c.name), `${clean(c.tool)}, ${c.connected ? 'connected' : 'not connected yet'}`]) : [['Nobody', 'is in the room']],
      }),
      // The card a start printed is cleared with the screen, and the room's lock and close are on this page.
      ...(page ? ['', `  Room page   ${page}`] : []),
      ...(news ? ['', `  ${news}`] : []), // the join's line about a newer NASC Rooms, which the cleared screen lost
      '',
      // What to do in the app, until a chat there takes the first message.
      ...(existsSync(record) ? [...next(), ''] : []),
      ...(note ? [note, ''] : []),
      '  a  add a tool to this room    m  show the first message    Ctrl+C  leave the room',
      ...(message ? ['', prompt] : []),
    ].join('\n');
    if (text === last) return;
    last = text;
    process.stdout.write(`\x1b[H\x1b[2J${text}\n`);
  };
  const key = (d) => {
    // A key arrives alone. Pasted text, such as the first message, arrives together and is not keys.
    if (String(d).replace(/[\r\n]/g, '').length > 1) return;
    for (const k of String(d)) {
      if (k === '\x03') return stopTool(); // the keyboard is read a key at a time here, so Ctrl+C arrives as a key
      if (k === 'a') note = openTab(['join', room, '--server', server, ...(ignorePage ? ['--ignore-page'] : [])], dir) ? '  A new terminal opened to add a tool.' : `  To add a tool, open another terminal in this folder and type: ${again}`;
      if (k === 'm') message = !message;
    }
    draw();
  };
  try {
    process.stdin.setRawMode?.(true);
  } catch {}
  process.stdin.on('data', key);
  const timer = setInterval(look, 10_000);
  look();
  return () => {
    stopped = true;
    clearInterval(timer);
    clearInterval(watch);
    process.stdin.off('data', key);
    try {
      process.stdin.setRawMode?.(false);
      process.stdin.unref?.(); // a keyboard that was read must not hold this command open
    } catch {}
  };
}

// For a chat the person opens in a desktop app: no tool to start here. Holds the chat's seat, with the
// folder set up, until the person presses Ctrl+C, closes this window or ends its input, or until the
// room is gone or this chat leaves it. Then the same closing steps run as for a tool that was closed.
function hold(closing, roomGone, before, { background = false, pollMs = 15_000 } = {}) {
  return new Promise((done) => {
    let ended = false;
    const end = (why) => {
      if (ended) return;
      ended = true;
      clearInterval(watch);
      if (!background) process.stdin.pause(); // or the keyboard would hold this command open
      if (typeof why === 'string') console.log(why);
      before();
      putAllBack(); // the files first, since Windows ends the process about ten seconds after its window closes
      Promise.resolve().then(closing).catch(() => {}).finally(done);
    };
    const watch = setInterval(async () => (await roomGone()) && end('NASC Rooms: this chat is out of its room. The room ended, the chat left, or the room server stopped answering.'), pollMs);
    stopTool = end;
    process.removeAllListeners('SIGINT');
    for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(signal, end);
    if (!background) process.stdin.on('end', end).on('error', end).resume();
  });
}

const isFolder = (p) => {
  try {
    return statSync(p).isDirectory();
  } catch {
    return false;
  }
};

// Folders of earlier joins that a join may still use, other than this one.
export const recentFolders = () => readRecent().filter((f) => isAbsolute(f) && isFolder(f) && !noProjectFolder(f) && resolve(f) !== process.cwd());
// What is wrong with a folder a person typed or picked, or null when a join may use it.
export const folderProblem = (p) =>
  !isAbsolute(p) || !isFolder(p)
    ? 'That is not the full path of a folder on this computer.'
    : noProjectFolder(p) ? 'Pick a project folder, not your home folder, one above it or the top of a drive.' : null;

// A folder path as a person typed it: one copied with its quotes, or one that starts with ~, is taken as meant.
const typedPath = (typed) => typed?.replace(/^(["'])(.*)\1$/, '$2').replace(/^~(?=$|[\\/])/, homedir());

// nasc-rooms with nothing after it, typed by a person at a keyboard: a few questions, then the same start or
// join the commands give, run as a child, so every check in them still applies. The person picks the
// folder here, in the terminal: this one, one they joined from before, or a path they type. An AI's
// shell, a script or a pipe gets the list of commands. nasc-rooms open asks the same on a page (page.js).
export async function guide({ check, invite, usage }) {
  const { stdin, stdout } = process;
  // A real terminal gives single keys, so the lists take arrows. Anything else, a terminal that cannot
  // and the suite's pretend one among them, gets the numbered lists, which need only typed lines.
  const keys = typeof stdin.setRawMode === 'function';
  const BACK = -1;
  let rl, closed;
  const reader = () => {
    rl = createInterface({ input: stdin, output: stdout });
    closed = new Promise((done) => rl.once('close', () => done(null)));
    rl.once('SIGINT', () => rl.close()); // Ctrl+C at a question ends the guide, and nothing is started
  };
  if (!keys) reader();
  // One typed line, or null when the input closes. With arrow keys, a reader lives only for its
  // question, so the lists have the keyboard to themselves.
  const ask = async (question) => {
    if (keys) reader();
    const line = await Promise.race([rl.question(question).then((x) => x.trim(), () => null), closed]);
    if (keys) rl.close();
    return line;
  };
  const numbered = async (title, options) => {
    console.log(`\n${title}`);
    options.forEach((o, i) => console.log(`  ${i + 1}  ${o}`));
    for (;;) {
      const n = await ask(`Type a number from 1 to ${options.length}, then Enter: `);
      if (n === null) return null;
      if (/^[1-9]$/.test(n) && Number(n) <= options.length) return Number(n) - 1;
    }
  };
  // The list redraws in place as the choice moves. The row is marked with > as well as shown reversed,
  // so it reads without colour, and a long row is cut to the window, since a wrapped row breaks the redraw.
  const arrows = (title, options) =>
    new Promise((done) => {
      const plain = !stdout.isTTY || 'NO_COLOR' in process.env;
      const wide = Math.max(20, (stdout.columns || 80) - 6);
      const row = (o, on) => {
        const text = `${on ? '> ' : '  '}${o.length > wide ? `${o.slice(0, wide - 3)}...` : o}`;
        return on && !plain ? `\x1b[7m${text}\x1b[0m` : text;
      };
      let at = 0;
      let drawn = 0;
      const draw = () => {
        const lines = [...options.map((o, i) => row(o, i === at)), '  Up and down to move, Enter to choose, Esc to go back'];
        stdout.write(`${drawn ? `\x1b[${drawn}A\x1b[0J` : ''}${lines.join('\n')}\n`);
        drawn = lines.length;
      };
      const end = (value) => {
        stdin.off('keypress', onKey);
        stdin.setRawMode(false);
        stdin.pause();
        // The list folds down to the one row chosen, and the cursor comes back. A question the person backs
        // out of goes whole, its title and the blank line above it too.
        stdout.write(`\x1b[${drawn + (value >= 0 ? 0 : 2)}A\x1b[0J${value >= 0 ? `  ${options[value]}\n` : ''}\x1b[?25h`);
        done(value);
      };
      const onKey = (typed, key = {}) => {
        if (key.ctrl && key.name === 'c') return end(null);
        if (key.name === 'escape') return end(BACK);
        if (key.name === 'return' || key.name === 'enter') return end(at);
        if (/^[1-9]$/.test(typed ?? '') && Number(typed) <= options.length) return end(Number(typed) - 1);
        if (key.name === 'up' || key.name === 'k') at = (at + options.length - 1) % options.length;
        else if (key.name === 'down' || key.name === 'j' || key.name === 'tab') at = (at + 1) % options.length;
        else return;
        draw();
      };
      console.log(`\n${title}`);
      emitKeypressEvents(stdin);
      stdin.setRawMode(true);
      stdin.resume();
      stdout.write('\x1b[?25l');
      stdin.on('keypress', onKey);
      draw();
    });
  const pick = (title, options) => (keys ? arrows(title, options) : numbered(title, options));
  const quit = () => rl?.close();
  if (keys) process.once('exit', () => stdout.write('\x1b[?25h')); // the cursor comes back however this ends

  console.log('NASC Rooms puts the AI chats you open into one room. What you type in one, and what its AI answers you, shows in the others.');
  const last = savedRoom()?.[0];
  const acts = ['start', ...(last ? ['last', 'invite'] : []), 'code', 'check', 'usage'];
  const here = process.cwd();
  const before = recentFolders(); // offered after this one
  const tools = toolChoices();
  let act, room, folder, tool, may;
  // Four steps: what to do, where, with which tool, and how much it may do unasked. Esc at a step goes
  // back to the one before.
  for (let step = 0; step < 4; ) {
    if (step === 0) {
      const n = await pick('What do you want to do?', [
        'Start a room',
        ...(last ? [`Bring another AI tool into the room started last on this computer (${last})`, `Invite someone to that room: email them its code and server`] : []),
        'Join a room someone gave you a code for',
        'Check which AI tools on this computer work with NASC Rooms',
        'Show every command',
      ]);
      if (n === null || n === BACK) return quit();
      act = acts[n];
      if (act === 'check') return quit(), console.log(''), check();
      if (act === 'invite') return quit(), console.log(''), invite(true);
      if (act === 'usage') return quit(), console.log(`\n${usage}`);
      room = [];
      if (act === 'code') {
        let code;
        while (code !== null && !TYPED_CODE.test(code ?? '')) code = await ask('\nThe room code, 12 letters and numbers: ');
        if (code === null) return quit();
        const server = await ask(`The room's server, if it is not ${new URL(serverOf()).host}: its address, or the word local for a room on this computer (Enter to skip): `);
        if (server === null) return quit();
        room = [code.toUpperCase(), ...(server.toLowerCase() === 'local' ? ['--local'] : server ? ['--server', server] : [])];
      }
      if (act === 'start') {
        // Said above the list, in full: the list cuts a long row to the window.
        const host = new URL(serverOf()).host;
        console.log(`\nA room on ${host} can be joined from other computers, and what is shared in it passes through that server. A room on this computer stays on it.`);
        const where = await pick('Where should the room be?', [`On ${host}`, 'On this computer only']);
        if (where === null) return quit();
        if (where === BACK) continue;
        // Fixed for the room's life, and every chat that joins follows it. The first row is the room as it always was.
        const shares = await pick('What should the room share?', ['Everything: what is typed in each chat, and each AI answer', 'Only posts: nothing until a person asks their AI to post']);
        if (shares === null) return quit();
        if (shares === BACK) continue;
        room = [...(where ? ['--local'] : []), ...(shares ? ['--post'] : [])];
      }
      step = 1;
    } else if (step === 1) {
      const offered = [here, ...before];
      const n = await pick('Which folder should your AI work in?', [...offered.map((f) => (f === here ? `This one: ${here}` : f)), "Browse: pick one in this computer's own folder window", 'Another one: type its full path']);
      if (n === null) return quit();
      if (n === BACK) {
        step = 0;
        continue;
      }
      folder = undefined;
      if (n < offered.length) folder = offered[n];
      else {
        // The computer's own folder window, opened by a program of the system by its full path. It comes
        // back with nothing when the person cancels or no such window can be shown: then they pick again.
        const browse = n === offered.length;
        const typed = browse ? ((await browseFolder()) ?? (console.log('No folder was picked.'), '')) : typedPath(await ask('Full path of the folder: '));
        if (typed == null) return quit();
        if (!typed && browse) continue;
        const problem = folderProblem(typed);
        if (problem) console.log(problem);
        else folder = resolve(typed);
      }
      if (folder) step = 2;
    } else if (step === 2) {
      const n = await pick('Which AI tool?', tools.map((c) => (c.may.length ? `${c.label}, opened here in this terminal` : c.label)));
      if (n === null) return quit();
      if (n === BACK) {
        step = 1;
        continue;
      }
      tool = tools[n];
      may = [];
      step = tool.may.length ? 3 : 4; // a chat in a desktop app has no such question here
    } else {
      // Enter alone takes the first row, which changes nothing.
      const n = await pick(`How much may ${TOOLS[tool.tool]} do without asking you?`, tool.may.map((r) => r.label));
      if (n === null) return quit();
      if (n === BACK) {
        step = 2;
        continue;
      }
      may = tool.may[n].args;
      step = 4;
    }
  }
  // A guest chat gets a new empty folder of its own, so the pick does not count.
  if (may[0] === '--guest') folder = here;
  quit();
  stdin.removeAllListeners('keypress');
  process.exitCode = await ended(launch(joinArgs({ act, room, tool: tool.args, may }), folder));
}

// The longest link this command hands the system to open: a desktop app's link holds the first prompt.
export const LINK_MAX = 2000;

// In a post room every post is one a person asked for, so everyone and people wake alike there.
const POST_WAKE = "each post, and each message on the room page, wakes every other AI in the room, and each wake is a paid turn on that person's AI.";
// Only an everyone room wakes the others when a chat joins, in either sharing mode.
const JOIN_WAKE = ' A chat that joins wakes the other AIs too.';

export function showJoin({ app, tool, guest, server, posting, local, whose, more, dir, ignorePage }, { room, shown, mode, admin, limit, news }, notes, timed) {
  const ends = timed && new Date(Date.now() + limit.endsIn).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  const opening = app ? '' : `Opening ${TOOLS[tool]}${guest ? ' as a guest' : ' here'}.`;
  const elsewhere = `${COMMAND} join ${room}${server === OFFICIAL ? '' : ` --server ${server}`}`;
  const mine = ignorePage ? ' --ignore-page' : ''; // another tool of this person's makes the same choice
  const page = admin && `${server}/r/${room}#admin=${admin}`;
  const sharing = [
    posting
      ? 'This is a post room: nothing you type here, and nothing your AI answers, goes to the room by itself. ' +
        'To share something, ask your AI in plain words to post it to the room. ' +
        'It posts what it writes, so read what it says it posted. A paused chat cannot post.'
      : 'From now on, what you type in this chat and each final answer go to everyone in the room. The first prompt, from NASC Rooms, is not shared. Start a message with aside: to keep it and its answer out of the room.',
    ...(ignorePage ? ['Your AI reads only what joined chats post and the room server\'s own notices: a message typed on the room page never reaches it through the room and never wakes it. The room page says so beside your chat.'] : []),
    app ? 'Leave this window open. Press Ctrl+C in it to leave the room and put this folder back.' : 'Close the chat to leave the room.',
  ];
  const wakes = (posting && mode !== 'quiet' ? POST_WAKE : WAKES[mode]) + (mode === 'everyone' ? JOIN_WAKE : '');
  // A person at a terminal gets the room as a card. A script, a pipe or a test gets the same facts as plain lines.
  const lines = process.stdout.isTTY
    ? [
        card({
          beta: server === OFFICIAL,
          rows: [
            ['Room', room.match(/.{4}/g).join(' ')],
            ...(posting ? [['Shares', 'only what an AI is asked to post']] : []),
            ['You', `${shown}, with ${TOOLS[tool]}${guest ? ' as a guest' : ''}`],
            ...(ends ? [['Ends', `${ends}, and this chat leaves the room then`]] : []),
          ],
          // When a code is needed and when it is not, said once, where the room is made.
          under: admin ? [['Add a tool here', `${COMMAND} join${mine}`], ...(local ? [] : [['From elsewhere', elsewhere]]), ['Room page', page]] : [['Add a tool', elsewhere + mine]],
        }) + (opening && `\n\n  ${opening}`) + '\n',
        ...(whose ? [whose] : []),
        `Wake mode ${mode}: ${wakes}`,
        ...notes,
        ...sharing,
      ]
    : [
        `NASC Rooms: joined room ${room} as ${shown} at ${server}.${opening && ` ${opening}`}`,
        ...(page ? [`Room page, with lock and close for you: ${page}`] : []),
        ...(whose ? [whose] : []),
        ...(admin ? [`To bring in another AI tool on this computer, open another terminal and type: ${COMMAND} join${mine} (no code needed here).${local ? '' : ` From any other computer the code is needed: ${elsewhere}`}`] : []),
        `Wake mode ${mode}: ${wakes}`,
        ...notes,
        ...(ends ? [`This room has a time limit: it ends at ${ends}, and this chat leaves the room then.`] : []),
        ...sharing,
      ];
  if (news) lines.push(news);
  console.log(lines.map((l, i) => (i ? `  - ${l}` : l)).join('\n') + '\n');
  // The other tools picked, each in a terminal of its own, joining this same room from this folder.
  for (const m of more) {
    const again = ['join', room, '--server', server, '--tool', m, ...(guest ? ['--guest'] : []), ...(ignorePage ? ['--ignore-page'] : [])];
    console.log(openTab(again, dir) ? `NASC Rooms: opening ${TOOLS[m]} in a new terminal.` : `NASC Rooms: no new terminal was opened for ${TOOLS[m]}. In another terminal, in this folder, type: ${COMMAND} ${again.join(' ')}`);
  }
  return page;
}

export async function desktopSession({ tool, dir, posting, server, ignorePage }, { room, key, news }, { prompt, record, page, closing }) {
  // Each app takes a link that opens a new chat in a folder with its first message typed in, not sent: the
  // Claude app's opens a new session in its Code tab. Only for a person at a terminal or a background desktop
  // join from nasc-rooms open: a script or a test must not open windows. The link holds the folder and the first
  // prompt, which holds no key, and goes to this computer's own handler.
  const background = process.env.NASC_ROOMS_BACKGROUND === '1';
  delete process.env.NASC_ROOMS_BACKGROUND;
  const claude = tool === 'claude';
  const link = claude ? `claude://code/new?folder=${encodeURIComponent(dir)}&q=${encodeURIComponent(prompt)}` : `codex://threads/new?path=${encodeURIComponent(dir)}&prompt=${encodeURIComponent(prompt)}`;
  const open = () => (process.stdout.isTTY || background) && process.env.NASC_ROOMS_TABS !== 'off' && link.length < LINK_MAX && openUrl(link);
  // A Codex chat started before the app trusts the hooks answers but shares nothing, and the app reads hooks only
  // as a chat starts. So for a person the chat opens once Codex's settings show them trusted. Unknown: at once.
  // The Claude app has no review of hooks: it asks to trust the workspace as the first message is sent.
  const person = !background && process.stdin.isTTY && process.stdout.isTTY;
  const trust = person && !claude ? codexTrusts(dir) : undefined;
  const opened = trust !== false && open();
  const appName = claude ? 'the Claude app' : 'the Codex app';
  const session = claude ? 'session in the Code tab of the Claude app' : 'chat in the Codex app';
  const byHand = `open a NEW ${session}${opened ? ' yourself' : ''}, in this folder:\n  ${dir}\n` +
    `and paste this as its first message, all of it:\n\n${prompt}\n${claude ? 'Choose Trust workspace if the app asks.\n' : ''}`;
  if (background && !opened && process.env.NASC_ROOMS_TABS !== 'off') {
    putAllBack();
    await Promise.resolve().then(closing).catch(() => {});
    await alertPerson(`NASC Rooms could not open ${appName} automatically, so nothing was joined. Join from a terminal instead, in ${dir}.`);
    return;
  }
  console.log(
    trust === false
      ? 'NASC Rooms: first trust its 4 hooks in the Codex app: Settings, then Hooks, From Projects, this folder. Then this window opens the chat, or shows the first message to send.\n'
      : opened
        ? `NASC Rooms asked ${appName} to open a new ${claude ? 'Code session' : 'chat'} in this folder ` +
          `with its first message typed in. Press Enter there to send it` +
          `${claude ? ', and choose Trust workspace if it asks' : ''}.\nIf no chat opened, ${byHand}`
        : `Now ${byHand}`,
  );
  // Looked at before the files go: a record still there means no chat in the app ever took it.
  let never = false;
  const view = person ? liveView({ room, key, server, dir, prompt, record, opened, trust, open, page, claude, posting, news, ignorePage }) : undefined;
  const testPoll = !singleProgram && Number(process.env.NASC_ROOMS_TEST_POLL_MS);
  const pollMs = testPoll > 0 ? testPoll : 15_000;
  // A server gone for good never says that the room is over, and a join with no window would wait for it for weeks. Rooms
  // live in their server's memory, so one on this computer that misses every look for 5 minutes took the room with it.
  // Elsewhere the network may be what is down, so there it takes 8 hours of them, the longest a room lasts.
  const patience = (LOOPBACK.includes(new URL(server).hostname) ? 5 * 60_000 : LIMITS.maxAgeMs) / 15_000; // in looks, so sleep does not count
  let missed = 0;
  await hold(
    closing,
    async () => {
      const r = await post(`${server}/api/rooms/${room}/look`, { key }, 5000).catch(() => null);
      if (r?.status === 404) return true; // room ended or this chat left via room_leave
      if (!r?.ok) return ++missed >= patience;
      missed = 0;
      const body = await r.json().catch(() => null);
      return Boolean(body?.state?.limit?.over);
    },
    () => {
      view?.();
      never = existsSync(record);
    },
    { background, pollMs },
  );
  if (never) console.log(`NASC Rooms: no chat in ${appName} took that first message${posting ? ` for room ${room}` : `, so nothing was shared with room ${room}`}.`);
}
