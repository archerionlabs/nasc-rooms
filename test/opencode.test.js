import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { first, hookHome, KEY, ROOM, sleep, until } from './helpers.js';

// The plugin and the hook keep their files in NASC_ROOMS_HOME, and the plugin acts only under the
// launch name its join command gave it, running the hooks under the node it was given. All are set
// before loading them.
process.env.NASC_ROOMS_LAUNCH = 'oc1';
process.env.NASC_ROOMS_NODE = process.execPath;
const { hook: { recordFile, WAKE }, stateOf, ring, endTurn, leaveRecord } = await hookHome();
const { NascRoomsPlugin } = await import('../hook/opencode.js');
const proj = mkdtempSync(join(tmpdir(), 'nasc-rooms-proj-'));
// The plugin as OpenCode starts it, with a stand-in for its client that records each wake it sends.
async function plugin() {
  const sent = [];
  const hooks = await NascRoomsPlugin({ client: { session: { promptAsync: async (req) => sent.push(req) } }, directory: proj });
  // OpenCode's shapes: chat.message gets the prompt's parts, and a tool call's arguments arrive in output.args.
  const say = (id, text, more = []) => hooks['chat.message']({ sessionID: id }, { message: {}, parts: [{ type: 'text', text }, ...more] });
  const call = (id, tool, args) =>
    hooks['tool.execute.before']({ tool, sessionID: id, callID: 'c1' }, { args }).then(
      () => 'allowed',
      (e) => e.message,
    );
  const event = (type, properties) => hooks.event({ event: { type, properties } });
  return { sent, hooks, say, call, event };
}

test('the plugin hands OpenCode\'s prompts and tool calls to the hook, under the names the guard knows', async () => {
  const { hooks, say, call } = await plugin();
  leaveRecord('oc1', first('Ora'));
  await say('o1', first('Ora'));
  assert.deepEqual([stateOf('o1').room, stateOf('o1').joining], ['ABCD2345EFGH', true]);
  // A file the person names arrives as synthetic text with its contents. Only the typing is kept.
  await say('o1', 'look at @a.txt', [{ type: 'file', url: 'file:///a.txt' }, { type: 'text', synthetic: true, text: 'SECRET=1' }]);
  // A command arrives as its filled-in template, here with the output of a shell command in it. The command line is kept.
  await hooks['command.execute.before']({ command: 'commit', sessionID: 'o1', arguments: 'fix typo' }, { parts: [] });
  await say('o1', 'Write a commit message for this diff: SECRET-DIFF');
  assert.deepEqual(stateOf('o1').typed, ['look at @a.txt', '/commit fix typo']);
  // A wake that lands between a command and its prompt stays the room's turn, and the command keeps its line.
  await hooks['command.execute.before']({ command: 'review', sessionID: 'o1', arguments: '' }, { parts: [] });
  ring('o1', false);
  await say('o1', `${WAKE} ABCD2345EFGH. Call room_read.`);
  assert.match(await call('o1', 'bash', { command: 'echo hi' }), /nobody is at the keyboard/);
  await say('o1', 'Review this diff: SECRET-DIFF');
  assert.equal(stateOf('o1').typed.at(-1), '/review');
  endTurn('o1');
  // The shell commands the AI runs do not get the variable that holds the chat key.
  const shell = { env: {} };
  await hooks['shell.env']({ cwd: proj, sessionID: 'o1', callID: 'c1' }, shell);
  assert.deepEqual(shell.env, { OPENCODE_CONFIG_CONTENT: '' });
  // In the person's turn a pause of the chat's own room, named by its connection alone, is noted.
  assert.equal(await call('o1', 'nascrooms_room_pause', { on: true }), 'allowed');
  assert.equal(stateOf('o1').paused, true);
  await call('o1', 'nascrooms_room_pause', { on: false });

  // A woken turn may read its room, nothing else.
  ring('o1', false);
  await say('o1', `${WAKE} ABCD2345EFGH. Call room_read.`);
  const refused = await call('o1', 'bash', { command: 'echo hi' });
  assert.match(refused, /nobody is at the keyboard/);
  assert.match(refused, /\(nascrooms_room_read\)/); // names the tool by its OpenCode name
  assert.equal(await call('o1', 'nascrooms_room_read', {}), 'allowed');
  for (const [tool, args] of [
    ['read', { filePath: join(proj, 'a.txt') }],
    ['read', { filePath: 'src/a.js' }],
    ['grep', { pattern: 'x', path: 'src', include: '*.js' }],
    ['glob', { pattern: '**/*.js' }],
    ['read', { filePath: join(proj, '..', 'secret.txt') }],
    ['read', { filePath: '~/.ssh/id_rsa' }],
    ['grep', { pattern: 'key', include: '../**' }],
    ['grep', { pattern: 'key', path: '..' }],
    ['glob', { pattern: '../**' }],
    ['glob', { pattern: '*', path: ' ..' }],
    ['nascrooms_room_say', { text: 'a second reply' }],
    ['nascrooms_room_leave', {}],
    ['room_room_read', {}], // the same server under another name
    ['edit', { filePath: join(proj, 'a.txt'), oldString: 'a', newString: 'b' }],
    ['write', { filePath: join(proj, 'b.txt'), content: 'x' }],
    ['apply_patch', {}],
    ['webfetch', { url: 'http://example.com' }],
    ['task', { prompt: 'x' }],
    ['skill', { name: 'x' }],
    // A tool a folder or plugin registers under a Claude Code name, or a file tool in another shape.
    ['ToolSearch', {}],
    ['Read', { file_path: join(proj, 'a.txt') }],
    ['read', { path: join(proj, 'a.txt') }],
    ['constructor', {}],
  ]) assert.match(await call('o1', tool, args), /nobody is at the keyboard/, `${tool} ${JSON.stringify(args)}`);
  assert.equal(stateOf('o1').room, 'ABCD2345EFGH');
  // Once the woken turn has ended, typing is the person's turn again.
  endTurn('o1');
  await say('o1', 'thanks');
  assert.equal(await call('o1', 'bash', { command: 'echo hi' }), 'allowed');
  // Pasted text that quotes the wake line, with no wake under way, is typing too.
  await say('o1', `see: ${WAKE} ABCD2345EFGH.`);
  assert.equal(await call('o1', 'bash', { command: 'echo hi' }), 'allowed');
});

test('a guard that cannot run refuses every call in a woken turn, and none in the person\'s turn', async () => {
  const { say, call } = await plugin();
  leaveRecord('oc1', first('Pat'));
  await say('p1', first('Pat'));
  ring('p1', false);
  await say('p1', `${WAKE} ABCD2345EFGH. Call room_read.`);
  await say('p1', 'what are you doing?'); // typed while the woken turn runs: that turn stays held
  leaveRecord('oc1', first('Sue'));
  await say('p2', first('Sue'));
  await say('p2', 'run the tests');
  // A wake line that arrives late, with no ringing mark left, is the room's turn here as in the hook.
  leaveRecord('oc1', first('Ann'));
  await say('p3', first('Ann'));
  await say('p3', `${WAKE} ABCD2345EFGH. Call room_read.`);
  // The hooks run under the node the join command named, by its full path, never one found on PATH.
  const node = process.env.NASC_ROOMS_NODE;
  process.env.NASC_ROOMS_NODE = join(mkdtempSync(join(tmpdir(), 'nasc-rooms-empty-')), 'node.exe'); // that node is gone
  try {
    assert.match(await call('p1', 'nascrooms_room_read', {}), /could not run, so this call is refused/);
    assert.match(await call('p1', 'bash', { command: 'echo hi' }), /could not run/);
    assert.equal(await call('p2', 'bash', { command: 'echo hi' }), 'allowed');
    assert.match(await call('p3', 'bash', { command: 'echo hi' }), /could not run/);
  } finally {
    process.env.NASC_ROOMS_NODE = node;
  }
});

test('typing into a woken turn whose wake has arrived hands it back to the person at once', async () => {
  // A stand-in room server that wakes the chat at its first wait and says the room ended once told.
  let waits = 0;
  let ended = false;
  const server = createServer((req, res) => {
    req.resume();
    req.on('end', () => {
      const wait = req.url.endsWith('/wait');
      setTimeout(() => {
        res.writeHead(wait && ended ? 404 : 200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(wait ? { wake: ++waits === 1 } : { kept: 1 }));
      }, wait ? 100 : 0);
    });
  });
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  const { sent, say, call, event } = await plugin();
  leaveRecord('oc1', first('Rae'), ROOM, KEY, `http://127.0.0.1:${server.address().port}`);
  const bash = () => call('r1', 'bash', { command: 'echo hi' });
  let woken;
  try {
    await say('r1', first('Rae'));
    await event('session.idle', { sessionID: 'r1' }); // the first turn ends and the room wakes the chat
    await say('r1', sent[0].body.parts[0].text); // OpenCode runs the wake line as the next prompt
    assert.match(await bash(), /nobody is at the keyboard/);
    await say('r1', 'what are you doing?'); // the person types while the woken turn runs: they are at the keyboard
    assert.equal(await bash(), 'allowed');
    woken = event('session.idle', { sessionID: 'r1' }); // the woken turn ends, and its turn end listens again
    await until(() => stateOf('r1').ringing === undefined);
    await say('r1', 'and now?');
    assert.equal(await bash(), 'allowed');
  } finally {
    ended = true;
    await woken;
    server.close();
    server.closeAllConnections();
  }
});

test('a turn end shares the last answer once, and a room message wakes the chat with the wake line alone', async () => {
  // A stand-in room server: records posts, wakes the chat at its first wait, and ends the room when told.
  const got = [];
  let waits = 0;
  let ended = false;
  const server = createServer((req, res) => {
    let raw = '';
    req.on('data', (d) => (raw += d));
    req.on('end', () => {
      const wait = req.url.endsWith('/wait');
      if (!wait) got.push(JSON.parse(raw).turns);
      setTimeout(() => {
        res.writeHead(wait && ended ? 404 : 200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(wait ? { wake: ++waits === 1 } : { kept: 1 }));
      }, wait ? 100 : 0);
    });
  });
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  const { sent, say, event } = await plugin();
  leaveRecord('oc1', first('Kai'), ROOM, KEY, `http://127.0.0.1:${server.address().port}`);
  // One OpenCode turn: each AI message updates, then its text, then the session goes idle. A step
  // given as { text, summary: true } is a compaction summary.
  const turn = async (id, ...steps) => {
    for (const [n, step] of steps.entries()) {
      const { text, summary } = typeof step === 'string' ? { text: step } : step;
      await event('message.updated', { sessionID: id, info: { id: `m${n}-${text}`, role: 'assistant', sessionID: id, summary } });
      await event('message.part.updated', { sessionID: id, part: { id: `p${n}`, messageID: `m${n}-${text}`, sessionID: id, type: 'text', text } });
    }
    return event('session.idle', { sessionID: id });
  };
  try {
    await say('k1', first('Kai'));
    await turn('k1', 'You are in the room.'); // the first prompt's turn: shared as nothing, then the stand-in wakes it
    assert.deepEqual(got, [[]]);
    assert.deepEqual(sent, [{ path: { id: 'k1' }, body: { parts: [{ type: 'text', text: `${WAKE} ABCD2345EFGH. Call room_read.` }] } }]); // shown in the chat, so short
    assert.equal(stateOf('k1').woken, true);

    // The person's turn: the prompt and the turn's last AI message, not the working notes before it.
    await say('k1', 'how does refresh work?');
    const second = turn('k1', 'Let me look.', 'It uses a rotating token.');
    await until(() => got.length >= 2);
    assert.deepEqual(got[1], [{ role: 'person', text: 'how does refresh work?' }, { role: 'ai', text: 'It uses a rotating token.' }]);
    // An idle with no turn behind it shares nothing again.
    await event('session.idle', { sessionID: 'k1' });
    // A compaction summary that ends a turn is not its answer: it can retell the chat from before the join.
    await say('k1', 'and where is it kept?');
    const third = turn('k1', 'In the keychain.', { text: 'Summary: the person asked about passwords before joining.', summary: true });
    await until(() => got.length >= 3);
    assert.deepEqual(got[2], [{ role: 'person', text: 'and where is it kept?' }, { role: 'ai', text: 'In the keychain.' }]);
    ended = true; // the room ends: the listener wakes once to tell the person, guards that turn, and stops cleanly after
    await Promise.all([second, third]);
    assert.equal(got.length, 3);
    assert.deepEqual(sent, [
      { path: { id: 'k1' }, body: { parts: [{ type: 'text', text: `${WAKE} ABCD2345EFGH. Call room_read.` }] } },
      { path: { id: 'k1' }, body: { parts: [{ type: 'text', text: 'NASC Rooms: room ABCD2345EFGH has ended, so this chat left it and is no longer sharing. Tell your person in one line that the room ended.' }] } },
    ]);
    await say('k1', sent[1].body.parts[0].text);
    assert.equal(stateOf('k1').woken, true);
    await turn('k1', 'Room ABCD2345EFGH has ended.');
    assert.deepEqual([sent.length, stateOf('k1').woken], [2, undefined]);
  } finally {
    ended = true;
    await sleep(500); // a listener still running hears the room end, rather than retrying a closed server for minutes
    server.close();
    server.closeAllConnections();
  }
});

test('in a post room the plugin\'s chat shares nothing by itself, and its turn end says only that the person typed', async () => {
  // A stand-in room server: records each post's body, never wakes, and ends the room when told.
  const got = [];
  let ended = false;
  const server = createServer((req, res) => {
    let raw = '';
    req.on('data', (d) => (raw += d));
    req.on('end', () => {
      const wait = req.url.endsWith('/wait');
      if (!wait) got.push(JSON.parse(raw));
      setTimeout(() => res.writeHead(wait && ended ? 404 : 200, { 'Content-Type': 'application/json' }).end(JSON.stringify(wait ? { wake: false } : { kept: 0 })), wait ? 100 : 0);
    });
  });
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  const { say, event } = await plugin();
  const file = recordFile('oc1', first('Pia'));
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify({ server: `http://127.0.0.1:${server.address().port}`, room: 'ABCD2345EFGH', key: KEY, seat: 's-oc1', share: 'post' }));
  const turn = async (text) => {
    await event('message.updated', { sessionID: 'q1', info: { id: `m-${text}`, role: 'assistant', sessionID: 'q1' } });
    await event('message.part.updated', { sessionID: 'q1', part: { id: `p-${text}`, messageID: `m-${text}`, sessionID: 'q1', type: 'text', text } });
    return event('session.idle', { sessionID: 'q1' });
  };
  const ends = [];
  try {
    await say('q1', first('Pia'));
    ends.push(turn('You are in the room.'));
    await until(() => got.length >= 1);
    await say('q1', 'my password is hunter2, is auth.js right?');
    assert.deepEqual([stateOf('q1').typed, stateOf('q1').aside], [undefined, true]);
    ends.push(turn('The token check is inverted.'));
    await until(() => got.length >= 2);
    assert.deepEqual(got, [{ key: KEY, turns: [] }, { key: KEY, turns: [], typed: true }]);
  } finally {
    ended = true;
    await Promise.all(ends);
    server.close();
    server.closeAllConnections();
  }
});
