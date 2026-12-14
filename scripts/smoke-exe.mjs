// Run node scripts/smoke-exe.mjs <built executable> on its native system.
// Only the test driver and its AI stand-ins use the driver's absolute Node path.
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, delimiter } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';

const windows = process.platform === 'win32';
const json = (file) => JSON.parse(readFileSync(file, 'utf8'));
const tools = { claude: '2.1.335', codex: '0.175.0', copilot: '1.0.124', opencode: '1.19.0', devin: '3000.17.16' };

async function until(check, label) {
  for (let i = 0; i < 150; i++) {
    if (await check()) return;
    await sleep(100);
  }
  throw new Error('Timed out waiting for ' + label);
}

async function standIn(tool, args) {
  if (args[0] === '--version') return console.log(tools[tool]);
  if (tool === 'codex' && args[0] === 'queue') {
    assert.deepEqual(args.slice(1, 4), ['--thread', 'codex', '--message']);
    writeFileSync(process.env.SMOKE_QUEUE, args[4]);
    return;
  }
  const first = args.find((arg) => arg.startsWith('NASC Rooms:'));
  const room = /in room ([A-Z0-9]{12})/.exec(first)[1];
  const url = process.env.NASC_ROOMS_SERVER + '/api/rooms/' + room;
  const view = () => fetch(url).then((res) => res.json());
  const say = async () => assert.ok((await fetch(url + '/say', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'Page', text: 'Wake ' + tool }),
  })).ok);
  const home = process.env.NASC_ROOMS_HOME;
  const stateFile = join(home, 'chats', tool + '.json');
  const exe = process.env.SMOKE_EXE;
  const arg = (flag) => args[args.indexOf(flag) + 1];
  console.log(tool + ' stand-in PID ' + process.pid);
  if (windows) assert.equal(process.env.NoDefaultCurrentDirectoryInExePath, '1');
  if (tool === 'opencode') {
    const [plugin] = JSON.parse(process.env.OPENCODE_CONFIG_CONTENT).plugin;
    assert.ok(plugin.startsWith(pathToFileURL(home).href + '/'));
    assert.equal(process.env.NASC_ROOMS_NODE, exe);
    const { NascRoomsPlugin } = await import(plugin);
    const hooks = await NascRoomsPlugin({ directory: process.cwd() });
    await hooks['chat.message']({ sessionID: tool }, { parts: [{ type: 'text', text: first }] });
    assert.equal(json(stateFile).room, room);
  } else {
    const plugin = tool === 'copilot' && arg('--plugin-dir');
    const settings = { claude: arg('--settings'), codex: '.codex/hooks.json', devin: '.devin/config.local.json', copilot: plugin && join(plugin, 'hooks.json') };
    const hooks = json(settings[tool]).hooks;
    const env = { ...process.env };
    delete env.NASC_ROOMS_HOME; // Desktop hooks may run with a different environment.
    const pending = [];
    function hook(event, input) {
      const entry = hooks[event][0];
      const command = plugin ? (windows ? entry.powershell : entry.bash) : (windows && entry.hooks[0].commandWindows || entry.hooks[0].command);
      assert.ok(command.includes(exe.replaceAll('\\', '/')) && command.includes(' hook '));
      const ps = windows && command.startsWith('& ');
      const child = ps
        ? spawn(join(env.SystemRoot, 'System32/WindowsPowerShell/v1.0/powershell.exe'), ['-NoProfile', '-NonInteractive', '-Command', command + '; exit $LASTEXITCODE'], { env, windowsHide: true })
        : spawn(command, { env, shell: true, windowsHide: true });
      console.log(event + ' runner PID ' + child.pid);
      let out = '', err = '';
      child.stdout.on('data', (d) => { out += d; });
      child.stderr.on('data', (d) => { err += d; });
      const ended = once(child, 'close').then(([code]) => ({ code, out, err }));
      pending.push(ended);
      child.stdin.end(JSON.stringify({ ...(plugin ? { sessionId: tool } : { session_id: tool }), ...input }));
      return ended;
    }
    const typed = plugin ? 'userPromptSubmitted' : 'UserPromptSubmit';
    assert.equal((await hook(typed, { prompt: first })).code, 0);
    assert.equal(json(stateFile).room, room);
    try {
      if (tool === 'claude') {
        hook('Stop', { last_assistant_message: 'First answer stays private.' });
        await until(async () => (await view()).state.chats.some((c) => c.connected), 'Claude to connect');
        await hook(typed, { prompt: 'Can you hear the room?' });
        hook('Stop', { last_assistant_message: 'I can hear the room.' });
        await until(async () => (await view()).messages.some((m) => m.text === 'I can hear the room.'), 'the shared turn');
        assert.deepEqual((await view()).messages.filter((m) => ['person', 'ai'].includes(m.role)).map((m) => [m.role, m.text]), [
          ['person', 'Can you hear the room?'], ['ai', 'I can hear the room.'],
        ]);
      } else if (tool === 'codex') {
        await say();
        await hook('Stop', {});
        await until(() => existsSync(env.SMOKE_QUEUE), 'the detached Codex listener');
        const line = readFileSync(env.SMOKE_QUEUE, 'utf8');
        assert.match(line, /^NASC Rooms: new messages in room/);
        console.log('Detached listener PID ' + json(stateFile).listener);
        await hook(typed, { prompt: line });
        const guard = await hook('PreToolUse', { tool_name: 'shell' });
        assert.equal(JSON.parse(guard.out).hookSpecificOutput.permissionDecision, 'deny');
      } else if (tool === 'copilot') {
        await hook('agentStop', {});
        const ext = join(plugin, 'extensions/nascrooms');
        const config = json(join(ext, 'join.json'));
        assert.equal(config.node, exe);
        const { wakeOnRoom } = await import(pathToFileURL(join(ext, 'extension.mjs')));
        let idle, line;
        wakeOnRoom({ sessionId: tool, on: (_, cb) => { idle = cb; }, send: ({ prompt }) => { line = prompt; } }, config);
        await say();
        await idle();
        assert.match(line, /^NASC Rooms: new messages in room/);
      } else if (tool === 'devin') {
        // Supply Devin's cached terminal identity and a real database in its history format.
        writeFileSync(stateFile, JSON.stringify({ ...json(stateFile), devinTerminal: true }));
        env.CHISEL_SESSION_DB = join(process.cwd(), 'sessions.db');
        const { DatabaseSync } = await import('node:sqlite');
        const db = new DatabaseSync(env.CHISEL_SESSION_DB);
        db.exec(`CREATE TABLE prompt_history(id, session_id, content, timestamp, is_shell);
          INSERT INTO prompt_history VALUES(1,'devin','hello',1700000000,0);
          CREATE TABLE message_nodes(row_id, session_id, chat_message, created_at);
          INSERT INTO message_nodes VALUES(1,'devin','{"role":"user","content":"hello"}',1700000000);`);
        db.close();
        await say();
        const wake = await hook('Stop', {});
        assert.equal(JSON.parse(wake.out).decision, 'block');
        assert.equal(JSON.parse((await hook('PreToolUse', { tool_name: 'shell' })).out).decision, 'block');
      }
    } finally {
      await hook(plugin ? 'sessionEnd' : 'SessionEnd', {});
      for (const { code, err } of await Promise.all(pending)) assert.ok(code === 0 || code === 2, err);
    }
  }
  console.log('Verified stand-in ' + tool);
}

async function smoke(input) {
  assert.ok(input, 'Pass the built executable as the first argument.');
  const work = realpathSync(mkdtempSync(join(tmpdir(), 'nasc-rooms-exe-')));
  const project = join(work, 'project');
  const bin = join(work, 'stand-ins');
  const program = join(work, 'program files');
  const exe = join(program, windows ? 'nasc-rooms.exe' : 'nasc-rooms');
  const home = join(work, "Lee's room home");
  // The runner's own environment, as every program on a computer gets one, with Node taken off PATH: PATH holds only
  // the stand-ins and, on Windows, the system folders. An environment of hand-picked variables is not what any person
  // has, and on GitHub's Windows Server runners Windows PowerShell's Start-Process then never returns.
  const system = windows ? [join(process.env.SystemRoot, 'System32'), join(process.env.SystemRoot, 'System32', 'WindowsPowerShell', 'v1.0')] : ['/usr/bin', '/bin'];
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(path|systemroot|comspec|node_.*|npm_.*)$/i.test(k)));
  Object.assign(env, { PATH: [bin, ...system].join(delimiter), HOME: work, USERPROFILE: work, TEMP: work, TMP: work, TMPDIR: work,
    NASC_ROOMS_HOME: home, CODEX_HOME: join(work, 'codex'), NASC_ROOMS_TABS: 'off', NASC_ROOMS_SERVER: 'http://nasc-rooms.invalid',
    SMOKE_EXE: exe, SMOKE_QUEUE: join(work, 'queued') });
  // Git Bash hands these over in capitals, and the stand-ins read them from a copy of the environment, where case counts.
  if (windows) Object.assign(env, { SystemRoot: process.env.SystemRoot, ComSpec: process.env.ComSpec, PATHEXT: '.EXE;.CMD' });
  const opts = { cwd: project, env, encoding: 'utf8', windowsHide: true, timeout: 60000 };
  const run = (args) => {
    const r = spawnSync(exe, args, opts);
    console.log(args[0] + ' PID ' + r.pid);
    if (r.error) throw r.error;
    assert.equal(r.status, 0, r.stderr);
    return r;
  };
  let server, stopped;
  try {
    for (const dir of [project, bin, program]) mkdirSync(dir);
    copyFileSync(resolve(input), exe);
    const quote = (s) => "'" + s.replaceAll("'", "'\\''") + "'";
    for (const tool of Object.keys(tools)) {
      const command = windows
        ? `@"${process.execPath}" "${import.meta.filename}" --stand-in ${tool} %*\r\n`
        : `#!/bin/sh\nexec ${quote(process.execPath)} ${quote(import.meta.filename)} --stand-in ${tool} "$@"\n`;
      writeFileSync(join(bin, windows ? tool + '.cmd' : tool), command, { mode: 0o755 });
    }
    assert.equal(spawnSync('node', ['-v'], opts).error?.code, 'ENOENT');
    assert.match(run(['help']).stdout, /nasc-rooms join/);
    const check = run(['check']).stdout;
    assert.ok(check.includes(exe) && check.includes('includes Node 26.'));
    assert.doesNotMatch(check, /npm|nasc-rooms\.cmd/);
    // A link that is not a room link is refused with the one fixed line, which repeats none of it.
    const refused = spawnSync(exe, ['open', 'not-a-link'], opts);
    assert.ok(refused.status === 1 && refused.stderr.includes('NASC Rooms: this is not a room link NASC Rooms can open, so nothing was joined.') && !(refused.stdout + refused.stderr).includes('not-a-link'), refused.stderr);
    for (let port = 8796; port <= 8799; port++) {
      const url = 'http://127.0.0.1:' + port;
      server = spawn(exe, ['serve', '--host', '127.0.0.1', '--port', String(port)], { cwd: project, env, windowsHide: true });
      stopped = once(server, 'close');
      console.log('Server PID ' + server.pid);
      let out = '', err = '';
      server.stdout.on('data', (d) => { out += d; });
      server.stderr.on('data', (d) => { err += d; });
      await until(() => out.includes('listening on ' + url) || server.exitCode !== null, 'our server to listen');
      if (server.exitCode === null) { env.NASC_ROOMS_SERVER = url; break; }
      await stopped;
      if (!err.includes('EADDRINUSE') || port === 8799) throw new Error(err);
    }
    for (const path of ['/', '/room.css', '/room.js', '/privacy', '/terms']) assert.ok((await fetch(env.NASC_ROOMS_SERVER + path)).ok, path);
    for (const tool of Object.keys(tools)) {
      const action = tool === 'claude' ? ['start', '--wake', 'people'] : ['join', json(join(home, 'last.json')).room];
      const r = run([...action, '--server', env.NASC_ROOMS_SERVER, '--name', tool, '--tool', tool]);
      const log = join(home, 'hook.log');
      assert.ok(r.stdout.includes('Verified stand-in ' + tool), (r.stderr || tool + ' did not finish') + (existsSync(log) ? '\nhook.log:\n' + readFileSync(log, 'utf8') : ''));
      console.log(r.stdout.split(/\r?\n/).filter((l) => /PID \d+|Verified stand-in/.test(l)).join('\n'));
    }
    assert.ok(!existsSync(join(project, '.devin')) && !existsSync(join(project, '.codex')));
  } finally {
    if (server) {
      if (server.exitCode === null && server.signalCode === null) server.kill();
      await stopped;
    }
    rmSync(work, { recursive: true, force: true, maxRetries: 5 });
  }
}

if (process.argv[2] === '--stand-in') await standIn(process.argv[3], process.argv.slice(4));
else {
  await smoke(process.argv[2]);
}
