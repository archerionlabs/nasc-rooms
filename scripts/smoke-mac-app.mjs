// Run node scripts/smoke-mac-app.mjs <file.dmg> on a Mac, with the .dmg scripts/build-mac-app.mjs made.
// It checks the .dmg, the app in it and its signature, runs the program inside through scripts/smoke-exe.mjs, and
// proves through LaunchServices, as a click does, that opening the app or a nasc-rooms:// link starts that program
// as `nasc-rooms open --hidden` with the link as one argument and no terminal. That last part runs a copy of the app whose
// program is a stand-in that writes down what it got, so nothing opens a browser or joins a room. The copy goes in a
// new folder in ~/Applications, where a person may put the app: for a test runner, not a Mac with NASC Rooms on it.
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, readlinkSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';

const LSREGISTER = '/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister';
const NOT_A_LINK = 'NASC Rooms: this is not a room link NASC Rooms can open, so nothing was joined.';
const sh = (bin, ...args) => execFileSync(bin, args, { encoding: 'utf8' });
const pids = (...args) => spawnSync('/usr/bin/pgrep', args, { encoding: 'utf8' }).stdout.trim();

const dmg = resolve(process.argv[2] ?? '');
const { version } = JSON.parse(readFileSync(resolve(import.meta.dirname, '..', 'package.json'), 'utf8'));
const work = realpathSync(mkdtempSync(join(tmpdir(), 'nasc-rooms-app-')));
const mount = join(work, 'volume');
mkdirSync(join(homedir(), 'Applications'), { recursive: true });
const apps = mkdtempSync(join(homedir(), 'Applications', 'nasc-rooms-smoke-'));
const copy = join(apps, 'NASC Rooms.app');
// Which app macOS would hand a nasc-rooms:// link to, by asking it as a browser does.
const handler = () => spawnSync('/usr/bin/osascript', ['-l', 'JavaScript', '-e',
  'ObjC.import("AppKit"); $.NSWorkspace.sharedWorkspace.URLForApplicationToOpenURL($.NSURL.URLWithString("nasc-rooms://open")).path.js'], { encoding: 'utf8' }).stdout.trim();
const log = join(work, 'received.log');
const marker = join(work, 'marker');
// Quotes, a semicolon and $( ) that a shell would run if the link reached one unquoted: none may create the marker.
const hostile = `nasc-rooms://join/x';touch$IFS${marker};'$(touch$IFS${marker})`;
let attached = false;
let registered = false;
try {
  mkdirSync(mount);
  sh('/usr/bin/hdiutil', 'attach', '-nobrowse', '-readonly', '-mountpoint', mount, dmg);
  attached = true;
  console.log('The .dmg holds: ' + readdirSync(mount).join(', '));
  assert.equal(readlinkSync(join(mount, 'Applications')), '/Applications');
  const app = join(mount, 'NASC Rooms.app');
  const program = join(app, 'Contents', 'MacOS', 'nasc-rooms');
  const plist = join(app, 'Contents', 'Info.plist');
  sh('/usr/bin/plutil', '-lint', plist);
  const info = JSON.parse(sh('/usr/bin/plutil', '-convert', 'json', '-o', '-', plist));
  assert.equal(info.CFBundleIdentifier, 'com.archerionlabs.rooms');
  assert.equal(info.CFBundleShortVersionString, version);
  assert.equal(info.CFBundleVersion, version);
  assert.equal(info.LSUIElement, true);
  assert.deepEqual(info.CFBundleURLTypes.flatMap((t) => t.CFBundleURLSchemes), ['nasc-rooms']);
  assert.deepEqual(sh('/usr/bin/lipo', '-archs', program).trim().split(' ').sort(), ['arm64', 'x86_64']);

  sh('/usr/bin/codesign', '--verify', '--deep', '--strict', app);
  const signature = spawnSync('/usr/bin/codesign', ['-dv', '--verbose=2', app], { encoding: 'utf8' }).stderr;
  console.log(signature.split('\n').filter((l) => /^(Identifier|Format|CodeDirectory|Signature|Authority|Timestamp|TeamIdentifier)/.test(l)).join('\n'));
  for (const file of [app, program]) assert.match(spawnSync('/usr/bin/codesign', ['-dv', file], { encoding: 'utf8' }).stderr, /flags=0x\w+\([^)]*runtime/, file + ' has no hardened runtime');
  const entitlements = sh('/usr/bin/codesign', '-d', '--entitlements', '-', '--xml', program);
  for (const e of ['allow-jit', 'allow-unsigned-executable-memory']) assert.ok(entitlements.includes(`<key>com.apple.security.cs.${e}</key><true/>`), entitlements);
  if (/Signature=adhoc/.test(signature)) {
    console.log('Signed ad hoc, so Gatekeeper and the staple are not checked.');
  } else {
    console.log(sh('/usr/sbin/spctl', '--assess', '--type', 'execute', '--verbose=2', app));
    console.log(sh('/usr/bin/xcrun', 'stapler', 'validate', dmg));
    console.log(sh('/usr/sbin/spctl', '--assess', '--type', 'open', '--context', 'context:primary-signature', '--verbose=2', dmg));
  }

  // The program inside, as signed, through the same run as every built program.
  assert.equal(spawnSync(process.execPath, [join(import.meta.dirname, 'smoke-exe.mjs'), program], { stdio: 'inherit' }).status, 0, 'smoke-exe failed');
  // NASC_ROOMS_TABS=off: started with no terminal, a refusal would also open a page of its own in the browser.
  const refused = spawnSync(program, ['open', hostile], { encoding: 'utf8', env: { ...process.env, NASC_ROOMS_HOME: join(work, 'home'), NASC_ROOMS_TABS: 'off' } });
  assert.ok(refused.status === 1 && refused.stderr.includes(NOT_A_LINK) && !(refused.stdout + refused.stderr).includes(marker), refused.stderr);

  // The copy, with a stand-in program, registered with LaunchServices as the only app for nasc-rooms://.
  sh('/usr/bin/ditto', app, copy);
  const real = join(work, 'nasc-rooms');
  sh('/usr/bin/ditto', program, real);
  spawnSync(LSREGISTER, ['-u', app]);
  sh('/usr/bin/hdiutil', 'detach', mount);
  attached = false;
  const standIn = join(copy, 'Contents', 'MacOS', 'nasc-rooms');
  rmSync(standIn);
  writeFileSync(standIn, `#!/bin/sh
{ echo ---; for a in "$@"; do printf 'arg:%s\\n' "$a"; done
  printf 'terminal:%s\\npath:%s\\nshell:%s\\n' "$(ps -o tty= -p $$)" "$PATH" "\${SHELL-}"; } >> '${log}'
`, { mode: 0o755 });
  sh('/usr/bin/codesign', '--force', '--sign', '-', standIn);
  sh('/usr/bin/codesign', '--force', '--sign', '-', copy);
  sh(LSREGISTER, '-f', copy);
  registered = true;
  if (handler() !== copy) {
    const dump = spawnSync(LSREGISTER, ['-dump'], { encoding: 'utf8', maxBuffer: 1 << 30 }).stdout.split('\n');
    console.log(dump.flatMap((l, i) => (/nasc-rooms|archerionlabs/.test(l) ? dump.slice(Math.max(0, i - 3), i + 4) : [])).slice(0, 120).join('\n'));
    assert.fail(`macOS hands nasc-rooms:// links to ${handler() || 'no app'}, not to ${copy}`);
  }
  const terminals = pids('-x', 'Terminal');

  const runs = () => (existsSync(log) ? readFileSync(log, 'utf8').split('---\n').slice(1) : []).map((r) => {
    const lines = r.trimEnd().split('\n');
    const field = (name) => lines.find((l) => l.startsWith(name + ':'))?.slice(name.length + 1);
    return { args: lines.filter((l) => l.startsWith('arg:')).map((l) => l.slice(4)), terminal: field('terminal'), path: field('path'), shell: field('shell') };
  });
  const cases = [
    [[copy], ['open', '--hidden']],
    [['nasc-rooms://open'], ['open', '--hidden', 'nasc-rooms://open']],
    [['nasc-rooms://join/ABCD2345EFGH'], ['open', '--hidden', 'nasc-rooms://join/ABCD2345EFGH']],
    [['nasc-rooms://join/ABCD2345EFGH/claude'], ['open', '--hidden', 'nasc-rooms://join/ABCD2345EFGH/claude']], // a room page's tool button: the tool rides in the one word
    [[hostile], ['open', '--hidden', hostile]],
  ];
  for (const [i, [what, want]] of cases.entries()) {
    sh('/usr/bin/open', ...what);
    for (let t = 0; runs().length <= i; t++) {
      assert.ok(t < 300, `nothing reached the program for open ${what} in 30 seconds`);
      await sleep(100);
    }
    await sleep(2000); // so a second start for the same open, which must not come, would be seen
    const all = runs();
    assert.equal(all.length, i + 1, 'more than one start for open ' + what);
    const got = all[i];
    console.log(`open ${what}: the program got ${JSON.stringify(got.args)}, terminal ${got.terminal}, PATH ${got.path}, SHELL ${got.shell}`);
    assert.deepEqual(got.args, want);
    assert.equal(got.terminal.trim(), '??', 'the program has a terminal');
    const dirs = got.path.split(':');
    assert.ok(got.path !== '/usr/bin:/bin:/usr/sbin:/sbin' && dirs.includes('/usr/bin') && dirs.every((d) => d.startsWith('/')), "the program did not get the PATH of the person's shell");
  }
  assert.ok(!existsSync(marker), 'the hostile link ran a command');
  assert.equal(pids('-x', 'Terminal'), terminals, 'a Terminal window was opened');
  assert.equal(pids('-f', join(copy, 'Contents', 'MacOS', 'applet')), '', 'the app is still running');
  console.log('The app hands the program its link as shown above.');

  // The real program, started as the app starts it: no terminal, input from /dev/null, and with no --hidden too. It must
  // get past the check for a terminal, or a click does nothing a person can see, since the app sends what it prints to
  // /dev/null: with no browser to show (NASC_ROOMS_TABS=off) it must stop at that step, the next one after the link's.
  for (const words of [['open', '--hidden', 'nasc-rooms://open'], ['open', 'nasc-rooms://open']]) {
    const started = spawnSync(real, words, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 20000,
      env: { ...process.env, NASC_ROOMS_HOME: join(work, 'home'), NASC_ROOMS_TABS: 'off' } });
    console.log(`The real program, started with no terminal as ${words.join(' ')}, said: ${(started.stdout + started.stderr).trim() || 'nothing'}`);
    assert.ok(!started.stderr.includes('open needs a terminal window'), 'the program refuses to start with no terminal (src/link.js), so a click on a link does nothing a person can see');
    assert.ok(started.status === 1 && started.stderr.includes('NASC Rooms: no browser can be shown here, so nothing was joined.'), `the program did not reach the step that shows its page: ${started.stderr}`);
  }
  console.log('Verified NASC Rooms.app');
} finally {
  if (registered) spawnSync(LSREGISTER, ['-u', copy]);
  if (attached) spawnSync('/usr/bin/hdiutil', ['detach', mount]);
  rmSync(work, { recursive: true, force: true });
  rmSync(apps, { recursive: true, force: true });
}
