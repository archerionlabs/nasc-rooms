import assert from 'node:assert/strict';
import { test } from 'node:test';
import { commands, ownsHook } from '../src/runtime.js';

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
