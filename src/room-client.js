import { existsSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { noProjectFolder, startDetached } from '../hook/hook.mjs';
import { ROOM_CODE, SHARES } from './rooms.js';
import { VERSION } from './version.js';
import { fail, HOME, cliArgs, UPDATE, TOOLS, older, onPath } from './cli-env.js';
import { writeJson } from './folder.js';
import { NAME } from './preflight.js';

// Who a room wakes, set when it starts, as the join command tells its person.
export const WAKES = {
  everyone: "every message wakes every AI in the room, and each wake is a paid turn on that person's AI, so this mode costs the most.",
  people: "only what a person types, in a chat or on the room page, wakes the AIs. An AI's answer is shared but wakes nobody.",
  quiet: 'nobody is woken. Each AI reads the room when its person asks.',
};

const LAST = join(HOME, 'last.json'); // the room nasc-rooms start started last here, for nasc-rooms join with no code
const RECENT = join(HOME, 'recent.json'); // folders of earlier joins and last-chosen name for open/guided start

// A timer set further ahead than this fires at once.
const TIMER_MAX = 2 ** 31;

export const post = (url, body, ms = 10_000) =>
  fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), redirect: 'error', signal: AbortSignal.timeout(ms) });
// Takes a chat out of its room by its key: the server's answer, or null when none came.
export const leave = ({ server, room, key }) => post(`${server}/api/rooms/${room}/leave`, { key }, 3000).catch(() => null);
// Takes this join's chat out of its room, however the tool went. Done in this process, not by
// running the hook: when the terminal window is closing, Windows starts no new processes.
export async function leaveRoom({ server, room, key, seat }) {
  const dir = join(HOME, 'chats');
  for (const f of existsSync(dir) ? readdirSync(dir) : []) {
    try {
      // a listener still running sees this and stops
      if (f.endsWith('.json') && JSON.parse(readFileSync(join(dir, f), 'utf8')).seat === seat) rmSync(join(dir, f), { force: true });
    } catch {}
  }
  await leave({ server, room, key });
}
// Whether this join's chat is in its room and not paused, as its hook last noted. A hook that left,
// or found the room gone, has dropped the room from its state. It runs on a timer, so nothing it
// meets may end the command: the folder can go at any moment, by undo from another terminal.
function chatInRoom(seat) {
  const dir = join(HOME, 'chats');
  try {
    return readdirSync(dir).some((f) => {
      try {
        const state = JSON.parse(readFileSync(join(dir, f), 'utf8'));
        return state.seat === seat && Boolean(state.room) && state.paused !== true;
      } catch {
        return false;
      }
    });
  } catch {
    return false;
  }
}

// Folders of earlier joins, newest first. A file that cannot be read counts as none.
export function readRecent() {
  try {
    const { folders } = JSON.parse(readFileSync(RECENT, 'utf8'));
    return Array.isArray(folders) ? folders.filter((x) => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

// The name this person last typed in NASC Rooms on this computer, or '' if none was saved yet.
export function readRecentName() {
  try {
    const { name } = JSON.parse(readFileSync(RECENT, 'utf8'));
    const clean = typeof name === 'string' ? name.trim() : '';
    return clean && NAME.test(clean) && !clean.startsWith('-') ? clean : '';
  } catch {
    return '';
  }
}

export function rememberName(name) {
  const clean = typeof name === 'string' ? name.trim() : '';
  if (!clean || !NAME.test(clean) || clean.startsWith('-')) return;
  try {
    writeJson(RECENT, { folders: readRecent(), name: clean });
  } catch {}
}

// The room `nasc-rooms start` started last on this machine, and its server, for `nasc-rooms join` with no code.
export function savedRoom() {
  try {
    const { room, server } = JSON.parse(readFileSync(LAST, 'utf8'));
    if (ROOM_CODE.test(room)) return [room, server];
  } catch {}
}
// Rooms started or joined from this computer lately, newest first, so a start can offer the ones still open.
const ROOMS = join(HOME, 'rooms.json');
export const knownRooms = () => {
  try {
    return JSON.parse(readFileSync(ROOMS, 'utf8')).rooms.filter((r) => ROOM_CODE.test(r?.room) && URL.canParse(r.server));
  } catch {
    return [];
  }
};

// A room server for this machine alone, started the way the hook starts the Codex listener, so it
// outlives this command, and in the temp folder, so it holds no project folder open. It listens on
// 127.0.0.1 only, takes no settings from the environment, and stops once it holds no rooms.
async function startServer(server) {
  startDetached([...cliArgs, 'serve', '--solo', '--host', '127.0.0.1', '--port', new URL(server).port || '80'], tmpdir());
  for (let i = 0; i < 40; i++) {
    if (await fetch(`${server}/healthz`).then((r) => r.ok, () => false)) return console.log(`NASC Rooms: started a room server for this machine at ${server}. It stops once its last room ends.`);
    await new Promise((r) => setTimeout(r, 250));
  }
  fail(`No room server answered at ${server}, and none could be started there.`);
}

export async function joinServer(code, { server, wake, postRoom, voice, voiceNotes, local, name, tool, deaf, posting, ignorePage }) {
  // The room is joined here, before the tool starts, so the hook never has to learn it from the chat.
  const ask = async (path, body) => {
    const res = await post(`${server}/api/rooms${path}`, body).catch(() => null);
    if (!res) fail(`No room server answered at ${server}.`);
    const data = await res.json().catch(() => ({}));
    if (!res.ok) fail(`The room server at ${server} refused (${res.status}). ${String(data.message ?? '').replace(/[^\P{Cc}]/gu, '')}`);
    return data;
  };
  let admin;
  // NASC_ROOMS_PASS goes with a new room, and only to the server the pass names (its first part is
  // base64url JSON with a `site`), so a pass kept in a shell profile never reaches another server.
  const pass = process.env.NASC_ROOMS_PASS;
  let passSite;
  try {
    passSite = pass && JSON.parse(Buffer.from(pass.split('.')[0], 'base64url').toString('utf8')).site;
  } catch {}
  if (pass && !code && passSite !== server) console.error(`NASC Rooms: NASC_ROOMS_PASS is not for ${server}, so it was not sent.`);
  if (local && !(await fetch(`${server}/healthz`).then((r) => r.ok, () => false))) await startServer(server);
  if (!code) {
    let made;
    ({ code, admin, share: made } = await ask('', { pass: passSite === server ? pass : undefined, wake, ...(postRoom && { share: 'post' }), ...(voice && { voice: true }), ...(voiceNotes && { transcribe: true }) }));
    // A server older than post rooms makes a room that shares everything, which the person did not ask for.
    if (postRoom && made !== 'post') {
      await post(`${server}/api/rooms/${code}/close`, { admin }, 3000).catch(() => {}); // the room it made instead
      fail(`The room server at ${server} does not offer post rooms, so no chat was opened. Start a room without --post, or use another server.`);
    }
  }
  // A Devin chat with no node:sqlite to see its person type is not woken, and the room page says so. `postRooms` says
  // this command knows post rooms, so a server can refuse an older one, which would tell its person all is shared.
  const { room, key, name: shown, limit, wake: mode = 'everyone', share = 'auto', version: latest, ignorePage: kept } = await ask(`/${code}/join`, { name, tool: TOOLS[tool], postRooms: true, ...(deaf && { wakeable: false }), ...(ignorePage && { ignorePage: true }) });
  // The reply goes into the terminal, the tool's command line, its first prompt and the record the
  // hook trusts, so it must have exactly the shape this server gives: the name as asked, maybe numbered.
  if (
    !ROOM_CODE.test(room) ||
    !/^[a-f0-9]{32}$/.test(key) ||
    !/^[\p{L}\p{M}\p{N} ._'\u2019-]{1,40}( \(\d{1,2}\))?$/u.test(shown) ||
    (admin !== undefined && !/^[a-f0-9]{32}$/.test(admin)) ||
    !Object.hasOwn(WAKES, mode) ||
    !SHARES.includes(share)
  )
    fail(`The room server at ${server} sent a join reply NASC Rooms cannot use.`);
  if ((share === 'post') !== posting) {
    await leave({ server, room, key });
    fail(`Room ${room} at ${server} answered the join as ${posting ? 'a room that shares everything' : 'a post room'}, not as it said before, so no chat was opened.`);
  }
  // A server older than --ignore-page joins the chat without it, and its AI would read what is typed on the room page,
  // which its person chose it would not. So no chat opens: the seat goes, and a room this command made goes too.
  if (ignorePage && kept !== true) {
    await leave({ server, room, key });
    if (admin) await post(`${server}/api/rooms/${room}/close`, { admin }, 3000).catch(() => {});
    fail(`The room server at ${server} cannot keep messages typed on the room page from your AI (--ignore-page), so no chat was opened. Join without --ignore-page, or use another server.`);
  }
  // The server's own NASC Rooms, which it adds to its join reply: a newer one than this command is named once the
  // chat is in. Only a version made of numbers reaches the terminal, and anything else says nothing.
  const news = typeof latest === 'string' && /^\d{1,9}(\.\d{1,9}){0,3}$/.test(latest) && older(VERSION, latest) && `A newer NASC Rooms, ${latest}, is out. To update: ${UPDATE}`;
  return { room, key, shown, limit, mode, share, news, admin };
}

export function rememberJoin({ server, guest, dir }, { room, admin }) {
  if (admin) writeJson(LAST, { room, server }); // a room this command started, for nasc-rooms join with no code
  try {
    writeJson(ROOMS, { rooms: [{ room, server }, ...knownRooms().filter((r) => r.room !== room)].slice(0, 5) });
  } catch {} // a note for the next start, never a reason for a join to fail
  // The guided start offers this folder next time, but not a guest's, which goes when the chat closes,
  // nor the home folder or one above it, which the guided start does not offer.
  try {
    const savedName = readRecentName();
    if (!guest && !noProjectFolder(dir)) writeJson(RECENT, { folders: [dir, ...readRecent().filter((x) => x !== dir)].slice(0, 5), ...(savedName && { name: savedName }) });
  } catch {} // a note for the guided start, never a reason for a join to fail once it is in the room
}

export async function wireChat({ server, posting, tool, linkLine }, { room, key, share }, seat, wire) {
  // A Codex chat's listener runs codex queue by the full path found here, not by name on the chat's own PATH.
  // The hook of a chat in a post room shares nothing by itself, by the mode this record carries.
  const joined = { server, room, key, seat, ...(posting && { share }), ...(tool === 'codex' && { codex: onPath('codex') }) };
  const relinked = linkLine();
  if (relinked) {
    await leave({ server, room, key });
    fail(relinked);
  }
  wire(room, key);
  return joined;
}

export function watchRoom({ server, room, key, seat }, limit, endDesktop) {
  // The room drops a chat it has not heard from in 15 minutes, as if its window had been killed. A
  // Copilot chat whose extension did not start never asks the room for news, and any chat can be
  // quiet that long in its person's own long turn, so while this command runs it tells the room the
  // chat is here, unless the chat is paused (a paused chat keeps its seat for an hour, not for good)
  // or its hook has let the room go: a dropped seat this brought back would show a chat that shares
  // nothing. It says it is this beat, which is not the chat's hook, so the room page does not take it
  // as the chat connecting.
  setInterval(() => {
    if (chatInRoom(seat)) post(`${server}/api/rooms/${room}/post`, { key, turns: [], beat: true }).catch(() => {});
  }, 5 * 60_000).unref();
  // A room with a time limit lets its chats go at the end. Just before, this asks the room again: a
  // limit lifted meanwhile, or a room closed another way, leaves the chat to its person, as always.
  // Otherwise the chat leaves the room at the limit, or at once if the room is already over (a machine that
  // slept through the end), the command says so, and the tool stays open, as when the host closes a room: a
  // desktop join ends there and puts the folder back, and a tool's files go back when it closes. Only the room is
  // told: the chat's state stays, so a turn the room woke is still held, and its hooks let the room go when it
  // answers that the chat is gone, as they do for a closed room.
  const timed = Number.isFinite(limit?.endsIn) && limit.endsIn < TIMER_MAX;
  if (timed)
    setTimeout(async () => {
      const now = await fetch(`${server}/api/rooms/${room}`, { signal: AbortSignal.timeout(5000) }).then((r) => (r.ok ? r.json() : {}), () => ({}));
      const still = now.state?.limit;
      const line = `NASC Rooms: room ${room} has ended, so this chat left it and shares nothing more. The chat stays open. ${String(still?.ended ?? '').replace(/[^\P{Cc}]/gu, '').slice(0, 300)}`.trim();
      if (Number.isFinite(still?.endsIn) && still.endsIn < TIMER_MAX) setTimeout(() => (endDesktop ? endDesktop(line) : leave({ server, room, key }).then(() => console.log(line))), still.endsIn).unref();
    }, Math.max(0, limit.endsIn - 2000)).unref();
  return timed;
}
