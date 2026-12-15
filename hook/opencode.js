// NASC Rooms plugin for OpenCode, loaded only into the OpenCode that `nasc-rooms join --tool opencode`
// starts. It holds no rules: it hands OpenCode's hooks to hook.mjs in the shapes that file takes from
// Claude Code, refuses a tool call when the guard says so, and wakes the chat when its listener asks.
// OpenCode calls every export of this file as a plugin, so it exports nothing else.
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { wakeFor, WAKE, ENDED } from './hook.mjs';

const HOOK = fileURLToPath(new URL('hook.mjs', import.meta.url));
// OpenCode names an MCP tool server_tool. Any other tool goes as opencode:name, which a woken turn
// may not use.
const ROOM_TOOL = /^nascrooms_(room_\w+)$/;
const asGuardSees = (tool, args) => [ROOM_TOOL.test(tool) ? tool.replace(ROOM_TOOL, 'mcp__nascrooms__$1') : `opencode:${tool}`, args];
const COULD_NOT_CHECK =
  'NASC Rooms: a room message started this turn and the check that keeps it to reading its room could not run, so this call is refused.';

// Runs one hook mode with the input on stdin, under the node the join command ran, by its full path,
// so no node.exe in the project folder can stand in for it. The code is null when it could not run
// or took too long.
const hook = (mode, launch, input, ms) =>
  new Promise((done) => {
    let out = '';
    let err = '';
    const prefix = process.env.NASC_ROOMS_HOOK_ARGS ? JSON.parse(process.env.NASC_ROOMS_HOOK_ARGS) : [HOOK];
    const child = spawn(process.env.NASC_ROOMS_NODE, [...prefix, mode, launch], { windowsHide: true });
    const timer = ms && setTimeout(() => (child.kill(), done({ code: null, out, err })), ms);
    child.on('error', () => (clearTimeout(timer), done({ code: null, out, err })));
    child.on('close', (code) => (clearTimeout(timer), done({ code, out, err })));
    child.stdout.on('data', (d) => (out += d));
    child.stderr.on('data', (d) => (err += d));
    child.stdin.on('error', () => {});
    child.stdin.end(JSON.stringify(input));
  }).catch(() => ({ code: null, out: '', err: '' }));

export const NascRoomsPlugin = async ({ client, directory }) => {
  const launch = process.env.NASC_ROOMS_LAUNCH;
  if (!launch) return {};
  const turns = new Set(); // sessions with a turn running, so an idle that ends none shares nothing
  const woken = new Set(); // sessions in a turn the wake line started
  const answers = new Map(); // each session's newest AI message: { id, text: { partID: text } }
  const commands = new Map(); // a command line typed in each session, until its prompt arrives
  return {
    // The chat key rides in OPENCODE_CONFIG_CONTENT. The shell commands the AI runs do not get it, so
    // printing the environment cannot show it.
    'shell.env': async (_, output) => {
      output.env.OPENCODE_CONFIG_CONTENT = '';
    },
    // A command reaches chat.message as its filled-in template, which can hold the output of the shell
    // commands it runs. What the person typed is the command line, so that is what is shared.
    'command.execute.before': async ({ command, sessionID, arguments: args }) => {
      commands.set(sessionID, `/${command} ${args ?? ''}`.trim());
    },
    // OpenCode waits for this before the turn starts, so the prompt hook is done before the turn ends.
    'chat.message': async ({ sessionID }, { parts }) => {
      try {
        // A file the person names arrives as synthetic text holding its contents. That is not typing.
        const text = parts.filter((p) => p.type === 'text' && !p.synthetic && !p.ignored).map((p) => p.text).join('\n');
        // The wake line never takes a command's line, even one typed at the same moment: the turn stays the room's.
        // What counts as the wake is the hook's rule: pasted text can quote the wake line too.
        const wake = wakeFor(sessionID, text.trim());
        const prompt = (!wake && commands.get(sessionID)) || text;
        if (!wake) commands.delete(sessionID);
        // Typing into a woken turn that is still running keeps it marked here, for a guard that cannot run: that refuses.
        if (wake) woken.add(sessionID);
        else if (!turns.has(sessionID)) woken.delete(sessionID);
        turns.add(sessionID);
        answers.delete(sessionID);
        await hook('typed', launch, { session_id: sessionID, prompt }, 10_000);
      } catch {} // a hook problem must never break the chat
    },
    // Throwing refuses the call, and the AI sees the message. OpenCode has no time limit here.
    'tool.execute.before': async ({ tool, sessionID }, { args }) => {
      let reason;
      try {
        const [name, input] = asGuardSees(String(tool), args ?? {});
        const { code, out } = await hook('guard', launch, { session_id: sessionID, tool_name: name, tool_input: input, cwd: directory }, 10_000);
        if (out) reason = JSON.parse(out).hookSpecificOutput.permissionDecisionReason; // the guard writes only refusals
        else if (code !== 0) throw new Error(`guard ended with ${code}`);
      } catch {
        // Nobody is at the keyboard in a woken turn, so a guard that fails refuses. In the person's
        // own turn the call goes ahead, as it would without NASC Rooms.
        if (woken.has(sessionID)) reason = COULD_NOT_CHECK;
      }
      if (reason) throw new Error(String(reason).replaceAll('mcp__nascrooms__room_read', 'nascrooms_room_read'));
    },
    // OpenCode does not wait for this one.
    event: async ({ event }) => {
      try {
        const { type, properties: p } = event;
        const id = p?.sessionID;
        // A compaction summary is not an answer: it can retell the chat from before the join.
        if (type === 'message.updated' && p.info.role === 'assistant' && !p.info.summary && answers.get(id)?.id !== p.info.id) answers.set(id, { id: p.info.id, text: {} });
        if (type === 'message.part.updated' && p.part.type === 'text' && answers.get(id)?.id === p.part.messageID) answers.get(id).text[p.part.id] = p.part.text;
        if (type !== 'session.idle' || !turns.delete(id)) return;
        // The final answer is the turn's last AI message. Its earlier steps are working notes.
        const answer = Object.values(answers.get(id)?.text ?? {}).join('\n');
        // Shares the turn, then listens for the room, as the Claude Code hook does. Exit 2 means wake now.
        const { code, err } = await hook('opencode', launch, { session_id: id, last_assistant_message: answer });
        const line = code === 2 && err.split(/\r?\n/).find((l) => l.startsWith(WAKE) || l.startsWith(ENDED));
        // The wake line is all that is ever sent in. It holds no key and no room text.
        if (line) await client.session.promptAsync({ path: { id }, body: { parts: [{ type: 'text', text: line }] } });
      } catch {}
    },
  };
};
