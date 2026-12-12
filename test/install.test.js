// The one-line installers in public/, run for real the way people run them (irm | iex on Windows, in Windows
// PowerShell and in PowerShell 7 where it is installed, and curl | sh elsewhere) against a stand-in release on
// 127.0.0.1. The test-only variables point each one at that release and a temp folder, so no test reaches
// GitHub, installs for real or changes the PATH.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { execFile, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const WINDOWS = process.platform === 'win32';
const SHELLS = WINDOWS ? ['powershell.exe', ...(spawnSync('pwsh.exe', ['-NoProfile', '-Command', 'exit']).status === 0 ? ['pwsh.exe'] : [])] : ['sh'];
const PROGRAM = Buffer.from('a stand-in for the program\n');
const NAMES = ['windows-x64.exe', 'macos-arm64', 'macos-x64', 'linux-x64', 'linux-arm64'].map((n) => `nasc-rooms-${n}`);

// A release whose SHA256SUMS.txt matches its programs ('good'), does not ('changed'), or that has no programs
// ('missing'). It serves the installers too, from public/.
async function withRelease(release, run) {
  const hash = createHash('sha256').update(release === 'changed' ? 'another program' : PROGRAM).digest('hex');
  const files = { 'SHA256SUMS.txt': NAMES.map((n) => `${hash}  ${n}\n`).join('') };
  if (release !== 'missing') for (const n of NAMES) files[n] = PROGRAM;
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
const install = (shell, base, dir) =>
  new Promise((resolve) => {
    const env = { ...process.env, PSModulePath: undefined, NASC_ROOMS_TEST_BASE: base, NASC_ROOMS_TEST_DIR: dir };
    const args = WINDOWS ? ['-NoProfile', '-NonInteractive', '-Command', `irm ${base}/install.ps1 | iex`] : ['-c', `curl -fsSL ${base}/install.sh | sh`];
    execFile(shell, args, { env }, (error, stdout, stderr) => resolve({ code: error ? error.code : 0, out: stdout + stderr }));
  });

for (const shell of SHELLS) {
  test(`the installer, run by ${shell}, installs the release program it checked, says so, and updates it in place`, async () => {
    await withRelease('good', async (base, dir) => {
      const first = await install(shell, base, dir);
      assert.equal(first.code, 0, first.out);
      const program = join(dir, WINDOWS ? 'nasc-rooms.exe' : 'nasc-rooms');
      assert.deepEqual(readFileSync(program), PROGRAM);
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

  test(`the installer, run by ${shell}, stops and installs nothing when the download does not match SHA256SUMS.txt`, async () => {
    await withRelease('changed', async (base, dir) => {
      const { code, out } = await install(shell, base, dir);
      assert.notEqual(code, 0, out);
      assert.match(out.replace(/\s+/g, ' '), /The download does not match the release's SHA256SUMS\.txt, so nothing was installed\./);
      assert.deepEqual(readdirSync(dir), []);
    });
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

test('the installer, run by sh, takes plain http only from 127.0.0.1 at a port, not from another host named after it', { skip: WINDOWS }, async () => {
  await withRelease('good', async (base, dir) => {
    // curl reads 127.0.0.1:1 here as a user name and password, and the host as localhost, which serves the same release.
    const { code, out } = await install('sh', base.replace('127.0.0.1', '127.0.0.1:1@localhost'), dir);
    assert.notEqual(code, 0, out);
    assert.match(out.replace(/\s+/g, ' '), /Could not download NASC Rooms for this computer from GitHub: Protocol "http" [^.]*disabled[^.]*\. Nothing was installed\./);
    assert.deepEqual(readdirSync(dir), []);
  });
});
