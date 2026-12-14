import { spawnSync } from 'node:child_process';
import { lstatSync } from 'node:fs';
import { homedir } from 'node:os';
import { delimiter, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { noProjectFolder } from '../hook/hook.mjs';
import { OFFICIAL, ROOM_CODE } from './rooms.js';
import { commands, singleProgram } from './runtime.js';

export const fail = (message) => {
  console.error(message);
  process.exit(1);
};

// In full: the tools run the hook and the reader by these paths, from folders of their own, and the
// hooks OpenCode's plugin runs take it from the environment this passes on.
export const HOME = resolve(process.env.NASC_ROOMS_HOME || join(homedir(), '.nasc-rooms'));
if (process.env.NASC_ROOMS_HOME) process.env.NASC_ROOMS_HOME = HOME;
// The tools start through cmd.exe from the project folder, and Windows looks for a program in the
// current folder before PATH: a claude.cmd or node.exe planted there would run instead. The tools,
// their hooks and the node inside the npm shims inherit this.
if (process.platform === 'win32') process.env.NoDefaultCurrentDirectoryInExePath = '1';
// Run through npx, the node_modules/.bin of this folder and of every folder above it comes first on PATH, and a
// claude, codex or git planted in one would run in place of the real one. So a program this command starts by name
// is looked up in PATH's folders without any in a node_modules folder or inside this project folder, and started by
// its full path. PATH itself is left as it is: the tool and what it runs get the person's own. Quotes around a
// folder, which Windows allows, go. Run from the home folder, or one above it, which is no project, the tools
// installed under it (npm's own folder among them) count: else a new terminal, which opens there, finds none.
export const pathDirs = () => {
  const project = !noProjectFolder(process.cwd());
  return (process.env.PATH ?? '')
    .split(delimiter)
    .map((d) => d.replace(/^"(.*)"$/, '$1'))
    .filter((d) => {
      const r = relative(process.cwd(), d);
      return isAbsolute(d) && !d.split(/[\\/]/).includes('node_modules') && (!project || r === '..' || r.startsWith(`..${sep}`) || isAbsolute(r));
    });
};
export const slash = (p) => p.replaceAll('\\', '/');
export const HOOK = process.platform === 'win32' ? slash(join(HOME, 'hook.mjs')) : join(HOME, 'hook.mjs');

export const { cliArgs, hookArgs, hookCommand, command: COMMAND, update: UPDATE } = commands({
  single: singleProgram, executable: process.execPath, cli: fileURLToPath(new URL('./cli.js', import.meta.url)), hook: HOOK, platform: process.platform,
});

export const TOOLS = { claude: 'Claude Code', codex: 'Codex', opencode: 'OpenCode', copilot: 'Copilot CLI', devin: 'Devin CLI' };
export const DEFAULT_PORT = 7537; // the room server's, which no common dev tool uses
export const LOCAL = `http://127.0.0.1:${DEFAULT_PORT}`; // a room on this computer only: --local
// A room code as a person types it, in either case.
export const TYPED_CODE = new RegExp(ROOM_CODE.source, 'i');

// Where a room goes when neither --server nor --local says: the official hosted server, or the one
// NASC_ROOMS_SERVER names.
export const DEFAULT_SERVER = process.env.NASC_ROOMS_SERVER || OFFICIAL;
// The version of each tool the release was run with, as the README's table has it. nasc-rooms check compares
// the first two numbers.
export const TESTED = { claude: '2.1', codex: '0.175', opencode: '1.19', copilot: '1.0.124', devin: '3000.17' };
// The first Claude Code that takes onFailure "block" on a hook, so a guard that cannot run blocks the call (its hooks
// documentation). An older one would let the call through, so a join refuses it and check says so.
export const CLAUDE_MIN = '2.1.295';
// Whether version a is older than b, number by number. A part a does not have counts as equal.
export const older = (a, b) => {
  const [x, y] = [a, b].map((v) => v.split('.').map(Number));
  const i = x.findIndex((n, j) => n !== y[j]);
  return i !== -1 && x[i] < (y[i] ?? 0);
};

// What the AI tools set in the shell where they run commands: Claude Code; Codex; OpenCode, whose
// command sets AGENT, OPENCODE and OPENCODE_PID when it starts; Copilot CLI, COPILOT_CLI since 0.0.421
// and its session id since 1.0.29; and the generic names, AI_AGENT among them, which Devin CLI sets in its
// shell (its changelog, 3000.11.1). Exact names only: the CODEX_COMPANION_
// names a Claude Code plugin sets are not Codex's.
const AI_MARKS = {
  claude: ['CLAUDECODE', 'CLAUDE_CODE_ENTRYPOINT'],
  codex: ['CODEX_THREAD_ID', 'CODEX_SESSION_ID', 'CODEX_CI', 'CODEX_TOOL_CALL_ID'],
  opencode: ['OPENCODE', 'OPENCODE_PID'],
  copilot: ['COPILOT_CLI', 'COPILOT_AGENT_SESSION_ID'],
  '': ['AI_AGENT', 'AGENT'],
};
export const runningIn = Object.keys(AI_MARKS).find((t) => AI_MARKS[t].some((k) => process.env[k]));
export const runningVar = Object.values(AI_MARKS).flat().find((k) => process.env[k]); // the name that told, for the line that says so
// Takes them out of this program's environment, so nothing it starts from here on takes itself for an AI's either.
export const dropMarks = () => Object.values(AI_MARKS).flat().forEach((k) => delete process.env[k]);
// Bypass the environment turns on for a tool, which reaches the tool as it is: the setting's name, if any.
export const envBypass = (tool) =>
  (tool === 'copilot' && /^(?!(0|false|no|off)$)./i.test(process.env.COPILOT_ALLOW_ALL ?? '') && 'COPILOT_ALLOW_ALL') ||
  (tool === 'devin' && /^(dangerous|yolo|bypass|autonomous)$/i.test(process.env.DEVIN_PERMISSION_MODE ?? '') && 'DEVIN_PERMISSION_MODE');
// A tool by its full path, found in PATH's folders as the shell would find it (on Windows, by the endings it
// tries). Not followed, since Windows' app aliases cannot be: anything but a folder counts.
export const onPath = (bin) =>
  pathDirs()
    .flatMap((d) => (process.platform === 'win32' ? (process.env.PATHEXT || '.COM;.EXE;.BAT;.CMD').split(';') : ['']).map((end) => join(d, bin + end)))
    .find((f) => {
      try {
        return !lstatSync(f).isDirectory();
      } catch {
        return false;
      }
    });
export const has = (bin) => version(bin) !== undefined;
// The number in what the tool's own --version prints: '' when it prints none, undefined when the tool is not here.
// One command line, not a list: Node warns about a list handed to a shell.
export const version = (bin) => {
  const full = onPath(bin);
  const r = full && spawnSync(`"${full}" --version`, { shell: true, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
  return r?.status === 0 ? (/\d+\.\d+(\.\d+)?/.exec(r.stdout)?.[0] ?? '') : undefined;
};

// Only the origin is kept, so the address is safe to write into the tools' config files. Undefined for anything but http or https.
export const originOf = (text) => {
  try {
    const url = new URL(text);
    if (/^https?:$/.test(url.protocol)) return url.origin;
  } catch {}
};
export const serverOf = (text = DEFAULT_SERVER) =>
  originOf(text) ?? fail(`Not a room server address: ${text}${text === process.env.NASC_ROOMS_SERVER ? ', which NASC_ROOMS_SERVER names' : ''}`);
