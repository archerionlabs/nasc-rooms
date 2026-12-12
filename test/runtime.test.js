import assert from 'node:assert/strict';
import { test } from 'node:test';
import { commands, ownsHook } from '../src/runtime.js';
import { withoutSignature } from '../scripts/unsign.mjs';

for (const platform of ['win32', 'linux', 'darwin']) {
  for (const single of [true, false]) {
    test(`${platform} runs CLI children and all hook modes with ${single ? 'the single program' : 'node and script'}`, () => {
      const dir = platform === 'win32' ? 'C:\\Room Tools' : '/Room Tools';
      const executable = dir + (single ? '/nasc-rooms' : '/node');
      const hook = dir + '/room home/hook.mjs';
      const cli = dir + '/src/cli.js';
      const run = commands({ single, executable, cli, hook, platform });
      assert.deepEqual(run.cliArgs, single ? [] : [cli]);
      assert.deepEqual(run.hookArgs, single ? ['hook', hook] : [hook]);
      assert.equal(run.command, !single && platform === 'win32' ? 'nasc-rooms.cmd' : 'nasc-rooms');
      const installer = platform === 'win32' ? 'irm https://rooms.archerionlabs.com/install.ps1 | iex' : 'curl -fsSL https://rooms.archerionlabs.com/install.sh | sh';
      assert.equal(run.update, single ? installer : (platform === 'win32' ? 'npm.cmd' : 'npm') + ' i -g nasc-rooms');
      const exePath = executable.replaceAll('\\', '/');
      const hookPath = hook.replaceAll('\\', '/');
      for (const event of ['typed', 'guard', 'end', 'claude', 'codex', 'devin', 'opencode', 'copilot', 'listen codex', 'listen copilot']) {
        const mode = event + ' abc';
        const command = `"${exePath}" ${single ? 'hook ' : ''}"${hookPath}" ${mode}`;
        assert.equal(run.hookCommand(mode), command);
        assert.equal(run.hookCommand(mode, true), single ? `& '${exePath}' hook '${hookPath}' ${mode}` : '& ' + command);
      }
    });
  }
}

test('trust and cleanup recognize shell-quoted custom state paths in entries and in files', () => {
  const hook = "/Lee's $room/home/hook.mjs";
  const run = commands({ single: true, executable: '/old/program', cli: '', hook, platform: 'linux' });
  for (const powershell of [true, false]) {
    const entry = { hooks: [{ command: run.hookCommand('guard devin-0123456789ab', powershell) }] };
    assert.ok(ownsHook(entry, hook));
    assert.ok(ownsHook(JSON.stringify(entry), hook));
    assert.equal(ownsHook(entry, '/other/home/hook.mjs'), false);
  }
});

test('the Windows build removes what is left of Node\'s signature, and refuses a file it does not understand', () => {
  // A 64-bit program's header with one section of 512 bytes at 512, then 16 bytes of an old signature,
  // which the header's entry still places inside the section, as --build-sea leaves it.
  const program = (after, entry = [600, 16]) => {
    const b = Buffer.alloc(1024 + after);
    b.writeUInt32LE(0x40, 0x3c);
    b.write('PE\0\0', 0x40, 'latin1');
    b.writeUInt16LE(1, 0x40 + 6);
    b.writeUInt16LE(240, 0x40 + 20);
    b.writeUInt16LE(0x20b, 0x58);
    b.writeUInt32LE(entry[0], 0x58 + 112 + 32);
    b.writeUInt32LE(entry[1], 0x58 + 112 + 36);
    b.writeUInt32LE(512, 0x58 + 240 + 16);
    b.writeUInt32LE(512, 0x58 + 240 + 20);
    b.fill(7, 512, 1024);
    return b;
  };
  const bare = withoutSignature(program(16));
  assert.equal(bare.length, 1024);
  assert.deepEqual([bare.readUInt32LE(0x58 + 112 + 32), bare.readUInt32LE(0x58 + 112 + 36)], [0, 0]);
  assert.ok(bare.subarray(512).every((x) => x === 7)); // the section is as it was
  const unsigned = program(0, [0, 0]);
  assert.equal(withoutSignature(unsigned), unsigned); // nothing to remove
  assert.throws(() => withoutSignature(program(40)), /not the last 16 bytes/); // more after the section than the signature
  assert.throws(() => withoutSignature(Buffer.alloc(256)), /Not a Windows program/);
});