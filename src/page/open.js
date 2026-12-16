// The page nasc-rooms open shows on this computer. It sends its answers only to the program that showed it, with the key
// from its address, which it takes out of the address bar at once and keeps for this tab alone.
const SLOT = 'nasc-rooms-page';
const key = new URLSearchParams(location.hash.slice(1)).get('k') || sessionStorage.getItem(SLOT) || '';
history.replaceState(null, '', '/');
sessionStorage.setItem(SLOT, key);

const $ = (id) => document.getElementById(id);
const all = (selector) => [...document.querySelectorAll(selector)];
const spaced = (code) => code.match(/.{4}/g).join(' ');
const chosen = (name) => document.querySelector(`input[name="${name}"]:checked`)?.value;
const say = (text) => ($('note').textContent = text);
const fail = (text) => ($('error').textContent = text);
const CODE = /^[A-Za-z0-9]{12}$/;

async function call(path, body) {
  const res = await fetch(`/api/${path}`, {
    method: body ? 'POST' : 'GET',
    headers: { 'X-Nasc-Rooms-Page': key, ...(body && { 'Content-Type': 'application/json' }) },
    body: body && JSON.stringify(body),
  }).catch(() => null);
  const data = await res?.json().catch(() => ({}));
  if (!res?.ok) throw new Error(data?.message ?? 'NASC Rooms did not answer: it has stopped. Open it again if you still want to.');
  return data;
}

// While the page shows, it holds one request open, so NASC Rooms knows it is still here: once the tab closes, NASC Rooms
// stops by itself. A dropped request is made again; one refused, or the program gone, ends this.
let done = false; // a final word is on the page: nothing to stay for
const finish = () => {
  done = true;
  $('running').hidden = true;
};
async function stay() {
  while (!done) {
    const res = await fetch('/api/alive', { headers: { 'X-Nasc-Rooms-Page': key } }).catch(() => null);
    if (!res?.ok) break;
    const reader = res.body.getReader();
    while (!(await reader.read().catch(() => ({ done: true }))).done);
    await new Promise((wait) => setTimeout(wait, 1000));
  }
  if (!done) {
    finish();
    hideSteps();
    fail('NASC Rooms has stopped. Open it again if you still want to.');
  }
}

// A click or a key meant for something else must not join: Join and the last button do nothing for a second after the
// page becomes visible, after any answer changes, and after each step shows, so a second press of Next lands on nothing.
let armed = Infinity;
const arm = () => (armed = performance.now() + 1000);
const ready = () => {
  if (!document.hidden && performance.now() >= armed) return true;
  say('Wait a moment, then press again.');
};
document.addEventListener('visibilitychange', () => document.hidden || arm());

// Every label is set as text, so nothing in one, a room's names among them, can be read as markup. A label is a list of
// parts: text, or a part in bold made by `bold`, which reads the same, only easier to scan.
const bold = (text) => Object.assign(document.createElement('b'), { textContent: text });
// "The usual: it asks you first" in bold up to its colon.
const lead = (text) => {
  const cut = text.indexOf(': ') + 1;
  return cut ? [bold(text.slice(0, cut)), text.slice(cut)] : [text];
};
function radio(name, value, parts, { checked = false, disabled = false } = {}) {
  const label = document.createElement('label');
  const span = document.createElement('span');
  span.append(...parts);
  label.append(Object.assign(document.createElement('input'), { type: 'radio', name, value, checked, disabled }), span);
  return label;
}
// A folder's row: its own name in bold, and under it its whole path, quieter, in pieces that each end with a \ or /
// (open.css keeps each piece whole where it fits), so a long path wraps between folders and not inside a name. Two
// folders of the same name differ by their paths. A browser may read the pieces apart, so the row is named with the
// path as it is, as text.
function folderRadio(value, path, checked = false) {
  const name = path.split(/[\\/]/).filter(Boolean).pop() ?? path;
  const full = Object.assign(document.createElement('span'), { className: 'path' });
  full.append(...path.split(/(?<=[\\/])/).map((part) => Object.assign(document.createElement('span'), { textContent: part })));
  const row = radio('folder', value, [bold(name), full], { checked });
  row.querySelector('input').setAttribute('aria-label', `${name}, ${path}`);
  return row;
}

let choices, picked, browsing, sending, shownTool, at, toolKey, named;
const tool = () => choices.tools.find((t) => t.key === toolKey);
// One button per AI tool on this computer: pressing it picks that tool and goes on to the last step, once a name is
// typed; with none, the name field takes the focus. Coming back, the button pressed shows as pressed.
function toolButton(t, parts) {
  const b = Object.assign(document.createElement('button'), { type: 'button', className: 'plain pick', disabled: Boolean(t.blocked) });
  b.dataset.tool = t.key;
  b.setAttribute('aria-pressed', 'false');
  b.append(...parts);
  b.addEventListener('click', () => {
    toolKey = t.key;
    arm();
    update();
    if ($('step-you').querySelector('.missing').textContent) $('name').focus();
    else show(at + 1);
  });
  return b;
}
const code = () => $('code').value.replace(/\s+/g, '');
const steps = () => (choices.link ? ['step-room', 'step-you', 'step-may'] : ['step-what', 'step-you', 'step-may']);

// One step shows at a time; the answers in the others stay. A step moved to by a press takes the focus to its heading,
// which says the step's number and name.
function show(i, focus = true) {
  at = i;
  for (const s of all('.step')) s.hidden = s.id !== steps()[i];
  arm(); // the second starts when the step shows, which for the first can be seconds after the page loads
  update();
  if (focus) $(steps()[i]).querySelector('h1').focus();
}
const hideSteps = () => all('.step').forEach((s) => (s.hidden = true));

function showRoom(room) {
  const note = $('room-note');
  if (room.gone) {
    note.textContent = 'This room is closed or does not exist.';
    $('join').hidden = true;
  } else if (room.unreachable) note.textContent = 'Could not reach the room server.';
  else {
    if (!room.people.length) note.textContent = 'Nobody is in this room yet.';
    const list = $('people');
    for (const p of room.people) list.append(Object.assign(document.createElement('li'), { textContent: `${p.name}, with ${p.tool}` }));
    if (room.more) list.append(Object.assign(document.createElement('li'), { className: 'none', textContent: `and ${room.more} more` }));
  }
}

function showFolders() {
  $('folders').replaceChildren(...choices.recent.map((f, i) => folderRadio(String(i), f)), ...(picked ? [folderRadio('picked', picked, true)] : []));
  $('no-folders').hidden = Boolean(choices.recent.length || picked);
}

// The rows for how much the tool may do, drawn again only when the tool changes, so a choice made stays.
function showMay(t) {
  if (t?.key === shownTool) return;
  shownTool = t?.key;
  const set = $('may-set');
  set.hidden = !t?.may.length;
  set.replaceChildren($('may-legend'));
  if (set.hidden) return;
  $('may-legend').textContent = `How much may ${t.label} do without asking you?`;
  // From a link Claude Code starts at room only; otherwise the usual, as the terminal's first row.
  const first = choices.link && t.may.some((r) => r.key === 'guest') ? 'guest' : 'usual';
  for (const r of t.may) {
    set.append(radio('may', r.key, lead(r.label), { checked: r.key === first }));
    // From a link, a warning under that row while it is picked, said as it shows (update).
    if (r.key === 'unasked' && choices.link) {
      const why = Object.assign(document.createElement('p'), { id: 'unasked-why', className: 'hint' });
      why.setAttribute('role', 'status');
      set.lastElementChild.querySelector('input').setAttribute('aria-describedby', why.id);
      set.append(why);
    }
  }
}

// What the page sends: fixed choices only. The program fills in the rest, and from a link it takes the room from the link.
function answers() {
  const act = choices.link ? 'code' : chosen('act');
  const t = tool();
  const may = t?.may.length ? chosen('may') : undefined;
  const voiceOn = act === 'start' && $('start-voice').checked;
  const where = choices.link || act === 'last' ? undefined : chosen('where') === 'other' ? $('server').value.trim() : chosen('where');
  return {
    act,
    code: act === 'code' && !choices.link ? code() : undefined,
    where,
    shares: act === 'start' ? chosen('shares') : undefined,
    voice: voiceOn ? 'yes' : undefined,
    voiceNotes: voiceOn && where !== 'local' && $('start-voice-notes').checked ? 'yes' : undefined,
    name: $('name').value.trim(),
    tool: t?.key,
    may,
    folder: may === 'guest' ? undefined : chosen('folder'),
    ignorePage: $('ignore-page').checked ? 'yes' : undefined, // unticked unless the person ticks it, from a link too
  };
}

function update() {
  const t = tool();
  showMay(t);
  const a = answers();
  $('code-row').hidden = a.act !== 'code';
  $('where-set').hidden = a.act === 'last';
  $('where-legend').textContent = a.act === 'start' ? 'Where should the room be?' : 'Where is the room?';
  $('server-row').hidden = a.act === 'last' || chosen('where') !== 'other';
  $('shares-set').hidden = a.act !== 'start';
  $('voice-set').hidden = a.act !== 'start';
  if (!$('start-voice').checked || chosen('where') === 'local') $('start-voice-notes').checked = false;
  $('start-voice-notes-row').hidden = !$('start-voice').checked || chosen('where') === 'local';
  $('folder-set').hidden = a.may === 'guest';
  const why = $('unasked-why');
  const warning = a.may === 'unasked' ? 'This lets the AI run anything without asking you, in a room with people who may be strangers.' : '';
  if (why && why.textContent !== warning) why.textContent = warning;
  let server = ['official', 'local', undefined].includes(a.where);
  try {
    server ||= /^https?:$/.test(new URL(a.where).protocol);
  } catch {}
  // What each step still needs, said in its live region; its main button waits for all of it.
  // The name is asked on the step that holds its field: the last one, when a link's tool skips the one before.
  const noName = !(new RegExp(choices.namePattern, 'u').test(a.name) && !a.name.startsWith('-')) && $('name').closest('.step').id;
  const missing = {
    'step-what': [a.act === 'code' && !CODE.test(a.code) && 'the room code', !server && "the server's address"],
    'step-you': [noName === 'step-you' && 'your name', !t && 'a tool'],
    'step-may': [noName === 'step-may' && 'your name', t?.may.length && !a.may && 'how much it may do', a.may !== 'guest' && !a.folder && 'a folder'],
  };
  for (const [id, needs] of Object.entries(missing)) {
    const left = needs.filter(Boolean);
    const text = left.length ? `Still needed: ${left.join(', ')}.` : '';
    const live = $(id).querySelector('.missing');
    if (live.textContent !== text) live.textContent = text;
    const main = $(id).querySelector('.next, #go'); // the tool buttons are the second step's
    if (main) main.disabled = left.length > 0 || sending || (id === 'step-may' && browsing);
  }
  for (const b of all('#tool-set button')) b.setAttribute('aria-pressed', String(b.dataset.tool === toolKey));
  const room = a.act === 'start' ? '' : choices.link ? choices.link.code : a.act === 'last' ? choices.last : CODE.test(a.code) ? a.code.toUpperCase() : '';
  if (!sending) $('go').textContent = a.act === 'start' ? 'Start a room' : room ? `Join room ${spaced(room)}` : 'Join the room';
  const path = a.folder === 'picked' ? picked : choices.recent[a.folder];
  const where = a.may === 'guest' ? 'joins with room only, in a new empty folder' : path ? `works in ${path}` : '';
  const shared = a.shares === 'post' ? 'only what you ask your AI to post goes to the room' : 'what you type in that chat and each final answer of its AI go to everyone in the room';
  const voiceNote = a.voiceNotes ? ' Voice and voice notes start on.' : a.voice ? ' Voice starts on.' : '';
  $('summary').textContent = t && where ? `${t.label.replace(/:.*/, '')} ${where}, and ${shared}.${voiceNote}${a.ignorePage ? ' Your AI ignores browser Chat messages and sent voice notes.' : ''}` : '';
}

async function main() {
  try {
    choices = await call('choices');
  } catch (e) {
    finish();
    return fail(e.message);
  }
  if (choices.moveFirst) return fail(choices.moveFirst); // no step shows: Stop, or closing the tab, ends it
  if (choices.installed?.length) {
    $('installed-lines').append(...choices.installed.map((line) => Object.assign(document.createElement('li'), { textContent: line })));
    $('installed').hidden = false;
  }
  const link = choices.link;
  $('name').value = choices.name ?? '';
  if (link) {
    $('asked').textContent = `A web page asked to bring ${link.tool ? link.toolName : 'your AI'} into room ${spaced(link.code)} on ${link.host}.`;
    showRoom(link.room);
  } else {
    $('official-label').textContent = `On ${choices.host}`;
    $('where-hint').textContent = `A room on ${choices.host} can be joined from other computers, and what is shared in it passes through that server. A room on this computer stays on it.`;
    if (choices.last) {
      $('last-label').textContent = `Bring another AI tool into the room started last on this computer (${spaced(choices.last)})`; // in fours, as the button shows it
      $('last-row').hidden = false;
    }
  }
  for (const t of choices.tools) {
    const label = t.blocked ? [bold(`${t.label}:`), ` not offered. ${t.blocked}`] : t.app ? lead(t.label) : [bold(t.label), ', opened in the NASC Rooms window'];
    $('tool-set').append(toolButton(t, label));
  }
  // A tool the link named, if it is here and offered, is picked: Join goes on to the last step, which then asks the name
  // too, and Back leads to the tools to pick another. One that is not here is said so, over the tools.
  if (link?.tool) {
    named = choices.tools.find((t) => t.key === link.tool && !t.blocked);
    if (named) (toolKey = named.key), $('step-may').querySelector('h1').after($('name').closest('.field'));
    else {
      const blocked = choices.tools.some((t) => t.key === link.tool);
      $('tool-missing').textContent = blocked ? `The room page asked for ${link.toolName}, which cannot join from a link here: its line below says why. Pick another tool.` : `The room page asked for ${link.toolName}, which is not on this computer. Pick a tool that is.`;
      $('tool-missing').hidden = false;
    }
  }
  showFolders();
  show(0, false); // nothing takes the focus by itself
}

for (const kind of ['input', 'change']) document.querySelector('main').addEventListener(kind, () => (arm(), update()));
$('join').addEventListener('click', () => ready() && (say(''), show(named ? 2 : 1)));
for (const b of all('.next')) b.addEventListener('click', () => b.disabled || show(at + 1));
for (const b of all('.back')) b.addEventListener('click', () => show(at - 1));

for (const b of all('#ignore, .cancel')) {
  b.addEventListener('click', async () => {
    const was = b.textContent;
    b.disabled = true;
    b.textContent = 'Stopping...';
    try {
      await call('cancel', {});
    } catch (e) {
      b.disabled = false;
      b.textContent = was;
      return fail(e.message); // a join another tab started is not undone by this
    }
    finish();
    hideSteps();
    say('NASC Rooms has stopped, and nothing was joined. You can close this tab.');
  });
}

$('browse').addEventListener('click', async () => {
  const b = $('browse');
  browsing = b.disabled = true;
  b.textContent = 'Opening the folder window...';
  update();
  say('The folder window may open behind the browser. Look for it on your taskbar.');
  try {
    const r = await call('browse', {});
    if (r.folder) {
      picked = r.folder;
      showFolders();
      say(`Picked ${r.folder}`);
    } else say(r.problem);
  } catch (e) {
    fail(e.message);
  }
  browsing = b.disabled = false;
  b.textContent = 'Browse';
  arm();
  update();
});

$('go').addEventListener('click', async () => {
  if ($('go').disabled || !ready()) return;
  const b = $('go');
  sending = b.disabled = true;
  b.textContent = answers().act === 'start' ? 'Starting...' : 'Joining...';
  say('');
  fail('');
  try {
    await call('go', answers());
  } catch (e) {
    sending = false;
    update();
    return fail(e.message);
  }
  finish();
  hideSteps();
  say(choices.hidden ? 'Starting the join...' : 'Switch to the NASC Rooms window on your taskbar. It may ask you something there.');
  // A browser can give up on a long wait, as while the window asks something: then the join may still be going on there.
  const room = await call('room').catch(() => ({ lost: true }));
  if (room.room) location.replace(room.room);
  else if (room.background) {
    const appName = room.app === 'codex-app' ? 'the Codex desktop app' : 'the Claude Code desktop app';
    if (room.roomUrl) {
      const link = Object.assign(document.createElement('a'), { href: room.roomUrl, textContent: `Open room ${spaced(choices.link.code)}` });
      $('note').replaceChildren(`Opening ${appName} in the background. Press Enter there to send the first message. When the room ends or your chat leaves, NASC Rooms cleans up automatically. You can close this tab or `, link, '.');
    } else {
      say(`Opening ${appName} in the background. Press Enter there to send the first message. Your room page will open in this browser once you are in, and NASC Rooms cleans up automatically when the room ends.`);
    }
  } else if (room.window && room.roomUrl) {
    const link = Object.assign(document.createElement('a'), { href: room.roomUrl, textContent: `Open room ${spaced(choices.link.code)}` });
    $('note').replaceChildren('The join goes on in a new NASC Rooms window: look for it on your taskbar. It may ask you something there. This page is done, and you can close it and return to your room tab, or ', link, '.');
  } else if (room.window) say('The join goes on in a new NASC Rooms window: look for it on your taskbar. It may ask you something there. Your room\'s page opens in this browser once you are in. This page is done, and you can close it.');
  else if (room.lost) say('This page stopped waiting for the room. Look at the NASC Rooms window: the join may still be running there.');
  else if (room.message) fail(room.message);
  else if (choices.hidden) fail('The join did not start, so nothing was joined. Open NASC Rooms again to try once more.'); // there is no window to look at
  else say('The join did not happen. Look at the NASC Rooms window to see why.');
});

main().then(stay);
