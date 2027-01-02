// The page nasc-rooms open shows on this computer, run as a person's window runs it, with the page's address written to
// a file (NASC_ROOMS_TEST_PAGE) in place of a browser, and no AI tool on the path. The starts and joins it runs are in
// cli.test.js, with the stand-in tools.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, readFileSync, realpathSync, statSync, writeFileSync } from 'node:fs';
import { createServer, request } from 'node:http';
import { connect } from 'node:net';
import { networkInterfaces, tmpdir as systemTmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createApp } from '../src/server.js';
import { HEADERS } from '../src/rooms.js';
import { pageAt, until } from './helpers.js';

const tmpdir = () => realpathSync(systemTmpdir());
const cli = fileURLToPath(new URL('../src/cli.js', import.meta.url));
const ME = process.platform === 'win32' ? 'nasc-rooms.cmd' : 'nasc-rooms';
const pathKey = Object.keys(process.env).find((k) => k.toLowerCase() === 'path');
// A terminal a person opened: none of the names an AI tool sets in its shell (src/cli-env.js), and no SSH.
const terminal = Object.fromEntries(
  Object.entries(process.env).filter(([k]) => !/^(CLAUDECODE|CLAUDE_CODE_ENTRYPOINT|CODEX_(THREAD_ID|SESSION_ID|CI|TOOL_CALL_ID)|OPENCODE|OPENCODE_PID|COPILOT_CLI|COPILOT_AGENT_SESSION_ID|AI_AGENT|AGENT|SSH_CONNECTION|SSH_TTY)$/i.test(k)),
);

// nasc-rooms open, with a link or without, as a terminal runs it, with no room server it could reach unless a test names
// one. Its path is an empty folder, so no AI tool is asked its version. `words` in place of a link: open's words as they
// are. `noTerminal`: as a link, a menu entry or a shortcut starts it, with no terminal.
function open(link, env = {}, { words = link ? [link] : [], noTerminal = false, home = mkdtempSync(join(tmpdir(), 'nasc-rooms-home-')) } = {}) {
  const file = join(mkdtempSync(join(tmpdir(), 'nasc-rooms-page-')), 'address');
  const asTerminal = `process.stdin.isTTY = process.stdout.isTTY = ${!noTerminal}; await import(${JSON.stringify(pathToFileURL(cli).href)});`;
  const child = spawn(process.execPath, ['--input-type=module', '-e', asTerminal, 'nasc-rooms', 'open', ...words], {
    cwd: home,
    timeout: 60_000,
    env: {
      ...terminal, [pathKey]: mkdtempSync(join(tmpdir(), 'nasc-rooms-bin-')), NASC_ROOMS_HOME: home, NASC_ROOMS_SERVER: 'http://nasc-rooms.invalid',
      NASC_ROOMS_TABS: 'off', NASC_ROOMS_TEST_PAGE: file, NASC_ROOMS_TEST_OPEN_SERVER: 'http://127.0.0.1:9', ...env,
    },
  });
  let out = '';
  child.stdout.on('data', (d) => (out += d));
  child.stderr.on('data', (d) => (out += d));
  const ended = new Promise((done) => child.on('exit', (status) => done({ status, out })));
  return { home, file, child, ended, output: () => out, page: () => pageAt(file) };
}

// A request with exactly these headers, Host among them, which fetch sets itself.
const raw = (port, { method = 'GET', path = '/', headers = {}, body } = {}) =>
  new Promise((done, fail) => {
    const req = request({ host: '127.0.0.1', port, method, path, headers, setHost: false }, (res) => {
      let text = '';
      res.on('data', (d) => (text += d)).on('end', () => done({ status: res.statusCode, headers: res.headers, text }));
    });
    req.on('error', fail);
    req.end(body);
  });
const refused = (host, port) =>
  new Promise((done) => {
    const socket = connect({ host, port });
    socket.on('connect', () => (socket.destroy(), done(false))).on('error', () => done(true));
  });
const listen = async (server) => (await new Promise((done) => server.listen(0, '127.0.0.1', done)), `http://127.0.0.1:${server.address().port}`);

test('nasc-rooms open shows its page on 127.0.0.1 only, with its key in the address fragment and nowhere else, and Cancel ends it with nothing joined and nothing listening', async () => {
  const run = open();
  const { origin, port, key, api } = await run.page();
  assert.equal(origin, `http://127.0.0.1:${port}`);
  // Not on this computer's other addresses.
  for (const host of ['::1', ...Object.values(networkInterfaces()).flat().filter((n) => !n.internal && n.family === 'IPv4').map((n) => n.address)]) {
    assert.ok(await refused(host, port), host);
  }
  // The page, its script and its styles, from src/page and public/room.css, and the page's first question: none holds the key.
  const texts = [];
  for (const [path, type] of [['/', 'text/html'], ['/open.js', 'text/javascript'], ['/room.css', 'text/css'], ['/open.css', 'text/css']]) {
    const res = await fetch(origin + path);
    assert.deepEqual([res.status, res.headers.get('content-type').split(';')[0]], [200, type], path);
    texts.push(await res.text());
  }
  assert.ok(texts[0].includes('<script src="/open.js" defer></script>') && !/<script>|style=/.test(texts[0]));
  assert.equal(texts[2], readFileSync(new URL('../public/room.css', import.meta.url), 'utf8'));
  assert.equal(texts[3], readFileSync(new URL('../src/page/open.css', import.meta.url), 'utf8'));
  assert.ok(texts[0].includes('<link rel="stylesheet" href="/room.css">\n<link rel="stylesheet" href="/open.css">')); // its own rules after the shared ones
  const icon = await fetch(origin + '/favicon.ico'); // the tab's icon, the room page's
  assert.deepEqual([icon.status, icon.headers.get('content-type'), Buffer.from(await icon.arrayBuffer())], [200, 'image/x-icon', readFileSync(new URL('../public/favicon.ico', import.meta.url))]);
  const { status, body } = await api('/api/choices');
  assert.equal(status, 200);
  // Opened alone: what the guided start offers, the server it would use by default, and no AI tool, none being on the path.
  assert.deepEqual([body.link, body.host, body.tools.map((t) => t.key), body.recent], [undefined, 'nasc-rooms.invalid', ['codex-app', 'claude-app'], []]);
  await until(() => run.output().includes('Closing this window stops it.'));
  for (const text of [...texts, JSON.stringify(body), run.output()]) assert.ok(!text.includes(key));
  assert.equal((await api('/api/cancel', {})).status, 200);
  const ended = await run.ended;
  assert.deepEqual([ended.status, ended.out.includes('Nothing was joined.'), ended.out.includes(key)], [0, true, false], ended.out);
  assert.ok(await refused('127.0.0.1', port));
  assert.equal(existsSync(join(run.home, 'launch', 'open.json')), false); // the lock went with it
});

test('a nasc-rooms://open link, from the /open page, shows the page as open alone does: no room, nothing joined', async () => {
  for (const link of ['nasc-rooms://open', 'NASC-ROOMS://OPEN/']) {
    const run = open(link);
    const { api } = await run.page();
    const { status, body } = await api('/api/choices');
    assert.deepEqual([status, body.link, body.host], [200, undefined, 'nasc-rooms.invalid'], link); // as alone: no room, the default server
    assert.equal((await api('/api/cancel', {})).status, 200);
    const ended = await run.ended;
    assert.deepEqual([ended.status, ended.out.includes('Nothing was joined.')], [0, true], ended.out);
  }
});

test("the page answers only at its own address, to GET and POST, and an answer only with its key, from its own origin, as JSON of its own fields under 4 KB; every answer carries the page's policy and no Access-Control header", async () => {
  const run = open();
  const { origin, port, key, api } = await run.page();
  const host = `127.0.0.1:${port}`;
  const seen = [];
  const ask = async (opts) => {
    const r = await raw(port, opts);
    seen.push(r);
    return r.status;
  };
  // Another name for this computer, a trailing dot, another port, no port, none: 421.
  for (const h of [`localhost:${port}`, `127.0.0.1.:${port}`, `127.0.0.1:${port + 1}`, `[::1]:${port}`, '127.0.0.1', undefined]) {
    assert.equal(await ask({ path: '/api/choices', headers: { ...(h && { host: h }), 'x-nasc-rooms-page': key } }), 421, h);
  }
  assert.equal(await ask({ path: '/', headers: { host: `localhost:${port}` } }), 421);
  // Any method but GET and POST, a preflight among them: 405.
  const answer = { host, 'x-nasc-rooms-page': key, 'content-type': 'application/json', origin };
  for (const method of ['OPTIONS', 'PUT', 'DELETE', 'PATCH', 'HEAD']) {
    assert.equal(await ask({ method, path: '/api/go', headers: { ...answer, 'access-control-request-method': 'POST' } }), 405, method);
  }
  // No key, a wrong one of the same length, one cut short or in capitals: 403, for reading and for answers alike.
  for (const k of [undefined, 'f'.repeat(64), key.slice(1), key.toUpperCase()]) {
    assert.equal(await ask({ path: '/api/choices', headers: { host, ...(k && { 'x-nasc-rooms-page': k }) } }), 403, k);
    const { 'x-nasc-rooms-page': _, ...keyless } = answer;
    assert.equal(await ask({ method: 'POST', path: '/api/cancel', headers: { ...keyless, ...(k && { 'x-nasc-rooms-page': k }) }, body: '{}' }), 403, k);
  }
  // From another origin or none, not as JSON, not a JSON object, a field the page does not send, a value that is not text,
  // or 4 KB or more: refused, and the program still runs.
  const { origin: _, ...originless } = answer;
  const post = (headers, body = '{}', path = '/api/cancel') => ask({ method: 'POST', path, headers, body });
  assert.equal(await post(originless), 403);
  for (const o of ['null', `http://localhost:${port}`, `http://127.0.0.1:${port + 1}`, 'https://rooms.archerionlabs.com']) assert.equal(await post({ ...answer, origin: o }), 403, o);
  assert.equal(await post({ ...answer, 'content-type': 'text/plain' }), 415);
  assert.equal(await post({ ...answer, 'content-type': 'application/x-www-form-urlencoded' }, 'act=start'), 415);
  for (const body of ['not json', '[]', 'null', '"x"', '{"x":"1"}']) assert.equal(await post(answer, body), 400, body);
  for (const body of [{ act: 'start', path: 'C:\\' }, { act: 1 }, { name: ['Kim'] }, { folder: 0 }]) assert.equal(await post(answer, JSON.stringify(body), '/api/go'), 400, JSON.stringify(body));
  assert.equal(await post(answer, JSON.stringify({ name: 'x'.repeat(4096) }), '/api/go'), 413);
  // Not a route: 404, also for a page route asked with another method or more after it.
  assert.equal(await ask({ path: '/api/go', headers: { host, 'x-nasc-rooms-page': key } }), 404);
  assert.equal(await ask({ path: '/api/nothing', headers: { host, 'x-nasc-rooms-page': key } }), 404);
  assert.equal(await ask({ path: '/open.js?x', headers: { host } }), 404);
  assert.equal(await ask({ method: 'POST', path: '/', headers: answer, body: '{}' }), 404);
  // A wait for a room before any join: 409.
  assert.equal(await ask({ path: '/api/room', headers: { host, 'x-nasc-rooms-page': key } }), 409);
  // What Node refuses before the page's own checks, a request it cannot read or one with headers too big, gets no
  // answer at all, so nothing leaves without the headers.
  for (const text of ['NOT HTTP AT ALL\r\n\r\n', `GET / HTTP/1.1\r\nHost: ${host}\r\nX-Big: ${'a'.repeat(20_000)}\r\n\r\n`]) {
    const got = await new Promise((done) => {
      let data = '';
      const socket = connect({ host: '127.0.0.1', port }, () => socket.write(text));
      socket.on('data', (d) => (data += d)).on('error', () => {}).on('close', () => done(data));
    });
    assert.equal(got, '', text.slice(0, 20));
  }
  for (const path of ['/', '/open.js', '/room.css', '/open.css']) assert.equal(await ask({ path, headers: { host } }), 200, path);
  assert.equal(await ask({ path: '/api/choices', headers: { host, 'x-nasc-rooms-page': key } }), 200);
  assert.equal(run.child.exitCode, null);
  assert.doesNotMatch(run.output(), /Running|Nothing was joined/);
  for (const r of seen) {
    assert.equal(r.headers['content-security-policy'], HEADERS['Content-Security-Policy'], r.status);
    assert.match(r.headers['content-security-policy'], /default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self';.* base-uri 'none'; form-action 'none'; frame-ancestors 'none'/);
    assert.deepEqual([r.headers['x-content-type-options'], r.headers['referrer-policy'], r.headers['cache-control']], ['nosniff', 'no-referrer', 'no-store'], r.status);
    assert.deepEqual(Object.keys(r.headers).filter((h) => h.startsWith('access-control-')), [], r.status);
  }
  assert.equal((await api('/api/cancel', {})).status, 200);
  assert.equal((await run.ended).status, 0);
});

test("from a link, the page shows who is in the room, asked of the program's own server: names and tools only as text, capped, and a closed room or a server that does not answer said so", async () => {
  // What the page gets about the room, and how long that took.
  const look = async (link, server) => {
    const run = open(link, { NASC_ROOMS_TEST_OPEN_SERVER: server });
    const { api } = await run.page();
    const started = Date.now();
    const { body } = await api('/api/choices');
    const took = Date.now() - started;
    await api('/api/cancel', {});
    assert.equal((await run.ended).status, 0);
    return { ...body.link, name: body.name, tools: body.tools.map((t) => t.key), took };
  };
  const { http, rooms } = createApp({});
  const base = await listen(http);
  try {
    const { code, admin } = await (await fetch(`${base}/api/rooms`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' })).json();
    const link = `nasc-rooms://join/${code.toLowerCase()}`;
    const empty = await look(link, base);
    assert.deepEqual([empty.code, empty.host, empty.room, empty.name, empty.tool], [code, new URL(base).host, { people: [], more: 0 }, '', undefined]); // no name offered from a link
    // A link that names a tool: the page gets it and its name, only to pick it for the person. No AI tool is on the path
    // here, so the list holds only the desktop apps, and the page says Codex is not on this computer.
    const named = await look(`${link}/codex`, base);
    assert.deepEqual([named.code, named.tool, named.toolName, named.tools], [code, 'codex', 'Codex', ['codex-app', 'claude-app']]);
    const app = await look(`${link}/claude-app/`, base);
    assert.deepEqual([app.tool, app.toolName, app.tools.includes('claude-app')], ['claude-app', 'the Claude Code desktop app', true]);
    rooms.join(code, 'Ann', 'Claude Code');
    rooms.join(code, 'Bo', 'Codex');
    assert.deepEqual((await look(link, base)).room, { people: [{ name: 'Ann', tool: 'Claude Code' }, { name: 'Bo', tool: 'Codex' }], more: 0 });
    // Closed, or never there.
    await fetch(`${base}/api/rooms/${code}/close`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ admin }) });
    assert.deepEqual((await look(link, base)).room, { gone: true });
    assert.deepEqual((await look('nasc-rooms://join/ZZZZ2345ZZZZ', base)).room, { gone: true });
  } finally {
    http.close();
    http.closeAllConnections();
  }
  // A server that takes the request and never answers holds the page up for five seconds at most.
  const silent = createServer(() => {});
  try {
    const slow = await look('nasc-rooms://join/ABCD2345EFGH', await listen(silent));
    assert.deepEqual(slow.room, { unreachable: true });
    assert.ok(slow.took >= 4500 && slow.took < 8000, String(slow.took));
  } finally {
    silent.closeAllConnections();
    silent.close();
  }
  // Other people's text: markup, a long name, and 25 of them. 20 are sent, each cut to 40 characters, as data.
  const markup = '<img src=x onerror="alert(1)">';
  const chats = Array.from({ length: 25 }, (_, i) => ({ name: i ? `P${i}` : markup + 'x'.repeat(500), tool: '<script>alert(1)</script>'.repeat(4) }));
  const hostile = createServer((req, res) => res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ state: { chats } })));
  try {
    const { room } = await look('nasc-rooms://join/ABCD2345EFGH', await listen(hostile));
    assert.deepEqual([room.people.length, room.more], [20, 5]);
    assert.deepEqual(room.people[0], { name: (markup + 'x'.repeat(500)).slice(0, 40), tool: '<script>alert(1)</script>'.repeat(4).slice(0, 40) });
  } finally {
    hostile.close();
  }
  // The page puts every one of them in as text, and builds no markup from strings at all.
  const script = readFileSync(new URL('../src/page/open.js', import.meta.url), 'utf8');
  assert.doesNotMatch(script, /innerHTML|outerHTML|insertAdjacentHTML|document\.write|eval\(|new Function|setAttribute\('on/);
  assert.match(script, /textContent: `\$\{p\.name\}, with \$\{p\.tool\}`/);
});

test('the last step has one box, unticked from a link or not, that keeps page messages from the AI, and the summary says so once it is ticked', () => {
  const html = readFileSync(new URL('../src/page/open.html', import.meta.url), 'utf8');
  const script = readFileSync(new URL('../src/page/open.js', import.meta.url), 'utf8');
  const last = html.slice(html.indexOf('<section id="step-may"'), html.indexOf('</section>', html.indexOf('<section id="step-may"')));
  assert.ok(last.includes('<label><input type="checkbox" id="ignore-page"><span><b>Ignore browser chat (for this join only):</b> your AI will not see or wake for messages typed in the browser Chat tab or voice notes sent with Send to AIs. Leave unchecked if you want to toggle browser chat from the room page instead.</span></label>'), last);
  assert.deepEqual([html.match(/type="checkbox"/g).length, last.match(/type="checkbox"/g).length, /\bchecked\b/.test(last)], [3, 1, false]);
  // Nothing on the page ticks ignore-page or any box to true: only the person's own click sends yes.
  assert.doesNotMatch(script, /\.checked\s*=(?!=)\s*(?!false\b)\S/);
  assert.doesNotMatch(script, /ignore-page['"]\)\.checked\s*=/);
  assert.ok(script.includes("ignorePage: $('ignore-page').checked ? 'yes' : undefined"));
  assert.ok(script.includes("${a.ignorePage ? ' Your AI ignores browser Chat messages and sent voice notes.' : ''}"));
});

test('each AI tool on this computer is one button: pressing it picks that tool and goes on once a name is typed, and the second step has no Next', () => {
  const html = readFileSync(new URL('../src/page/open.html', import.meta.url), 'utf8');
  const script = readFileSync(new URL('../src/page/open.js', import.meta.url), 'utf8');
  const you = html.slice(html.indexOf('<section id="step-you"'), html.indexOf('</section>', html.indexOf('<section id="step-you"')));
  assert.ok(you.includes('<legend>Which AI tool? Press it to go on.</legend>') && !you.includes('next') && !you.includes('type="radio"'), you);
  assert.ok(!script.includes("radio('tool'") && script.includes("for (const b of all('#tool-set button')) b.setAttribute('aria-pressed', String(b.dataset.tool === toolKey));"));
  // The page's own toolButton, run with a document that records what it builds.
  const make = (tag) => ({ tag, dataset: {}, attrs: {}, children: [], on: {}, append(...c) { this.children.push(...c); }, setAttribute(k, v) { this.attrs[k] = v; }, addEventListener(t, f) { this.on[t] = f; } });
  let missing = 'Still needed: your name.';
  const [focused, shown] = [[], []];
  const $ = (id) => (id === 'step-you' ? { querySelector: (s) => s === '.missing' && { textContent: missing } } : { focus: () => focused.push(id) });
  const snippet = script.slice(script.indexOf('let choices'), script.indexOf('\nconst code = () =>'));
  const { toolButton, key } = new Function('document', '$', 'arm', 'update', 'show', `${snippet}\nreturn { toolButton, key: () => toolKey };`)({ createElement: make }, $, () => {}, () => {}, (i) => shown.push(i));
  const codex = toolButton({ key: 'codex', label: 'Codex', may: [] }, ['Codex']);
  assert.deepEqual([codex.tag, codex.type, codex.className, codex.disabled, codex.dataset.tool, codex.attrs['aria-pressed'], codex.children], ['button', 'button', 'plain pick', false, 'codex', 'false', ['Codex']]);
  codex.on.click(); // no name yet: picked, and the name field takes the focus
  assert.deepEqual([key(), focused, shown.length], ['codex', ['name'], 0]);
  missing = '';
  codex.on.click();
  assert.equal(shown.length, 1);
  // From a link that named a tool here and offered, that tool is picked and Join goes on to the last step, which then holds
  // the name; one not here, or not offered, is said so over the tools, and nothing is picked.
  assert.ok(script.includes("named = choices.tools.find((t) => t.key === link.tool && !t.blocked);") && script.includes("if (named) (toolKey = named.key), $('step-may').querySelector('h1').after($('name').closest('.field'));"));
  assert.ok(script.includes("$('join').addEventListener('click', () => ready() && (say(''), show(named ? 2 : 1)));"));
  assert.ok(script.includes("'step-may': [noName === 'step-may' && 'your name',") && script.includes("'step-you': [noName === 'step-you' && 'your name', !t && 'a tool'],"));
  assert.ok(script.includes('which is not on this computer. Pick a tool that is.') && script.includes('which cannot join from a link here: its line below says why. Pick another tool.'));
  assert.ok(you.includes('<p id="tool-missing" class="notice" hidden></p>') && html.includes('If you did not just press a button on a room page to bring your AI in, press Ignore.'));
  assert.ok(script.includes("`A web page asked to bring ${link.tool ? link.toolName : 'your AI'} into room ${spaced(link.code)} on ${link.host}.`"));
  // A tool whose environment turns bypass on, from a link, is a button that cannot be pressed, with its reason on it.
  assert.equal(toolButton({ key: 'copilot', label: 'Copilot CLI', may: [], blocked: 'COPILOT_ALLOW_ALL is set here' }, ['Copilot CLI: not offered.']).disabled, true);
});

test("a folder's row shows its own name in bold over its whole path, in pieces that end at each separator, and is named with the path as it is", () => {
  const script = readFileSync(new URL('../src/page/open.js', import.meta.url), 'utf8');
  // The page's own helpers, run with a document that records what they build.
  const make = (tag) => ({ tag, children: [], attrs: {}, append(...c) { this.children.push(...c); }, setAttribute(k, v) { this.attrs[k] = v; }, querySelector(s) { return this.children.find((c) => c.tag === s); } });
  const folderRadio = new Function('document', `${script.slice(script.indexOf('const bold ='), script.indexOf('\nlet choices'))}\nreturn folderRadio;`)({ createElement: make });
  const text = (n) => (typeof n === 'string' ? n : n.textContent ?? n.children.map(text).join(''));
  const look = (path, checked) => {
    const row = folderRadio('0', path, checked);
    const [input, span] = row.children;
    const [name, full] = span.children;
    return { input, name: [name.tag, text(name)], pieces: full.children.map(text), whole: text(full), path: full.className, label: input.attrs['aria-label'] };
  };
  const win = look('C:\\Users\\dev\\work\\garden-planner');
  assert.deepEqual(win.name, ['b', 'garden-planner']);
  assert.deepEqual([win.pieces, win.whole, win.path], [['C:\\', 'Users\\', 'dev\\', 'work\\', 'garden-planner'],'C:\\Users\\dev\\work\\garden-planner', 'path']);
  assert.equal(win.label, 'garden-planner, C:\\Users\\dev\\work\\garden-planner');
  assert.deepEqual([win.input.type, win.input.name, win.input.value, win.input.checked], ['radio', 'folder', '0', false]);
  // Two folders of the same name are told apart by their paths, to the eye and to a screen reader.
  const old = look('/home/dev/old/garden-planner', true);
  assert.deepEqual([old.name[1], old.pieces, old.label, old.input.checked], ['garden-planner', ['/', 'home/', 'dev/', 'old/', 'garden-planner'], 'garden-planner, /home/dev/old/garden-planner', true]);
  // A root, a share and a trailing separator still show a name and the whole path.
  assert.deepEqual([look('C:\\').name[1], look('/').name[1], look('\\\\nas\\team\\').name[1], look('/srv/app/').name[1], look('/srv/app/').whole], ['C:', '/', 'team', 'app', '/srv/app/']);
});

test('where no browser can be shown, open says how to do it from a terminal, for a link with its server, and waits for Enter', async () => {
  for (const [link, env, line] of [
    ['nasc-rooms://join/abcd2345efgh', { SSH_CONNECTION: '10.0.0.2 50000 10.0.0.1 22' }, `To join from a terminal, type: ${ME} join ABCD2345EFGH --server http://127.0.0.1:9`],
    ['nasc-rooms://join/abcd2345efgh', { SSH_TTY: '/dev/pts/1', NASC_ROOMS_TEST_OPEN_SERVER: '' }, `To join from a terminal, type: ${ME} join ABCD2345EFGH --server https://rooms.archerionlabs.com`],
    [undefined, { NASC_ROOMS_TEST_PAGE: '' }, `To answer in a terminal, type: ${ME}`], // NASC_ROOMS_TABS=off, and no test file
  ]) {
    const run = open(link, env);
    await until(() => run.output().includes('Press Enter to close this window: '));
    run.child.stdin.write('\n');
    const { status, out } = await run.ended;
    assert.equal(status, 1, out);
    assert.ok(out.includes(`NASC Rooms: no browser can be shown here, so nothing was joined. ${line}\n`), out);
    assert.equal(existsSync(run.file), false); // no page was shown
  }
});

// Started with no terminal, as a link, a menu entry or a shortcut starts it on every system, or with the word the Windows
// registered command puts first (conhost.exe's headless mode still gives it a console): no window to close, so the page
// is what keeps it running. The suite shortens the waits to 1.5 seconds (NASC_ROOMS_TEST_GRACE).
const GRACE = { NASC_ROOMS_TEST_GRACE: '1500' };
test('started with no terminal, open shows its page and says so there, and ends by itself when no tab comes, GRACE after its tab is gone, or by Stop, with nothing joined', async () => {
  // No tab ever asks: it ends on its own, the lock with it, and says no browser showed the page.
  const lone = open(undefined, GRACE, { noTerminal: true });
  await lone.page();
  const alone = await lone.ended;
  assert.deepEqual([alone.status, alone.out.includes('NASC Rooms: no browser showed its page, so it stopped. Nothing was joined.')], [0, true], alone.out);
  assert.equal(existsSync(join(lone.home, 'launch', 'open.json')), false);
  for (const [words, noTerminal] of [[['nasc-rooms://open'], true], [['--hidden', 'nasc-rooms://open'], false], [['--hidden'], false]]) {
    const run = open(undefined, GRACE, { words, noTerminal });
    const { origin, key, api } = await run.page();
    assert.deepEqual((await api('/api/choices')).body.hidden, true, words.join(' '));
    // The tab holds one request open while it shows: the program stays well past the wait, and ends once it is closed.
    const tab = new AbortController();
    const held = await fetch(`${origin}/api/alive`, { headers: { 'X-Nasc-Rooms-Page': key }, signal: tab.signal });
    assert.deepEqual([held.status, held.headers.get('access-control-allow-origin')], [200, null]);
    for (const [name, value] of Object.entries(HEADERS)) assert.equal(held.headers.get(name), value, name);
    held.body.getReader().read().catch(() => {});
    await new Promise((wait) => setTimeout(wait, 3000));
    assert.equal(run.child.exitCode, null, run.output());
    tab.abort();
    const gone = await run.ended;
    assert.deepEqual([gone.status, gone.out.includes('NASC Rooms: the page was closed, so it stopped. Nothing was joined.')], [0, true], gone.out);
    assert.ok(await refused('127.0.0.1', Number(new URL(origin).port)));
  }
  // Stop on the page ends it at once. Without the key, the held request is refused like any other.
  const stopped = open(undefined, GRACE, { noTerminal: true });
  const { origin, api } = await stopped.page();
  assert.equal((await fetch(`${origin}/api/alive`)).status, 403);
  assert.equal((await api('/api/cancel', {})).status, 200);
  const stop = await stopped.ended;
  assert.deepEqual([stop.status, stop.out.includes('Nothing was joined.')], [0, true], stop.out);
  // The page: a line saying it runs while the page is open, with a Stop button that is one of the page's cancel buttons,
  // the held request, and what an installer did, shown as text.
  const html = readFileSync(new URL('../src/page/open.html', import.meta.url), 'utf8');
  const script = readFileSync(new URL('../src/page/open.js', import.meta.url), 'utf8');
  assert.ok(html.includes('<p id="running" class="notice"><span><b>Do not close this tab yet.</b> NASC Rooms runs on this computer while this page is open, and closing it stops NASC Rooms before your join starts.</span> <button id="stop" type="button" class="plain cancel">Stop NASC Rooms</button></p>'));
  assert.ok(script.includes("for (const b of all('#ignore, .cancel'))") && script.includes("fetch('/api/alive', { headers: { 'X-Nasc-Rooms-Page': key } })"));
  assert.ok(script.includes("choices.installed.map((line) => Object.assign(document.createElement('li'), { textContent: line }))"));
});

test('a second start with no terminal while the page shows: on Windows the page that is up opens again, and both say so; elsewhere it says the page is up', async () => {
  const home = mkdtempSync(join(tmpdir(), 'nasc-rooms-home-'));
  const first = open(undefined, {}, { noTerminal: true, home });
  const { origin, key, api } = await first.page();
  const second = open('nasc-rooms://join/abcd2345efgh', {}, { noTerminal: true, home });
  const { status, out } = await second.ended;
  assert.equal(status, 1, out);
  if (process.platform === 'win32') {
    assert.ok(out.includes('NASC Rooms was already open, so its page opened again in your browser. Finish or stop there first, then open this link again: nothing was joined from it.'), out);
    assert.equal(readFileSync(second.file, 'utf8'), `${origin}/#k=${key}`); // in place of the browser
  } else assert.ok(out.includes('NASC Rooms: open is already running in another window. Finish there first: nothing was joined here.'), out);
  assert.equal((await api('/api/choices')).status, 200); // the first goes on
  await api('/api/cancel', {});
  assert.equal((await first.ended).status, 0);
  assert.deepEqual(readdirSync(join(home, 'launch')), []); // the lock and the address went with it
});

test('once answered, open ends with its join though the tab that answered was closed before it heard and another tab still shows the page', async () => {
  const home = mkdtempSync(join(tmpdir(), 'nasc-rooms-home-'));
  writeFileSync(join(home, 'recent.json'), JSON.stringify({ folders: [mkdtempSync(join(tmpdir(), 'nasc-rooms-dir-'))] }));
  const run = open('nasc-rooms://join/abcd2345efgh', {}, { noTerminal: true, home }); // no server answers there, so the join ends at once
  const { origin, port, key, api } = await run.page();
  const held = (path, tab) => fetch(origin + path, { headers: { 'X-Nasc-Rooms-Page': key }, signal: tab.signal });
  const [answered, other] = [new AbortController(), new AbortController()];
  try {
    (await held('/api/alive', other)).body.getReader().read().catch(() => {});
    assert.equal((await api('/api/go', { name: 'Kim', tool: 'claude-app', folder: '0' })).status, 200);
    const wait = held('/api/room', answered).catch(() => {});
    await until(() => refused('127.0.0.1', port)); // the wait has come: nothing new is taken from here
    answered.abort();
    await wait;
    await until(() => run.child.exitCode !== null, 20_000, () => `open still runs. ${run.output()}`);
    assert.equal(run.child.exitCode, 0, run.output());
  } finally {
    other.abort();
  }
});

test('on a Mac, a program run from its disk image or a translocated copy asks to be moved to Applications first; the .command file Terminal gets runs exactly its words; a message page holds its line only as text', async () => {
  const { fromDiskImage, MOVE_FIRST } = await import('../src/page.js');
  const { commandFile, messagePage } = await import('../src/terminal.js');
  for (const [path, yes] of [
    ['/Volumes/NASC Rooms/NASC Rooms.app/Contents/MacOS/nasc-rooms', true],
    ['/private/var/folders/x/T/AppTranslocation/0B1C/d/NASC Rooms.app/Contents/MacOS/nasc-rooms', true],
    ['/Applications/NASC Rooms.app/Contents/MacOS/nasc-rooms', false],
    ['/Users/pat/Volumes/nasc-rooms', false],
  ]) assert.equal(fromDiskImage(path, 'darwin'), yes, path);
  assert.equal(fromDiskImage('/Volumes/x/nasc-rooms', 'linux'), false);
  assert.ok(MOVE_FIRST.includes('Drag NASC Rooms to your Applications folder'));
  // The page shows that line and no step, and the program joins nothing while it runs from there.
  const script = readFileSync(new URL('../src/page/open.js', import.meta.url), 'utf8');
  assert.ok(script.includes('if (choices.moveFirst) return fail(choices.moveFirst);'));
  assert.ok(messagePage('a <b> & "c" \'d\'').includes('<p>a &#60;b&#62; &#38; &#34;c&#34; &#39;d&#39;</p>'));
  // Run by sh as Terminal runs it: from the folder, with the home it names, every word as it was, and the file gone.
  if (process.platform === 'win32') return;
  const where = mkdtempSync(join(tmpdir(), "nasc rooms 'q' "));
  const out = join(where, 'out.json');
  const file = join(where, 'run.command');
  const odd = 'it\'s "odd" $HOME `x` & ; \\ end';
  const code = 'require("fs").writeFileSync(process.argv[1], JSON.stringify({ cwd: process.cwd(), args: process.argv.slice(2), home: process.env.NASC_ROOMS_HOME }))';
  writeFileSync(file, commandFile([process.execPath, '-e', code, out, odd, '--plan'], where, '/tmp/a home'), { mode: 0o700 });
  assert.equal(spawn('/bin/sh', [file]).pid > 0, true);
  await until(() => existsSync(out));
  assert.deepEqual(JSON.parse(readFileSync(out, 'utf8')), { cwd: realpathSync(where), args: [odd, '--plan'], home: '/tmp/a home' });
  assert.equal(existsSync(file), false);
});

// Linux only, with stand-ins for the system's terminal and its notifications first on the path, and windows allowed
// (no NASC_ROOMS_TABS=off): what a .desktop entry with no terminal starts.
test('on Linux, started with no terminal, a refusal is a desktop notification, an AI shell still gets only its line, a launcher\'s --hidden reads none of its names, and the answer goes to x-terminal-emulator -e, running open --plan', { skip: process.platform !== 'linux' }, async () => {
  const bin = mkdtempSync(join(tmpdir(), 'nasc-rooms-bin-'));
  const notes = join(bin, 'notify.args');
  const term = join(bin, 'term.args');
  writeFileSync(join(bin, 'notify-send'), `#!/bin/sh\nprintf '%s\\n' "$@" >> '${notes}'\n`, { mode: 0o755 });
  // The terminal's stand-in notes its words and an AI tool's name it got, and takes the plan file, as the window's program
  // does, keeping a copy.
  writeFileSync(join(bin, 'x-terminal-emulator'), `#!/bin/sh\nprintf '%s\\n' "$@" > '${term}'\nprintf '%s' "\${CODEX_THREAD_ID:-none}" > '${term}.mark'\nfor last; do :; done\nstat -c %a "$last" > '${term}.mode'\ncp "$last" '${term}.plan' && rm -f "$last"\n`, { mode: 0o755 });
  const env = { NASC_ROOMS_TABS: '', [pathKey]: `${bin}:/usr/bin:/bin` };
  const bad = await open(undefined, env, { words: ['nasc-rooms://join/ABCD2345EFGH?x'], noTerminal: true }).ended;
  assert.equal(bad.status, 1, bad.out);
  assert.equal(readFileSync(notes, 'utf8'), 'NASC Rooms\nNASC Rooms: this is not a room link NASC Rooms can open, so nothing was joined.\n');
  const ai = await open('nasc-rooms://open', { ...env, CODEX_THREAD_ID: 't1' }, { noTerminal: true }).ended;
  assert.deepEqual([ai.status, ai.out.trim(), readFileSync(notes, 'utf8').split('\n').length], [1, "NASC Rooms: open runs in a window of its own, not in an AI tool's shell, so nothing was joined.", 3]);
  // The window's open --plan, with no terminal, says its refusals the same way, and so does a page no browser showed.
  const spare = mkdtempSync(join(tmpdir(), 'nasc-rooms-home-'));
  for (const [words, more, line] of [
    [['--plan', join(bin, 'plan-0123456789abcdef.json')], {}, 'NASC Rooms: this is not a room link NASC Rooms can open, so nothing was joined.'],
    [['--plan', join(spare, 'launch', 'plan-0123456789abcdef.json')], {}, 'NASC Rooms: the answer from the page was not there any more, so nothing was joined. Answer on the page again.'],
    [['--hidden'], GRACE, 'NASC Rooms: no browser showed its page, so it stopped. Nothing was joined.'],
  ]) {
    const { status, out } = await open(undefined, { ...env, ...more }, { words, noTerminal: true, home: spare }).ended;
    assert.deepEqual([status, out.includes(line), readFileSync(notes, 'utf8').endsWith(`NASC Rooms\n${line}\n`)], [line.includes('no browser') ? 0 : 1, true, true], out);
  }
  // A stub claude binary so a CLI tool join tests x-terminal-emulator, while claude-app runs in the background without one.
  writeFileSync(join(bin, 'claude'), '#!/bin/sh\necho "2.1.335 (Claude Code)"\n', { mode: 0o755 });
  const folder = mkdtempSync(join(tmpdir(), 'nasc-rooms-dir-'));
  const home = mkdtempSync(join(tmpdir(), 'nasc-rooms-home-'));
  writeFileSync(join(home, 'recent.json'), JSON.stringify({ folders: [folder] }));
  // As a launcher starts it, with --hidden, from a browser an AI tool started: the name it handed on is not read, and
  // the window does not get it.
  const run = open(undefined, { ...env, CODEX_THREAD_ID: 't1' }, { words: ['--hidden', 'nasc-rooms://join/abcd2345efgh'], noTerminal: true, home });
  const { api } = await run.page();
  assert.equal((await api('/api/go', { name: 'Kim', tool: 'claude', may: 'usual', folder: '0' })).status, 200);
  assert.deepEqual((await api('/api/room')).body, { window: true, roomUrl: 'http://127.0.0.1:9/r/ABCD2345EFGH' });
  assert.equal((await run.ended).status, 0);
  assert.equal(readFileSync(`${term}.mark`, 'utf8'), 'none');
  // NASC_ROOMS_HOME goes in by env, since a terminal may not pass its environment on.
  const [flag, env1, env2, node, script, word, planWord, file] = readFileSync(term, 'utf8').trim().split('\n');
  assert.deepEqual([flag, env1, env2, node, script, word, planWord], ['-e', '/usr/bin/env', `NASC_ROOMS_HOME=${home}`, process.execPath, cli, 'open', '--plan']);
  const plan = JSON.parse(readFileSync(`${term}.plan`, 'utf8'));
  assert.deepEqual([file.startsWith(join(home, 'launch', 'plan-')), plan.folder, plan.fromLink, plan.args.slice(0, 2), readFileSync(`${term}.mode`, 'utf8').trim()], [true, folder, true, ['join', 'ABCD2345EFGH'], '600']);
});

// Windows has no signals a test can send: there a kill ends a process outright.
test('Ctrl+C or a kill before an answer ends the page with its clean-up: the lock and the file that held the key go', { skip: process.platform === 'win32' }, async () => {
  for (const signal of ['SIGINT', 'SIGTERM']) {
    const run = open();
    const { origin } = await run.page();
    await until(() => run.output().includes('Closing this window stops it.'));
    assert.ok(readdirSync(join(run.home, 'launch')).some((f) => f.endsWith('.html')));
    run.child.kill(signal);
    assert.equal((await run.ended).status, 130, signal);
    assert.deepEqual(readdirSync(join(run.home, 'launch')), [], signal);
    assert.ok(await refused('127.0.0.1', Number(new URL(origin).port)));
  }
});

test('on macOS and Linux the browser is sent a file only this account can read, which holds the address and goes once the page has its key', { skip: process.platform === 'win32' }, async () => {
  const run = open();
  const { origin, key, api } = await run.page();
  const launch = join(run.home, 'launch');
  const [file] = readdirSync(launch).filter((f) => f.endsWith('.html'));
  assert.equal(statSync(join(launch, file)).mode & 0o777, 0o600);
  assert.ok(readFileSync(join(launch, file), 'utf8').includes(`url=${origin}/#k=${key}`));
  await fetch(origin); // the page itself is no sign that its script has the key
  assert.ok(existsSync(join(launch, file)));
  await api('/api/choices');
  assert.equal(existsSync(join(launch, file)), false);
  await api('/api/cancel', {});
  assert.equal((await run.ended).status, 0);
});

test('a hidden join from a room link marks fromLink and does not reopen a duplicate room tab, desktop-app joins run in the background without a console window, and open.js shows the right finish copy', () => {
  const link = readFileSync(new URL('../src/link.js', import.meta.url), 'utf8');
  const page = readFileSync(new URL('../src/page.js', import.meta.url), 'utf8');
  const openJs = readFileSync(new URL('../src/page/open.js', import.meta.url), 'utf8');
  assert.ok(page.includes('...(link && { fromLink: true })'));
  assert.ok(page.includes('...(background && { background: true, app: tool.key })'));
  assert.ok(page.includes("{ background: true, app: p.app, ...(p.fromLink && { roomUrl: `${p.server}/r/${p.code}` }) }"));
  assert.ok(page.includes(": p.fromLink ? { window: true, roomUrl: `${p.server}/r/${p.code}` } : { window: true },"));
  assert.ok(link.includes("(room) => !plan.fromLink && process.env.NASC_ROOMS_TABS !== 'off' && (process.platform === 'win32' || !room.includes('#')) && openUrl(room)"));
  assert.ok(openJs.includes('else if (room.background) {') && openJs.includes('else if (room.window && room.roomUrl) {') && openJs.includes('Open room ${spaced(choices.link.code)}'));
});

test('the local start page accepts voice and voiceNotes for new rooms only, and rejects invalid combinations', async () => {
  const { http, rooms } = createApp({});
  await new Promise((d) => http.listen(0, '127.0.0.1', d));
  const server = `http://127.0.0.1:${http.address().port}`;
  const run = open(undefined, { NASC_ROOMS_TABS: 'off' });
  try {
    const { api } = await run.page();
    // Reject bad voice values and voice on join-by-code or last
    assert.equal((await api('/api/go', { act: 'start', where: server, shares: 'auto', voice: 'no', name: 'RJ', tool: 'claude-app', folder: '0' })).status, 400);
    assert.equal((await api('/api/go', { act: 'start', where: server, shares: 'auto', voiceNotes: 'yes', name: 'RJ', tool: 'claude-app', folder: '0' })).status, 400);
    assert.equal((await api('/api/go', { act: 'code', code: 'ABCD2345EFGH', where: server, voice: 'yes', name: 'RJ', tool: 'claude-app', folder: '0' })).status, 400);
    assert.equal((await api('/api/go', { act: 'last', voice: 'yes', name: 'RJ', tool: 'claude-app', folder: '0' })).status, 400);
    await api('/api/cancel', {});
    assert.equal((await run.ended).status, 0);
    // Reject voice on a link open too
    const { code } = rooms.create('127.0.0.1');
    const linked = open(`nasc-rooms://join/${code}`, { NASC_ROOMS_TABS: 'off', NASC_ROOMS_TEST_OPEN_SERVER: server });
    const linkPage = await linked.page();
    assert.equal((await linkPage.api('/api/go', { name: 'RJ', tool: 'claude-app', voice: 'yes', folder: '0' })).status, 400);
    await linkPage.api('/api/cancel', {});
    assert.equal((await linked.ended).status, 0);
  } finally {
    http.close();
  }
});

test('a saved name in recent.json pre-fills future link joins without ever leaking the OS account name on a fresh install', async () => {
  const { http, rooms } = createApp({});
  await new Promise((d) => http.listen(0, '127.0.0.1', d));
  const server = `http://127.0.0.1:${http.address().port}`;
  const home = mkdtempSync(join(tmpdir(), 'nasc-rooms-name-home-'));
  const dir = mkdtempSync(join(tmpdir(), 'nasc-rooms-name-dir-'));
  const { code } = rooms.create('127.0.0.1');
  try {
    // 1. Fresh home with no recent.json at all: link join leaves name empty (never offers OS account name).
    const first = open(`nasc-rooms://join/${code}`, { NASC_ROOMS_TABS: 'off', NASC_ROOMS_TEST_OPEN_SERVER: server }, { home });
    const firstPage = await first.page();
    assert.equal((await firstPage.api('/api/choices')).body.name, '');
    await firstPage.api('/api/cancel', {});
    await first.ended;

    // 2. Once recent.json holds a name the person chose (e.g. after a prior join), future link joins pre-fill it.
    writeFileSync(join(home, 'recent.json'), JSON.stringify({ folders: [dir], name: 'RJ' }));
    const second = open(`nasc-rooms://join/${code}`, { NASC_ROOMS_TABS: 'off', NASC_ROOMS_TEST_OPEN_SERVER: server }, { home });
    const secondPage = await second.page();
    assert.equal((await secondPage.api('/api/choices')).body.name, 'RJ');
    await secondPage.api('/api/cancel', {});
    await second.ended;

    // 3. Invalid, whitespace-only, or leading-space flag-like names in recent.json are ignored.
    for (const bad of ['--guest', '   ', ' --guest']) {
      writeFileSync(join(home, 'recent.json'), JSON.stringify({ folders: [dir], name: bad }));
      const check = open(`nasc-rooms://join/${code}`, { NASC_ROOMS_TABS: 'off', NASC_ROOMS_TEST_OPEN_SERVER: server }, { home });
      const checkPage = await check.page();
      assert.equal((await checkPage.api('/api/choices')).body.name, '', JSON.stringify(bad));
      await checkPage.api('/api/cancel', {});
      await check.ended;
    }
  } finally {
    http.close();
  }
});
