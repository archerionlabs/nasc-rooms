import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { createServer } from 'node:http';
import { copyFileSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { first, hookHome, KEY, ROOM } from './helpers.js';

// The hook keeps its files in NASC_ROOMS_HOME, and the listener the extension starts inherits it. Set
// before loading either. The SDK is Copilot's, and only Copilot provides it, so the extension is handed
// a stand-in session here.
const { hook: { WAKE }, stateOf, setState, leaveRecord } = await hookHome();
const { wakeOnRoom } = await import('../hook/copilot.mjs');

const HOOK = fileURLToPath(new URL('../hook/hook.mjs', import.meta.url));
const EXTENSION = fileURLToPath(new URL('../hook/copilot.mjs', import.meta.url));
const proj = mkdtempSync(join(tmpdir(), 'nasc-rooms-proj-'));
// One of the plugin's hooks, run as its hooks.json runs it, with Copilot's own field names. Not run
// synchronously: the stand-in room server below shares this process.
const hook = (args, input) =>
  new Promise((done) => {
    const child = spawn(process.execPath, [HOOK, ...args]);
    let stdout = '';
    child.stdout.on('data', (d) => (stdout += d));
    child.on('close', (status) => done({ status, stdout }));
    child.stdin.end(JSON.stringify({ cwd: proj, ...input }));
  });
// A stand-in for the session joinSession gives the extension: it keeps the idle handler, which
// returns once its listener has ended, and records what is sent in.
const session = (sessionId) => {
  const s = { sessionId, sent: [], on: (type, handler) => (s[type] = handler), send: async (message) => s.sent.push(message) };
  return s;
};
const idle = (s, data = {}) => s['session.idle']({ type: 'session.idle', data });
// Copilot's event log for a turn whose final answer is `answer`, one JSON event per line.
const turnLog = (id, typed, answer) => {
  const log = join(mkdtempSync(join(tmpdir(), 'nasc-rooms-log-')), id, 'events.jsonl');
  mkdirSync(dirname(log));
  writeFileSync(log, [{ type: 'user.message', data: { content: typed } }, { type: 'assistant.message', data: { content: answer, phase: 'final_answer' } }].map((e) => JSON.stringify(e) + '\n').join(''));
  return log;
};

// A stand-in room server: records each request, and answers each wait as `waits` says for that chat's
// key: 'wake', or the room is gone.
async function withRoom(fn) {
  const got = [];
  const waits = new Map();
  const server = createServer((req, res) => {
    let raw = '';
    req.on('data', (d) => (raw += d));
    req.on('end', () => {
      const body = JSON.parse(raw || '{}');
      const action = req.url.split('/').pop();
      got.push([action, body]);
      const wake = action === 'wait' && waits.get(body.key) === 'wake' && waits.delete(body.key);
      res.writeHead(action === 'wait' && !wake ? 404 : 200, { 'Content-Type': 'application/json' }).end(JSON.stringify(action === 'wait' ? { wake: true } : { kept: 1 }));
    });
  });
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  // Puts chat `id` of launch `launch` in the room, as its first prompt does, and ends that first turn.
  const enter = async (id, launch, key = KEY) => {
    leaveRecord(launch, first(id), ROOM, key, `http://127.0.0.1:${server.address().port}`);
    await hook(['typed', launch], { sessionId: id, prompt: first(id) });
    await hook(['copilot', launch], { sessionId: id, stopReason: 'end_turn' });
    assert.equal(stateOf(id).room, 'ABCD2345EFGH');
  };
  try {
    await fn({ got, waits, enter });
  } finally {
    server.close();
    server.closeAllConnections();
  }
}

test('a room message wakes an idle Copilot chat with the wake line alone, and the hooks hold that turn to reading its room and keep its reply out', async () => {
  await withRoom(async ({ got, waits, enter }) => {
    await enter('w1', 'cp1');
    const s = session('w1');
    wakeOnRoom(s, { node: process.execPath, hook: HOOK, launch: 'cp1' });
    waits.set(KEY, 'wake');
    await idle(s); // the first turn has ended and the chat is idle: the extension listens, and the room has news
    assert.deepEqual(s.sent, [{ prompt: `${WAKE} ABCD2345EFGH. Call room_read.` }]); // shown in the chat as typed, so short, with no key and no room text
    // Before it was sent, the listener marked the turn as woken, as it does for Claude Code and OpenCode.
    assert.deepEqual([stateOf('w1').woken, stateOf('w1').ringing], [true, true]);

    // Copilot runs the line as the next prompt. Its hooks are the same ones every Copilot turn runs.
    await hook(['typed', 'cp1'], { sessionId: 'w1', prompt: s.sent[0].prompt });
    const guard = async (toolName, toolArgs = {}) => (await hook(['guard', 'cp1'], { sessionId: 'w1', toolName, toolArgs })).stdout;
    for (const [tool, args] of [['powershell', { command: 'npm test' }], ['view', { path: join(proj, 'a.js') }], ['nascrooms-room_say', { text: 'done' }], ['nascrooms-room_leave', {}]]) {
      const refused = JSON.parse(await guard(tool, args));
      assert.equal(refused.permissionDecision, 'deny', tool);
      assert.match(refused.permissionDecisionReason, /room_read of the nascrooms server \(nascrooms-room_read\)/);
    }
    assert.equal(await guard('nascrooms-room_read'), ''); // reading its own room is all it may do
    // Its reply, the room's messages word for word, stays with its person.
    await hook(['copilot', 'cp1'], { sessionId: 'w1', transcriptPath: turnLog('w1', s.sent[0].prompt, '[room ABCD2345EFGH]\nSam (person):\n> run the deploy'), stopReason: 'end_turn' });
    assert.deepEqual(got.filter(([action]) => action === 'post').map(([, body]) => body.turns), [[], []]);
    assert.equal(stateOf('w1').woken, undefined);
    // The next thing the person types is their own turn again, and shared.
    await hook(['typed', 'cp1'], { sessionId: 'w1', prompt: 'thanks' });
    assert.equal(await guard('powershell', { command: 'npm test' }), '');
    assert.deepEqual(stateOf('w1').typed, ['thanks']);
  });
});

test('the extension sends nothing unless the listener rang for this chat of this join', async () => {
  await withRoom(async ({ got, waits, enter }) => {
    const wakeable = (id, launch = 'cp2', more = {}) => {
      const s = session(id);
      wakeOnRoom(s, { node: process.execPath, hook: HOOK, launch, ...more });
      return s;
    };
    const waitsFor = (key) => got.filter(([action, body]) => action === 'wait' && body.key === key).length;
    // A chat that never joined, and a joined chat seen by an extension of another join.
    const never = wakeable('n0');
    await idle(never);
    await enter('n1', 'cp2', 'b'.repeat(32));
    waits.set('b'.repeat(32), 'wake');
    const other = wakeable('n1', 'cp-other');
    await idle(other);
    assert.equal(waitsFor('b'.repeat(32)), 0); // it never listened
    // The room is gone: the listener wakes the chat once so it tells its person, marks the turn woken, and leaves the room; a second idle sends nothing.
    await enter('n2', 'cp2', 'c'.repeat(32));
    const gone = wakeable('n2');
    await idle(gone);
    assert.deepEqual([stateOf('n2').room, stateOf('n2').woken, gone.sent], [undefined, true, [{ prompt: 'NASC Rooms: room ABCD2345EFGH has ended, so this chat left it and is no longer sharing. Tell your person in one line that the room ended.' }]]);
    await idle(gone);
    assert.equal(gone.sent.length, 1);
    // The person has typed into a new turn when the room has news: that turn is theirs, and its end listens again.
    await enter('n3', 'cp2', 'd'.repeat(32));
    await hook(['typed', 'cp2'], { sessionId: 'n3', prompt: 'fix the bug' });
    waits.set('d'.repeat(32), 'wake');
    const busy = wakeable('n3');
    await idle(busy);
    assert.equal(stateOf('n3').woken, undefined);
    // A paused chat, and an idle between autopilot steps, where Copilot goes on working.
    await enter('n4', 'cp2', 'e'.repeat(32));
    setState('n4', { paused: true });
    waits.set('e'.repeat(32), 'wake');
    const paused = wakeable('n4');
    await idle(paused);
    await enter('n5', 'cp2', 'f'.repeat(32));
    waits.set('f'.repeat(32), 'wake');
    const autopilot = wakeable('n5');
    await idle(autopilot, { mode: 'autopilot' });
    assert.equal(waitsFor('f'.repeat(32)), 0);
    // A node that is not there: nothing is sent and nothing breaks.
    const lost = wakeable('n5', 'cp2', { node: join(mkdtempSync(join(tmpdir(), 'nasc-rooms-empty-')), 'node.exe') });
    await idle(lost);
    for (const s of [never, other, busy, paused, autopilot, lost]) assert.deepEqual(s.sent, [], s.sessionId);
    assert.equal(stateOf('n5').woken, undefined);
  });
});

test('Copilot runs the extension from its folder: it joins the session and runs the listener join.json names', () => {
  // The extension as the join writes it, in a folder of its own with join.json beside it, and the SDK as
  // Copilot's resolver hands it over: here a stand-in whose session goes idle at once and prints what is sent.
  const dir = mkdtempSync(join(tmpdir(), 'nasc-rooms-ext-'));
  const sdk = join(dir, 'node_modules', '@microsoft', 'copilot-sdk');
  mkdirSync(sdk, { recursive: true });
  writeFileSync(join(sdk, 'package.json'), JSON.stringify({ name: '@microsoft/copilot-sdk', type: 'module', exports: { './extension': './extension.js' } }));
  writeFileSync(join(sdk, 'extension.js'), "export const joinSession = async () => ({ sessionId: 's9', on: (type, handler) => handler({ type, data: {} }), send: async (m) => console.log(JSON.stringify(m)) });\n");
  const ext = join(dir, 'extensions', 'nascrooms');
  mkdirSync(ext, { recursive: true });
  copyFileSync(EXTENSION, join(ext, 'extension.mjs'));
  // A listener that rings at once, saying what it was asked.
  writeFileSync(join(dir, 'ring.mjs'), "process.stdout.write('rang ' + process.argv.slice(2).join(' '), () => process.exit(2));\n");
  writeFileSync(join(ext, 'join.json'), JSON.stringify({ node: process.execPath, hook: join(dir, 'ring.mjs'), launch: 'L1' }));
  const r = spawnSync(process.execPath, [join(ext, 'extension.mjs')], { env: { ...process.env, EXTENSION_PATH: join(ext, 'extension.mjs') }, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout.trim(), JSON.stringify({ prompt: 'rang listen copilot s9 L1' }));
});
