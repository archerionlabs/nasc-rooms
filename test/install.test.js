// The one-line installers in public/, run for real the way people run them (irm | iex on Windows, in Windows
// PowerShell and in PowerShell 7 where it is installed, and curl | sh elsewhere) against a stand-in release on
// 127.0.0.1. The test-only variables point each one at that release and a temp folder, so no test reaches
// GitHub, installs for real or changes the PATH.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { execFile, spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { pageAt, until } from './helpers.js';

const WINDOWS = process.platform === 'win32';
const SHELLS = WINDOWS ? ['powershell.exe', ...(spawnSync('pwsh.exe', ['-NoProfile', '-Command', 'exit']).status === 0 ? ['pwsh.exe'] : [])] : ['sh'];
const PROGRAM = Buffer.from('a stand-in for the program\n');
const NAMES = ['windows-x64.exe', 'macos-arm64', 'macos-x64', 'linux-x64', 'linux-arm64'].map((n) => `nasc-rooms-${n}`);
// install.ps1 installs only a program Windows finds validly signed, by Archerion LLC or in test mode by the signer
// NASC_ROOMS_TEST_SIGNER names. The stand-in for a signed program is a copy of Windows' own whoami.exe, whose catalog
// signature a copy keeps, and that signer is the one it names.
const WHOAMI = join(process.env.SystemRoot ?? '', 'System32', 'whoami.exe');
const SIGNED = WINDOWS ? readFileSync(WHOAMI) : PROGRAM;
const SIGNER = WINDOWS ? spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', `(Get-AuthenticodeSignature -LiteralPath '${WHOAMI}').SignerCertificate.Subject`], { encoding: 'utf8', env: { ...process.env, PSModulePath: undefined } }).stdout.trim() : '';

// A release whose SHA256SUMS.txt matches its programs ('good'), does not ('changed'), or that has no programs
// ('missing'), or whose programs match but are not signed ('unsigned'). It serves the installers too, from public/.
async function withRelease(release, run) {
  const program = release === 'unsigned' ? PROGRAM : SIGNED;
  const hash = createHash('sha256').update(release === 'changed' ? 'another program' : program).digest('hex');
  const files = { 'SHA256SUMS.txt': NAMES.map((n) => `${hash}  ${n}\n`).join('') };
  if (release !== 'missing') for (const n of NAMES) files[n] = program;
  for (const n of ['install.ps1', 'install.sh']) files[n] = readFileSync(new URL(`../public/${n}`, import.meta.url));
  const server = createServer((req, res) => {
    const body = files[req.url.slice(1)];
    res.writeHead(body ? 200 : 404, { 'Content-Type': 'text/plain; charset=utf-8' }).end(body);
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  // By its long name: where the temp folder is named in the short 8.3 form, as on GitHub's Windows runners, PowerShell
  // reports what it finds there by the long one.
  const dir = realpathSync.native(mkdtempSync(join(tmpdir(), 'nasc-install-')));
  try {
    return await run(`http://127.0.0.1:${server.address().port}`, dir);
  } finally {
    server.close();
    rmSync(dir, { recursive: true, force: true });
  }
}

// Each shell builds its own module path, as in a new terminal. The one PowerShell 7 hands on, when it started this
// run, leads Windows PowerShell to PowerShell 7's copies of its own modules, where it finds no Get-FileHash.
const install = (shell, base, dir, more = {}) =>
  new Promise((resolve) => {
    const env = { ...process.env, PSModulePath: undefined, NASC_ROOMS_TEST_BASE: base, NASC_ROOMS_TEST_DIR: dir, NASC_ROOMS_TEST_SIGNER: SIGNER, ...more };
    const args = WINDOWS ? ['-NoProfile', '-NonInteractive', '-Command', `irm ${base}/install.ps1 | iex`] : ['-c', `curl -fsSL ${base}/install.sh | sh`];
    execFile(shell, args, { env }, (error, stdout, stderr) => resolve({ code: error ? error.code : 0, out: stdout + stderr }));
  });

for (const shell of SHELLS) {
  test(`the installer, run by ${shell}, installs the release program it checked, says so, and updates it in place`, async () => {
    await withRelease('good', async (base, dir) => {
      const first = await install(shell, base, dir);
      assert.equal(first.code, 0, first.out);
      const program = join(dir, WINDOWS ? 'nasc-rooms.exe' : 'nasc-rooms');
      assert.deepEqual(readFileSync(program), SIGNED);
      assert.deepEqual(readdirSync(dir), [WINDOWS ? 'nasc-rooms.exe' : 'nasc-rooms']); // nothing left behind
      assert.match(first.out, /Installed NASC Rooms at .+, checked against the release's SHA256SUMS\.txt\./);
      // Test mode leaves the real PATH alone and shows what it would set; sh shows the line to add.
      assert.match(first.out, WINDOWS ? /Test mode, so your PATH is left alone\. It would be set to: .+\r?\nOpen a new terminal and type nasc-rooms to start\./ : /is not on your PATH\. Add this line to .+\n {2}(export PATH=|fish_add_path)/);
      // The uninstall line takes the joins' hooks out first, by the installed program's full path, and stops if that fails.
      assert.match(first.out, WINDOWS ? /It runs undo --all first, .+\r?\n {2}& '.+\\nasc-rooms\.exe' undo --all; if \(\$\?\) \{ Remove-Item -Recurse -LiteralPath '/ : /It runs undo --all first, .+\n {2}".+\/nasc-rooms" undo --all && rm "/);
      if (!WINDOWS) assert.equal(statSync(program).mode & 0o755, 0o755);
      const again = await install(shell, base, dir);
      assert.equal(again.code, 0, again.out);
      assert.match(again.out, /Updated NASC Rooms at /);
    });
  });

  // Read only: reg query never writes. The suite must not register links or make shortcuts on the developer's computer.
  test(`the installer, run by ${shell}, in test mode prints the nasc-rooms:// link command and the Start Menu shortcut it would make, writes nothing under HKCU and makes no shortcut, and the uninstall line it prints, which no test runs, ends by removing both`, { skip: !WINDOWS }, async () => {
    const key = () => spawnSync('reg.exe', ['query', 'HKCU\\Software\\Classes\\nasc-rooms', '/s'], { encoding: 'utf8' });
    const shortcut = join(process.env.APPDATA ?? '', 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'NASC Rooms.lnk');
    const before = [key(), existsSync(shortcut)];
    await withRelease('good', async (base, dir) => {
      const { code, out } = await install(shell, base, dir);
      assert.equal(code, 0, out);
      // Both start the program through Windows' own conhost.exe, headless, so no console window shows.
      const start = `"${join(process.env.SystemRoot, 'System32', 'conhost.exe')}" --headless "${join(dir, 'nasc-rooms.exe')}" open --hidden`;
      assert.ok(out.includes(`Test mode, so no link is registered. A nasc-rooms:// link would run: ${start} "%1"`), out);
      assert.ok(out.includes(`Test mode, so no shortcut is made. The Start Menu shortcut NASC Rooms, ${shortcut}, would run: ${start}, in ${dir}`), out);
      assert.ok(
        out.includes(`[Microsoft.Win32.Registry]::CurrentUser.DeleteSubKeyTree('Software\\Classes\\nasc-rooms', $false); Remove-Item -Force -ErrorAction SilentlyContinue -LiteralPath '${shortcut}' }`),
        out,
      );
    });
    const after = [key(), existsSync(shortcut)];
    assert.deepEqual([after[0].status, after[0].stdout, after[1]], [before[0].status, before[0].stdout, before[1]]);
  });

  test(`the installer, run by ${shell}, stops and installs nothing when the download does not match SHA256SUMS.txt`, async () => {
    await withRelease('changed', async (base, dir) => {
      const { code, out } = await install(shell, base, dir);
      assert.notEqual(code, 0, out);
      assert.match(out.replace(/\s+/g, ' '), /The download does not match the release's SHA256SUMS\.txt, so nothing was installed\./);
      assert.deepEqual(readdirSync(dir), []);
    });
  });

  test(`the installer, run by ${shell}, stops and installs nothing when the program it checked is unsigned, or signed by anyone but Archerion LLC`, { skip: !WINDOWS }, async () => {
    const refused = async (release, more) =>
      withRelease(release, async (base, dir) => {
        const { code, out } = await install(shell, base, dir, more);
        assert.notEqual(code, 0, out);
        assert.match(out.replace(/\s+/g, ' '), /The download is not signed by Archerion LLC, so nothing was installed\./);
        assert.deepEqual(readdirSync(dir), []);
      });
    await refused('unsigned');
    await refused('good', { NASC_ROOMS_TEST_SIGNER: undefined }); // Windows' own signature, where Archerion LLC's is expected
  });

  test(`the installer, run by ${shell}, says in one sentence when the release has no program for this computer, and removes the folder it made`, async () => {
    await withRelease('missing', async (base, dir) => {
      const { code, out } = await install(shell, base, join(dir, 'NASC Rooms'));
      assert.notEqual(code, 0, out);
      assert.match(out.replace(/\s+/g, ' '), /Could not download NASC Rooms for this computer from GitHub: [^.]*404[^.]*\. Nothing was installed\./);
      assert.doesNotMatch(out, /Invoke-WebRequest :|curl: \(/);
      assert.deepEqual(readdirSync(dir), []);
    });
  });

}

// The program installs itself by the same script, from the copy it carries, with its own file in place of the download.
// From source that file is the suite's stand-in (NASC_ROOMS_TEST_FROM), installed into a temp folder, with a scheme of
// the suite's own (NASC_ROOMS_TEST_SCHEME) registered for real under HKCU and removed after, and the shortcut made in that
// folder: never nasc-rooms itself, the Start Menu or the PATH. A double-click is told by the console's title, which
// Windows sets to the program's own path for a console it opens for it, and only for the program from the release:
// from source, only with NASC_ROOMS_TEST_CLICKED. The suite gives node a title without touching the real one.
// NASC_ROOMS_TABS=off runs the page it then starts as a plain child.
const cli = fileURLToPath(new URL('../src/cli.js', import.meta.url));
const asRun = (title) => `process.stdin.isTTY = process.stdout.isTTY = true; Object.defineProperty(process, "title", { value: ${title === 'own' ? 'process.execPath' : '"Windows PowerShell"'} }); await import(${JSON.stringify(pathToFileURL(cli).href)});`;
const reg = (...args) => spawnSync('reg.exe', args, { encoding: 'utf8' });
test('nasc-rooms install, and the program opened by a double-click, install it for the account by install.ps1 with no download: the program, links and a shortcut that start it with no console window, the PATH; again, it updates and repairs; typed in a terminal with nothing after it, it installs nothing', { skip: !WINDOWS }, async () => {
  const scheme = `nasc-rooms-test-${randomBytes(4).toString('hex')}`;
  const key = `HKCU\\Software\\Classes\\${scheme}`;
  const dir = realpathSync.native(mkdtempSync(join(tmpdir(), 'nasc-install-')));
  const from = join(realpathSync.native(mkdtempSync(join(tmpdir(), 'nasc-from-'))), 'nasc-rooms-windows-x64.exe');
  writeFileSync(from, PROGRAM);
  const page = join(mkdtempSync(join(tmpdir(), 'nasc-rooms-page-')), 'address');
  const env = {
    ...process.env, PSModulePath: undefined, NASC_ROOMS_TABS: 'off', NASC_ROOMS_HOME: mkdtempSync(join(tmpdir(), 'nasc-rooms-home-')), NASC_ROOMS_SERVER: 'http://nasc-rooms.invalid',
    NASC_ROOMS_TEST_FROM: from, NASC_ROOMS_TEST_DIR: dir, NASC_ROOMS_TEST_SCHEME: scheme, NASC_ROOMS_TEST_PAGE: page, NASC_ROOMS_TEST_GRACE: '60000',
  };
  for (const k of ['CLAUDECODE', 'CLAUDE_CODE_ENTRYPOINT', 'CODEX_THREAD_ID', 'CODEX_SESSION_ID', 'CODEX_CI', 'CODEX_TOOL_CALL_ID', 'OPENCODE', 'OPENCODE_PID', 'COPILOT_CLI', 'COPILOT_AGENT_SESSION_ID', 'AI_AGENT', 'AGENT']) delete env[k];
  const run = (words, title, more = {}) =>
    new Promise((done) => {
      const child = spawn(process.execPath, ['--input-type=module', '-e', asRun(title), 'nasc-rooms', ...words], { env: { ...env, ...more } });
      let out = '';
      child.stdout.on('data', (d) => (out += d));
      child.stderr.on('data', (d) => (out += d));
      child.on('exit', (status) => done({ status, out, child }));
      child.stdin.on('error', () => {}); // a run that ended first has no input left to end
      if (!words.length) setTimeout(() => child.stdin.end(), 3000); // the guided start, left at its first question
    });
  const exe = join(dir, 'nasc-rooms.exe');
  const start = `"${join(process.env.SystemRoot, 'System32', 'conhost.exe')}" --headless "${exe}" open --hidden`;
  const command = () => /REG_SZ\s+(.*)/.exec(reg('query', `${key}\\shell\\open\\command`, '/ve').stdout)?.[1].trim();
  const shortcut = () => spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', `$l = (New-Object -ComObject WScript.Shell).CreateShortcut('${join(dir, 'NASC Rooms.lnk')}'); "$($l.TargetPath)|$($l.Arguments)|$($l.WorkingDirectory)|$($l.IconLocation)"`], { encoding: 'utf8', env }).stdout.trim();
  try {
    // Typed in a terminal, with nothing after it: the guided start, as before, and nothing installed; from source also
    // in a console that carries node's own path as its title.
    for (const [title, more] of [['terminal', {}], ['own', {}], ['terminal', { NASC_ROOMS_TEST_CLICKED: '1' }]]) {
      const typed = await run([], title, more);
      assert.ok(typed.out.includes('What do you want to do?'), typed.out);
      assert.deepEqual([readdirSync(dir), reg('query', key).status], [[], 1]);
    }

    const first = await run(['install']);
    assert.equal(first.status, 0, first.out);
    assert.deepEqual(readFileSync(exe), PROGRAM);
    assert.ok(first.out.includes(`Installed NASC Rooms at ${exe}, from ${from}.`) && !first.out.includes('Downloading'), first.out);
    assert.ok(first.out.includes(`Registered ${scheme}:// links for your account`) && first.out.includes('Test mode, so your PATH is left alone.'), first.out);
    assert.equal(command(), `${start} "%1"`);
    assert.match(reg('query', key, '/v', 'URL Protocol').stdout, /URL Protocol\s+REG_SZ/);
    // The name a browser's question shows: Firefox 162 named conhost.exe's own, Console Window Host, without it.
    assert.match(reg('query', `${key}\\shell\\open`, '/v', 'FriendlyAppName').stdout, /FriendlyAppName\s+REG_SZ\s+NASC Rooms\r?\n/);
    // The shortcut keeps the target in the case the folder has on disk.
    assert.equal(shortcut().toLowerCase(), `${join(process.env.SystemRoot, 'System32', 'conhost.exe')}|--headless "${exe}" open --hidden|${dir}|${exe},0`.toLowerCase());
    assert.ok(first.out.includes(`DeleteSubKeyTree('Software\\Classes\\${scheme}', $false); Remove-Item -Force -ErrorAction SilentlyContinue -LiteralPath '${join(dir, 'NASC Rooms.lnk')}' }`), first.out);

    // Opened again, here by a double-click of the downloaded file: a link command changed meanwhile is put right, the
    // program updated, and the page started with what the installer said, which it shows.
    assert.equal(reg('add', `${key}\\shell\\open\\command`, '/ve', '/d', 'something else', '/f').status, 0);
    const clicked = await run([], 'own', { NASC_ROOMS_TEST_CLICKED: '1' });
    assert.equal(clicked.status, 0, clicked.out);
    assert.ok(clicked.out.includes(`Updated NASC Rooms at ${exe}, from ${from}.`) && clicked.out.includes('NASC Rooms: its page opens in your browser now, and this window closes.'), clicked.out);
    assert.equal(command(), `${start} "%1"`);
    const { api } = await pageAt(page);
    const { body } = await api('/api/choices');
    assert.equal(body.hidden, true);
    assert.ok(body.installed.includes(`Updated NASC Rooms at ${exe}, from ${from}.`) && body.installed.some((l) => l.startsWith(`Registered ${scheme}://`)), JSON.stringify(body.installed));
    assert.equal((await api('/api/cancel', {})).status, 200);
    await until(() => !existsSync(join(env.NASC_ROOMS_HOME, 'launch', 'open.json')));
    // The installed copy opened again repairs and keeps itself, since a running program cannot be replaced.
    reg('delete', `${key}\\shell\\open\\command`, '/f');
    const kept = await run(['install'], 'terminal', { NASC_ROOMS_TEST_FROM: exe });
    assert.equal(kept.status, 0, kept.out);
    assert.ok(kept.out.includes(`NASC Rooms at ${exe} is the copy that is running, so it stays as it is.`), kept.out);
    assert.deepEqual([readFileSync(exe), command()], [PROGRAM, `${start} "%1"`]);
  } finally {
    reg('delete', key, '/f');
    assert.equal(reg('query', key).status, 1); // gone again
    rmSync(dir, { recursive: true, force: true, maxRetries: 10 }); // the page's program ran in it
  }
});

// Linux only. HOME is a temp folder and XDG_DATA_HOME and XDG_CONFIG_HOME are taken out, so the program and its desktop
// file land there, and a stand-in xdg-mime first on the path notes what it was asked: nothing real is registered.
test('the installer, run by sh on Linux, registers nasc-rooms:// links for the account with a desktop file and xdg-mime, only shows them in test mode, says so in one line without xdg-mime, and its uninstall line removes the file and the default xdg-mime set, and nothing else', { skip: process.platform !== 'linux' }, async () => {
  await withRelease('good', async (base, dir) => {
    const temp = (name) => mkdtempSync(join(tmpdir(), name));
    const run = (env) =>
      new Promise((resolve) => {
        const all = { ...process.env, XDG_DATA_HOME: undefined, XDG_CONFIG_HOME: undefined, NASC_ROOMS_TEST_BASE: base, ...env };
        execFile('sh', ['-c', `curl -fsSL ${base}/install.sh | sh`], { env: all }, (error, stdout, stderr) => resolve({ code: error ? error.code : 0, out: stdout + stderr }));
      });
    const home = temp('nasc-home-');
    const bin = temp('nasc-bin-');
    writeFileSync(join(bin, 'xdg-mime'), `#!/bin/sh\necho "$@" >> "${join(home, 'xdg-mime.args')}"\n`, { mode: 0o755 });
    const path = `${bin}:${process.env.PATH}`;
    // Test mode: the command a link would run, and nothing written.
    const shown = await run({ HOME: home, PATH: path, NASC_ROOMS_TEST_DIR: dir });
    assert.equal(shown.code, 0, shown.out);
    assert.ok(shown.out.includes(`Test mode, so no link is registered. A nasc-rooms:// link would run: "${dir}/nasc-rooms" open --hidden %u`), shown.out);
    assert.deepEqual([existsSync(join(home, '.local')), existsSync(join(home, 'xdg-mime.args'))], [false, false]);
    // For real, into the temp HOME: the program, its desktop file, and xdg-mime asked once to make it the default. The
    // account's mimeapps.list holds that default as xdg-mime and GNOME write it, beside other programs' lines.
    const mimeapps = join(home, '.config', 'mimeapps.list');
    const others = '[Default Applications]\nx-scheme-handler/mailto=thunderbird.desktop\n';
    mkdirSync(join(home, '.config'));
    writeFileSync(mimeapps, `${others}x-scheme-handler/nasc-rooms=nasc-rooms.desktop\n\n[Added Associations]\nx-scheme-handler/nasc-rooms=nasc-rooms.desktop;\nx-scheme-handler/nasc-roomsx=other.desktop;\n`);
    const real = await run({ HOME: home, PATH: path });
    assert.equal(real.code, 0, real.out);
    const program = join(home, '.local', 'bin', 'nasc-rooms');
    const desktop = join(home, '.local', 'share', 'applications', 'nasc-rooms.desktop');
    assert.equal(readFileSync(desktop, 'utf8'), `[Desktop Entry]\nType=Application\nName=NASC Rooms\nExec="${program}" open --hidden %u\nTerminal=false\nNoDisplay=true\nMimeType=x-scheme-handler/nasc-rooms;\n`);
    assert.equal(readFileSync(join(home, 'xdg-mime.args'), 'utf8'), 'default nasc-rooms.desktop x-scheme-handler/nasc-rooms\n');
    assert.ok(real.out.includes('Registered nasc-rooms:// links for your account, so the Open NASC Rooms button on a web page opens NASC Rooms.'), real.out);
    const unlink = `  "${program}" undo --all && rm "${program}" && rm -f "${desktop}" && sed -i '/^x-scheme-handler\\/nasc-rooms=nasc-rooms\\.desktop;*$/d' "${mimeapps}"`;
    assert.ok(real.out.split('\n').includes(unlink), real.out);
    // The uninstall line, run by sh, with a program that only checks it was asked to undo every join.
    writeFileSync(program, '#!/bin/sh\n[ "$*" = "undo --all" ]\n', { mode: 0o755 });
    const removed = spawnSync('sh', ['-c', unlink], { encoding: 'utf8' });
    assert.equal(removed.status, 0, removed.stderr);
    assert.deepEqual([existsSync(program), existsSync(desktop)], [false, false]);
    assert.equal(readFileSync(mimeapps, 'utf8'), `${others}\n[Added Associations]\nx-scheme-handler/nasc-roomsx=other.desktop;\n`);
    // No xdg-mime: a path of only the tools the installer runs, and one plain line.
    const tools = temp('nasc-tools-');
    for (const tool of ['sh', 'curl', 'awk', 'sha256sum', 'mkdir', 'chmod', 'mv', 'rm', 'rmdir', 'uname', 'basename']) {
      const found = spawnSync('sh', ['-c', `command -v ${tool}`], { encoding: 'utf8' }).stdout.trim();
      if (found) symlinkSync(found, join(tools, tool));
    }
    const bare = temp('nasc-home-');
    const none = await run({ HOME: bare, PATH: tools });
    assert.equal(none.code, 0, none.out);
    assert.ok(none.out.includes('nasc-rooms:// links are not registered, since this computer has no xdg-mime,'), none.out);
    assert.equal(existsSync(join(bare, '.local', 'share', 'applications')), false);
  });
});

test('the installer, run by sh, takes plain http only from 127.0.0.1 at a port, not from another host named after it', { skip: WINDOWS }, async () => {
  await withRelease('good', async (base, dir) => {
    // curl reads 127.0.0.1:1 here as a user name and password, and the host as localhost, which serves the same release.
    const { code, out } = await install('sh', base.replace('127.0.0.1', '127.0.0.1:1@localhost'), dir);
    assert.notEqual(code, 0, out);
    assert.match(out.replace(/\s+/g, ' '), /Could not download NASC Rooms for this computer from GitHub: Protocol "http" [^.]*disabled[^.]*\. Nothing was installed\./);
    assert.deepEqual(readdirSync(dir), []);
  });
});
