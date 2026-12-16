import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createWorker, FREE } from '../worker/hosted.js';
import { newCode, OFFICIAL } from '../src/rooms.js';
import { createApp } from '../src/server.js';
import { clip, fakeModel, hostedEnv, KEYED_PER_MINUTE, LOOKUPS_PER_MINUTE } from './fakes.js';

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
// Counts are sent after an answer and not waited on: they are in once this returns. A person's mark is hashed off the
// main thread (crypto.subtle), so each turn gives that a few milliseconds.
const settle = async () => {
  for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r, 5));
};

// The Worker with its fakes, called directly, from an address of the caller's choosing.
function setup(vars, limits) {
  const env = hostedEnv(vars, limits);
  const worker = createWorker(FREE);
  const send = (method, path, body, ip = '203.0.113.5', headers = {}) =>
    worker.fetch(
      new Request(`https://rooms.example${path}`, {
        method,
        headers: { 'cf-connecting-ip': ip, ...(body && { 'content-type': 'application/json' }), ...headers },
        body: body && JSON.stringify(body),
      }),
      env,
    );
  const post = async (path, body = {}, ip) => {
    const res = await send('POST', path, body, ip);
    return [res.status, await res.json()];
  };
  const get = async (path, ip, headers) => {
    const res = await send('GET', path, undefined, ip, headers);
    return [res.status, await res.json()];
  };
  const tool = async (code, key, name, args = {}) => {
    const res = await send('POST', '/mcp', { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }, undefined, {
      accept: 'application/json, text/event-stream',
      'x-nasc-rooms-chat': `${code}.${key}`,
    });
    return (await res.json()).result.content[0].text;
  };
  // The object's alarm, run at the time it was set for.
  const ring = async (code) => {
    clock.at = env.ROOM.stores.get(code).alarm;
    await env.ROOM.getByName(code).alarm();
  };
  return { env, send, post, get, tool, ring };
}

// The clock the rooms read, moved by hand.
const clock = { at: 0 };
function frozen(t) {
  const real = Date.now;
  clock.at = Date.UTC(2027, 0, 15, 8);
  Date.now = () => clock.at;
  t.after(() => (Date.now = real));
  return clock.at;
}

test('a room outlives its object: messages, cursors, keys, lock, wakes and time limit, and a waiting seat is still woken', async (t) => {
  const t0 = frozen(t);
  const { env, post, get, tool } = setup();
  const [, { code, admin }] = await post('/api/rooms');
  const [, lee] = await post(`/api/rooms/${code}/join`, { name: 'Lee', tool: 'Codex' });
  const [, sam] = await post(`/api/rooms/${code}/join`, { name: 'Sam', tool: 'Claude Code' });
  await post(`/api/rooms/${code}/post`, { key: sam.key, turns: [{ role: 'person', text: 'before' }] });
  assert.match(await tool(code, lee.key, 'room_read'), /\n> before\n/);
  await post(`/api/rooms/${code}/lock`, { admin, on: true });
  await post(`/api/rooms/${code}/say`, { name: 'Host', text: 'wake up', admin });
  env.ROOM.evict(code);

  const [, page] = await get(`/api/rooms/${code}`);
  assert.deepEqual(page.messages.map((m) => m.text), ['before', 'wake up']);
  assert.deepEqual([page.state.locked, page.state.limit.endsIn, page.state.chats.map((c) => c.name)], [true, 60 * MINUTE, ['Lee', 'Sam']]);
  assert.deepEqual(await post(`/api/rooms/${code}/join`, { name: 'Kit' }), [403, { error: 'locked', message: 'That room is locked. Nobody new can join.' }]);
  // Lee was not woken for the host's message before the object went, and is now.
  assert.deepEqual(await post(`/api/rooms/${code}/wait`, { key: lee.key }), [200, { wake: true }]);
  env.ROOM.evict(code);
  const fresh = env.ROOM.getByName(code);
  await fresh.ready;
  assert.deepEqual(fresh.rooms.get(code).chats.get(lee.key).wakes, [t0]); // the wake gap and hourly count hold
  // Lee's cursor is past what it read, and both keys still work and are still taken out of room text.
  await post(`/api/rooms/${code}/post`, { key: sam.key, turns: [{ role: 'ai', text: `after, with ${lee.key}` }] });
  const read = await tool(code, lee.key, 'room_read');
  assert.ok(read.includes('> wake up\n') && read.includes('> after, with [removed]\n') && !read.includes('> before'), read);
  assert.deepEqual(await post(`/api/rooms/${code}/lock`, { admin, on: false }), [200, { ok: true }]);
});

test('a post room is still one after its object is rebuilt from storage', async () => {
  const { env, post, get, tool } = setup();
  const [, { code, share }] = await post('/api/rooms', { share: 'post' });
  assert.equal(share, 'post');
  const [, lee] = await post(`/api/rooms/${code}/join`, { name: 'Lee', tool: 'Codex', postRooms: true });
  env.ROOM.evict(code);
  const fresh = env.ROOM.getByName(code);
  await fresh.ready;
  assert.equal(fresh.rooms.get(code).share, 'post');
  assert.equal((await get(`/api/rooms/${code}`))[1].state.share, 'post');
  assert.equal((await post(`/api/rooms/${code}/join`, { name: 'Sam', postRooms: true }))[1].share, 'post');
  assert.equal((await post(`/api/rooms/${code}/join`, { name: 'Old' }))[0], 403); // an older join command
  // After the rebuild, too, a hook's own sharing is refused and room_say posts.
  assert.equal((await post(`/api/rooms/${code}/post`, { key: lee.key, turns: [{ role: 'person', text: 'typed' }] }))[0], 403);
  assert.equal(await tool(code, lee.key, 'room_say', { text: 'posted' }), 'Posted.');
  assert.deepEqual((await get(`/api/rooms/${code}`))[1].messages.map((m) => m.text), ['posted']);
});

test('a seat that ignores the page keeps that choice when its room object is rebuilt from storage', async () => {
  const { env, post, get, tool } = setup();
  const [, { code }] = await post('/api/rooms');
  const [, ivy] = await post(`/api/rooms/${code}/join`, { name: 'Ivy', tool: 'Codex', postRooms: true, ignorePage: true });
  const [, lee] = await post(`/api/rooms/${code}/join`, { name: 'Lee', tool: 'Codex', postRooms: true });
  assert.equal(ivy.ignorePage, true);
  await post(`/api/rooms/${code}/say`, { name: 'Ivy', text: 'page before' });
  env.ROOM.evict(code);
  const fresh = env.ROOM.getByName(code);
  await fresh.ready;
  assert.deepEqual([...fresh.rooms.get(code).chats.values()].map((c) => [c.name, c.ignorePage]), [['Ivy', true], ['Lee', undefined]]);
  assert.deepEqual((await get(`/api/rooms/${code}`))[1].state.chats.map((c) => c.ignorePage), [true, undefined]);
  await post(`/api/rooms/${code}/say`, { name: 'Pat', text: 'page after' });
  await post(`/api/rooms/${code}/post`, { key: lee.key, turns: [{ role: 'person', text: 'from Lee' }] });
  env.ROOM.evict(code);
  assert.deepEqual(await post(`/api/rooms/${code}/wait`, { key: ivy.key }), [200, { wake: true }]); // woken for Lee's turn
  const read = await tool(code, ivy.key, 'room_read');
  assert.ok(read.includes('\nLee (person):\n> from Lee\n') && !/page before|page after/.test(read), read);
  assert.match(await tool(code, lee.key, 'room_read'), /> page before\n[^]*> page after\n/); // Lee reads the page as before
});

test('a join batch survives eviction between joins and before and after its alarm', async (t) => {
  const start = frozen(t);
  const { env, post, get, ring } = setup();
  const [, { code }] = await post('/api/rooms');
  const path = `/api/rooms/${code}`;
  const [, pat] = await post(`${path}/join`, { name: 'Pat', tool: 'Claude Code' });
  env.ROOM.evict(code);
  clock.at += 4900;
  await post(`${path}/join`, { name: 'Lee', tool: 'Codex' });
  assert.equal(env.ROOM.stores.get(code).alarm, start + 5000);
  env.ROOM.evict(code);
  await ring(code);
  env.ROOM.evict(code);
  assert.deepEqual((await get(path))[1].messages.map((m) => m.text), ['"Pat" and "Lee" joined.']);
  assert.deepEqual(await post(`${path}/wait`, { key: pat.key }), [200, { wake: true }]);
});

test('plain http is sent to https, and nothing is done over it', async () => {
  const { env } = setup();
  const worker = createWorker(FREE);
  const page = await worker.fetch(new Request('http://rooms.example/r/ABCD2345EFGH?x=1', { headers: { 'x-forwarded-proto': 'http' } }), env);
  assert.deepEqual([page.status, page.headers.get('location')], [301, 'https://rooms.example/r/ABCD2345EFGH?x=1']);
  const made = await worker.fetch(new Request('http://rooms.example/api/rooms', { method: 'POST', headers: { 'content-type': 'application/json', 'x-forwarded-proto': 'http' }, body: '{}' }), env);
  assert.deepEqual([made.status, (await made.json()).error, env.STARTS.stores.size], [400, 'https_only', 0]);
  // Every answer says this address is https only from now on: a page, an error, and a room's own answer.
  const { send, post } = setup();
  const [, { code }] = await post('/api/rooms');
  for (const res of [await send('GET', '/'), await send('GET', '/api/rooms/ABCD2345EFGH'), await send('GET', `/api/rooms/${code}`), made])
    assert.equal(res.headers.get('strict-transport-security'), 'max-age=31536000', res.url);
});

test('a closed room leaves nothing in storage', async () => {
  const { env, post } = setup();
  const [, { code, admin }] = await post('/api/rooms');
  await post(`/api/rooms/${code}/say`, { name: 'Pat', text: 'hello' });
  const store = env.ROOM.stores.get(code);
  assert.deepEqual([...store.map.keys()], ['room', 'm:000001']);
  await post(`/api/rooms/${code}/close`, { admin });
  assert.deepEqual([store.map.size, store.alarm], [0, null]);
  assert.equal((await post(`/api/rooms/${code}/join`, { name: 'Lee' }))[0], 404);
  assert.equal(store.map.size, 0); // a later lookup keeps nothing either
});

test('a room route with anything after its action is refused, so a close never answers yes while the room stays in storage', async () => {
  const { env, post, get } = setup();
  const [, { code, admin }] = await post('/api/rooms');
  await post(`/api/rooms/${code}/say`, { name: 'Pat', text: 'hello' });
  const store = env.ROOM.stores.get(code);
  // The object saves by the path's end, so /close/look would close the room in memory and keep it stored.
  for (const path of [`/api/rooms/${code}/close/look`, `/api/rooms/${code}/close/`, `/api/rooms/${code}/say/look`])
    assert.deepEqual(await post(path, { admin, name: 'Pat', text: 'again' }), [404, { error: 'not_found' }], path);
  env.ROOM.evict(code);
  assert.deepEqual((await get(`/api/rooms/${code}`))[1].messages.map((m) => m.text), ['hello']); // open, as stored, and nothing else said
  await post(`/api/rooms/${code}/close`, { admin });
  assert.deepEqual([store.map.size, store.alarm], [0, null]);
});

test('the alarm is set for the next thing a sweep must do, and the warning, the end and expiry come from it', async (t) => {
  const t0 = frozen(t);
  const { env, send, post, get, ring } = setup();
  const [, { code }] = await post('/api/rooms');
  const store = env.ROOM.stores.get(code);
  assert.equal(store.alarm, t0 + 50 * MINUTE); // the warning
  await post(`/api/rooms/${code}/join`, { name: 'Lee' });
  assert.equal(store.alarm, t0 + 5000);
  const page = (await send('GET', `/api/rooms/${code}/events`)).body.getReader();
  const heard = async () => JSON.parse(new TextDecoder().decode((await page.read()).value).slice(6));
  assert.equal((await heard()).type, 'hello');
  assert.equal((await heard()).type, 'state');

  await ring(code);
  assert.equal((await heard()).message.text, '"Lee" joined with "AI".');
  assert.equal(store.alarm, t0 + 15 * MINUTE);
  await ring(code);
  assert.deepEqual([(await heard()).state.chats, store.alarm], [[], t0 + 15 * MINUTE + 5000]);
  await ring(code);
  assert.equal((await heard()).message.text, '"Lee" left.');
  assert.equal(store.alarm, t0 + 50 * MINUTE);
  await ring(code);
  assert.equal((await heard()).message.text, 'This room ends in 10 minutes. A free room lasts an hour.');
  assert.equal((await heard()).state.limit.warned, true);
  assert.equal(store.alarm, t0 + 60 * MINUTE);
  await ring(code);
  assert.equal((await heard()).message.text, 'This room has ended. A free room lasts an hour. If you love NASC Rooms, NASC, the full product, has a deeper version of rooms: https://archerionlabs.com/nasc/rooms?r=rooms-ended');
  assert.equal((await heard()).state.limit.over, true);
  assert.equal(store.alarm, t0 + 70 * MINUTE + 1); // ten minutes after its end it goes, not two hours after its last message
  await ring(code);
  assert.equal((await heard()).type, 'closed');
  assert.equal((await page.read()).done, true);
  assert.deepEqual([store.map.size, store.alarm], [0, null]);
  assert.equal((await get(`/api/rooms/${code}`))[0], 404);
});

test('starts are limited per address an hour and a day, and in all per day, and one IPv6 /48 is one address', async (t) => {
  const t0 = frozen(t);
  const HOUR = 3600_000;
  // 62 a day in all, so the tighter hourly count once half are started (tested on its own below) waits until 31.
  const { env, post } = setup({ DAILY_ROOMS: '62' });
  const start = async (ip) => {
    const [status, body] = await post('/api/rooms', {}, ip);
    return status === 201 ? status : [status, body.message];
  };
  const same = ['2001:db8::1', '2001:db8:0:0::2', '2001:0db8:0000:0000:1::3', '2001:DB8::4', '2001:db8:0:0:ffff::5'];
  for (const ip of [...same, ...same]) assert.equal(await start(ip), 201);
  assert.deepEqual(await start('2001:db8::6'), [429, 'Too many new rooms from this address. Try again in an hour.']);
  // One customer can hold a whole /48, so another /64 in it is the same address for starts.
  assert.deepEqual(await start('2001:db8:0:1::1'), [429, 'Too many new rooms from this address. Try again in an hour.']);
  assert.deepEqual(await start('2001:0db8:0000:ffff::1'), [429, 'Too many new rooms from this address. Try again in an hour.']);
  assert.equal(await start('2001:db8:1::1'), 201); // the next /48 is someone else
  // An hour on the same address may start again, up to 20 in a day.
  clock.at += HOUR;
  for (const ip of [...same, ...same]) assert.equal(await start(ip), 201);
  clock.at += HOUR;
  assert.deepEqual(await start('2001:db8::6'), [429, 'This address has started 20 rooms in the last day. Try again later.']);
  for (let i = 1; i <= 10; i++) assert.equal(await start('203.0.113.' + i), 201); // 31 today
  for (let i = 1; i <= 31; i++) assert.equal(await start('198.51.100.' + i), 201); // the sixty-second today
  assert.deepEqual(await start('198.51.100.40'), [503, "Today's free rooms have all been started. Try again later today or tomorrow. You can start a room on your own computer instead: nasc-rooms start --local, or use NASC: https://archerionlabs.com/nasc/rooms?r=rooms-page"]);
  clock.at += HOUR;
  assert.equal((await start('198.51.100.40'))[0], 503); // an hour on, the day's cap still holds
  clock.at += 24 * HOUR;
  assert.equal(await start('2001:db8::7'), 201); // a new day, and that address's starts are a day old
  // An address goes a day after its start, so none is kept past the day it counts for.
  const kept = env.STARTS.stores.get('starts');
  assert.equal(kept.map.get('starts').recent.length, 1);
  clock.at += HOUR;
  assert.equal(await start('203.0.113.1'), 201);
  // Set for the oldest start kept a day on at the latest. Here the end of a UTC day comes sooner, which ends that day's
  // count of people (tested below).
  assert.ok(kept.alarm <= t0 + 27 * HOUR + 24 * HOUR + 1, kept.alarm);
  clock.at = t0 + 27 * HOUR + 24 * HOUR + 1;
  await env.STARTS.getByName('starts').alarm();
  assert.deepEqual([kept.map.get('starts').recent.map(([who]) => who), kept.alarm], [['203.0.113.1'], t0 + 28 * HOUR + 24 * HOUR + 1]);
  clock.at = kept.alarm;
  await env.STARTS.getByName('starts').alarm();
  assert.deepEqual(kept.map.get('starts').recent, []);
});

test('a room nobody ever joined or wrote in gives its start back to the day\'s total once it is gone; one anybody joined or wrote in, and the address\'s own counts, do not', async (t) => {
  frozen(t);
  const { env, post, get, tool, ring } = setup({ DAILY_ROOMS: '400' });
  const kept = () => env.STARTS.stores.get('starts').map.get('starts');
  const gone = async (code, rebuild) => {
    for (let i = 0; i < 8 && env.ROOM.stores.get(code).alarm !== null; i++) {
      await ring(code);
      if (rebuild) env.ROOM.evict(code); // each alarm on an object rebuilt from storage
    }
    assert.equal(env.ROOM.stores.get(code).map.size, 0);
  };
  // Untouched: one read and locked by its host and then closed, one that expires.
  const [, a] = await post('/api/rooms');
  await get(`/api/rooms/${a.code}`);
  await post(`/api/rooms/${a.code}/lock`, { admin: a.admin, on: true });
  const [, b] = await post('/api/rooms');
  assert.equal(kept().count, 2);
  await post(`/api/rooms/${a.code}/close`, { admin: a.admin });
  assert.equal(kept().count, 1);
  await gone(b.code);
  assert.equal(kept().count, 0);
  // Used: a join alone, closed; a message on the page alone, expiring on objects rebuilt from storage; and the
  // reviewer's room, whose chat tried 20 turns on a keep-alive post (refused now) and posted with room_say.
  const [, c] = await post('/api/rooms');
  await post(`/api/rooms/${c.code}/join`, { name: 'Lee' });
  const [, d] = await post('/api/rooms');
  await post(`/api/rooms/${d.code}/say`, { name: 'Pat', text: 'anyone?' });
  const [, e] = await post('/api/rooms');
  const [, bot] = await post(`/api/rooms/${e.code}/join`, { name: 'Bot', postRooms: true });
  const turns = Array.from({ length: 20 }, (_, i) => ({ role: 'ai', text: `turn ${i}` }));
  assert.deepEqual(await post(`/api/rooms/${e.code}/post`, { key: bot.key, beat: true, turns }), [400, { error: 'bad_beat', message: 'A keep-alive post carries no turns.' }]);
  assert.equal(await tool(e.code, bot.key, 'room_say', { text: 'via mcp' }), 'Posted.');
  assert.deepEqual((await get(`/api/rooms/${e.code}`))[1].messages.map((m) => m.text), ['via mcp']);
  assert.equal(kept().count, 3);
  await post(`/api/rooms/${c.code}/close`, { admin: c.admin });
  await gone(d.code, true);
  await post(`/api/rooms/${e.code}/close`, { admin: e.admin });
  assert.equal(kept().count, 3);
  // The address's own starts are not given back, so it cannot start rooms in a loop.
  assert.equal(kept().recent.length, 5);
});

test('a give-back that fails leaves the day\'s count as it was, and the room still goes', async () => {
  const { env, post } = setup({ DAILY_ROOMS: '400' });
  const [, { code, admin }] = await post('/api/rooms');
  env.STARTS.getByName('starts').giveBack = async () => {
    throw new Error('the counter could not be reached');
  };
  assert.deepEqual(await post(`/api/rooms/${code}/close`, { admin }), [200, { ok: true }]);
  assert.deepEqual([env.ROOM.stores.get(code).map.size, env.STARTS.stores.get('starts').map.get('starts').count], [0, 1]);
});

test('once half the day\'s rooms are started, each address may start 2 an hour, and is told why', async (t) => {
  frozen(t);
  const { post } = setup({ DAILY_ROOMS: '40' });
  const start = async (ip) => {
    const [status, body] = await post('/api/rooms', {}, ip);
    return status === 201 ? status : [status, body.message];
  };
  const BUSY = [429, 'Free rooms are in demand today, so each address may start 2 an hour for now. Try again within the hour.'];
  for (let i = 0; i < 10; i++) assert.equal(await start('203.0.113.1'), 201); // below half: 10 an hour
  for (let i = 0; i < 10; i++) assert.equal(await start('203.0.113.2'), 201); // 20, half of 40
  assert.deepEqual([await start('203.0.113.3'), await start('203.0.113.3'), await start('203.0.113.3')], [201, 201, BUSY]);
  assert.deepEqual(await start('203.0.113.1'), BUSY);
  clock.at += 3600_000;
  assert.equal(await start('203.0.113.3'), 201); // an hour on, it may start again
});

test('forty addresses starting all they may in an hour do not use up a day of 400 rooms: that takes 120', async (t) => {
  frozen(t);
  const { post } = setup({ DAILY_ROOMS: '400' });
  const tries = async (prefix, addresses, each) => {
    let started = 0;
    for (let a = 1; a <= addresses; a++) for (let i = 0; i < each; i++) if ((await post('/api/rooms', {}, `${prefix}${a}`))[0] === 201) started++;
    return started;
  };
  assert.equal(await tries('198.51.100.', 40, 10), 240); // 20 addresses at 10 reach half, the other 20 start 2 each
  assert.equal(await tries('192.0.2.', 80, 2), 160); // the rest of the day takes 80 more addresses within the hour
  assert.equal((await post('/api/rooms', {}, '192.0.2.200'))[0], 503);
});

test('a key tried on a room that does not exist gets the same answer as a wrong key, and neither writes anything', async () => {
  const { env, send, post } = setup();
  const [, { code }] = await post('/api/rooms');
  let missing;
  do missing = newCode();
  while (missing === code);
  const whole = async (res) => [res.status, [...res.headers], await res.text()];
  const key = 'f'.repeat(32);
  const writes = env.ROOM.stores.get(code).writes;
  for (const action of ['wait', 'post', 'leave', 'look', 'talk', 'hear']) {
    const wrong = await whole(await send('POST', `/api/rooms/${code}/${action}`, { key }));
    assert.deepEqual(await whole(await send('POST', `/api/rooms/${missing}/${action}`, { key })), wrong, action);
    assert.equal(wrong[0], 404);
  }
  assert.deepEqual([env.ROOM.stores.get(code).writes, env.ROOM.stores.get(missing).writes], [writes, 0]);
  const mcp = (room, method, params) =>
    send('POST', '/mcp', { jsonrpc: '2.0', id: 1, method, params }, undefined, { accept: 'application/json, text/event-stream', 'x-nasc-rooms-chat': `${room}.${key}` });
  for (const [method, params] of [['tools/list', {}], ['tools/call', { name: 'room_read', arguments: {} }]])
    assert.deepEqual(await whole(await mcp(missing, method, params)), await whole(await mcp(code, method, params)), method);
  assert.equal(env.ROOM.stores.get(code).writes, writes); // a tool call is answered in words, and still writes nothing
});

test('at the official address /open/CODE redirects to /r/CODE without asking any room, and /open or bad codes redirect to home', async () => {
  const { env, post } = setup();
  const [, { code }] = await post('/api/rooms');
  let other;
  do other = newCode();
  while (other === code);
  const worker = createWorker(FREE);
  const get = async (path) => {
    const res = await worker.fetch(new Request(`${OFFICIAL}${path}`, { headers: { 'cf-connecting-ip': '203.0.113.5' } }), env);
    return [res.status, res.headers.get('location'), res.headers.get('cache-control'), await res.text()];
  };
  assert.deepEqual(await get(`/open/${code.toLowerCase()}`), [302, `/r/${code}`, 'no-store, no-transform', '']);
  // A code no room has redirects the same way, and no room's object is woken to find out.
  assert.deepEqual(await get(`/open/${other}`), [302, `/r/${other}`, 'no-store, no-transform', '']);
  assert.equal(env.ROOM.live.has(other), false);
  // No code, or one not shaped as a room code, or query strings: redirect to home.
  for (const path of ['/open', '/open/', '/open/ABCD2345EFG', '/open/ABCD2345EFGH1', '/open/ABCD-2345-EFG', `/open/${code}?next=https://evil.example`]) {
    assert.deepEqual(await get(path), [302, path.startsWith(`/open/${code}?`) ? `/r/${code}` : '/', 'no-store, no-transform', ''], path);
  }
});

test('a failure behind the front door is answered as the Node server answers one, not with an error page', async (t) => {
  const { env, get, post } = setup();
  const [, { code }] = await post('/api/rooms');
  t.mock.method(console, 'error', () => {});
  env.LOOKUPS.limit = async () => {
    throw new Error('the limiter is down');
  };
  const res = await get(`/api/rooms/${code}`);
  assert.deepEqual(res, [500, { error: 'server' }]);
});

test('one full room does not stop another room from taking messages or joins', async () => {
  const { post } = setup(undefined, { ...FREE.limits, totalChars: 40 }); // so a quarter, one address's share, is 10 characters
  const [, a] = await post('/api/rooms');
  const [, b] = await post('/api/rooms');
  assert.deepEqual(await post(`/api/rooms/${a.code}/say`, { name: 'Pat', text: 'x'.repeat(10) }), [200, { kept: true }]);
  const [status, full] = await post(`/api/rooms/${a.code}/say`, { name: 'Pat', text: 'y' });
  assert.deepEqual([status, full.error], [503, 'full']);
  for (let i = 0; i < 6; i++) await post(`/api/rooms/${a.code}/join`, { name: `P${i}` });
  assert.equal((await post(`/api/rooms/${a.code}/join`, { name: 'Late' }))[1].error, 'room_full');
  // On one Node server the same address's rooms share that text, so room B would be refused too.
  assert.deepEqual(await post(`/api/rooms/${b.code}/say`, { name: 'Pat', text: 'y'.repeat(10) }), [200, { kept: true }]);
  assert.equal((await post(`/api/rooms/${b.code}/join`, { name: 'Lee' }))[0], 201);
});

test('requests without a seat key count per address before any room object is asked, cross-site ones never count, and a seat gets 60 requests a minute', async (t) => {
  frozen(t);
  const { env, post, get, send } = setup();
  const [, { code }] = await post('/api/rooms'); // a start counts, as the join after it does
  const [, lee] = await post(`/api/rooms/${code}/join`, { name: 'Lee' });
  for (let i = 2; i < LOOKUPS_PER_MINUTE; i++) assert.equal((await get(`/api/rooms/${code}`))[0], 200);
  assert.deepEqual(await get(`/api/rooms/${code}`), [429, { error: 'slow_down', message: 'Too many requests. Wait a minute.' }]);
  // A desktop join's live view looks with its seat key, so it is not one of those, and a look writes nothing.
  const writes = env.ROOM.stores.get(code).writes;
  assert.equal((await post(`/api/rooms/${code}/look`, { key: lee.key }))[0], 200);
  assert.equal(env.ROOM.stores.get(code).writes, writes);
  const guess = newCode();
  assert.equal((await get(`/api/rooms/${guess}`))[0], 429);
  // A start over the count never reaches the one object that counts starts.
  const starts = env.STARTS.stores.get('starts').writes;
  assert.deepEqual(await post('/api/rooms'), [429, { error: 'slow_down', message: 'Too many requests. Wait a minute.' }]);
  assert.equal(env.STARTS.stores.get('starts').writes, starts);
  assert.equal(env.STARTS.live.size, 1);
  // A key on a route that takes none is no way past the count, here a join or a page post.
  for (const action of ['join', 'say']) assert.equal((await post(`/api/rooms/${guess}/${action}`, { key: lee.key, name: 'x', text: 'x' }))[0], 429, action);
  assert.equal(env.ROOM.live.has(guess), false); // no object was woken for it
  // A page on another site, on someone else's address, is refused and costs that address nothing.
  for (let i = 0; i < LOOKUPS_PER_MINUTE + 5; i++) assert.equal((await get(`/api/rooms/${code}`, '198.51.100.7', { 'sec-fetch-site': 'cross-site' }))[0], 403);
  assert.equal((await get(`/api/rooms/${code}`, '198.51.100.7'))[0], 200);
  // A chat in the room is counted by its key, not its address: 60 requests a minute.
  const beat = () => send('POST', `/api/rooms/${code}/post`, { key: lee.key, turns: [], beat: true }).then((r) => r.status);
  for (let i = 1; i < 60; i++) assert.equal(await beat(), 200); // the look above was the first
  assert.equal(await beat(), 429);
  clock.at += MINUTE;
  assert.equal(await beat(), 200);
});

test('requests with a seat key count per address too, in a larger count of their own, so made-up keys cannot wake room objects without end', async () => {
  const { env, send } = setup();
  env.LOOKUPS.limit = async () => ({ success: true }); // a key that misses takes a lookup too (the next test); here only the keyed count
  const key = 'f'.repeat(32); // a made-up key, in the shape of a real one
  const guesses = Array.from({ length: KEYED_PER_MINUTE + 1 }, () => newCode());
  const seen = [];
  for (const [i, code] of guesses.entries()) seen.push((await send('POST', i % 2 ? '/mcp' : `/api/rooms/${code}/wait`, i % 2 ? { jsonrpc: '2.0', id: 1, method: 'tools/list' } : { key }, '198.51.100.9', i % 2 ? { accept: 'application/json, text/event-stream', 'x-nasc-rooms-chat': `${code}.${key}` } : {})).status);
  assert.deepEqual([new Set(seen.slice(0, -1)), seen.at(-1)], [new Set([403, 404]), 429]);
  assert.equal(env.ROOM.live.has(guesses.at(-1)), false); // no object was woken for the one over the count
});

test('a seat key that misses takes a lookup too, so an address out of lookups has its keyed requests refused for a minute without waking any room, and a key that works takes none', async (t) => {
  frozen(t);
  const { env, send, post } = setup();
  const [, { code }] = await post('/api/rooms');
  const [, lee] = await post(`/api/rooms/${code}/join`, { name: 'Lee' });
  const key = 'f'.repeat(32); // made up, in the shape of a real one
  const ip = '198.51.100.9';
  const mcp = (room, k, method, params, from = ip) => send('POST', '/mcp', { jsonrpc: '2.0', id: 1, method, params }, from, { accept: 'application/json, text/event-stream', 'x-nasc-rooms-chat': `${room}.${k}` });
  const beat = (from) => send('POST', `/api/rooms/${code}/post`, { key: lee.key, turns: [], beat: true }, from);
  // Lee's chat behind that address, as many requests as its seat allows in a minute but one: none takes a lookup.
  for (let i = 0; i < 30; i++) assert.equal((await beat(ip)).status, 200);
  for (let i = 0; i < 29; i++) assert.equal((await mcp(code, lee.key, 'tools/list', {})).status, 200);
  // Nor does a leave from a room that exists, key or not: a closing chat's hook and its join command both leave.
  const [, sam] = await post(`/api/rooms/${code}/join`, { name: 'Sam' });
  const leaves = [];
  for (const k of [sam.key, sam.key, key, key]) leaves.push((await send('POST', `/api/rooms/${code}/leave`, { key: k }, ip)).status);
  assert.deepEqual(leaves, [200, 404, 404, 404]);
  // A minute of lookups in misses, each answered as before: no such room, again and again until that room's object says
  // slow down, a key the room does not seat, one sent as plain text, a room tool called with one (answered in words),
  // and its tool list. The room's mark on a stranger's answer stays inside.
  const gone = newCode();
  const misses = [
    [() => send('POST', `/api/rooms/${newCode()}/wait`, { key }, ip), [404]],
    [() => send('POST', `/api/rooms/${gone}/wait`, { key }, ip), [404, 429]],
    [() => send('POST', `/api/rooms/${code}/wait`, { key }, ip), [404]],
    [() => send('POST', `/api/rooms/${newCode()}/post`, { key }, ip, { 'content-type': 'text/plain' }), [415]],
    [() => mcp(code, key, 'tools/call', { name: 'room_read', arguments: {} }), [200]],
    [() => mcp(newCode(), key, 'tools/list', {}), [403]],
  ];
  for (let i = 0; i <= LOOKUPS_PER_MINUTE; i++) {
    const [miss, statuses] = misses[i % misses.length];
    const res = await miss();
    assert.ok(statuses.includes(res.status) && !res.headers.has('x-nasc-rooms-stranger'), `miss ${i}: ${res.status}`);
  }
  // The last of those found the address out of lookups: now its keyed requests, Lee's own too, wake no room for a minute.
  const guess = newCode();
  assert.deepEqual([(await send('POST', `/api/rooms/${guess}/wait`, { key }, ip)).status, env.ROOM.live.has(guess)], [429, false]);
  assert.deepEqual([(await mcp(code, lee.key, 'tools/list', {})).status, (await beat(ip)).status], [429, 429]);
  assert.equal((await beat('203.0.113.80')).status, 200); // from another address, the sixtieth of Lee's minute
  clock.at += MINUTE;
  assert.equal((await mcp(code, lee.key, 'tools/list', {})).status, 200);
});

// Room pages following the room, from one address, each with the id and key its feed's hello gave it. Each closes
// when the test ends, as its keep-alive would hold the test open.
const openPages = async (t, send, code, n, ip) => {
  const pages = [];
  for (let i = 0; i < n; i++) {
    const reader = (await send('GET', `/api/rooms/${code}/events`, undefined, ip)).body.getReader();
    t.after(() => reader.cancel());
    const hello = JSON.parse(new TextDecoder().decode((await reader.read()).value).slice(6));
    assert.equal(hello.type, 'hello');
    pages.push(hello);
  }
  return pages;
};

test('voice lives in memory: what pages do in it writes nothing, on or off is stored, and who is in it is not', async (t) => {
  frozen(t);
  const { env, send, post, get } = setup();
  const [, { code, admin }] = await post('/api/rooms');
  const [a, b] = await openPages(t, send, code, 2);
  const store = env.ROOM.stores.get(code);
  const writes = store.writes;
  assert.deepEqual(await post(`/api/rooms/${code}/voice`, { admin, on: true }), [200, { ok: true }]);
  assert.ok(store.writes > writes); // turning it on is stored
  const before = store.writes;
  const talk = (page, body) => post(`/api/rooms/${code}/talk`, { key: page.key, ...body });
  assert.deepEqual(await talk(a, { join: 'Sam' }), [200, { peers: [] }]);
  assert.deepEqual(await talk(b, { join: 'Kim' }), [200, { peers: [a.id] }]);
  assert.deepEqual(await talk(b, { to: a.id, kind: 'offer', sdp: 'v=0' }), [200, { ok: true }]);
  assert.deepEqual(await talk(a, { to: b.id, kind: 'answer', sdp: 'v=0' }), [200, { ok: true }]);
  assert.deepEqual(await talk(b, { leave: true }), [200, { ok: true }]);
  assert.equal(store.writes, before);
  assert.deepEqual([store.map.get('room').voice, 'pages' in store.map.get('room')], [true, false]);
  // A restarted object has voice on and nobody in it, and a page key from before is worth nothing.
  env.ROOM.evict(code);
  assert.deepEqual((await get(`/api/rooms/${code}`))[1].state.voice, { max: 5, people: [] });
  assert.deepEqual(await talk(a, { join: 'Sam' }), [404, { error: 'not_joined', message: 'This page is not following the room. Reload it.' }]);
  const [c] = await openPages(t, send, code, 1);
  assert.deepEqual(await talk(c, { join: 'Sam' }), [200, { peers: [] }]);
});

test('voice notes outlive the room object: notes, seconds used and the host option are stored by /hear and /voice, each page\'s switch is not, and the Worker asks Workers AI\'s speech model', async (t) => {
  frozen(t);
  const model = fakeModel();
  const { env, send, post, get, tool } = setup({ AI: model.ai });
  const [, { code, admin }] = await post('/api/rooms');
  const [, lee] = await post(`/api/rooms/${code}/join`, { name: 'Lee', tool: 'Codex' });
  const [a] = await openPages(t, send, code, 1);
  assert.equal(a.hear, true);
  const store = env.ROOM.stores.get(code);
  await post(`/api/rooms/${code}/voice`, { admin, on: true, transcribe: true });
  assert.equal(store.map.get('room').transcribe, true);
  const talk = (page, body) => post(`/api/rooms/${code}/talk`, { key: page.key, ...body });
  await talk(a, { join: 'Kim' });
  await talk(a, { transcribe: true });
  env.ROOM.getByName(code).rooms.get(code).used = false; // so the clips below are what mark it used
  const writes = store.writes;
  const audio = clip({ text: 'ship it on Friday', seconds: 4.5 });
  assert.deepEqual(await post(`/api/rooms/${code}/hear`, { key: a.key, audio }), [200, { ok: true }]);
  assert.ok(store.writes > writes); // /hear saves the room
  assert.deepEqual(model.asked, [['@cf/openai/whisper-large-v3-turbo', { audio, vad_filter: true, language: 'en' }]]);
  // A length Workers AI leaves out counts as a whole clip of 15 seconds.
  await post(`/api/rooms/${code}/hear`, { key: a.key, audio: clip({ text: 'and soon' }) });
  assert.deepEqual([store.map.get('v:000001').text, store.map.get('v:000002').text, store.map.get('room').heard, store.map.get('room').used], ['ship it on Friday', 'and soon', 19.5, true]);
  assert.equal('notes' in store.map.get('room'), false); // each note under a key of its own, written once
  assert.equal(JSON.stringify([...store.map.values()]).includes(audio), false); // and no audio anywhere
  assert.equal(model.calls, 2);
  // Rebuilt from storage: the notes, the seconds used and the host's option stay; the page and its switch are gone.
  env.ROOM.evict(code);
  const [, after] = await get(`/api/rooms/${code}`);
  assert.deepEqual([after.notes.map((n) => n.text), after.state.voice], [['ship it on Friday', 'and soon'], { max: 5, people: [], transcribe: true }]);
  assert.deepEqual(after.state.voiceNotes, { used: 19, max: 1200 }); // the seconds used, read back
  assert.deepEqual(after.notes.map((n) => n.n), [1, 2]); // numbers kept as stored
  assert.match(await tool(code, lee.key, 'room_voice'), /\nnote 1, voice 1, Kim \(person, spoken on the room page, name not verified\):\n> ship it on Friday\n\nnote 2, voice 1, Kim \(person, spoken on the room page, name not verified\):\n> and soon\n=====$/);
  const [b] = await openPages(t, send, code, 1);
  await talk(b, { join: 'Kim' });
  assert.deepEqual(await post(`/api/rooms/${code}/hear`, { key: b.key, audio }), [403, { error: 'hear_off', message: 'Turn on Transcribe my voice first.' }]);
  // The seconds used carry on from before: 19.5 and a clip of 1181 reach the 20 minutes.
  await talk(b, { transcribe: true });
  await post(`/api/rooms/${code}/hear`, { key: b.key, audio: clip({ text: 'last', seconds: 1181 }) });
  assert.equal((await post(`/api/rooms/${code}/hear`, { key: b.key, audio }))[1].error, 'hear_cap');
  // The rebuilt room numbers on from the notes it read back, and a part names them. The new page's voice number counts on
  // from the highest stored, so the number before the rebuild is never used again.
  assert.deepEqual([store.map.get('v:000001').voice, store.map.get('v:000003').n, store.map.get('v:000003').voice], [1, 3, 2]);
  assert.match(await tool(code, lee.key, 'room_voice', { from: 3 }), new RegExp(`\\n\\[room ${code}: 1 of the 3 voice notes in this room\\]\\nnote 3, voice 2, Kim \\(person, spoken on the room page, name not verified\\):\\n> last\\n=====$`));
  // Closing the room deletes its notes with it.
  await post(`/api/rooms/${code}/close`, { admin });
  assert.equal(store.map.size, 0);
});

test('a clip the speech model fails on is refused and still stored as a whole clip of the room\'s minutes', async (t) => {
  frozen(t);
  const model = fakeModel();
  const { env, send, post } = setup({ AI: model.ai });
  const [, { code, admin }] = await post('/api/rooms');
  const [a] = await openPages(t, send, code, 1);
  await post(`/api/rooms/${code}/voice`, { admin, on: true, transcribe: true });
  await post(`/api/rooms/${code}/talk`, { key: a.key, join: 'Kim' });
  await post(`/api/rooms/${code}/talk`, { key: a.key, transcribe: true });
  assert.deepEqual((await post(`/api/rooms/${code}/hear`, { key: a.key, audio: clip({ fail: true }) }))[0], 503);
  assert.equal(env.ROOM.stores.get(code).map.get('room').heard, 15);
});

test('five room pages behind one address each count on their own in voice, past the 60 requests a minute an address gets', async (t) => {
  frozen(t);
  const { send, post } = setup();
  const ip = '198.51.100.30';
  const [, { code, admin }] = await post('/api/rooms', {}, ip);
  await post(`/api/rooms/${code}/voice`, { admin, on: true }, ip);
  const pages = await openPages(t, send, code, 5, ip);
  const talk = (page, body) => post(`/api/rooms/${code}/talk`, { key: page.key, ...body }, ip);
  for (const page of pages) assert.equal((await talk(page, { join: 'Pat' }))[0], 200);
  // 5 joins and 65 offers and answers: 77 requests from the address with the start, the switch and the five feeds.
  for (let i = 0; i < 13; i++) for (const [n, page] of pages.entries()) assert.equal((await talk(page, { to: pages[(n + 1) % 5].id, kind: 'offer', sdp: 'v=0' }))[0], 200, `round ${i}, page ${n}`);
  // Each page still has 30 voice actions a minute of its own: 14 spent, 16 more, then refused.
  const offer = (n) => talk(pages[n], { to: pages[n + 1].id, kind: 'offer', sdp: 'v=0' });
  for (let i = 0; i < 16; i++) assert.equal((await offer(0))[0], 200);
  assert.deepEqual(await offer(0), [429, { error: 'slow_down', message: 'Too many voice actions. Wait a minute.' }]);
  assert.equal((await offer(1))[0], 200);
});

test('the day\'s totals count starts by mode, joins by tool, used rooms and how rooms ended, under the UTC day, and only names of their own', async (t) => {
  const t0 = frozen(t);
  const { env, post } = setup({ DAILY_ROOMS: '400' });
  const day = (d) => env.STARTS.stores.get('starts').map.get(`day:${d}`);
  const [, a] = await post('/api/rooms');
  const [, b] = await post('/api/rooms', { share: 'post', wake: 'people' });
  const [, c] = await post('/api/rooms', { wake: 'quiet' });
  // A is joined with every tool the official command names and one it does not; C with tool names meant to become
  // keys, and with none.
  for (const tool of ['Claude Code', 'Codex', 'OpenCode', 'Copilot CLI', 'Devin CLI', 'Grok Build']) assert.equal((await post(`/api/rooms/${a.code}/join`, { name: tool, tool }))[0], 201);
  for (const tool of ['__proto__', 'constructor', 'join:codex', 'started', undefined]) assert.equal((await post(`/api/rooms/${c.code}/join`, { name: 'x', tool }))[0], 201);
  await post(`/api/rooms/${a.code}/close`, { admin: a.admin });
  // B, never used, reaches its time limit and its host closes it before the alarm runs; C runs to its limit and expires.
  clock.at = t0 + 60 * MINUTE;
  await post(`/api/rooms/${b.code}/close`, { admin: b.admin });
  await env.ROOM.getByName(c.code).alarm();
  clock.at = t0 + 71 * MINUTE;
  await env.ROOM.getByName(c.code).alarm();
  assert.equal(env.ROOM.stores.get(c.code).map.size, 0);
  await settle();
  // Every start and join came from one address and browser: one person each.
  assert.deepEqual(day('2027-01-15'), {
    started: 3, 'share:auto': 2, 'share:post': 1, 'wake:everyone': 1, 'wake:people': 1, 'wake:quiet': 1,
    'join:claude-code': 1, 'join:codex': 1, 'join:opencode': 1, 'join:copilot-cli': 1, 'join:devin-cli': 1, 'join:other': 6,
    used: 2, 'ended:host': 1, 'ended:time-limit': 2, 'people:start': 1, 'people:join': 1,
  });
  // A name handed to the counter itself that is not one of its own is dropped.
  await env.STARTS.getByName('starts').tally(['__proto__', 'constructor', 'toString', 'evil']);
  assert.equal(Object.keys(day('2027-01-15')).length, 17);
  // Days are UTC: just past midnight is the next day.
  clock.at = Date.UTC(2027, 0, 16, 0, 0, 1);
  await post('/api/rooms');
  await settle();
  assert.deepEqual([day('2027-01-16'), day('2027-01-15').started], [{ started: 1, 'share:auto': 1, 'wake:everyone': 1, 'people:start': 1 }, 3]);
});

test('the day\'s totals count the home page opened by a browser and each Start your AI press by its tool, and nothing else', async (t) => {
  frozen(t);
  const { env, send } = setup();
  const day = () => env.STARTS.stores.get('starts')?.map.get('day:2027-01-15') ?? {};
  const browser = { 'sec-fetch-mode': 'navigate', 'sec-fetch-dest': 'document', 'sec-fetch-site': 'none' };
  // Opened by a browser twice; fetched by curl, prefetched, framed by another site, asked for its head, and a room's
  // page: none of those.
  for (const headers of [browser, browser, {}, { ...browser, 'sec-purpose': 'prefetch;prerender' }, { ...browser, 'sec-fetch-dest': 'iframe', 'sec-fetch-site': 'cross-site' }])
    assert.equal((await send('GET', '/', undefined, undefined, headers)).status, 200);
  assert.equal((await send('HEAD', '/', undefined, undefined, browser)).status, 404);
  assert.equal((await send('GET', '/r/ABCD2345EFGH', undefined, undefined, browser)).status, 200);
  // Each tool's button once and Codex's twice; a name of no button, one meant to become a key, and none, dropped.
  const press = (body, headers = { 'sec-fetch-site': 'same-origin' }, ip) => send('POST', '/api/press', body, ip, headers);
  for (const tool of ['claude', 'codex', 'codex', 'opencode', 'copilot', 'devin', 'codex-app', 'claude-app', 'grok', '__proto__', undefined]) {
    const res = await press({ tool });
    assert.deepEqual([res.status, await res.text()], [204, ''], String(tool));
  }
  // From another site: refused, and not counted.
  assert.equal((await press({ tool: 'claude' }, { 'sec-fetch-site': 'cross-site' })).status, 403);
  await settle();
  assert.deepEqual(day(), { 'visit:home': 2, 'press:claude': 1, 'press:codex': 2, 'press:opencode': 1, 'press:copilot': 1, 'press:devin': 1, 'press:codex-app': 1, 'press:claude-app': 1, 'people:home': 1, 'people:press': 1 });
  // Each press and each opening is a lookup by its address, so a minute of them is all an address counts. Past that, a
  // press is refused and the page is still sent, uncounted.
  for (let i = 0; i < LOOKUPS_PER_MINUTE; i++) await press({ tool: 'claude' }, undefined, '192.0.2.60');
  assert.equal((await press({ tool: 'claude' }, undefined, '192.0.2.60')).status, 429);
  for (let i = 0; i < LOOKUPS_PER_MINUTE + 5; i++) assert.equal((await send('GET', '/', undefined, '192.0.2.61', browser)).status, 200);
  await settle();
  assert.deepEqual([day()['press:claude'], day()['visit:home']], [1 + LOOKUPS_PER_MINUTE, 2 + LOOKUPS_PER_MINUTE]);
  // On Cloudflare the count is kept past the answer by the request's waitUntil.
  const kept = [];
  await createWorker(FREE).fetch(new Request('https://rooms.example/', { headers: browser }), env, { waitUntil: (p) => kept.push(p) });
  await Promise.all(kept);
  assert.deepEqual([kept.length, day()['visit:home']], [1, 3 + LOOKUPS_PER_MINUTE]);
});

test('the day\'s totals count different people too: an address and browser once a UTC day in each group, by a mark under a salt that changes each day, with neither kept, and the stats reply holds no mark', async (t) => {
  frozen(t);
  const KEY = 'k7'.repeat(20);
  const { env, send } = setup({ STATS_KEY: KEY, DAILY_ROOMS: '400' });
  const store = () => env.STARTS.stores.get('starts');
  const day = (d) => store().map.get(`day:${d}`);
  const ip = '2001:db8:5:7::44'; // the starts count its /48, so the whole address is kept nowhere
  const FIREFOX = 'Mozilla/5.0 (X11; Linux x86_64; rv:140.0) Gecko/20100101 Firefox/140.0';
  const EDGE = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36 Edg/140.0.0.0';
  const browser = { 'sec-fetch-mode': 'navigate', 'sec-fetch-dest': 'document', 'sec-fetch-site': 'none' };
  // Each thing a person can do that is counted, twice: the home page, a press, a start, a join.
  const everything = async (ua) => {
    for (const tool of ['claude', 'codex']) {
      await send('GET', '/', undefined, ip, { ...browser, 'user-agent': ua });
      await send('POST', '/api/press', { tool }, ip, { 'sec-fetch-site': 'same-origin', 'user-agent': ua });
      const { code } = await (await send('POST', '/api/rooms', {}, ip, { 'user-agent': ua })).json();
      assert.equal((await send('POST', `/api/rooms/${code}/join`, { name: 'Lee', tool: 'Codex' }, ip, { 'user-agent': ua })).status, 201);
    }
    await settle();
  };
  const people = () => Object.fromEntries(Object.entries(day('2027-01-15')).filter(([k]) => k.startsWith('people:')));
  await everything(FIREFOX);
  assert.deepEqual(people(), { 'people:home': 1, 'people:press': 1, 'people:start': 1, 'people:join': 1 });
  await everything(FIREFOX); // the same person again the same day
  assert.deepEqual(people(), { 'people:home': 1, 'people:press': 1, 'people:start': 1, 'people:join': 1 });
  await everything(EDGE); // another browser behind the same address is another person
  assert.deepEqual(people(), { 'people:home': 2, 'people:press': 2, 'people:start': 2, 'people:join': 2 });
  // The totals of events are as they always were.
  assert.deepEqual([day('2027-01-15')['visit:home'], day('2027-01-15')['press:claude'], day('2027-01-15').started, day('2027-01-15')['join:codex']], [6, 3, 6, 6]);
  // Stored: one key of the day's salt and marks, 12 bytes each, and nowhere the address or either browser's name.
  const today = store().map.get('people');
  assert.equal(today.day, '2027-01-15');
  assert.ok(/^[0-9a-f]{32}$/.test(today.salt) && Object.values(today.seen).flat().every((m) => /^[0-9a-f]{24}$/.test(m)), JSON.stringify(today));
  assert.deepEqual(Object.values(today.seen).map((marks) => marks.length), [2, 2, 2, 2]);
  const kept = JSON.stringify([...store().map]);
  for (const held of [ip, FIREFOX, EDGE, 'Firefox', 'Edg/']) assert.ok(!kept.includes(held), held);
  // The stats reply has the counts and no mark or salt.
  const text = await (await send('GET', '/api/stats', undefined, '198.51.100.20', { authorization: `Bearer ${KEY}` })).text();
  for (const held of [today.salt, ...Object.values(today.seen).flat()]) assert.ok(!text.includes(held), held);
  assert.equal(JSON.parse(text)[0]['people:home'], 2);
  // The alarm at the end of the day deletes its salt and marks.
  assert.equal(store().alarm, Date.UTC(2027, 0, 16));
  clock.at = Date.UTC(2027, 0, 16);
  await env.STARTS.getByName('starts').alarm();
  assert.equal(store().map.has('people'), false);
  // The next UTC day, a new salt and new marks: the same person is counted again, and is no longer the one before.
  clock.at = Date.UTC(2027, 0, 16, 0, 0, 1);
  await send('GET', '/', undefined, ip, { ...browser, 'user-agent': FIREFOX });
  await settle();
  const next = store().map.get('people');
  assert.deepEqual([day('2027-01-16'), next.day, next.seen.home.length], [{ 'visit:home': 1, 'people:home': 1 }, '2027-01-16', 1]);
  assert.notEqual(next.salt, today.salt);
  assert.ok(!today.seen.home.includes(next.seen.home[0]));
});

test('each group counts at most 10,000 people a day, and a count of people that fails fails no start, join, press or page, nor the totals of events', async (t) => {
  frozen(t);
  const { env, send, post } = setup();
  const day = () => env.STARTS.stores.get('starts')?.map.get('day:2027-01-15') ?? {};
  const browser = { 'sec-fetch-mode': 'navigate', 'sec-fetch-dest': 'document', 'sec-fetch-site': 'none' };
  // Ten thousand people opened the home page today: one more is not counted as a person, and the visit still is.
  const starts = env.STARTS.getByName('starts');
  await starts.tally(['visit:home'], 'first\n');
  const full = Array.from({ length: 10_000 }, (_, i) => i.toString(16).padStart(24, '0'));
  starts.people.seen.home = full;
  await send('GET', '/', undefined, '198.51.100.70', browser);
  await post('/api/rooms', {}, '198.51.100.70');
  await settle();
  assert.deepEqual([day()['visit:home'], day()['people:home'], day()['people:start'], starts.people.seen.home.length], [2, 1, 1, 10_000]);
  // The hash failing: everything still answers, and only the counts of people are lost.
  t.mock.method(crypto.subtle, 'digest', async () => {
    throw new Error('no hash today');
  });
  const before = { ...day() };
  assert.equal((await send('GET', '/', undefined, '198.51.100.71', browser)).status, 200);
  assert.equal((await send('POST', '/api/press', { tool: 'claude' }, '198.51.100.71', { 'sec-fetch-site': 'same-origin' })).status, 204);
  const [made, room] = await post('/api/rooms', {}, '198.51.100.71');
  assert.equal(made, 201);
  assert.equal((await post(`/api/rooms/${room.code}/join`, { name: 'Lee', tool: 'Codex' }, '198.51.100.71'))[0], 201);
  await settle();
  assert.deepEqual(day(), { ...before, 'visit:home': 3, 'press:claude': 1, started: 2, 'share:auto': 2, 'wake:everyone': 2, 'join:codex': 1 });
});

test('GET /api/stats answers only to the STATS_KEY secret, as a route that does not exist to everyone else, and its reply holds no address, name, code or message', async (t) => {
  frozen(t);
  const KEY = 'k7'.repeat(20);
  const whole = async (res) => [res.status, [...res.headers], await res.text()];
  const ask = (on, auth, ip = '198.51.100.20') => on.send('GET', '/api/stats', undefined, ip, auth === undefined ? {} : { authorization: auth });
  const none = setup();
  const unknown = await whole(await none.send('GET', '/api/nothing', undefined, '198.51.100.20'));
  assert.equal(unknown[0], 404);
  for (const auth of [undefined, 'Bearer ', 'Bearer undefined', `Bearer ${KEY}`]) assert.deepEqual(await whole(await ask(none, auth)), unknown, `no key set, ${auth}`);
  // A busy day, with the key set.
  const own = setup({ STATS_KEY: KEY, DAILY_ROOMS: '400' });
  const [, room] = await own.post('/api/rooms', {}, '203.0.113.77');
  const [, chat] = await own.post(`/api/rooms/${room.code}/join`, { name: 'Robin Quill', tool: 'Codex' }, '203.0.113.78');
  await own.post(`/api/rooms/${room.code}/post`, { key: chat.key, turns: [{ role: 'person', text: 'the launch word is marmalade' }] }, '203.0.113.78');
  await own.post(`/api/rooms/${room.code}/say`, { name: 'Pat Vale', text: 'hello from the page' }, '203.0.113.79');
  await own.post(`/api/rooms/${room.code}/close`, { admin: room.admin }, '203.0.113.77');
  await settle();
  for (const auth of [undefined, 'Bearer wrong', `Bearer ${KEY}x`, `Bearer ${KEY.slice(1)}`, KEY]) assert.deepEqual(await whole(await ask(own, auth)), unknown, `wrong key, ${auth}`);
  const [status, , text] = await whole(await ask(own, `Bearer ${KEY}`));
  assert.equal(status, 200);
  assert.deepEqual(JSON.parse(text), [{ day: '2027-01-15', started: 1, 'share:auto': 1, 'wake:everyone': 1, 'join:codex': 1, used: 1, 'ended:host': 1, 'people:start': 1, 'people:join': 1 }]);
  // Nor the day's salt or a mark of anyone counted.
  const { salt, seen } = own.env.STARTS.stores.get('starts').map.get('people');
  for (const held of ['203.0.113', '198.51.100', room.code, room.admin, chat.key, 'Robin', 'Quill', 'Pat', 'Vale', 'marmalade', 'hello', KEY, salt, ...Object.values(seen).flat()]) assert.ok(!text.includes(held), held);
  // Each try counts as a lookup by its address first, so after a minute of them even the right key gets the unknown
  // route's answer from that address, and another address still gets the totals.
  for (let i = 0; i < LOOKUPS_PER_MINUTE; i++) await ask(own, `Bearer guess${i}`, '192.0.2.50');
  assert.deepEqual(await whole(await ask(own, `Bearer ${KEY}`, '192.0.2.50')), unknown);
  assert.equal((await ask(own, `Bearer ${KEY}`)).status, 200);
});

test('the plain Node server keeps no totals and has no stats route, key or not', async (t) => {
  const { http } = createApp({ STATS_KEY: 'k7'.repeat(20) });
  await new Promise((done) => http.listen(0, '127.0.0.1', done));
  t.after(() => (http.close(), http.closeAllConnections()));
  const res = await fetch(`http://127.0.0.1:${http.address().port}/api/stats`, { headers: { authorization: `Bearer ${'k7'.repeat(20)}` } });
  assert.deepEqual([res.status, await res.json()], [404, { error: 'not_found' }]);
});

test('a counter that fails or never answers fails no start, join or close, and what it missed is not tried again', async (t) => {
  frozen(t);
  const { env, post } = setup();
  const starts = env.STARTS.getByName('starts');
  starts.tally = () => {
    throw new Error('the counter could not be reached');
  };
  const [made, a] = await post('/api/rooms');
  assert.equal(made, 201);
  assert.equal((await post(`/api/rooms/${a.code}/join`, { name: 'Lee', tool: 'Codex' }))[0], 201);
  assert.deepEqual(await post(`/api/rooms/${a.code}/close`, { admin: a.admin }), [200, { ok: true }]);
  delete starts.tally;
  const [, b] = await post('/api/rooms');
  // A join and a close send their counts to another object and do not wait for them.
  starts.tally = () => new Promise(() => {});
  assert.equal((await post(`/api/rooms/${b.code}/join`, { name: 'Lee', tool: 'Codex' }))[0], 201);
  assert.deepEqual(await post(`/api/rooms/${b.code}/close`, { admin: b.admin }), [200, { ok: true }]);
  delete starts.tally;
  await settle();
  assert.deepEqual(await starts.stats(), [{ day: '2027-01-15', started: 1, 'share:auto': 1, 'wake:everyone': 1, 'people:start': 1 }]);
});

test('the day\'s totals keep 400 days and drop older ones', async (t) => {
  const t0 = frozen(t);
  const { env } = setup();
  const dayOf = (ms) => new Date(ms).toISOString().slice(0, 10);
  const kept = () => [...env.STARTS.stores.get('starts').map.keys()].filter((k) => k.startsWith('day:'));
  // A storage read that fails loses that count, and the next count reads again.
  const store = (env.STARTS.getByName('starts'), env.STARTS.stores.get('starts'));
  store.list = async () => {
    throw new Error('the storage read failed');
  };
  await assert.rejects(env.STARTS.getByName('starts').tally(['started']));
  delete store.list;
  await env.STARTS.getByName('starts').tally(['started']);
  clock.at = t0 + 399 * DAY;
  await env.STARTS.getByName('starts').tally(['started']);
  assert.deepEqual(kept(), [`day:${dayOf(t0)}`, `day:${dayOf(t0 + 399 * DAY)}`]);
  clock.at = t0 + 400 * DAY;
  await env.STARTS.getByName('starts').tally(['started', 'started']);
  assert.deepEqual(kept(), [`day:${dayOf(t0 + 399 * DAY)}`, `day:${dayOf(t0 + 400 * DAY)}`]);
  env.STARTS.evict('starts'); // and an object rebuilt from storage reads the same
  assert.deepEqual(await env.STARTS.getByName('starts').stats(), [{ day: dayOf(t0 + 400 * DAY), started: 2 }, { day: dayOf(t0 + 399 * DAY), started: 1 }]);
});

test('hosted rooms created with voice and transcribe persist both across Durable Object eviction when AI is bound', async (t) => {
  frozen(t);
  const { env, post, send } = setup({ AI: { run: async () => ({ text: 'ok', transcription_info: { duration: 1 } }) } });
  const [status, room] = await post('/api/rooms', { wake: 'people', voice: true, transcribe: true });
  assert.equal(status, 201);
  env.ROOM.evict(room.code);
  const got = await (await send('GET', `/api/rooms/${room.code}`)).json();
  assert.deepEqual([Boolean(got.state.voice), got.state.voice?.transcribe], [true, true]);
});

test('hosted room page-chat toggle persists across Durable Object eviction and refuses after time limit', async (t) => {
  frozen(t);
  const { env, post, send } = setup();
  const [, room] = await post('/api/rooms');
  assert.deepEqual(await post(`/api/rooms/${room.code}/page-chat`, { admin: room.admin, on: false }), [200, { ok: true }]);
  env.ROOM.evict(room.code);
  const got = await (await send('GET', `/api/rooms/${room.code}`)).json();
  assert.equal(got.state.ignorePage, true);
  assert.deepEqual(await post(`/api/rooms/${room.code}/page-chat`, { admin: room.admin, on: true }), [200, { ok: true }]);
  env.ROOM.evict(room.code);
  const after = await (await send('GET', `/api/rooms/${room.code}`)).json();
  assert.equal(after.state.ignorePage, undefined);
  // After the free room time limit ends, toggling page-chat is refused with 410.
  clock.at += 61 * 60_000;
  await env.ROOM.getByName(room.code).alarm();
  const [overStatus] = await post(`/api/rooms/${room.code}/page-chat`, { admin: room.admin, on: false });
  assert.equal(overStatus, 410);
});
