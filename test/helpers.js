// What the test files share: a wait for something to become true, the page nasc-rooms open shows, and the scratch
// NASC_ROOMS_HOME with the chat states and join records the hooks keep there. Loading this file changes nothing: the hook reads NASC_ROOMS_HOME as
// it loads, so `hookHome` sets it first and only then loads the hook.
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';

export { sleep };

// Waits until `ready` holds, looking every 50 ms, and fails the test if it still does not after `ms`, saying `why`.
export async function until(ready, ms = 10_000, why = () => `not ready after ${ms} ms: ${ready}`) {
  for (const end = Date.now() + ms; !(await ready()); await sleep(50)) if (Date.now() >= end) assert.fail(why());
}

export const KEY = 'a'.repeat(32);
export const ROOM = 'ABCD2345EFGH'; // a room code in the shape a server gives
// The first prompt `nasc-rooms join` starts the tool with.
export const first = (name) => `NASC Rooms: this chat is now in room ${ROOM} as ${name}.`;

// The page nasc-rooms open showed, from the address it wrote to the suite's file (NASC_ROOMS_TEST_PAGE) in place of a
// browser: its origin, port and key, and `api`, which calls it as the page does: with the key, and an answer as JSON
// from the page's own origin.
export async function pageAt(file) {
  const read = () => (existsSync(file) ? readFileSync(file, 'utf8') : '');
  await until(() => /^http:\/\/127\.0\.0\.1:\d+\/#k=[0-9a-f]{64}$/.test(read()), 30_000);
  const { origin, port, hash } = new URL(read());
  const key = hash.slice('#k='.length);
  const api = async (path, body) => {
    const res = await fetch(
      origin + path,
      body === undefined
        ? { headers: { 'X-Nasc-Rooms-Page': key } }
        : { method: 'POST', headers: { 'X-Nasc-Rooms-Page': key, 'Content-Type': 'application/json', Origin: origin }, body: JSON.stringify(body) },
    );
    return { status: res.status, headers: res.headers, body: await res.json().catch(() => null) };
  };
  return { origin, port: Number(port), key, api };
}

// A new scratch NASC_ROOMS_HOME, the hook loaded with it, and helpers over the chat states in it.
export async function hookHome() {
  const HOME = (process.env.NASC_ROOMS_HOME = mkdtempSync(join(tmpdir(), 'nasc-rooms-home-')));
  const hook = await import('../hook/hook.mjs');
  const stateFile = (id, home) => join(home, 'chats', `${id}.json`);
  const stateOf = (id, home = HOME) => (existsSync(stateFile(id, home)) ? JSON.parse(readFileSync(stateFile(id, home), 'utf8')) : null);
  // What the listener does when it rings, and what a turn end does after a woken turn. A ring with no time is one the
  // prompt hook notes for a wake that arrived with no ring under way.
  const setState = (id, change) => writeFileSync(stateFile(id, HOME), JSON.stringify({ ...stateOf(id), ...change }));
  const ring = (id, timed = true) => setState(id, { ringing: true, ...(timed && { rung: Date.now() }) });
  const endTurn = (id) => setState(id, { ringing: undefined, woken: undefined });
  // What `nasc-rooms join` leaves for its chat under its launch name, which the first prompt takes.
  const leaveRecord = (launch, prompt = first('Lee'), room = ROOM, key = KEY, server = 'http://127.0.0.1:9') => {
    const file = hook.recordFile(launch, prompt);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, JSON.stringify({ server, room, key, seat: 's-' + launch }));
    return file;
  };
  return { HOME, hook, stateOf, setState, ring, endTurn, leaveRecord };
}
