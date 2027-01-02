// nasc-rooms open's page: the guided start's questions in the person's own browser, served by this program on 127.0.0.1
// only, to a tab that holds the key from the address it was opened at. An answer names fixed choices, never a path or a
// flag of its own, and the start or join it names runs here in this console, as the guided start runs it, or, for a
// program started with no console window (`hidden`), in a window of its own.
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { existsSync, rmSync, writeFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { userInfo } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { HEADERS, LOOPBACK, OFFICIAL, ROOM_CODE } from './rooms.js';
import { cliArgs, COMMAND, envBypass, HOME, LOCAL, originOf, serverOf, TOOLS, TYPED_CODE } from './cli-env.js';
import { cleanups, codexHooksTrusted, gitTracks, putAllBack } from './folder.js';
import { NAME } from './preflight.js';
import { readRecentName, rememberName, savedRoom } from './room-client.js';
import { singleProgram } from './runtime.js';
import { alertPerson, browseFolder, dropTyped, ended, folderProblem, joinArgs, launch, openTerminal, openUrl, recentFolders, startHidden, toolChoices, typed } from './terminal.js';

// In src/page, so the hosted site, which serves public/, never serves them.
const FILES = {
  '/': ['./page/open.html', 'text/html; charset=utf-8'],
  '/open.js': ['./page/open.js', 'text/javascript; charset=utf-8'],
  '/room.css': ['../public/room.css', 'text/css; charset=utf-8'],
  '/open.css': ['./page/open.css', 'text/css; charset=utf-8'], // this page's own look, after the room page's
  '/favicon.ico': ['../public/favicon.ico', 'image/x-icon'],
};
// The fields each answer may have, every one a string.
const FIELDS = { '/api/go': ['act', 'where', 'shares', 'voice', 'voiceNotes', 'code', 'name', 'tool', 'may', 'folder', 'ignorePage'], '/api/browse': [], '/api/cancel': [] };
const MAX_BODY = 4096;
const SHOWN = 20; // people of a room shown at most
const ADMIN = /^[0-9a-f]{32}$/;
// Until an answer, this program ends GRACE after the page's last open request for /api/alive closed, as when its tab is
// closed, or FIRST after it showed when none ever came, as when no browser took it. The suite shortens both; the single
// program ignores that.
const [FIRST, GRACE] = !singleProgram && Number(process.env.NASC_ROOMS_TEST_GRACE) > 0 ? [Number(process.env.NASC_ROOMS_TEST_GRACE), Number(process.env.NASC_ROOMS_TEST_GRACE)] : [120_000, 10_000];
// Where the address of the page that is showing is kept while it shows, so a second start can show it again (link.js).
export const PAGE_FILE = join(HOME, 'launch', 'open.page');
// On a Mac, a program run from its disk image, or from the copy macOS runs a downloaded app from until it is moved
// (App Translocation), has a path that goes away: hooks a join wrote would name it, and then refuse every tool call in
// their folder. So the page asks the person to move NASC Rooms to Applications first, and joins nothing.
export const MOVE_FIRST = 'NASC Rooms is running from its disk image or a temporary copy macOS made. Drag NASC Rooms to your Applications folder, open it from there, then start again.';
export const fromDiskImage = (path, platform = process.platform) => platform === 'darwin' && (path.startsWith('/Volumes/') || path.includes('/AppTranslocation/'));

// Runs the start or join a plan names, in this console, as a child that reports its room on an IPC channel, and hands
// `room` the room page's address, built here from this program's own server value and checked values, so a room
// server's reply cannot send the browser anywhere else. Resolves with its exit code.
export async function runPlan(p, room, onErr) {
  if (!p.background) {
    await dropTyped(process.stdin); // keys typed in this window before now are no answer to anything the join asks
    console.log('\nNASC Rooms: your answers came from the page, so the join starts here, in this window.');
  }
  const child = launch(p.args, p.folder, true, { background: Boolean(p.background) });
  let err = '';
  if (p.background && child.stderr) child.stderr.setEncoding('utf8').on('data', (d) => err.length < 4000 && (err += d));
  // One message is all the channel is for. Let go of it then, or when the join ends: a program the join started that
  // kept a copy of it must not keep this one running.
  const letGo = () => child.connected && child.disconnect();
  child.on('message', (m) => {
    letGo();
    if (p.act !== 'start') room(`${p.server}/r/${p.code}`);
    else if (ROOM_CODE.test(m?.room) && ADMIN.test(m?.admin)) room(`${p.server}/r/${m.room}#admin=${m.admin}`);
  });
  const code = await ended(child);
  letGo();
  if (code && err.trim()) onErr?.(err.trim());
  return code;
}

// Who is in a link's room, asked of this program's own server value as the room page asks: names and tools are other
// people's text, so they are cut short and only shown. `gone` when the server has no such room, `unreachable` when it
// does not answer in five seconds or answers in a shape this does not read.
async function roomOf({ code, server }) {
  try {
    const res = await fetch(`${server}/api/rooms/${code}`, { signal: AbortSignal.timeout(5000), redirect: 'error' });
    if (res.status === 404) return { gone: true };
    const chats = res.ok ? (await res.json()).state?.chats : undefined;
    if (!Array.isArray(chats)) return { unreachable: true };
    const people = chats.filter((c) => typeof c?.name === 'string').map((c) => ({ name: c.name.slice(0, 40), tool: String(c.tool ?? '').slice(0, 40) }));
    return { people: people.slice(0, SHOWN), more: Math.max(0, people.length - SHOWN) };
  } catch {
    return { unreachable: true };
  }
}

const readBody = async (req) => {
  if (Number(req.headers['content-length']) >= MAX_BODY) return 'too big';
  const chunks = [];
  let size = 0;
  for await (const c of req) {
    if ((size += c.length) >= MAX_BODY) return 'too big';
    chunks.push(c);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    return null;
  }
};

// Shows the page, then waits for a cancel, which ends this program, or for the start or join it ran to end, whose exit
// code it keeps. False when no browser took the page. `link` is { code, server, tool } for a room link, where `tool` only
// picks the tool on the page; `seam` is the suite's file, which gets the page's address in place of a browser. `hidden`:
// this program has no console window, so the start or join runs in a window of its own, and this program ends once that
// window is asked for.
export async function showPage(link, seam, hidden) {
  let host, origin, redirect, picked, browsing, going, waiting, report, tell, finish, idle;
  let alive = 0;
  let came = false; // whether a tab ever held GET /api/alive
  // Until the join starts, closing this window, Ctrl+C or a kill ends the page with its clean-up: the lock and the file
  // that held the key go. link.js's own SIGHUP listener keeps Node from exiting on that one by itself. After the go
  // these belong to the join.
  for (const signal of ['SIGHUP', 'SIGINT', 'SIGTERM']) process.on(signal, () => going || process.exit(130));
  const secret = randomBytes(32).toString('hex');
  const tools = toolChoices();
  const recent = recentFolders();
  const home = link ? undefined : serverOf(); // where a start or a join by code goes unless told, as for the guided start
  // What the installer said, when this page follows a double-click that installed the program (cli.js): shown, as text.
  const installed = process.env.NASC_ROOMS_INSTALLED?.split('\n').filter(Boolean).slice(0, 20);
  delete process.env.NASC_ROOMS_INSTALLED;
  let account = '';
  try {
    account = userInfo().username;
  } catch {} // an account with no entry of its own types its name
  // A closed tab, or a page no browser ever showed, leaves nothing running: with no window to close, this is how a
  // program started with none ends. After the go, the join's own end is this program's. A closed tab is the person's
  // own doing; a page no browser showed is a failure, which a program with no window shows as it shows a refusal, once
  // the page has stopped listening.
  const linger = (ms) => {
    clearTimeout(idle);
    idle = setTimeout(async () => {
      if (going) return;
      const line = came ? 'NASC Rooms: the page was closed, so it stopped. Nothing was joined.' : 'NASC Rooms: no browser showed its page, so it stopped. Nothing was joined.';
      console.log(line);
      if (hidden && !came) stop(), putAllBack(), await alertPerson(line); // the lock goes before the box, so a link meanwhile is not refused
      process.exit(0);
    }, ms).unref();
  };

  const send = (res, status, body, type = 'application/json; charset=utf-8') =>
    res.writeHead(status, { ...HEADERS, 'Cache-Control': 'no-store', 'Content-Type': type }).end(type.startsWith('application/json') ? JSON.stringify(body) : body);
  const refuse = (res, status, message) => send(res, status, { message });
  const stop = () => {
    rmSync(PAGE_FILE, { force: true }); // nothing to show again once it stops listening
    http.close();
    http.closeAllConnections();
  };

  // The start or join an answer names, or why it is refused. From a link, the room and its server are the link's
  // whatever the answer says, and a tool whose environment lets it run anything unasked is not opened.
  const plan = (b) => {
    if (fromDiskImage(process.execPath)) return MOVE_FIRST;
    const act = link ? 'code' : b.act;
    if (!['start', 'last', 'code'].includes(act)) return 'Choose what to do.';
    let room, server, code;
    if (link) [code, server, room] = [link.code, link.server, [link.code, '--server', link.server]];
    else if (act === 'last') {
      [code, server] = savedRoom() ?? [];
      server = originOf(server);
      if (!server) return 'No room was started on this computer yet.';
      room = [];
    } else {
      if (act === 'code' && !TYPED_CODE.test(b.code ?? '')) return 'A room code is 12 letters and numbers.';
      code = act === 'code' ? b.code.toUpperCase() : undefined;
      server = b.where === 'official' ? home : b.where === 'local' ? LOCAL : originOf(b.where);
      if (!server) return 'That is not the address of a room server.';
      if (act === 'start' && !['auto', 'post'].includes(b.shares)) return 'Choose what the room shares.';
      if (b.voice !== undefined && b.voice !== 'yes') return 'That is not an answer this page sends.';
      if (b.voiceNotes !== undefined && b.voiceNotes !== 'yes') return 'That is not an answer this page sends.';
      if ((b.voice === 'yes' || b.voiceNotes === 'yes') && act !== 'start') return 'That is not an answer this page sends.';
      if (b.voiceNotes === 'yes' && b.voice !== 'yes') return 'That is not an answer this page sends.';
      const where = b.where === 'official' ? [] : b.where === 'local' ? ['--local'] : ['--server', server];
      const voiceFlags = b.voice === 'yes' ? [b.voiceNotes === 'yes' ? '--voice-notes' : '--voice'] : [];
      room = act === 'code' ? [code, ...where] : [...where, ...(b.shares === 'post' ? ['--post'] : []), ...voiceFlags];
    }
    if ((b.voice !== undefined || b.voiceNotes !== undefined) && act !== 'start') return 'That is not an answer this page sends.';
    // The join's own rule, and never a name that reads as a flag, such as --app or --guest.
    if (!NAME.test(b.name ?? '') || b.name.startsWith('-')) return 'Use a name of up to 40 letters, numbers, spaces, dots, dashes or apostrophes, not starting with a dash.';
    const tool = tools.find((t) => t.key === b.tool);
    if (!tool) return 'Choose a tool.';
    if (link && envBypass(tool.key)) return `${envBypass(tool.key)} is set here, so a room link does not open ${TOOLS[tool.key]}.`;
    const may = tool.may.length ? tool.may.find((r) => r.key === b.may) : b.may === undefined && { args: [] };
    if (!may) return 'Choose how much the tool may do without asking you.';
    // The box on the last step: sent as yes when ticked, and left out when not.
    if (b.ignorePage !== undefined && b.ignorePage !== 'yes') return 'That is not an answer this page sends.';
    // A guest chat gets a new empty folder of its own, and its join runs from this program's own, never from wherever
    // this program was started, which for a link is the browser's.
    let folder = HOME;
    if (may.args[0] === '--guest') {
      if (b.folder !== undefined) return 'Room only takes no folder.';
    } else {
      folder = b.folder === 'picked' ? picked : /^\d{1,3}$/.test(b.folder ?? '') ? recent[Number(b.folder)] : undefined;
      if (!folder || folderProblem(folder)) return 'Choose a folder.';
    }
    const resolved = resolve(folder);
    const customServer = server !== OFFICIAL && !LOOPBACK.includes(new URL(server).hostname);
    // Desktop-app joins run in the background without an extra console window when no interactive trust/warning prompt is needed.
    // On macOS and Linux a new room's admin URL stays in the terminal so the admin key never goes on an open command line.
    const background =
      hidden &&
      !customServer &&
      (process.platform === 'win32' || act !== 'start') &&
      encodeURIComponent(resolved).length < 120 &&
      ((tool.key === 'claude-app' && !gitTracks(resolved, '.mcp.json')) || (tool.key === 'codex-app' && codexHooksTrusted(resolved)));
    return {
      act, server, code, ...(link && { fromLink: true }), ...(background && { background: true, app: tool.key }),
      folder: resolved, args: joinArgs({ act, room, tool: tool.args, name: b.name, may: may.args, ignorePage: b.ignorePage === 'yes' }),
    };
  };

  // Runs the join the page asked for, and answers the page's wait with where its tab goes. With no terminal here, the
  // plan goes to `open --plan` in a terminal window of its own (link.js), or hidden in the background for desktop-app
  // joins that need no terminal prompts, by a file only this account reads. It sends the browser to the room once a start
  // or non-link join is in (a link join skips that and hands the tab `roomUrl` instead). The tab is told so, and this
  // program ends, leaving nothing running that has no window unless it is holding a desktop-app join until the room ends.
  const run = async (p) => {
    report = new Promise((done) => (tell = done));
    if (!hidden) return runPlan(p, (room) => tell({ room }));
    const file = join(HOME, 'launch', `plan-${randomBytes(8).toString('hex')}.json`);
    writeFileSync(file, JSON.stringify(p), { mode: 0o600, flag: 'wx' });
    const window = p.background && process.env.NASC_ROOMS_TABS !== 'off'
      ? startHidden(process.execPath, [...cliArgs, 'open', '--plan-bg', file], p.folder)
      : openTerminal(['open', '--plan', file], p.folder);
    // The window has run once its program took the file, which it deletes as it reads it: the program that opens it
    // (rundll32, open) starting says nothing about that.
    for (const until = Date.now() + 30_000; window?.pid && existsSync(file) && Date.now() < until; ) await sleep(250);
    if (existsSync(file)) {
      rmSync(file, { force: true });
      tell({ failed: true, message: `No ${p.background ? 'background join' : 'terminal window'} could be started for the join, so nothing was joined. In a terminal, in ${p.folder}, type: ${COMMAND} ${typed(p.args)}` });
      return 1;
    }
    tell(
      p.background
        ? { background: true, app: p.app, ...(p.fromLink && { roomUrl: `${p.server}/r/${p.code}` }) }
        : p.fromLink ? { window: true, roomUrl: `${p.server}/r/${p.code}` } : { window: true },
    );
    if (process.env.NASC_ROOMS_TABS === 'off') await ended(window); // the suite's runs here, in no window: wait for it
    return 0;
  };
  // A join that ended, or never started, without telling its room has failed, which the tab's wait is told; with no wait
  // yet, that answer is kept a few seconds for it. A wait that came stops the page once it is answered.
  const end = (code) => {
    tell({ failed: true }); // after its room was told, this changes nothing
    if (!waiting) setTimeout(stop, 5000);
    finish(code);
  };

  // A request with no Host comes here too, so that its refusal also carries the headers.
  const http = createServer({ requireHostHeader: false }, async (req, res) => {
    try {
      // A site whose own name points at 127.0.0.1 still names that name here.
      if (req.headers.host !== host) return refuse(res, 421, 'This page answers only at its own address.');
      if (req.method !== 'GET' && req.method !== 'POST') return refuse(res, 405, 'Only GET and POST.');
      const file = req.method === 'GET' && Object.hasOwn(FILES, req.url) && FILES[req.url];
      if (file) return send(res, 200, await readFile(new URL(file[0], import.meta.url)), file[1]);
      if (!req.url.startsWith('/api/')) return refuse(res, 404, 'Not found.');
      const given = Buffer.from(String(req.headers['x-nasc-rooms-page'] ?? ''));
      if (given.length !== secret.length || !timingSafeEqual(given, Buffer.from(secret))) return refuse(res, 403, 'This page is not one NASC Rooms has open. Close it.');
      if (redirect) rmSync(redirect, { force: true }), (redirect = undefined); // the tab has its key: the file that held it goes
      let body = {};
      if (req.method === 'POST') {
        if (!Object.hasOwn(FIELDS, req.url)) return refuse(res, 404, 'Not found.');
        if (String(req.headers['content-type']).split(';')[0].trim().toLowerCase() !== 'application/json') return refuse(res, 415, 'Answers come as JSON.');
        if (req.headers.origin !== origin) return refuse(res, 403, 'Answers come only from this page.');
        body = await readBody(req);
        if (body === 'too big') return refuse(res, 413, 'That answer is too long.');
        if (!body || typeof body !== 'object' || Array.isArray(body) || Object.entries(body).some(([k, v]) => !FIELDS[req.url].includes(k) || typeof v !== 'string'))
          return refuse(res, 400, 'That is not an answer this page sends.');
      }
      const route = `${req.method} ${req.url}`;
      if (going && route !== 'GET /api/room') return refuse(res, 409, 'The join has started in the NASC Rooms window.');
      // Held open for as long as the tab shows the page, with a line every 20 seconds so nothing on the way takes it for idle.
      if (route === 'GET /api/alive') {
        alive++;
        came = true;
        clearTimeout(idle);
        res.writeHead(200, { ...HEADERS, 'Cache-Control': 'no-store', 'Content-Type': 'text/plain; charset=utf-8' }).write('\n');
        const ping = setInterval(() => res.write('\n'), 20_000);
        res.once('close', () => {
          clearInterval(ping);
          if (--alive === 0) linger(GRACE);
        });
        return;
      }
      if (route === 'GET /api/choices') {
        return send(res, 200, {
          hidden: Boolean(hidden),
          installed,
          moveFirst: fromDiskImage(process.execPath) ? MOVE_FIRST : undefined,
          // The tool a link named, which the page only picks for the person, and its name to say.
          link: link && { code: link.code, host: new URL(link.server).host, room: await roomOf(link), tool: link.tool, toolName: link.tool && (TOOLS[link.tool] ?? `the ${link.tool.startsWith('codex') ? 'Codex' : 'Claude Code'} desktop app`) },
          host: home && new URL(home).host,
          last: link ? undefined : savedRoom()?.[0],
          name: readRecentName() || (link ? '' : account), // pre-fill the person's own saved name, never the OS account name on a link
          namePattern: NAME.source,
          tools: tools.map((t) => ({
            key: t.key, label: t.label, app: !t.may.length, may: t.may.map(({ key, label }) => ({ key, label })),
            blocked: link && envBypass(t.key) && `${envBypass(t.key)} is set here, which lets ${TOOLS[t.key]} run anything unasked, so a room link does not open it. Unset it and open the link again.`,
          })),
          recent,
        });
      }
      if (route === 'POST /api/browse') {
        if (browsing) return refuse(res, 409, 'The folder window is open already. It may be behind the browser.');
        browsing = true;
        let found;
        try {
          found = await browseFolder();
        } finally {
          browsing = false;
        }
        const problem = found ? folderProblem(found) : 'No folder was picked.';
        if (!problem) picked = resolve(found);
        return send(res, 200, problem ? { folder: null, problem } : { folder: picked });
      }
      if (route === 'POST /api/go') {
        if (browsing) return refuse(res, 409, 'Pick a folder in the folder window, or close it, first.');
        going = true; // one go only: anything after this is refused
        const p = plan(body);
        if (typeof p === 'string') return (going = false), refuse(res, 400, p); // nothing ran, so the page may answer again
        rememberName(body.name);
        send(res, 200, { ok: true });
        return run(p).then(end, () => end(1)); // a join that could not start: the window says so and waits
      }
      if (route === 'GET /api/room') {
        if (!report || waiting) return refuse(res, 409, 'No join is waiting for its room.');
        waiting = true;
        http.close(); // nothing new from here, and no idle connection: this answer is all that is left
        res.once('close', stop); // before the wait, or a tab closed during it leaves another tab of this page holding this program
        const answer = await report;
        return send(res, 200, answer);
      }
      if (route === 'POST /api/cancel') {
        going = true; // no go from another tab between this answer and the end
        console.log('Nothing was joined.');
        res.once('close', () => process.exit(0));
        return send(res, 200, { ok: true });
      }
      return refuse(res, 404, 'Not found.');
    } catch {
      if (!res.headersSent) refuse(res, 500, 'Something went wrong in NASC Rooms.');
    }
  });
  // A request Node refuses before it reaches the handler above (one it cannot read, headers too big, a timeout) gets no
  // answer at all, so none leaves without the headers.
  http.on('clientError', (e, socket) => socket.destroy());
  await new Promise((done) => http.listen(0, '127.0.0.1', done));
  host = `127.0.0.1:${http.address().port}`;
  origin = `http://${host}`;
  // The key rides in the address's fragment, which a browser sends in no request and no Referer.
  const address = `${origin}/#k=${secret}`;
  // On macOS and Linux the program that opens the browser shows its arguments to every account, so the browser gets a
  // file only this account can read, which sends it on to the address, and which goes once the tab has its key.
  if (process.platform !== 'win32') {
    redirect = join(HOME, 'launch', `page-${randomBytes(4).toString('hex')}.html`);
    writeFileSync(redirect, `<!doctype html><meta charset="utf-8"><meta name="referrer" content="no-referrer"><meta http-equiv="refresh" content="0;url=${address}"><title>NASC Rooms</title><a href="${address}">Open NASC Rooms</a>\n`, { mode: 0o600, flag: 'wx' });
    cleanups.push(() => redirect && rmSync(redirect, { force: true }));
  }
  if (!(seam ? (writeFileSync(seam, address), true) : openUrl(redirect ?? address))) return stop(), false;
  // On Windows only, where the address already goes to the browser on a command line other accounts cannot read.
  if (process.platform === 'win32') {
    writeFileSync(PAGE_FILE, address);
    cleanups.push(() => rmSync(PAGE_FILE, { force: true }));
  }
  linger(FIRST);
  console.log('NASC Rooms: the questions are in your browser, on a page NASC Rooms shows on this computer only. Answer them there. Closing this window stops it.');
  process.exitCode = await new Promise((done) => (finish = done));
  return true;
}
