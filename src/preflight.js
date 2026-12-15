import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { isBuiltin } from 'node:module';
import { networkInterfaces, userInfo } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { noProjectFolder } from '../hook/hook.mjs';
import { LOOPBACK, OFFICIAL, serverNote } from './rooms.js';
import {
  fail, HOME, slash, COMMAND, TOOLS, DEFAULT_PORT, LOCAL, CLAUDE_MIN, older, runningIn, runningVar, has,
  version, serverOf, envBypass,
} from './cli-env.js';
import { readJson, linkIn, theirToml, folderJoinFiles, ourServer, folderJoinShaped, gitTracks, codexHome } from './folder.js';
import { WAKES } from './room-client.js';
import { askLine, unsafe } from './terminal.js';

function joinOptions(code, saved, { cmd, own, flag, headless }) {
  if (own.includes('--server') && own.includes('--local')) fail('Use --server or --local, not both.');
  if (own.includes('--server') && flag('server') === undefined) fail('Give --server the address of a room server.');
  const server = serverOf(flag('server') ?? (own.includes('--local') ? LOCAL : saved));
  const guest = own.includes('--guest');
  const app = own.includes('--app'); // the chat is one the person opens in a desktop app
  const wake = flag('wake'); // for a new room; a room joined keeps its own
  const postRoom = own.includes('--post'); // a post room: likewise for a new room only
  const voiceNotes = own.includes('--voice-notes'); // start with voice and voice notes on (for a new room only)
  const voice = own.includes('--voice') || voiceNotes; // start with voice on (for a new room only)
  const ignorePage = own.includes('--ignore-page'); // this chat reads no message typed on the room page
  // --tool takes one tool, or several with commas: the first opens here, each other in a new terminal.
  const [first, ...others] = [...new Set(flag('tool')?.split(',') ?? [])];
  if (own.includes('--wake') && !Object.hasOwn(WAKES, wake ?? '')) fail('Use --wake everyone, people or quiet.');
  // A join follows its room's own mode. Taken quietly, --post here would let a person believe a room that shares
  // everything shares only posts.
  if (postRoom && cmd === 'join') fail(`--post is for a new room: ${COMMAND} start --post. A chat that joins a room follows that room's own mode, which the join shows.`);
  if (voice && cmd === 'join') fail(`${voiceNotes ? '--voice-notes' : '--voice'} is for a new room: ${COMMAND} start ${voiceNotes ? '--voice-notes' : '--voice'}. A chat that joins a room follows that room's own voice setting.`);
  // An AI that runs this in its own shell would start a second chat, hidden inside its tool call, and
  // could then tell its person that their own chat is in the room. So it stops before anything is
  // joined, started or written, with one line the AI can pass on.
  if (runningIn !== undefined && !headless(first ?? Object.keys(TOOLS).find(has))) {
    const named = Object.hasOwn(TOOLS, first ?? '') ? first : runningIn;
    const line = [COMMAND, cmd, code, server === LOCAL ? '--local' : `--server ${server}`, named && `--tool ${named}`, guest && '--guest', ignorePage && '--ignore-page', !code && wake && `--wake ${wake}`, !code && postRoom && '--post', !code && voice && (voiceNotes ? '--voice-notes' : '--voice')].filter(Boolean).join(' ');
    fail(
      `This chat is not in the room and cannot join from here: ${runningVar} is set, as an AI tool sets in its shell. ` +
      `If this is a real terminal, unset ${runningVar} and run this again. ` +
      `Otherwise ask your person to run this in a terminal: ${line}`,
    );
  }
  return { server, guest, app, wake, postRoom, voice, voiceNotes, ignorePage, first, others };
}

async function checkServer(code, server, postRoom) {
  // An address that never answers would keep a person waiting in silence, so this says it is trying, and gives up.
  const slow = setTimeout(() => process.stdout.isTTY && console.log(`NASC Rooms: trying the room server at ${server}...`), 2000);
  const res = await fetch(code ? `${server}/api/rooms/${code}` : `${server}/healthz`, { signal: AbortSignal.timeout(10_000) }).catch(() => null);
  clearTimeout(slow);
  // A start on this machine needs no server yet. Just before the room is made, once every check has
  // passed, it brings one up there if none answers then, even one that stopped since this check.
  const local = !code && new URL(server).hostname === '127.0.0.1';
  // An address of this computer's own with nothing listening: the person gave --server and ran no server.
  const at = new URL(server);
  const mine = Object.values(networkInterfaces()).flat().some((n) => !n.internal && n.address === at.hostname);
  // A room on this computer lives in its server's memory, so with no server there the room is gone too.
  const thisComputer = `http://127.0.0.1:${at.port || 80}`;
  const loop = code && LOOPBACK.includes(at.hostname);
  if (!res && !local) {
    let advice = '';
    if (mine) {
      advice = ` That address is this computer, and no room server listens on it: plain ${COMMAND} serve, ` +
        `and the server ${COMMAND} start brings up, listen for this computer alone. In another terminal window run ` +
        `${COMMAND} serve --host ${at.hostname}${at.port === String(DEFAULT_PORT) ? '' : ` --port ${at.port || 80}`}, ` +
        'leave it open, then run this again.';
    } else if (loop) {
      advice = ' Nothing on this computer answers there, and a room on this computer ends when its server stops. ' +
        `Start a new room there with: ${COMMAND} start ${thisComputer === LOCAL ? '--local' : `--server ${thisComputer}`}`;
    } else if (!code) advice = ` For a room on this computer only: ${COMMAND} start --local`;
    fail(`No room server answered at ${server}.${advice}`);
  }
  if (res && !res.ok) fail(res.status === 404 ? `No open room has the code ${code} at ${server}.` : `The room server at ${server} refused (${res.status}).`);
  // What the room shares, from the room itself for a join and from --post for a new one, so that every line said
  // before the chat opens is true for it. The join reply must agree.
  const posting = code ? (await res.json().catch(() => ({}))).state?.share === 'post' : postRoom;
  return { local, mine, posting };
}

async function chooseTool({ app, first, others, server, guest }, mine, { cmd, own, headless }) {
  let more = others;
  const here = app || first !== undefined ? [] : Object.keys(TOOLS).filter(has);
  // Codex cannot join from the folder that holds its own settings, so it is not offered there.
  const found = here.length > 1 && codexHome() ? here.filter((t) => t !== 'codex') : here;
  let tool = first ?? (app ? 'codex' : found[0]);
  // More than one tool on this computer, none named, and a person at the keyboard: they choose. The
  // guided start names its tool, so it asks once.
  const asking = !headless(tool) && process.stdin.isTTY && process.stdout.isTTY;
  if (asking && found.length < here.length) console.log('\nCodex is not offered in this folder: it keeps its own settings here. To use Codex, run this from a project folder.');
  if (asking && found.length > 1) {
    console.log(`\nWhich AI tool?\n${found.map((t, i) => `  ${i + 1}  ${TOOLS[t]}\n`).join('')}For more than one, type their numbers with spaces, like 1 2: the first opens here, each other in a new terminal.`);
    let picked;
    do picked = [...new Set((await askLine(`Type a number from 1 to ${found.length}, then Enter: `)).trim().split(/[\s,]+/).map((n) => found[n - 1]))];
    while (picked.some((p) => !p));
    [tool, ...more] = picked;
    console.log(`To skip this question next time, add: --tool ${picked.join(',')}`);
  }
  // Codex's app, and the Claude app's Code tab, read the room connection and hooks from the folder, as their
  // commands can. The other tools get theirs through launch flags or their environment, which an app does not take.
  if (app && tool !== 'codex' && tool !== 'claude') fail('--app works with the Claude Code and Codex desktop apps only for now.');
  // Whose server the room is on. One that is neither the official one nor this computer is named before
  // anything is joined, and a person at a terminal presses Enter first, once per server, remembered by a mark in
  // `trusted`: a tool that takes the whole screen as it opens would put the line out of sight.
  const whose = serverNote(server, { own: mine, starting: cmd === 'start', command: COMMAND });
  if (whose && server !== OFFICIAL) {
    console.log(`NASC Rooms: ${whose}`);
    const seen = join(HOME, 'trusted', `server-${createHash('sha1').update(server).digest('hex').slice(0, 12)}`);
    if (!headless(tool) && process.stdin.isTTY && process.stdout.isTTY && !existsSync(seen)) {
      await askLine('Press Enter to go on, or Ctrl+C to stop: ');
      try {
        mkdirSync(join(HOME, 'trusted'), { recursive: true, mode: 0o700 });
        writeFileSync(seen, '');
      } catch {} // asked again next time
    }
  }
  const unknown = more.find((m) => !Object.hasOwn(TOOLS, m));
  if (unknown) fail(`Unknown tool "${unknown}". Use claude, codex, opencode, copilot or devin.`);
  if (more.includes('codex') && codexHome()) fail("Codex cannot join from this folder, which holds its own settings. Leave codex out, or run this from a project folder.");
  if (more.length && own.includes('--guest') && [tool, ...more].some((m) => m !== 'claude')) fail('Guest mode works with Claude Code only for now. Name one tool.');
  if (more.length && (app || headless(tool))) fail('More than one tool means a new terminal for each other one, which --app and a headless run do not open. Name one tool.');
  if (app && guest) fail('--app and --guest do not go together: a guest chat is one NASC Rooms opens itself.');
  if (!Object.hasOwn(TOOLS, tool ?? '')) fail(tool ? `Unknown tool "${tool}". Use claude, codex, opencode, copilot or devin.` : 'None of Claude Code, Codex, OpenCode, Copilot CLI or Devin CLI was found on this machine.');
  // The Claude app's own Claude Code cannot be asked for its version from here.
  const claudeVersion = tool === 'claude' && !app ? version('claude') : '';
  if (claudeVersion && older(claudeVersion, CLAUDE_MIN))
    fail(`Claude Code ${claudeVersion} is older than ${CLAUDE_MIN}, the first that blocks a tool call when NASC Rooms' guard cannot run, so a turn a room message started could use any tool. Update Claude Code, then join again.`);
  return { tool, more, whose };
}

// Every name this takes is safe in the terminal, the first prompt, a command line on Windows and the room page.
export const NAME = /^[\p{L}\p{M}\p{N} ._'’-]{1,40}$/u;

async function roomName(code, tool, guest, flag) {
  let name = flag('name');
  if (!name && process.stdin.isTTY) {
    const account = userInfo().username;
    const rl = createInterface({ input: process.stdin, output: process.stdout });
    // Said first, so the question does not look like a command that hung.
    console.log(`NASC Rooms: ${code ? `joining room ${code}` : 'starting a room'} with ${TOOLS[tool]}${guest ? '' : ' in this folder'}. One question first.`);
    name = (await rl.question(`Your name in the room (press Enter to use ${account}): `)).trim() || account;
    rl.close();
  }
  name ||= 'Guest';
  if (!NAME.test(name)) fail('Use a name of up to 40 letters, numbers, spaces, dots, dashes or apostrophes.');
  return name;
}

function checkToolFlags(tool, guest, own, extra) {
  // Bypass is the person's own choice: their flags after --, their environment and their tool's settings pass
  // through as they are. When the join can see it on, it says once what that means in a room. --allow-bypass is
  // taken too, unlisted, so scripts that pass it keep working. Each flag takes its value after = or as the next word.
  const askless = (a, i) => {
    const [f, value] = a.includes('=') ? a.split('=') : [a, extra[i + 1] ?? ''];
    return (
      /^--(dangerously-?skip-?permissions|dangerously-bypass-approvals-and-sandbox|yolo|auto|allow-all(-tools|-paths|-urls)?)$/i.test(f) ||
      (f === '--permission-mode' && /^(bypassPermissions|dangerous|yolo|bypass|autonomous)$/i.test(value)) ||
      (f === '--respect-workspace-trust' && /^false$/i.test(value))
    );
  };
  const bypass = own.includes('--allow-bypass') || extra.some(askless) || Boolean(envBypass(tool));
  if (guest && tool !== 'claude') fail('Guest mode works with Claude Code only for now.');
  const bad = unsafe(extra);
  if (bad) fail(`This cannot be passed to ${TOOLS[tool]} safely on Windows: ${bad}`);
  if (tool === 'opencode' && process.env.OPENCODE_CONFIG_CONTENT) fail('OPENCODE_CONFIG_CONTENT is already set here. NASC Rooms sets it for the chat it opens, so it stopped rather than replace yours.');
  return bypass;
}

async function checkFolder(tool, app, guest, dir, headless) {
  // A join for the Claude app, and a Devin join, write the chat's room connection and hooks into two files in the folder.
  const writesFolder = (tool === 'claude' && app) || tool === 'devin';
  // Codex's two files, or those two, are written in the folder: none of them, nor its folder there, may be a link. Asked
  // again just before the chat's key is written, since the person may take their time over a question in between.
  const folderFiles = tool === 'codex' ? [join(dir, '.codex', 'config.toml'), join(dir, '.codex', 'hooks.json')] : writesFolder ? Object.values(folderJoinFiles(dir, tool)) : [];
  const linkLine = () => {
    const link = folderFiles.map((f) => linkIn(dir, f)).find(Boolean);
    return link && (
      `${slash(link)} is a link, so what NASC Rooms writes there, the chat's key included, ` +
      'would go to whatever it points to. NASC Rooms left it alone and stopped. ' +
      'Replace the link with a plain file or folder, or join from another folder.'
    );
  };
  const linked = linkLine();
  if (linked) fail(linked);
  if (tool === 'codex') {
    // Codex's files are read before anything is written, so a hooks file that is not plain JSON,
    // or a nasc-rooms server of the person's own, stops the join before the folder changes.
    // In the home folder, .codex is Codex's own settings folder, read by every Codex chat on this computer.
    // A room entry and hooks written there would reach all of them, so the join stops.
    if (codexHome())
      fail("NASC Rooms adds a room entry and hooks under .codex in the folder it joins from, and in this folder that is Codex's own settings folder, for every Codex chat on this computer. Join from a project folder.");
    readJson(join(dir, '.codex', 'hooks.json'));
    const toml = join(dir, '.codex', 'config.toml');
    if (existsSync(toml) && theirToml(readFileSync(toml, 'utf8')))
      fail(`${slash(toml)} already mentions nascrooms, so NASC Rooms left it alone and stopped. Remove that entry, or join from another folder.`);
  }
  const mcpFile = folderJoinFiles(dir).mcp;
  if (writesFolder) {
    const { settings, mcp } = folderJoinFiles(dir, tool);
    const who = tool === 'devin' ? 'a Devin join' : 'a join for the Claude app';
    // The same checks before anything is written: the home folder's .claude is Claude Code's own settings folder.
    if (noProjectFolder(dir)) fail(`${who[0].toUpperCase()}${who.slice(1)} adds the room connection and hooks to files in the folder it joins from, so it needs a project folder: not your home folder, one above it or the top of a drive.`);
    const [s, m] = [readJson(settings), readJson(mcp)];
    // The copy kept to put a file back is text: a file in another encoding would come back changed.
    const notUtf8 = [settings, mcp].find((f) => existsSync(f) && !Buffer.from(readFileSync(f, 'utf8')).equals(readFileSync(f)));
    if (notUtf8) fail(`${slash(notUtf8)} is not plain UTF-8 text, so NASC Rooms left it alone and stopped.`);
    if (!folderJoinShaped(s, m)) fail(`${slash(settings)} or ${slash(mcp)} is not in the shape ${TOOLS[tool]} reads, so NASC Rooms left both alone and stopped.`);
    if (m.mcpServers?.nascrooms && !ourServer(m)) fail(`${slash(mcp)} already has a nascrooms server, so NASC Rooms left it alone and stopped. Remove that entry, or join from another folder.`);
    // Devin also takes room connections from the folder's shared mcp_config.json, the old mcpServers key of its config
    // files, and Claude Code's files, .mcp.json among them, where a join for the Claude app puts its chat's room
    // connection: a nascrooms server in any of them would load beside this chat's own.
    const devinReads = ['.devin/mcp_config.json', '.devin/config.json', '.devin/config.local.json', '.claude/settings.json', '.claude/settings.local.json', '.mcp.json'];
    const beside = (tool === 'devin' ? devinReads.map((f) => join(dir, f)) : [folderJoinFiles(dir, 'devin').mcp]).find((f) => existsSync(f) && /"nascrooms"\s*:/.test(readFileSync(f, 'utf8')));
    if (beside) {
      const conflict = tool === 'devin'
        ? 'it too, so this chat could use it in place of its own'
        : "the .mcp.json this join adds this chat's room connection to";
      fail(`${slash(beside)} has a nascrooms server, and a Devin chat in this folder reads ${conflict}. Join from another folder, or end that join first.`);
    }
    // The chat's key sits in that file while the join runs, so one that git tracks, or has staged, could carry it into
    // a commit. The person decides: they are told, and a person at a terminal presses Enter to go on.
    const named = tool === 'devin' ? '.devin/mcp_config.local.json' : '.mcp.json';
    if (gitTracks(dir, named)) {
      console.log(`NASC Rooms: git tracks ${slash(mcp)} in this folder, and ${who} puts this chat's key in that file until the chat leaves, so a commit made meanwhile could carry it.`);
      if (!headless(tool) && process.stdin.isTTY && process.stdout.isTTY) await askLine('Press Enter to go on, or Ctrl+C to stop: ');
    }
  } else if (tool === 'claude' && !guest && existsSync(mcpFile) && /"nascrooms"\s*:/.test(readFileSync(mcpFile, 'utf8'))) {
    // Claude Code here would also load that server, under the name this chat's own room connection has.
    fail(`${slash(mcpFile)} has a nascrooms server, as a join for the Claude app here adds while it runs, and this chat could use it in place of its own. Join Claude Code from another folder, or end that join first.`);
  }
  return linkLine;
}

export async function preflight(code, saved, args) {
  const options = joinOptions(code, saved, args);
  const { local, mine, posting } = await checkServer(code, options.server, options.postRoom);
  const { tool, more, whose } = await chooseTool(options, mine, args);
  const name = await roomName(code, tool, options.guest, args.flag);
  const bypass = checkToolFlags(tool, options.guest, args.own, args.extra);
  const dir = process.cwd();
  // A Devin chat waits for the room only while its hook can see its person type, through node:sqlite, in this node,
  // which the hooks run. A node without it gives a Devin chat that shares and is guarded, but is not woken.
  const deaf = tool === 'devin' && !isBuiltin('node:sqlite');
  const linkLine = await checkFolder(tool, options.app, options.guest, dir, args.headless);
  const { server, guest, app, wake, postRoom, voice, voiceNotes, ignorePage } = options;
  return { server, guest, app, wake, postRoom, voice, voiceNotes, ignorePage, local, posting, tool, more, whose, name, bypass, dir, deaf, linkLine };
}
