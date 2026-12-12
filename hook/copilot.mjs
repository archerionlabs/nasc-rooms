// NASC Rooms extension for Copilot CLI. `nasc-rooms join --tool copilot` copies this file, with a
// join.json beside it, into the plugin folder it passes to the one Copilot it starts, and removes both
// when the chat closes. It holds no rules: that plugin's hooks share the chat and guard it through
// hook.mjs, and this only wakes it. Copilot's turn-end hook cannot wait for the room, since the chat
// would show as busy, so each time the chat goes idle this runs hook.mjs's listener and sends in the
// wake line it prints, as the OpenCode plugin does. It imports nothing but Node's own modules and,
// when Copilot runs it, the SDK Copilot provides.
import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';

// Windows looks for a program in the current folder before PATH. Everything this starts inherits this.
if (process.platform === 'win32') process.env.NoDefaultCurrentDirectoryInExePath = '1';

// `node` is the full path of Node or the installed program. `hook` holds the script path for Node
// or the program's hook arguments. `launch` ties the chat to its join. The listener exits with 2 and
// prints the wake line once it has marked the turn as woken for the guard, and that line, which holds
// no key and no room text, is all this ever sends. The promise is for a test: Copilot does not wait.
export function wakeOnRoom(session, { node, hook, launch }) {
  const prefix = Array.isArray(hook) ? hook : [hook];
  session.on('session.idle', async (event) => {
    try {
      // In autopilot mode the chat goes idle between steps and keeps working, and an idle carries the
      // mode the agent was in, so no idle in that mode is taken for a turn end: a wake would hold that work.
      if (event?.data?.mode === 'autopilot') return;
      const { code, out } = await new Promise((done) => {
        let out = '';
        const child = spawn(node, [...prefix, 'listen', 'copilot', session.sessionId, launch], { stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true });
        child.stdout.on('data', (d) => (out += d));
        child.on('error', () => done({ code: null, out }));
        child.on('close', (code) => done({ code, out }));
      });
      if (code === 2 && out.trim()) await session.send({ prompt: out.trim() });
    } catch {} // a hook problem must never break the chat
  });
}

// Copilot names the file it runs in EXTENSION_PATH. A test loads this file without the SDK, which
// Copilot provides, and hands wakeOnRoom a session of its own.
if (process.env.EXTENSION_PATH) {
  const { joinSession } = await import('@microsoft/copilot-sdk/extension');
  wakeOnRoom(await joinSession(), JSON.parse(readFileSync(new URL('join.json', import.meta.url), 'utf8')));
}
