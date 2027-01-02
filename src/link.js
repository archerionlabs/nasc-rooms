// nasc-rooms open, alone or with a room page's nasc-rooms://join/CODE or nasc-rooms://join/CODE/TOOL link, which anyone can
// send: it takes only the code and, from its own fixed list, the tool, which only picks the tool on the page, and asks on a
// page in the browser (page.js) before anything is joined. A nasc-rooms://open link is open alone. Started with no terminal, as a link, a menu entry or a shortcut starts
// it (`hidden`; on Windows the registered command and the Start Menu entry add the word --hidden, since conhost.exe's
// headless mode, which keeps the console window from showing, still gives it a console), the page is all a person
// sees: what it would print for them goes in a message box or a notification too, and the start or join they answer
// runs in a terminal window of its own, which runs `open --plan FILE` with the answer.
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { Socket } from 'node:net';
import { basename, dirname, join, resolve } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { isatty, ReadStream } from 'node:tty';
import { OFFICIAL } from './rooms.js';
import { COMMAND, dropMarks, HOME, runningIn, TOOLS, TYPED_CODE } from './cli-env.js';
import { holdBeat, putAllBack } from './folder.js';
import { singleProgram } from './runtime.js';
import { alertPerson, dropTyped, openUrl } from './terminal.js';
import { PAGE_FILE, runPlan, showPage } from './page.js';

// Fixed lines: none repeats any part of the link, which whoever sent it wrote.
const NOT_A_LINK = 'NASC Rooms: this is not a room link NASC Rooms can open, so nothing was joined.';
const IN_AN_AI = "NASC Rooms: open runs in a window of its own, not in an AI tool's shell, so nothing was joined.";
const BUSY = 'NASC Rooms: open is already running in another window. Finish there first: nothing was joined here.';
const SHOWN_AGAIN = 'NASC Rooms was already open, so its page opened again in your browser. Finish or stop there first, then open this link again: nothing was joined from it.';

// The tools a link may name: the program's own fixed names, each exactly as written here, and no other.
export const LINK_TOOLS = [...Object.keys(TOOLS), 'codex-app', 'claude-app'];
// The scheme and join in any case, the code, then at most one tool from that list, one slash at most at the end; TYPED_CODE
// has no u flag, so no non-ASCII look-alike such as the Kelvin sign passes.
const linkOf = (link) => {
  const [, code, tool] = /^nasc-rooms:\/\/join\/([^/]*)(?:\/([^/]+))?\/?$/i.exec(link) ?? [];
  if (!TYPED_CODE.test(code ?? '') || (tool !== undefined && !LINK_TOOLS.includes(tool))) return undefined;
  return { code: code.toUpperCase(), tool };
};
// The scheme and open in any case, one slash at most, and nothing else.
const BARE = /^nasc-rooms:\/\/open\/?$/i;

// Waits for Enter so the window Windows opened stays until its person has read why it ended, then ends this program.
export async function enter() {
  let input = process.stdin;
  if (input.destroyed) {
    try {
      input = isatty(0) ? new ReadStream(0) : new Socket({ fd: 0, readable: true, writable: false }); // the join let go of process.stdin, not of fd 0
    } catch {
      return; // no keyboard left to wait on
    }
  }
  await dropTyped(input); // an Enter already waiting, one pressed during a join that failed among them, would close the window unread
  const rl = createInterface({ input, output: process.stdout });
  input.once('error', () => rl.close());
  await Promise.race([rl.question('Press Enter to close this window: '), once(rl, 'close')]).catch(() => {});
  rl.close();
  process.exit(); // on Windows node mostly goes on reading the keyboard after that Enter, whatever is closed here, and never ends
}

// The page's answer, which page.js leaves in launch/plan-*.json for `open --plan FILE` in a terminal window of its own:
// the start or join runs there, where its tool can run and its questions be answered, a failure waits for Enter, and
// the browser is sent to the room once a start or non-link join is in (a join from a room link skips reopening the room
// page so focus stays on the terminal window). The file goes as it is read. Only page.js names such a file: a
// link is one word that starts with the scheme, so it can neither be --plan nor put words ahead of it. `refuse` is
// openLink's, so a refusal here waits for Enter, or with no terminal is shown to the person, as any other.
async function runPlanFile(file, person, refuse) {
  const fold = (p) => (process.platform === 'win32' ? resolve(p).toLowerCase() : resolve(p));
  if (!/^plan-[0-9a-f]{16}\.json$/.test(basename(file)) || fold(dirname(file)) !== fold(join(HOME, 'launch'))) return refuse(NOT_A_LINK);
  let plan;
  try {
    plan = JSON.parse(readFileSync(file, 'utf8'));
  } catch {}
  rmSync(file, { force: true });
  if (!plan) return refuse('NASC Rooms: the answer from the page was not there any more, so nothing was joined. Answer on the page again.');
  // Nothing is printed here: the tool may have the window by now. A new room's address holds its admin key, which on
  // macOS and Linux would show on a command line other accounts can read, so there it is only in the join's own lines.
  // A join started from a room link already has that room's page open, so do not open a second tab over the new terminal window.
  if (plan.background) for (const out of [process.stdout, process.stderr]) out.on('error', () => {});
  let failed = '';
  process.exitCode = await runPlan(
    plan,
    (room) => !plan.fromLink && process.env.NASC_ROOMS_TABS !== 'off' && (process.platform === 'win32' || !room.includes('#')) && openUrl(room),
    (msg) => (failed = msg),
  );
  if (process.exitCode) {
    if (plan.background) await alertPerson(failed || 'NASC Rooms: the join did not start, so nothing was joined.');
    else if (person) await enter();
  }
}

// `words` are the command line's own words after open: none of the flags a join takes are read here. `--hidden`, first,
// is the Windows registered command's own word, before the link: a link cannot put a word ahead of it.
export async function openLink(words) {
  // Every launcher's word: a link, a menu entry or a shortcut, which always opens a window of its own, where nothing
  // joins without the person's clicks on the page. So the names an AI tool sets in its shell are not looked at then: a
  // browser an AI tool started hands them to every link it opens. They go from what this starts too, or the window's
  // open --plan and its join would stop the same way.
  const launched = words[0] === '--hidden';
  if (launched) (words = words.slice(1)), dropMarks();
  const ai = launched ? undefined : runningIn;
  // Never after the launcher's word, which no launcher sends with it: that would run a plan with the names dropped and no page.
  const planned = !launched && (words[0] === '--plan' || words[0] === '--plan-bg') && words.length === 2;
  const bgPlan = planned && words[0] === '--plan-bg';
  const person = !bgPlan && process.stdin.isTTY && process.stdout.isTTY && ai === undefined;
  // No terminal to read it in (or a background plan started through conhost --headless, which still gives a console).
  // Never an AI tool's shell, whose refusal stays a line.
  const hidden = launched || (ai === undefined && (bgPlan || !process.stdin.isTTY || !process.stdout.isTTY));
  // What would only be printed for the person also goes in a message box or a notification, and nobody waits for an Enter.
  const refuse = async (line) => {
    console.error(line);
    process.exitCode = 1;
    if (hidden) await alertPerson(line);
    else if (person) await enter();
  };
  if (hidden) {
    // What it prints may go nowhere, even to a pipe already closed by the app that started it: that is no reason to stop.
    for (const out of [process.stdout, process.stderr]) out.on('error', () => {});
    process.on('uncaughtException', (e) => refuse(`NASC Rooms stopped because of an error: ${e?.message ?? e}`).finally(() => process.exit(1)));
  }
  const asked = words.length === 1 ? linkOf(words[0]) : undefined;
  const code = asked?.code;
  if (words.length && !planned && !code && !(words.length === 1 && BARE.test(words[0]))) return refuse(NOT_A_LINK);
  if (ai !== undefined) return refuse(IN_AN_AI);
  if (planned) return runPlanFile(words[1], person, refuse);
  // The suite's in place of a browser: the file that gets the page's address. Never read by the built program.
  const seam = !singleProgram && process.env.NASC_ROOMS_TEST_PAGE;
  // The suite's own, since no test may reach the hosted one. Only a run from source reads it, never the built program.
  const server = code && ((!singleProgram && process.env.NASC_ROOMS_TEST_OPEN_SERVER) || OFFICIAL);
  // Over SSH, or with no screen to show it on, a browser would open somewhere else or nowhere. A bare join would
  // follow NASC_ROOMS_SERVER, so the line for a link names its server.
  const { env } = process;
  const instead = `NASC Rooms: no browser can be shown here, so nothing was joined. ${code ? `To join from a terminal, type: ${COMMAND} join ${code} --server ${server}` : `To answer in a terminal, type: ${COMMAND}`}`;
  if (env.SSH_CONNECTION || env.SSH_TTY || (!seam && (env.NASC_ROOMS_TABS === 'off' || (process.platform === 'linux' && !env.DISPLAY && !env.WAYLAND_DISPLAY)))) return refuse(instead);
  // One such page at a time, held as a join holds its folder: a page could send the link again and again. Started with
  // no terminal on Windows, a second start shows the page that is up again, and says so.
  const launchDir = join(HOME, 'launch');
  mkdirSync(launchDir, { recursive: true, mode: 0o700 });
  if (!holdBeat(join(launchDir, 'open.json'), randomBytes(4).toString('hex'))) {
    let shown;
    try {
      const address = hidden && readFileSync(PAGE_FILE, 'utf8');
      shown = /^http:\/\/127\.0\.0\.1:\d+\/#k=[0-9a-f]{64}$/.test(address) && (seam ? (writeFileSync(seam, address), true) : openUrl(address));
    } catch {}
    return refuse(shown ? SHOWN_AGAIN : BUSY);
  }
  process.on('SIGHUP', putAllBack); // a closed window lets the lock go now, and the join this started gets its own time to put things back
  if (!(await showPage(code && { code, server, tool: asked.tool }, seam, hidden))) return refuse(instead);
  if (process.exitCode && !hidden) await enter(); // hidden, the page said why
}
