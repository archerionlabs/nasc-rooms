import { spawn, spawnSync } from 'node:child_process';
import { existsSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { isAbsolute, join, resolve } from 'node:path';
import { emitKeypressEvents } from 'node:readline';
import { createInterface } from 'node:readline/promises';
import { noProjectFolder, POWERSHELL } from '../hook/hook.mjs';
import { OFFICIAL } from './rooms.js';
import { COMMAND, cliArgs, onPath, has, serverOf, TOOLS, TYPED_CODE } from './cli-env.js';
import { WINDOWS_FOLDER_WINDOW } from './windows-folder.js';
import { post, readRecent, savedRoom, WAKES } from './room-client.js';
import { putAllBack, codexTrusts } from './folder.js';

// One line typed by a person at a terminal. Ctrl+C there stops the command, and what was written is put back.
export const askLine = async (question) => {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  rl.on('SIGINT', () => process.exit(130));
  const answer = await rl.question(question);
  rl.close();
  return answer;
};

// Each tool's own flag for running with nothing asked, from its help.
// The guided start passes it after -- when the person picks that.
const NO_ASKING = { claude: '--dangerously-skip-permissions', codex: '--dangerously-bypass-approvals-and-sandbox', opencode: '--auto', copilot: '--allow-all', devin: '--permission-mode=dangerous' };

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
  if (!full) return Promise.resolve(console.error(`Could not start ${bin}: it is not on PATH, outside this folder.`)).then(close);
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
    child.on('error', (e) => done(console.error(`Could not start ${bin}: ${e.message}`)));
    child.on('exit', done);
  }).then(close);
}

// The folder a person picks in the system's own folder window, or null when they cancel or the system has
// no such window to show. The picking is theirs, on their own computer: nothing a room or a web page says
// reaches it. Each system's own program is run by its full path, with no shell.
// shortcut: not covered by the suite, which must open no window; the Windows one was opened, used and read
// back by hand, and a person's first use of Browse is the check on Mac and Linux.
function browseFolder() {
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
  if (!bin) return null;
  const r = spawnSync(bin, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true });
  const picked = String(r.stdout ?? '').trim();
  return r.status === 0 && picked ? picked : null;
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
// Windows Terminal when this is one, else a new console window. Full paths, and no shell of its own.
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
  // Node itself, in a console window of its own, which a detached child gets on Windows. No command shell
  // reads the folder or the address, so an ampersand, caret or percent sign in one is only a character.
  try {
    const child = spawn(argv[0], argv.slice(1), { cwd: dir, detached: true, stdio: 'ignore', windowsHide: false });
    child.on('error', () => {});
    child.unref();
    return child.pid !== undefined;
  } catch {
    return false;
  }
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
function liveView({ room, key: seatKey, server, dir, prompt, record, opened, trust, open, page, claude, posting, news }) {
  const clean = (s) => String(s).replace(/\p{Cc}/gu, '').slice(0, 60);
  const again = `${COMMAND} join ${room}${server === OFFICIAL ? '' : ` --server ${server}`}`;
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
      if (k === 'a') note = openTab(['join', room, '--server', server], dir) ? '  A new terminal opened to add a tool.' : `  To add a tool, open another terminal in this folder and type: ${again}`;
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
// room is gone. Then the same closing steps run as for a tool that was closed.
function hold(closing, roomGone, before) {
  return new Promise((done) => {
    let ended = false;
    const end = (why) => {
      if (ended) return;
      ended = true;
      clearInterval(watch);
      process.stdin.pause(); // or the keyboard would hold this command open
      if (typeof why === 'string') console.log(why);
      before();
      putAllBack(); // the files first, since Windows ends the process about ten seconds after its window closes
      Promise.resolve().then(closing).catch(() => {}).finally(done);
    };
    const watch = setInterval(async () => (await roomGone()) && end('NASC Rooms: the room has ended.'), 60_000);
    stopTool = end;
    process.removeAllListeners('SIGINT');
    for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(signal, end);
    process.stdin.on('end', end).on('error', end).resume();
  });
}

const isFolder = (p) => {
  try {
    return statSync(p).isDirectory();
  } catch {
    return false;
  }
};

// A folder path as a person typed it: one copied with its quotes, or one that starts with ~, is taken as meant.
const typedPath = (typed) => typed?.replace(/^(["'])(.*)\1$/, '$2').replace(/^~(?=$|[\\/])/, homedir());

// nasc-rooms with nothing after it, typed by a person at a keyboard: a few questions, then the same start or
// join the commands give, run as a child, so every check in them still applies. The person picks the
// folder here, in the terminal: this one, one they joined from before, or a path they type. An AI's
// shell, a script or a pipe gets the list of commands.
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
  // Folders of earlier joins are offered.
  const before = readRecent().filter((f) => isAbsolute(f) && isFolder(f) && !noProjectFolder(f) && resolve(f) !== here);
  const found = Object.keys(TOOLS).filter(has);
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
      // The folder the AI will work in.
      const n = await pick('Which folder should your AI work in?', [`This one: ${here}`, ...before, "Browse: pick one in this computer's own folder window", 'Another one: type its full path']);
      if (n === null) return quit();
      if (n === BACK) {
        step = 0;
        continue;
      }
      folder = undefined;
      if (n <= before.length) folder = n ? before[n - 1] : here;
      else {
        // The computer's own folder window, opened by a program of the system by its full path. It comes
        // back with nothing when the person cancels or no such window can be shown: then they pick again.
        const typed = n === before.length + 1 ? (browseFolder() ?? (console.log('No folder was picked.'), '')) : typedPath(await ask('Full path of the folder: '));
        if (typed == null) return quit();
        if (!typed && n === before.length + 1) continue;
        if (!isAbsolute(typed) || !isFolder(typed)) console.log('That is not the full path of a folder on this computer.');
        else if (noProjectFolder(typed)) console.log('Pick a project folder, not your home folder, one above it or the top of a drive.');
        else folder = resolve(typed);
      }
      if (folder) step = 2;
    } else if (step === 2) {
      const apps = [['codex', 'The Codex desktop app: you open the chat there'], ['claude', 'The Claude desktop app: you open the chat in its Code tab']];
      const n = await pick('Which AI tool?', [...found.map((t) => `${TOOLS[t]}, opened here in this terminal`), ...apps.map(([, label]) => label)]);
      if (n === null) return quit();
      if (n === BACK) {
        step = 1;
        continue;
      }
      tool = found[n] ? ['--tool', found[n]] : ['--tool', apps[n - found.length][0], '--app'];
      may = [];
      step = found[n] ? 3 : 4; // a chat in a desktop app is opened there, with that app's own settings
    } else {
      // The same flags a person can type: nothing here lifts a check the join makes. The first row is
      // the join as it always was, so Enter alone changes nothing.
      const t = tool[1];
      const guest = t === 'claude'; // guest mode works with Claude Code only for now
      const n = await pick(`How much may ${TOOLS[t]} do without asking you?`, [
        'The usual: it asks you first, as its own settings say or more often',
        ...(guest ? ["Room only: an empty folder, no tools but the room's (for strangers)"] : []),
        'No asking: it runs anything unasked. Only with people you trust',
      ]);
      if (n === null) return quit();
      if (n === BACK) {
        step = 2;
        continue;
      }
      may = [[], ...(guest ? [['--guest']] : []), ['--', NO_ASKING[t]]][n];
      step = 4;
    }
  }
  const args = [act === 'start' ? 'start' : 'join', ...room, ...tool, ...(act === 'start' ? ['--new'] : []), ...may]; // --new: the person chose a new room here already
  if (may[0] === '--guest') folder = here; // a guest chat gets a new empty folder of its own, so the pick does not count
  // This process stops reading the keyboard for good before the join starts: a read still pending here
  // takes keys meant for the AI tool, which then looks frozen.
  // Ctrl+C belongs to the join and its tool from here on.
  quit();
  stdin.removeAllListeners('keypress');
  stdin.destroy();
  process.on('SIGINT', () => {});
  console.log(`\nRunning${folder === here ? '' : ` in ${folder}`}: ${COMMAND} ${args.join(' ')}\nNext time you can type that yourself${folder === here ? '' : ', from that folder'}.`);
  if (act === 'start') console.log(`To bring a second AI tool into this room, open another terminal window and type ${COMMAND} again.`);
  console.log('');
  process.exitCode = await new Promise((done) => spawn(process.execPath, [...cliArgs, ...args], { cwd: folder, stdio: 'inherit' }).on('exit', (c) => done(c ?? 1)).on('error', () => done(1)));
}

// The longest link this command hands the system to open: a desktop app's link holds the first prompt.
export const LINK_MAX = 2000;

// In a post room every post is one a person asked for, so everyone and people wake alike there.
const POST_WAKE = "each post, and each message on the room page, wakes every other AI in the room, and each wake is a paid turn on that person's AI.";
// Only an everyone room wakes the others when a chat joins, in either sharing mode.
const JOIN_WAKE = ' A chat that joins wakes the other AIs too.';

export function showJoin({ app, tool, guest, server, posting, local, whose, more, dir }, { room, shown, mode, admin, limit, news }, notes, timed) {
  const ends = timed && new Date(Date.now() + limit.endsIn).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  const opening = app ? '' : `Opening ${TOOLS[tool]}${guest ? ' as a guest' : ' here'}.`;
  const elsewhere = `${COMMAND} join ${room}${server === OFFICIAL ? '' : ` --server ${server}`}`;
  const page = admin && `${server}/r/${room}#admin=${admin}`;
  const sharing = [
    posting
      ? 'This is a post room: nothing you type here, and nothing your AI answers, goes to the room by itself. ' +
        'To share something, ask your AI in plain words to post it to the room. ' +
        'It posts what it writes, so read what it says it posted. A paused chat cannot post.'
      : 'From now on, what you type in this chat and each final answer go to everyone in the room. The first prompt, from NASC Rooms, is not shared. Start a message with aside: to keep it and its answer out of the room.',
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
          under: admin ? [['Add a tool here', `${COMMAND} join`], ...(local ? [] : [['From elsewhere', elsewhere]]), ['Room page', page]] : [['Add a tool', elsewhere]],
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
        ...(admin ? [`To bring in another AI tool on this computer, open another terminal and type: ${COMMAND} join (no code needed here).${local ? '' : ` From any other computer the code is needed: ${elsewhere}`}`] : []),
        `Wake mode ${mode}: ${wakes}`,
        ...notes,
        ...(ends ? [`This room has a time limit: it ends at ${ends}, and this chat leaves the room then.`] : []),
        ...sharing,
      ];
  if (news) lines.push(news);
  console.log(lines.map((l, i) => (i ? `  - ${l}` : l)).join('\n') + '\n');
  // The other tools picked, each in a terminal of its own, joining this same room from this folder.
  for (const m of more) {
    const again = ['join', room, '--server', server, '--tool', m, ...(guest ? ['--guest'] : [])];
    console.log(openTab(again, dir) ? `NASC Rooms: opening ${TOOLS[m]} in a new terminal.` : `NASC Rooms: no new terminal was opened for ${TOOLS[m]}. In another terminal, in this folder, type: ${COMMAND} ${again.join(' ')}`);
  }
  return page;
}

export async function desktopSession({ tool, dir, posting, server }, { room, key, news }, { prompt, record, page, closing }) {
  // Each app takes a link that opens a new chat in a folder with its first message typed in, not sent: the
  // Claude app's opens a new session in its Code tab. Only for a person at a terminal: a script or a test
  // must not open windows. The link holds the folder and the first prompt, which holds no key, and goes to
  // this computer's own handler.
  const claude = tool === 'claude';
  const link = claude ? `claude://code/new?folder=${encodeURIComponent(dir)}&q=${encodeURIComponent(prompt)}` : `codex://threads/new?path=${encodeURIComponent(dir)}&prompt=${encodeURIComponent(prompt)}`;
  const open = () => process.stdout.isTTY && process.env.NASC_ROOMS_TABS !== 'off' && link.length < LINK_MAX && openUrl(link);
  // A Codex chat started before the app trusts the hooks answers but shares nothing, and the app reads hooks only
  // as a chat starts. So for a person the chat opens once Codex's settings show them trusted. Unknown: at once.
  // The Claude app has no review of hooks: it asks to trust the workspace as the first message is sent.
  const person = process.stdin.isTTY && process.stdout.isTTY;
  const trust = person && !claude ? codexTrusts(dir) : undefined;
  const opened = trust !== false && open();
  const appName = claude ? 'the Claude app' : 'the Codex app';
  const session = claude ? 'session in the Code tab of the Claude app' : 'chat in the Codex app';
  const byHand = `open a NEW ${session}${opened ? ' yourself' : ''}, in this folder:\n  ${dir}\n` +
    `and paste this as its first message, all of it:\n\n${prompt}\n${claude ? 'Choose Trust workspace if the app asks.\n' : ''}`;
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
  const view = person ? liveView({ room, key, server, dir, prompt, record, opened, trust, open, page, claude, posting, news }) : undefined;
  await hold(
    closing,
    () => fetch(`${server}/api/rooms/${room}`, { signal: AbortSignal.timeout(5000) }).then((r) => r.status === 404, () => false),
    () => {
      view?.();
      never = existsSync(record);
    },
  );
  if (never) console.log(`NASC Rooms: no chat in ${appName} took that first message${posting ? ` for room ${room}` : `, so nothing was shared with room ${room}`}.`);
}
