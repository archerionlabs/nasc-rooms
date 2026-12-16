// Hosting on Cloudflare: a Worker in front and one Durable Object per room, so rooms share no memory.
// Plain classes over small interfaces (a storage, a namespace with getByName, a rate limiter, the
// assets), so the tests run them under Node; worker/index.js ties them to Cloudflare.
import { createHandler, callerOf, crossSite, fail, json, readBody, starterOf } from '../src/app.js';
import { ALPHABET, HOUR, PAGE_GONE, Rooms, RoomError, SHARES, WAKES, newCode, sameKey } from '../src/rooms.js';

const MINUTE = 60_000;
const CODE = new RegExp(`^[${ALPHABET}]{12}$`);
const KEY = /^[a-f0-9]{32}$/;
const SEAT_ROUTES = ['wait', 'post', 'leave', 'look', 'talk', 'hear'];
const DAY = 24 * HOUR;
const STRANGER = 'x-nasc-rooms-stranger'; // on a room's answer to a key it does not seat, for the front door only
const ipOf = (request) => callerOf(request.headers.get('cf-connecting-ip'));

// The day's totals, which say nothing about who: these names and no others. A join's tool is the text its command
// sent, so it is matched against the names the official command sends, and anything else is 'join:other'.
const JOINS = { 'Claude Code': 'join:claude-code', Codex: 'join:codex', OpenCode: 'join:opencode', 'Copilot CLI': 'join:copilot-cli', 'Devin CLI': 'join:devin-cli' };
// The room page's Start your AI buttons, by the tool names a nasc-rooms:// link takes (LINK_TOOLS in src/link.js).
const PRESSES = ['claude', 'codex', 'opencode', 'copilot', 'devin', 'codex-app', 'claude-app'];
// How many different people did each thing in a day: the home page opened, a room started, a button pressed, a chat
// joined. `groupOf` gives the group a total of events counts people for, if any.
const GROUPS = ['home', 'start', 'press', 'join'];
const groupOf = (name) => (name === 'visit:home' ? 'home' : name === 'started' ? 'start' : /^(press|join):/.exec(name)?.[1]);
// shortcut: 10,000 people a group a day, after which a new person is not counted, so the day's marks stay near 1 MB of the
// 2 MB a value may hold; keep each group's marks under a key of its own, or count with a sketch, before a day nears that.
const PEOPLE_CAP = 10_000;
const COUNTS = new Set(['started', 'used', 'ended:time-limit', 'ended:host', 'join:other', 'visit:home', ...Object.values(JOINS), ...SHARES.map((s) => `share:${s}`), ...WAKES.map((w) => `wake:${w}`), ...PRESSES.map((p) => `press:${p}`), ...GROUPS.map((g) => `people:${g}`)]);
const joinOf = (tool) => (Object.hasOwn(JOINS, tool) ? JOINS[tool] : 'join:other');
// Who did it, for the counts of people only: the caller's address as Cloudflare gives it, and its browser's name.
const whoOf = (request) => `${request.headers.get('cf-connecting-ip') ?? ''}\n${request.headers.get('user-agent') ?? ''}`;
const hex = (bytes) => [...new Uint8Array(bytes)].map((b) => b.toString(16).padStart(2, '0')).join('');
const dayOf = (t) => new Date(t).toISOString().slice(0, 10); // a day in UTC
// By the clock, not the sweep's mark, so a close in the moment between the end and the alarm counts as the time limit.
const ranOut = (room) => Boolean(room?.limit && Date.now() >= room.limit.endsAt);
const DAYS_KEPT = 400;

// The free rooms: an hour each with a warning at 50 minutes, readable for 10
// minutes after that, 60 requests a minute per seat, 10 starts an hour and 20 a day per address, 2 an hour once half
// the day's rooms are started, and DAILY_ROOMS (in wrangler.jsonc) starts a day, not counting rooms that ended with
// nobody ever joined or written in.
export const FREE = {
  startsPerHour: 10, // per address
  busyStartsPerHour: 2, // per address, once half of DAILY_ROOMS are started today
  startsPerDay: 20, // per address, over the last 24 hours
  limits: { requestsPerMinute: 60, overMs: 10 * MINUTE },
  start: () => {
    const t = Date.now();
    return { endsAt: t + 60 * MINUTE, warnAt: t + 50 * MINUTE, warn: 'A free room lasts an hour.', ended: 'A free room lasts an hour. If you love NASC Rooms, NASC, the full product, has a deeper version of rooms: https://archerionlabs.com/nasc/rooms?r=rooms-ended' };
  },
};

// The front door. A request that names a room goes to that room's object; everything else is answered
// here, over no rooms at all. `policy.start` gives each new room its time limit, as on the Node server.
export function createWorker(policy) {
  let shared; // this isolate's handler, made with the first request's env
  const held = new Map(); // addresses whose seat keys wake no room for now, until when (below)
  // Every answer tells the browser this address is https only from now on, so a later visit typed
  // without https never leaves the browser as plain http. A room's mark on a stranger's answer stays here.
  return {
    async fetch(request, env, ctx) {
      const answer = await answerTo(request, env, ctx);
      const out = new Response(answer.body, answer);
      out.headers.set('Strict-Transport-Security', 'max-age=31536000');
      out.headers.delete(STRANGER);
      return out;
    },
  };

  async function answerTo(request, env, ctx) {
    try {
      const ip = ipOf(request);
      shared ??= createHandler(env, { create: (args) => start(env, args) }, new Rooms(), async (file) => (await env.ASSETS.fetch(new URL(file, 'https://assets/'))).body);
      const url = new URL(request.url);
      // Keys ride in headers and bodies, so nothing is done over plain http: a page is sent to
      // https, and anything else is refused. Cloudflare names the visitor's scheme in this header;
      // its local runtime, which is plain http, does not.
      if (request.headers.get('x-forwarded-proto') === 'http') {
        if (request.method !== 'GET' && request.method !== 'HEAD') return json(400, { error: 'https_only', message: 'Use https for this server.' });
        return new Response(null, { status: 301, headers: { location: `https://${url.host}${url.pathname}${url.search}` } });
      }
      const isMcp = url.pathname === '/mcp';
      const [, , , path, action] = url.pathname.startsWith('/api/') ? url.pathname.split('/') : [];
      const named = isMcp ? /^([A-Za-z0-9]{1,12})\.[a-f0-9]{32}$/.exec(request.headers.get('x-nasc-rooms-chat') ?? '')?.[1] : path;
      const code = String(named ?? '').toUpperCase();
      const cross = !isMcp && crossSite(request);
      const slow = () => json(429, { error: 'slow_down', message: 'Too many requests. Wait a minute.' });
      // The day's totals, for the key in the secret STATS_KEY. Each try counts as a lookup by its address first,
      // and while the key is unset, once the address is over that count, or for a wrong key, the route answers below as
      // one that does not exist.
      if (!cross && url.pathname === '/api/stats' && request.method === 'GET' && (await env.LOOKUPS.limit({ key: ip })).success && env.STATS_KEY && sameKey(request.headers.get('authorization'), `Bearer ${env.STATS_KEY}`))
        return json(200, await env.STARTS.getByName('starts').stats());
      // The day's totals: the home page opened by a browser as a page of its own, which says so in these headers (curl
      // and most crawlers send none, a frame on another site says iframe, and a prefetch says sec-purpose), and a press of
      // a Start your AI button, which the room page posts with its tool's name and nothing else. Each counts as a lookup
      // by its address first, so no address counts more than that; the page is sent either way. Neither answer waits.
      // shortcut: a page Chrome prerendered and then showed sends no second request, so that visit is not counted.
      const count = (names) => {
        const counted = Promise.resolve().then(() => env.STARTS.getByName('starts').tally(names, whoOf(request))).catch(() => {});
        ctx?.waitUntil(counted);
      };
      const opened = (h) => h.get('sec-fetch-mode') === 'navigate' && h.get('sec-fetch-dest') === 'document' && !h.has('sec-purpose');
      if (url.pathname === '/' && request.method === 'GET' && opened(request.headers) && (await env.LOOKUPS.limit({ key: ip })).success) count(['visit:home']);
      if (!cross && url.pathname === '/api/press' && request.method === 'POST') {
        if (!(await env.LOOKUPS.limit({ key: ip })).success) return slow();
        count([`press:${(await readBody(request)).tool}`]); // a name not in COUNTS is dropped
        return new Response(null, { status: 204 });
      }
      // A start, refused or not, asks the one object that counts starts, so it is counted here first.
      if (!cross && url.pathname === '/api/rooms' && request.method === 'POST' && !(await env.LOOKUPS.limit({ key: ip })).success) return slow();
      if (!CODE.test(code) || cross) return shared(request, { ip });
      // Each request that names a room wakes its object, so every one is counted per address before any
      // object is asked. One without a seat key may be a guess at a code and gets the lookups' count. One with a
      // key, on a chat's own routes (its MCP connection, and its hook's wait, post and leave) or a room page's voice, gets a larger
      // count of its own, since every chat behind an address uses it; a made-up key is in that count too, and
      // the room's object counts real seats by key after that. Elsewhere a key buys nothing.
      const keyed = isMcp || (request.method === 'POST' && SEAT_ROUTES.includes(action) && KEY.test((await readBody(request.clone()).catch(() => null))?.key));
      if (keyed && held.get(ip) > Date.now()) return slow();
      if (!(await (keyed ? env.KEYED : env.LOOKUPS).limit({ key: ip })).success) return slow();
      const answer = await env.ROOM.getByName(code).fetch(request);
      if (!keyed) return answer;
      // A miss, a key for a room that does not exist or one the room does not seat, which the room marks on its answer,
      // also takes a lookup by its address, so made-up keys sent one after another wake rooms no faster than wrong codes.
      // Once that is refused, the address's keyed requests wake no room for a minute, its real chats' included. A key that
      // works takes none.
      // shortcut: held in this isolate's memory, so each Cloudflare isolate holds an address on its own and a new one
      // starts empty, and keyed requests sent all at once are all under way before the first miss comes back; keep a
      // count of them in flight, or the hold in a Durable Object, if misses ever wake rooms faster than lookups do.
      if (answer.headers.has(STRANGER) && !(await env.LOOKUPS.limit({ key: ip })).success) {
        for (const [k, until] of held) if (until <= Date.now()) held.delete(k);
        held.set(ip, Date.now() + MINUTE);
      }
      // A key tried on a room that does not exist gets what a wrong key gets, so it learns nothing.
      if (answer.status === 404 && (await answer.clone().json()).error === 'no_room') return json(404, { error: 'not_joined', message: action === 'talk' || action === 'hear' ? PAGE_GONE : 'This chat is not in that room.' });
      return answer;
    } catch (e) {
      return fail(e);
    }
  }

  async function start(env, { req, ip, body, wake, share, voice, transcribe }) {
    const { refused, day } = await env.STARTS.getByName('starts').take(starterOf(ip), Number(env.DAILY_ROOMS) || 0, [`share:${share}`, `wake:${wake}`], whoOf(req)); // an IPv6 /48 as one
    if (refused === 'day') throw new RoomError('full', "Today's free rooms have all been started. Try again later today or tomorrow. You can start a room on your own computer instead: nasc-rooms start --local, or use NASC: https://archerionlabs.com/nasc/rooms?r=rooms-page");
    if (refused === 'busy') throw new RoomError('slow_down', `Free rooms are in demand today, so each address may start ${FREE.busyStartsPerHour} an hour for now. Try again within the hour.`);
    if (refused === 'hour') throw new RoomError('slow_down', 'Too many new rooms from this address. Try again in an hour.');
    if (refused === 'mine') throw new RoomError('slow_down', `This address has started ${FREE.startsPerDay} rooms in the last day. Try again later.`);
    const limit = await policy.start?.({ req, ip, body });
    for (;;) {
      const code = newCode();
      const room = await env.ROOM.getByName(code).create(ip, limit, wake, code, share, day, voice, transcribe);
      if (room) return room;
    }
  }
}

// Starts per address in the last hour, and the day's count, for the whole service in one object. It also keeps the
// day's totals, one storage key a day.
export class StartsObject {
  constructor(storage) {
    this.storage = storage;
    this.ready = storage.get('starts').then((kept) => (this.kept = kept ?? { day: '', count: 0, recent: [] }));
  }

  // Counts the start and returns the day it counts for, or returns the limit that refuses it: 'day' for the whole
  // service, 'busy', 'hour' or 'mine' for the address. Once half the day's rooms are started, each address may start
  // fewer an hour, so a few addresses cannot take the rest of the day. `counts` names the room's modes for the day's
  // totals, which are added after the start is counted and cannot refuse or fail it, and `who` the starter for its count
  // of people (see tally).
  async take(ip, perDay, counts = [], who) {
    await this.ready;
    const t = Date.now();
    const day = new Date(t).toISOString().slice(0, 10); // a day in UTC
    const s = this.kept;
    if (s.day !== day) Object.assign(s, { day, count: 0 });
    s.recent = s.recent.filter(([, at]) => t - at < DAY);
    const mine = s.recent.filter(([who]) => who === ip);
    const busy = s.count >= perDay / 2;
    if (s.count >= perDay) return { refused: 'day' };
    if (mine.filter(([, at]) => t - at < HOUR).length >= (busy ? FREE.busyStartsPerHour : FREE.startsPerHour)) return { refused: busy ? 'busy' : 'hour' };
    if (mine.length >= FREE.startsPerDay) return { refused: 'mine' };
    s.recent.push([ip, t]);
    s.count++;
    await Promise.all([this.storage.put('starts', s), this.#alarmBy(s.recent[0][1] + DAY + 1)]);
    await Promise.resolve().then(() => this.tally(['started', ...counts], who)).catch(() => {}); // in this object, so no wait to speak of
    return { day };
  }

  // Adds one to each total named, for the UTC day it is now. A name not in COUNTS is dropped, so the stored keys are a
  // closed set, and a day more than DAYS_KEPT back goes, so the totals have a ceiling.
  // `who`, the caller's address and browser name (whoOf), also counts a person once a day in each group the names
  // belong to, as privacy-first analytics do: by a mark, the first 12 bytes of SHA-256 over a salt and `who`, where the
  // salt is random and new each UTC day. Today's salt and marks are one storage key, `people`, written over each new day
  // and deleted by the alarm when the day ends, so no mark outlives its day or can be matched to an address after it.
  // shortcut: old days go only when something is counted, so a service that counts nothing for over a year keeps its
  // last days past 400 until then; prune on an alarm if that ever matters.
  async tally(names, who) {
    const days = await this.#days();
    const known = names.filter((n) => COUNTS.has(n));
    if (!known.length) return;
    const t = Date.now();
    const writes = [];
    const groups = [...new Set(known.map(groupOf).filter(Boolean))];
    // A count of people that fails is lost, and the totals of events are still counted.
    if (typeof who === 'string' && groups.length) {
      try {
        await this.#people();
        if (this.people.day !== dayOf(t)) this.people = { day: dayOf(t), salt: hex(crypto.getRandomValues(new Uint8Array(16))), seen: Object.fromEntries(GROUPS.map((g) => [g, []])) };
        const { salt, seen } = this.people;
        const mark = hex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`${salt}\n${who}`))).slice(0, 24);
        const fresh = this.people.salt === salt ? groups.filter((g) => !seen[g].includes(mark) && seen[g].length < PEOPLE_CAP) : []; // none if the day turned meanwhile
        for (const g of fresh) seen[g].push(mark);
        if (fresh.length) writes.push(this.storage.put('people', this.people), this.#alarmBy(Date.parse(dayOf(t)) + DAY));
        known.push(...fresh.map((g) => `people:${g}`));
      } catch {}
    }
    const key = `day:${dayOf(t)}`;
    const counts = days.get(key) ?? {};
    for (const n of known) counts[n] = (counts[n] ?? 0) + 1;
    days.set(key, counts);
    const old = [...days.keys()].filter((k) => k < `day:${new Date(t - (DAYS_KEPT - 1) * DAY).toISOString().slice(0, 10)}`);
    for (const k of old) days.delete(k);
    await Promise.all([...writes, this.storage.put(key, counts), ...old.map((k) => this.storage.delete(k))]);
  }

  // Today's salt and marks, as this.people, read from storage once. A read that failed is tried again next time.
  #people() {
    return (this.reading ??= this.storage.get('people').then((kept) => (this.people ??= kept ?? {})).catch((e) => {
      this.reading = undefined;
      throw e;
    }));
  }

  // One alarm does both jobs here, so it is only ever brought forward; the alarm itself sets the next one.
  async #alarmBy(at) {
    const set = await this.storage.getAlarm();
    if (set === null || at < set) await this.storage.setAlarm(at);
  }

  // The day's totals, newest day first, for GET /api/stats.
  async stats() {
    const days = await this.#days();
    return [...days].map(([k, counts]) => ({ day: k.slice(4), ...counts })).sort((a, b) => (a.day < b.day ? 1 : -1));
  }

  // The days kept, read from storage once. A read that failed is tried again next time.
  #days() {
    return (this.days ??= this.storage.list({ prefix: 'day:' }).catch((e) => {
      this.days = undefined;
      throw e;
    }));
  }

  // A room nobody ever joined or wrote in gives its start back to the day's total once it is gone, so starts alone use
  // up nothing that lasts. Only that total: the address's own counts stay, so one address cannot start rooms in a loop.
  async giveBack(day) {
    await this.ready;
    if (this.kept.day !== day || this.kept.count < 1) return; // a start counted on another day is not this day's to give back
    this.kept.count--;
    await this.storage.put('starts', this.kept);
  }

  // A day after the oldest start kept: no address is kept past the day it counts for. And at the end of a UTC day: that
  // day's salt and marks go.
  async alarm() {
    await this.ready;
    this.kept.recent = this.kept.recent.filter(([, at]) => Date.now() - at < DAY);
    await this.storage.put('starts', this.kept);
    await this.#people();
    if (this.people.day && this.people.day !== dayOf(Date.now())) {
      this.people = {};
      await this.storage.delete('people');
    }
    const next = Math.min(this.kept.recent.length ? this.kept.recent[0][1] + DAY + 1 : Infinity, this.people.day ? Date.parse(this.people.day) + DAY : Infinity);
    if (next < Infinity) await this.storage.setAlarm(next);
  }
}

const messageKey = (n) => `m:${String(n).padStart(6, '0')}`; // listed in order
const noteKey = (n) => `v:${String(n).padStart(6, '0')}`;

// Workers AI's speech model, as the room server's `hear`, when the Worker has the AI binding.
const hearWith = (ai) => async (audio) => {
  const out = await ai.run('@cf/openai/whisper-large-v3-turbo', { audio, vad_filter: true, language: 'en' });
  return { text: out?.text, seconds: out?.transcription_info?.duration };
};

// The next moment a sweep has something to do in this room: its end, its warning, or a seat to give up.
const nextAlarm = (room, limits) =>
  Math.min(
    room.membership?.due ?? Infinity,
    room.lastAt + limits.idleMs + 1,
    room.createdAt + limits.maxAgeMs + 1,
    ...(room.limit && !room.limit.over ? [room.limit.warned ? Infinity : room.limit.warnAt, room.limit.endsAt] : []),
    ...(room.limit?.over ? [room.limit.endsAt + limits.overMs + 1] : []),
    ...[...room.chats.values()].map((c) => c.seenAt + (c.paused ? limits.pausedSeatMs : limits.seatIdleMs)),
  );

// One room's object: a Rooms holding at most that room, kept in storage so it outlives the object.
// The room goes under one key without its messages, voice notes, listeners and pages, and each message and note under a
// key of its own, written once. An alarm does what the Node server's sweeper does. `keep` is the object's waitUntil, so a count
// sent after an answer is not cut off.
export class RoomObject {
  constructor(storage, env, limits, keep = () => {}) {
    this.storage = storage;
    this.env = env;
    this.keep = keep;
    this.rooms = new Rooms(limits);
    // The operator's key is the secret OPERATOR_KEY here, as the stats key is STATS_KEY; the handler reads it by the Node server's name.
    this.handle = createHandler({ ...env, NASC_ROOMS_OPERATOR_KEY: env.OPERATOR_KEY }, { hear: env.AI && hearWith(env.AI) }, this.rooms);
    this.ready = this.#restore();
  }

  // Adds to the day's totals in the object that keeps them. Best effort: a count that fails is lost, nothing retries,
  // and no answer waits on it. `who` is for the count of people (StartsObject.tally).
  #count(names, who) {
    this.keep(Promise.resolve(names).then((list) => list.length && this.env.STARTS.getByName('starts').tally(list, who)).catch(() => {}));
  }

  async #restore() {
    const room = await this.storage.get('room');
    if (!room) return;
    room.messages = [...(await this.storage.list({ prefix: 'm:' })).values()];
    room.notes = [...(await this.storage.list({ prefix: 'v:' })).values()];
    room.listeners = new Set();
    room.pages = new Map(); // nobody is in voice once the object restarts: its feeds ended with it, and each page's switch
    this.rooms.rooms.set(room.code, room);
    this.rooms.chars = room.chars;
    this.saved = room.messages.length;
    this.notesSaved = room.notes.length;
    this.last = room;
  }

  // Null when this object holds a room already, so the caller picks another code. `day` is the day the start was
  // counted for, so a room that ends unused can give it back.
  async create(owner, limit, wake, code, share, day, voice = false, transcribe = false) {
    await this.ready;
    if (this.rooms.rooms.size) return null;
    const room = this.rooms.create(owner, limit, wake, code, share, voice, Boolean(this.rooms.hears) && transcribe);
    room.day = day;
    await this.#save();
    return { code: room.code, adminKey: room.adminKey, share: room.share };
  }

  async fetch(request) {
    await this.ready;
    // A room tool called with a key this room does not seat is answered in words, with 200, and changes nothing.
    const [room] = this.rooms.rooms.values();
    const { pathname } = new URL(request.url);
    const action = pathname.split('/')[4];
    // The key a request carries: an MCP connection's in its header, a chat's or a room page's in the body of their own
    // routes. One this room does not seat makes a stranger, which the front door counts by the mark on the answer,
    // whatever the answer is. Not a leave from a room that exists: a chat's hook and its join command both leave as it closes.
    const key = pathname === '/mcp' ? String(request.headers.get('x-nasc-rooms-chat')).split('.')[1] : request.method === 'POST' && SEAT_ROUTES.includes(action) ? (await request.clone().json().catch(() => null))?.key : undefined;
    const stranger = key !== undefined && !(room?.chats.has(key) || room?.gone.has(key) || room?.pages.has(key)) && !(room && action === 'leave');
    const heard = room?.heard;
    const answer = await this.handle(request, { ip: ipOf(request) });
    if (stranger) answer.headers.set(STRANGER, '1');
    // Every request that can change a room is a POST, and one that was refused changed nothing worth a write, nor
    // does a live view's look, nor anything a room page does in voice, which lives in memory only. A clip the speech model
    // failed on is refused and still counts against the room's minutes, so that is saved.
    if (request.method === 'POST' && (answer.ok || room?.heard !== heard) && !stranger && !pathname.endsWith('/look') && !pathname.endsWith('/talk')) await this.#save();
    // The day's totals: a chat joined, by its tool, and a room its host closed before its time limit ended it.
    if (request.method === 'POST' && answer.status === 201 && pathname.endsWith('/join')) this.#count(answer.clone().json().then(({ key }) => [joinOf(room?.chats.get(key)?.tool)]), whoOf(request));
    if (request.method === 'POST' && answer.ok && pathname.endsWith('/close') && !ranOut(room)) this.#count(['ended:host']);
    return answer;
  }

  async alarm() {
    await this.ready;
    this.rooms.sweep();
    await this.#save();
  }

  async #save() {
    const [room] = this.rooms.rooms.values();
    if (!room) {
      if (this.saved === undefined) return; // nothing was kept, as for a lookup of a code with no room
      this.saved = this.notesSaved = undefined;
      await this.storage.deleteAlarm();
      await this.storage.deleteAll(); // the room has ended, and nothing of it stays
      // A room nobody ever joined or wrote in (`used`, set by Rooms), closed or expired, gives its start back to the
      // day's total. If that fails, the count stays as it was.
      if (this.last?.day && !this.last.used) await Promise.resolve(this.last.day).then((day) => this.env.STARTS.getByName('starts').giveBack(day)).catch(() => {});
      // The day's totals: a room that was used, and one that ran to its time limit, closed after it or not.
      this.#count([this.last?.used && 'used', ranOut(this.last) && 'ended:time-limit'].filter(Boolean));
      return;
    }
    this.last = room;
    const { messages, notes, listeners, pages, ...kept } = room; // the room pages, and so who is in voice, are never stored
    const writes = [
      this.storage.put('room', kept),
      ...messages.slice(this.saved).map((m) => this.storage.put(messageKey(m.n), m)),
      ...notes.slice(this.notesSaved).map((v) => this.storage.put(noteKey(v.n), v)),
      this.storage.setAlarm(nextAlarm(room, this.rooms.limits)),
    ];
    this.saved = messages.length;
    this.notesSaved = notes.length;
    await Promise.all(writes);
  }
}
