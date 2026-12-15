import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  chmodSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync, rmSync,
  rmdirSync, statSync,
} from 'node:fs';
import { homedir } from 'node:os';
import { basename, isAbsolute, join, resolve } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { BEAT_STALE_MS, move, real } from '../hook/hook.mjs';
import { ownsHook } from './runtime.js';
import { fail, pathDirs, slash, HOOK, COMMAND } from './cli-env.js';

const TOML_NOTE = '# nasc-rooms (added by nasc-rooms join)';
const OUR_NOTE = /# nasc-rooms \(added by nasc-rooms join\)/;
// Our block in .codex/config.toml, as codexToml writes it, with its server address, room and key. Line ends may have
// been changed by an editor since it was written, and a header line edited since counts as ours with no room or key.
const TOML_BLOCK = new RegExp(
  `${OUR_NOTE.source}\\r?\\n\\[mcp_servers\\.nascrooms\\]\\r?\\n` +
    `url = "([^"\\r\\n]*)"\\r?\\n` +
    `(?:http_headers = \\{(?: "X-Nasc-Rooms-Chat" = "(\\w+)\\.(\\w+)" \\}|[^\\r\\n]*\\})\\r?\\n)?` +
    `(?:enabled_tools = \\[[^\\r\\n]*\\]\\r?\\n)?` +
    `(?:default_tools_approval_mode = "approve"\\r?\\n)?`,
);
// The room's tools, by name: each tool lets these run without asking, and no other tool a room server offers.
export const ROOM_TOOLS = ['room_read', 'room_say', 'room_pause', 'room_leave', 'room_voice'];

const parse = (text) => JSON.parse(text.replace(/^\uFEFF/, ''));
export const readJson = (file) => {
  if (!existsSync(file)) return {};
  try {
    return parse(readFileSync(file, 'utf8'));
  } catch {
    // A settings file with comments or a slip in it is the person's to fix. Rewriting it could lose their work.
    fail(`${slash(file)} is not plain JSON, so NASC Rooms left it alone and stopped.`);
  }
};
// What to put back when this command ends, however it ends.
export const cleanups = [];
export const putAllBack = () => {
  for (const putRight of cleanups.splice(0)) {
    try {
      putRight();
    } catch {}
  }
};

// On macOS and Linux a file that holds a chat key is its owner's alone, since the key acts as that chat: one that was
// there already is made so before the key goes in. Returns the mode it had, which goes back with it (modeBack).
const writeKeyed = (file, text) => {
  let mode;
  if (process.platform !== 'win32' && existsSync(file)) {
    mode = statSync(file).mode & 0o777;
    chmodSync(file, 0o600);
  }
  writeFileSync(file, text, { mode: 0o600 });
  return mode;
};
const modeBack = (file, mode) => process.platform !== 'win32' && Number.isInteger(mode) && existsSync(file) && chmodSync(file, mode);

// `keyed` for a file that holds a chat key.
export const writeJson = (file, data, keyed = false) => {
  mkdirSync(resolve(file, '..'), { recursive: true });
  (keyed ? writeKeyed : writeFileSync)(file, JSON.stringify(data, null, 2) + '\n');
};
// A file a join writes in the project folder, or its folder there, that is a link would carry the write to whatever it
// points to, such as Codex's or Claude Code's own settings. The link, if one is: such a file is never written or put back.
export const linkIn = (dir, file) =>
  [file, resolve(file, '..')].find((p) => {
    try {
      return p !== dir && lstatSync(p).isSymbolicLink(); // a Windows junction counts too
    } catch {
      return false; // not there
    }
  });
const leftLink = (file) => `left ${slash(file)} as it is, since it or its folder is a link and writing it would change what the link points to. Replace the link, then run ${COMMAND} undo in this folder`;
// Writes a file back after our part was taken out. A file left with nothing in it is deleted, and
// so is a .codex, .claude or .devin folder left empty, so removal leaves the folder as it was found.
const putBack = (file, text) => {
  if (text) return writeFileSync(file, text);
  rmSync(file, { force: true });
  const folder = resolve(file, '..');
  try {
    if (['.codex', '.claude', '.devin'].includes(basename(folder))) rmdirSync(folder);
  } catch {}
};
const putBackJson = (file, data) => putBack(file, Object.keys(data).length ? JSON.stringify(data, null, 2) + '\n' : '');
const isOurs = (entry) => ownsHook(entry, HOOK);

// Puts our hook entries, keyed by event, into settings or hooks data. Re-running replaces ours
// and leaves everyone else's alone. With no entries, ours are removed.
const withHooks = (data, entries = {}) => {
  data.hooks ??= {};
  for (const event of new Set([...Object.keys(data.hooks), ...Object.keys(entries)])) {
    const kept = (data.hooks[event] ?? []).filter((e) => !isOurs(e)).concat(entries[event] ?? []);
    if (kept.length) data.hooks[event] = kept;
    else delete data.hooks[event];
  }
  if (Object.keys(data.hooks).length === 0) delete data.hooks;
  return data;
};
function setHooks(file, entries) {
  const data = withHooks(readJson(file), entries);
  mkdirSync(resolve(file, '..'), { recursive: true });
  putBackJson(file, data);
}

export function hookBuilders(hookCommand) {
  // node by its full path, so no node in the project folder can stand in for it.
  const hookEntry = (mode, more, tool) => {
    const entry = { type: 'command', command: hookCommand(mode), ...more };
    if (tool === 'codex') entry.commandWindows = hookCommand(mode, true);
    if (tool === 'devin' && process.platform === 'win32') Object.assign(entry, { shell: 'powershell', command: hookCommand(mode, true) });
    return [{ hooks: [entry] }];
  };
  // Stop shares the turn and waits for the room. PreToolUse and UserPromptSubmit keep a turn the room
  // woke away from everything but reading its room. SessionEnd leaves the room when the
  // chat closes. Claude Code keeps its Stop hook running to be woken; Codex gets a short one.
  // The launch name ties a chat to the join record its command left, which the first prompt takes.
  const hooksFor = (tool, launch, stop, guard) => ({
    Stop: hookEntry(`${tool} ${launch}`, stop, tool),
    PreToolUse: hookEntry(`guard ${launch}`, guard, tool),
    UserPromptSubmit: hookEntry(`typed ${launch}`, {}, tool),
    SessionEnd: hookEntry(`end ${launch}`, {}, tool),
  });
  // In Claude Code a guard that cannot run blocks the call instead of letting it through.
  const claudeHooks = (launch) => hooksFor('claude', launch, { asyncRewake: true, timeout: 28800 }, { onFailure: 'block' });
  // On Windows Codex runs hooks through PowerShell, which reads a line that starts with a quoted path
  // as text, so there they go through its call operator.
  const codexHooks = (launch) => hooksFor('codex', launch, { timeout: 60 }, {});
  // Copilot takes its hooks from a plugin folder. Its turn-end hook only shares the turn: one that
  // waited for the room would keep the chat busy. A guard that runs past its time limit lets the
  // call through, so the limit is far above the guard's run time. On Windows Copilot runs the
  // powershell form, which needs the call operator as Codex's does.
  const copilotHook = (mode) => [{ type: 'command', bash: hookCommand(mode), powershell: hookCommand(mode, true), timeoutSec: 30 }];
  const copilotHooks = (launch) => ({
    version: 1,
    hooks: {
      userPromptSubmitted: copilotHook(`typed ${launch}`),
      preToolUse: copilotHook(`guard ${launch}`),
      agentStop: copilotHook(`copilot ${launch}`),
      sessionEnd: copilotHook(`end ${launch}`),
    },
  });
  // Devin CLI reads hooks in Claude Code's shapes from its own project file. Its turn-end hook waits for the room, as
  // Claude Code's does, and gives way the moment its person types (hook.mjs `listenDevin`). The listener gives up after
  // 8 hours, and a room that closes or reaches its time limit ends it within a second, so the limit is those 8 hours
  // and 5 minutes for its last poll. A guard that cannot run blocks the call (fail_closed). On Windows they run in
  // PowerShell, which needs the call operator, as Codex's do.
  const devinHooks = (launch) => hooksFor('devin', launch, { timeout: 8 * 3600 + 300 }, { timeout: 30, fail_closed: true });
  return { claudeHooks, codexHooks, copilotHooks, devinHooks };
}

// The chat's room connection names its chat in a header, so the server knows which chat calls and
// the model never sees a key.
export const chatHeader = (room, key) => ({ 'X-Nasc-Rooms-Chat': `${room}.${key}` });
export const claudeMcp = (server, room, key) => ({ nascrooms: { type: 'http', url: `${server}/mcp`, headers: chatHeader(room, key) } });
// A person who ran join asked for the room, so its tools run without a prompt each time. Codex sees only the
// room's own tools: a server that offers more cannot have them run unasked.
const codexToml = (server, room, key) => [
  TOML_NOTE,
  '[mcp_servers.nascrooms]',
  `url = "${server}/mcp"`,
  `http_headers = { "X-Nasc-Rooms-Chat" = "${room}.${key}" }`,
  `enabled_tools = ${JSON.stringify(ROOM_TOOLS)}`,
  'default_tools_approval_mode = "approve"',
  '',
].join('\n');

// Written only when it changed, and then whole, under another name first: a hook starting while its
// file is rewritten must never load half of it, which would end with no answer and let its call through.
export const replace = (file, text) => {
  try {
    if (readFileSync(file, 'utf8') === text) return;
  } catch {}
  const draft = `${file}.${process.pid}.tmp`;
  writeFileSync(draft, text);
  try {
    move(draft, file); // tries again while Windows holds the file for a moment
  } finally {
    rmSync(draft, { force: true }); // gone already unless the move gave up
  }
};
// The folder holds live chat keys, so only its owner may read it. The hook's copy is marked as the
// copy, so it keeps its files beside itself, whatever environment a tool runs it in.
export function installHook(home, hook) {
  mkdirSync(home, { recursive: true, mode: 0o700 });
  chmodSync(home, 0o700);
  replace(hook, readFileSync(new URL('../hook/hook.mjs', import.meta.url), 'utf8').replace('const COPY = false;', 'const COPY = true;'));
}

// Takes our block out again, and nothing around it, so the lines before and after stay as they were.
export const stripToml = (text) => {
  const out = text.replace(TOML_BLOCK, '');
  return out && !out.endsWith('\n') ? out + '\n' : out;
};
// A nascrooms entry counts as ours only in the exact shape we write. Any other is the person's own
// and is left alone: writing a second one beside it would break the file. TOML can spell one in
// many ways and across lines, so any mention of nascrooms outside our block counts as theirs. As a whole word only: the name can also turn up inside a longer word.
export const theirToml = (text) => /\bnascrooms\b/i.test(stripToml(text));

// Codex reads its room connection and its hooks from files in the folder. Returns the mode config.toml had, if any.
export function addCodex(dir, server, room, key, hooks) {
  const toml = join(dir, '.codex', 'config.toml');
  const text = existsSync(toml) ? readFileSync(toml, 'utf8') : '';
  mkdirSync(join(dir, '.codex'), { recursive: true });
  const mode = writeKeyed(toml, stripToml(text) + codexToml(server, room, key));
  setHooks(join(dir, '.codex', 'hooks.json'), hooks);
  return mode;
}

// `mode`, from addCodex, goes back on config.toml with its text.
// shortcut: after a killed join, undo or the next join has no mode to put back, so config.toml stays its owner's alone; keep
// the mode in NASC_ROOMS_HOME, as the Claude app join's copy does, if anyone minds.
export function removeCodex(dir, mode) {
  const did = [];
  const hooks = join(dir, '.codex', 'hooks.json');
  if (existsSync(hooks) && isOurs(readFileSync(hooks, 'utf8'))) {
    if (linkIn(dir, hooks)) did.push(leftLink(hooks));
    else {
      setHooks(hooks);
      did.push(`removed the hooks from ${slash(hooks)}`);
    }
  }
  const toml = join(dir, '.codex', 'config.toml');
  if (existsSync(toml) && OUR_NOTE.test(readFileSync(toml, 'utf8'))) {
    if (linkIn(dir, toml)) did.push(leftLink(toml));
    else {
      putBack(toml, stripToml(readFileSync(toml, 'utf8')));
      modeBack(toml, mode);
      did.push(`removed the nascrooms server from ${slash(toml)}`);
    }
  }
  return did;
}

// The launch name of a join that writes into its folder, Codex's, the Claude app's or Devin's, the same for the same
// folder, whatever link, drive letter or short name leads there. Folder names ignore case on Windows and macOS,
// so there the same folder gets the same name.
export const folderLaunch = (tool, dir) => `${tool}-${createHash('sha1').update(/^(win32|darwin)$/.test(process.platform) ? real(dir).toLowerCase() : real(dir)).digest('hex').slice(0, 12)}`;

// The Claude Code desktop app's Code tab reads a project's hooks from .claude/settings.local.json and its MCP
// servers from .mcp.json, as Claude Code does, so a join for it adds to those two files while it runs. Devin
// CLI reads the same shapes from two local files of its own, so a Devin join does the same there.
export const folderJoinFiles = (dir, tool = 'claude') =>
  tool === 'devin'
    ? { settings: join(dir, '.devin', 'config.local.json'), mcp: join(dir, '.devin', 'mcp_config.local.json') }
    : { settings: join(dir, '.claude', 'settings.local.json'), mcp: join(dir, '.mcp.json') };
// The rules that let the room tools run without a prompt each time, one per tool by name, as Claude Code and Devin
// CLI spell them.
export const ALLOW = ROOM_TOOLS.map((t) => `mcp__nascrooms__${t}`);
export const ourServer = (data) => Boolean(data?.mcpServers?.nascrooms?.headers?.['X-Nasc-Rooms-Chat']);
// Takes `items` out of the list at the end of `path`, and each table on the way that this leaves empty.
const unlist = (data, [head, ...rest], items) => {
  if (!data || typeof data !== 'object' || !(head in data)) return;
  if (rest.length) unlist(data[head], rest, items);
  else if (Array.isArray(data[head])) data[head] = data[head].filter((x) => !items.includes(x));
  if (data[head] && typeof data[head] === 'object' && Object.keys(data[head]).length === 0) delete data[head];
};
// NASC Rooms' part of each file taken out: the hooks, the room tools' allow rules and the server's approval;
// the server.
const withoutJoin = {
  settings: (data, tool) => {
    withHooks(data);
    unlist(data, ['permissions', 'allow'], ALLOW);
    if (tool === 'claude') unlist(data, ['enabledMcpjsonServers'], ['nascrooms']);
    return data;
  },
  mcp: (data) => (ourServer(data) && delete data.mcpServers.nascrooms, unlist(data, ['mcpServers']), data),
};
const table = (x) => Boolean(x) && typeof x === 'object' && !Array.isArray(x);
const listOrNone = (x) => x === undefined || Array.isArray(x);
// The shapes the join adds to. Anything else is the person's to fix: changing it could lose their work.
export const folderJoinShaped = (s, m) =>
  table(s) &&
  (s.hooks === undefined || (table(s.hooks) && Object.values(s.hooks).every(Array.isArray))) &&
  (s.permissions === undefined || (table(s.permissions) && listOrNone(s.permissions.allow))) &&
  listOrNone(s.enabledMcpjsonServers) &&
  table(m) &&
  (m.mcpServers === undefined || table(m.mcpServers));

export function addFolderJoin(dir, server, room, key, tool, hooks) {
  const { settings, mcp } = folderJoinFiles(dir, tool);
  const s = withHooks(readJson(settings), hooks);
  // The room tools run without a prompt each time, and the room server in .mcp.json without the question about it.
  s.permissions = { ...s.permissions, allow: [...(s.permissions?.allow ?? []).filter((x) => !ALLOW.includes(x)), ...ALLOW] };
  if (tool === 'claude') s.enabledMcpjsonServers = [...(s.enabledMcpjsonServers ?? []).filter((x) => x !== 'nascrooms'), 'nascrooms'];
  writeJson(settings, s);
  const m = readJson(mcp);
  m.mcpServers = { ...m.mcpServers, nascrooms: tool === 'devin' ? { url: `${server}/mcp`, transport: 'http', headers: chatHeader(room, key) } : claudeMcp(server, room, key).nascrooms };
  writeJson(mcp, m, true);
}

// The two files as they were before the join, and their modes (`modes`), kept in NASC_ROOMS_HOME until it ends, so they go
// back byte for byte.
export const folderJoinCopy = (home, dir, tool = 'claude') => join(home, 'launch', `${folderLaunch(tool, dir)}.before.json`);
// Puts back a Claude app or Devin join's two files: as they were, from that copy, when nothing else in them changed
// meanwhile; else with only NASC Rooms' part taken out, so a permission Claude Code saved meanwhile stays. Either way
// with the mode each had. A file with nothing of ours in it, or that is no longer plain JSON, is left as it is.
export function removeFolderJoin(home, dir, tool = 'claude') {
  let before = {};
  try {
    before = JSON.parse(readFileSync(folderJoinCopy(home, dir, tool), 'utf8'));
  } catch {}
  const did = [];
  let stuck = false; // the copy stays for a later undo
  for (const [name, file] of Object.entries(folderJoinFiles(dir, tool))) {
    let text, now;
    try {
      text = readFileSync(file, 'utf8');
    } catch {
      continue; // not there
    }
    if (!(name === 'mcp' ? text.includes('X-Nasc-Rooms-Chat') : isOurs(text))) continue;
    if (linkIn(dir, file)) {
      stuck = true;
      did.push(leftLink(file));
      continue;
    }
    try {
      now = parse(text);
    } catch {}
    if (!table(now)) {
      stuck = true;
      did.push(`left ${slash(file)} as it is, with NASC Rooms' part still in it, since it is not plain JSON. Fix it, then run ${COMMAND} undo in this folder`);
      continue;
    }
    if (name === 'mcp' && !ourServer(now)) continue;
    try {
      const left = withoutJoin[name](now, tool);
      if (typeof before[name] === 'string' && isDeepStrictEqual(left, withoutJoin[name](parse(before[name]), tool))) writeFileSync(file, before[name]);
      else putBackJson(file, left);
      modeBack(file, before.modes?.[name]); // once the key is out
      did.push(`removed NASC Rooms' part from ${slash(file)}`);
    } catch (e) {
      stuck = true;
      did.push(`left ${slash(file)} as it is, with NASC Rooms' part still in it, since it could not be put back (${e.message}). Run ${COMMAND} undo in this folder again`);
    }
  }
  if (!stuck) rmSync(folderJoinCopy(home, dir, tool), { force: true });
  return did;
}
// The room connection a join for the Claude app, or a Devin join, left in a folder, if any. One read through a link is
// another file's, maybe a running join's elsewhere, so it is none here.
export const folderJoinSeat = (dir, tool = 'claude') => {
  const { mcp } = folderJoinFiles(dir, tool);
  if (linkIn(dir, mcp)) return;
  try {
    const { url, headers } = parse(readFileSync(mcp, 'utf8')).mcpServers.nascrooms;
    const [, room, key] = /^(\w+)\.(\w+)$/.exec(headers['X-Nasc-Rooms-Chat']);
    return { server: new URL(url).origin, room, key };
  } catch {} // none here
};

// git by its full path from PATH, never a git in the project folder; undefined when there is none.
const gitBin = () => pathDirs().map((d) => join(d, process.platform === 'win32' ? 'git.exe' : 'git')).find((f) => existsSync(f));
// Whether git tracks, or has staged, this file of the folder. core.fsmonitor is the setting that makes this git command run a program.
export const gitTracks = (dir, file) => {
  const git = gitBin();
  return Boolean(git) && spawnSync(git, ['-c', 'core.fsmonitor=false', 'ls-files', '--error-unmatch', '--', file], { cwd: dir, stdio: 'ignore', windowsHide: true, timeout: 15_000 }).status === 0;
};


// After a crash, removes what a join could not put back: its Codex, Claude app or Devin files in a folder, and
// with --all NASC Rooms' own files. Each chat key it removes leaves its room first: deleting the file
// alone would leave the key good for as long as the room lasts.
export async function undo(home, folder, all, readRecent, leave) {
  // With --all, also the folders earlier joins noted: hooks a killed join left in one must not outlive the hook
  // file they run, which --all deletes. In a Claude app or Devin folder a guard that cannot run blocks every tool call.
  const dirs = [...new Set([resolve(folder ?? '.'), ...(all ? readRecent().filter(isAbsolute) : [])])];
  const seats = [];
  for (const dir of dirs) {
    const toml = join(dir, '.codex', 'config.toml');
    const [, url, room, key] = (existsSync(toml) && !linkIn(dir, toml) && TOML_BLOCK.exec(readFileSync(toml, 'utf8'))) || [];
    if (key && url.endsWith('/mcp')) seats.push({ server: url.slice(0, -'/mcp'.length), room, key });
    for (const tool of ['claude', 'devin']) {
      const app = folderJoinSeat(dir, tool);
      if (app) seats.push(app);
    }
  }
  for (const sub of all ? ['chats', 'launch'] : [])
    for (const f of existsSync(join(home, sub)) ? readdirSync(join(home, sub)) : []) {
      try {
        const { server, room, key } = JSON.parse(readFileSync(join(home, sub, f), 'utf8')); // chat states and join records
        if (server && room && key) seats.push({ server, room, key });
      } catch {}
    }
  // Left, or not in that room any more (404): either way the key no longer works there. No answer, or any other, such as
  // 429, does not say so.
  let left = 0;
  const unsure = new Set();
  for (const { server, room, key } of seats) {
    const res = await leave({ server, room, key });
    if (res?.ok || res?.status === 404) left++;
    else unsure.add(`${room} at ${server}`);
  }
  const did = dirs.flatMap((dir) => [...removeCodex(dir), ...removeFolderJoin(home, dir), ...removeFolderJoin(home, dir, 'devin')]);
  if (left) did.push(`took ${left} chat key${left > 1 ? 's' : ''} out of ${left > 1 ? 'their rooms' : 'its room'}`);
  if (unsure.size) {
    const count = seats.length - left;
    did.push(`could not take ${count} chat key${count > 1 ? 's' : ''} out of room ${[...unsure].join(', room ')}: ` +
      'the server did not confirm it, so such a key may keep working there until the room ends');
  }
  // The copies of the Claude app's or Devin's files that removeFolderJoin kept, because a file could not be put back yet.
  // Its hooks may still be in that file, so the hook file stays too: a guard that cannot run blocks every tool call there.
  const kept = new Set(dirs.flatMap((dir) => [folderJoinCopy(home, dir), folderJoinCopy(home, dir, 'devin')]).filter((f) => existsSync(f)));
  if (all && existsSync(home)) {
    // Only what NASC Rooms put there, and not what is still needed. The folder itself goes only if that leaves it empty.
    for (const name of ['hook.mjs', 'nasc-rooms-opencode.mjs', 'hook.log', 'last.json', 'recent.json', 'rooms.json', 'chats', 'launch', 'trusted']) {
      if (kept.size && name === 'hook.mjs') continue;
      if (name !== 'launch' || !kept.size) rmSync(join(home, name), { recursive: true, force: true });
      else for (const f of readdirSync(join(home, name))) if (!kept.has(join(home, name, f))) rmSync(join(home, name, f), { recursive: true, force: true });
    }
    try {
      rmdirSync(home);
    } catch {}
    did.push(`deleted NASC Rooms' files in ${slash(home)}${kept.size ? ', except the hook file and the copy in launch kept for a later nasc-rooms undo' : ''}`);
  }
  console.log(did.length ? ['NASC Rooms undo, changes made:', ...did.map((d) => `  - ${d}`)].join('\n') : 'Nothing of NASC Rooms was found in this folder.');
  if (!all) console.log(`The hook file stays in ${slash(home)} for other folders. Remove it too with: ${COMMAND} undo --all`);
  // A file left with NASC Rooms' part in it still runs its hooks, so the installers' uninstall line, which runs undo
  // first, must not remove the program they name.
  if (did.some((d) => d.startsWith('left '))) process.exitCode = 1;
}

// In the home folder, .codex is Codex's own settings folder, read by every Codex chat on this computer.
export const codexHome = () => real(join(process.cwd(), '.codex')) === real(process.env.CODEX_HOME || join(homedir(), '.codex'));
// Whether Codex trusts this folder's four NASC Rooms hooks, from its own settings file, which this only reads.
// Codex keeps a table there for each hook once it is trusted, named by the hooks file, the event and the hook's
// place in that event's list, and one for each folder it trusts, as Codex 0.173 writes them:
//   [hooks.state.'C:\Users\NAME\dev\.codex\hooks.json:user_prompt_submit:0:0']
//   trusted_hash = "sha256:..."
//   [projects.'c:\users\name\dev']
//   trust_level = "trusted"
// False only in the case its Settings can be seen to fix: a folder Codex trusts, none of whose hooks it trusts
// yet. A folder it does not trust may not be listed there at all, and other trust for this hooks file means
// Codex names the hooks some way this does not expect: both undefined, as for a file it cannot read, or a table
// in a shape it cannot read, so the chat opens at once.
// shortcut: a trusted_hash in each of the four tables counts as trusted, the hash itself is not checked; check it if a chat with changed hooks is ever opened untrusted.
export function codexTrusts(dir) {
  const fold = (p) => (/^(win32|darwin)$/.test(process.platform) ? slash(p).toLowerCase() : slash(p)); // names ignore case there
  try {
    const file = join(dir, '.codex', 'hooks.json');
    const ours = Object.entries(JSON.parse(readFileSync(file, 'utf8')).hooks).flatMap(([event, list]) => {
      const at = list.findIndex(isOurs);
      return at === -1 ? [] : [fold(`${file}:${event.replace(/[a-z](?=[A-Z])/g, '$&_').toLowerCase()}:${at}:0`)];
    });
    const trusted = new Set();
    const folders = new Set();
    let section;
    for (const line of readFileSync(join(process.env.CODEX_HOME || join(homedir(), '.codex'), 'config.toml'), 'utf8').split('\n')) {
      if (/^\s*\[/.test(line)) {
        const head = /^\s*\[(hooks\.state|projects)\.(?:'([^']*)'|("(?:[^"\\]|\\.)*"))\]\s*$/.exec(line);
        if (!head && /^\s*\[(hooks\.state|projects)\./.test(line)) return undefined;
        section = head && [head[1], fold(head[2] ?? JSON.parse(head[3]))];
      } else if (section?.[0] === 'hooks.state' && /^\s*trusted_hash\s*=\s*"[^"]+"/.test(line)) trusted.add(section[1]);
      else if (section?.[0] === 'projects' && /^\s*trust_level\s*=\s*"trusted"/.test(line)) folders.add(section[1]);
    }
    if (ours.length !== 4) return undefined;
    if (ours.every((k) => trusted.has(k))) return true;
    return folders.has(fold(dir)) && ![...trusted].some((k) => k.startsWith(`${fold(file)}:`)) ? false : undefined;
  } catch {
    return undefined;
  }
}

// Positive check used before writing .codex/hooks.json (e.g. nasc-rooms open --hidden deciding whether Codex Desktop
// can run in the background): returns true ONLY when Codex's config.toml already trusts this folder AND has a
// trusted_hash entry for all four NASC Rooms hooks at the positions where addCodex will place them.
export function codexHooksTrusted(dir) {
  const fold = (p) => (/^(win32|darwin)$/.test(process.platform) ? slash(p).toLowerCase() : slash(p));
  try {
    const file = join(dir, '.codex', 'hooks.json');
    const existing = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')).hooks ?? {} : {};
    const expected = ['Stop', 'PreToolUse', 'UserPromptSubmit', 'SessionEnd'].map((event) => {
      const list = Array.isArray(existing[event]) ? existing[event] : [];
      const at = list.findIndex(isOurs);
      const idx = at === -1 ? list.length : at;
      return fold(`${file}:${event.replace(/[a-z](?=[A-Z])/g, '$&_').toLowerCase()}:${idx}:0`);
    });
    const trusted = new Set();
    const folders = new Set();
    let section;
    for (const line of readFileSync(join(process.env.CODEX_HOME || join(homedir(), '.codex'), 'config.toml'), 'utf8').split('\n')) {
      if (/^\s*\[/.test(line)) {
        const head = /^\s*\[(hooks\.state|projects)\.(?:'([^']*)'|("(?:[^"\\]|\\.)*"))\]\s*$/.exec(line);
        if (!head && /^\s*\[(hooks\.state|projects)\./.test(line)) return false;
        section = head && [head[1], fold(head[2] ?? JSON.parse(head[3]))];
      } else if (section?.[0] === 'hooks.state' && /^\s*trusted_hash\s*=\s*"[^"]+"/.test(line)) trusted.add(section[1]);
      else if (section?.[0] === 'projects' && /^\s*trust_level\s*=\s*"trusted"/.test(line)) folders.add(section[1]);
    }
    return folders.has(fold(dir)) && expected.every((k) => trusted.has(k));
  } catch {
    return false;
  }
}

// A running command says it holds something by refreshing its time in the file `beat` every 30 seconds. A
// process number could be taken by another program after a crash; a time that stops moving cannot. One that
// is two minutes old is gone, and this command takes over and runs the clean-up, `putBack`. False while
// another holds it.
export const holdBeat = (beat, seat, putBack = () => {}) => {
  const claim = () => {
    try {
      writeFileSync(beat, JSON.stringify({ [seat]: Date.now() }), { flag: 'wx' });
      return true;
    } catch {
      return false;
    }
  };
  const stale = () => {
    try {
      return Object.values(JSON.parse(readFileSync(beat, 'utf8'))).every((at) => Date.now() - at >= BEAT_STALE_MS);
    } catch {
      return true;
    }
  };
  const holding = () => {
    try {
      return seat in JSON.parse(readFileSync(beat, 'utf8'));
    } catch {
      return false;
    }
  };
  // A stale file is moved aside before the new claim. If what was moved is fresh, another join
  // replaced the stale file between our check and the move: its claim goes back and this join stops.
  const takeOver = () => {
    const aside = `${beat}.${seat}`;
    try {
      renameSync(beat, aside);
    } catch {
      return false;
    }
    let fresh = false;
    try {
      fresh = Object.values(JSON.parse(readFileSync(aside, 'utf8'))).some((at) => Date.now() - at < BEAT_STALE_MS);
    } catch {}
    if (fresh) {
      try {
        renameSync(aside, beat);
      } catch {}
      return false;
    }
    rmSync(aside, { force: true });
    return claim();
  };
  if (!claim() && !(stale() && takeOver())) return false;
  // In place before the first write to the folder. Files another join has taken over are its own.
  cleanups.push(() => {
    if (!holding()) return;
    putBack();
    rmSync(beat, { force: true });
  });
  setInterval(() => {
    try {
      if (holding()) replace(beat, JSON.stringify({ [seat]: Date.now() })); // whole: every hook reads it
    } catch {}
  }, 30_000).unref();
  return true;
};
// A room connection written in the folder names its chat, so one such join per folder at a time.
export const holdFolder = (launchDir, seat, launch, putBack, who) => {
  if (!holdBeat(join(launchDir, `${launch}.json`), seat, putBack))
    fail(`Another nasc-rooms join is running in this folder. ${who} reads the room connection from the folder, so one join at a time here: close that chat first, or join from another folder.`);
};
