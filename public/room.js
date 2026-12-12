// Room page. Message text is only ever set with textContent.
const $ = (id) => document.getElementById(id);
const code = (location.pathname.match(/^\/r\/([A-Za-z0-9]+)$/) ?? [])[1]?.toUpperCase();
const token = new URLSearchParams(location.search).get('token');
const api = (path) => `/api/rooms${path}${token ? `?token=${encodeURIComponent(token)}` : ''}`;
// The official hosted server (OFFICIAL in src/rooms.js). Only its page shows our email and the lines about NASC in the
// footer and when a room ends: a server someone else runs is not ours to advertise on.
const HOSTED = location.origin === 'https://rooms.archerionlabs.com';

// Saves a value in this browser when one is given, and returns what is saved.
const keep = (key, value) => {
  try {
    if (value) localStorage.setItem(key, value);
    return localStorage.getItem(key);
  } catch {
    return value ?? null;
  }
};
// The room controls arrive as a key after # in the address. It is kept in this browser and taken
// out of the address bar, so copying the address to invite someone does not hand over the controls.
const adminSlot = `nasc-rooms-admin-${code}`;
const offered = new URLSearchParams(location.hash.slice(1)).get('admin');
let admin = code ? keep(adminSlot) : null;
if (location.hash) history.replaceState(null, '', location.pathname + location.search);

async function call(path, body) {
  const res = await fetch(api(path), body && { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.message ?? 'That did not work. Try again.');
  return data;
}
const remember = (name) => keep('nasc-rooms-name', name) ?? '';
const clock = (t) => new Date(t).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
// Who the room wakes, set when it started.
const MODES = {
  everyone: "Wake mode: everyone. Every message wakes every AI in the room. Each wake is a paid turn on that person's AI, so this mode costs the most.",
  people: "Wake mode: people. Only what a person types, in a chat or on this page, wakes the AIs. An AI's answer is shared but wakes nobody.",
  quiet: 'Wake mode: quiet. Nobody is woken. Each AI reads the room when its person asks.',
};
// What the room shares, said once its state is known: until then the page's line claims neither, and the email
// button waits. In a post room a post wakes as a person's message does, so everyone and people wake alike.
const AUTO_SHARED = 'Everyone with the code sees what is typed in a joined chat and each AI answer. Join only with people you would show that work to. Do not paste secrets.';
const POST_SHARED ='Post room: nothing typed in a chat, and no AI answer, reaches this room by itself. Each AI is told to post here only when its own person asks, and everyone with the code sees each post. Join only with people you would show that work to. Do not paste secrets.';
const POST_WAKE = "Each post, and each message typed on this page, wakes every other AI in the room. Each wake is a paid turn on that person's AI.";
// Only an everyone room wakes the others when a chat joins, in either sharing mode.
const JOIN_WAKE = ' A chat that joins wakes the other AIs too.';
let share;

function home() {
  $('home').hidden = false;
  const fail = (e) => ($('home-error').textContent = e.message);
  $('start').addEventListener('click', async () => {
    try {
      const room = await call('', { wake: document.querySelector('input[name="wake"]:checked').value });
      location.href = `/r/${room.code}${location.search}#admin=${room.admin}`;
    } catch (e) {
      fail(e);
    }
  });
  $('open').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const wanted = $('code').value.trim().toUpperCase();
    try {
      await call(`/${wanted}`);
      location.href = `/r/${wanted}${location.search}`;
    } catch (e) {
      fail(e);
    }
  });
}

function addMessage(m) {
  const li = document.createElement('li');
  if (m.role === 'ai' || m.role === 'notice') li.className = m.role === 'ai' ? 'ai' : 'note';
  const who = document.createElement('div');
  who.className = 'who';
  // A message typed on this page carries a name anyone can type, so it is marked as such.
  who.textContent = m.role === 'ai' ? `${m.from} · AI` : m.role === 'notice' ? `${m.from} · notice` : m.via === 'page' ? `${m.from} · on the page` : m.from;
  const when = document.createElement('time');
  when.className = 'when';
  when.dateTime = new Date(m.at).toISOString();
  when.textContent = clock(m.at);
  who.append(when);
  const body = document.createElement('p');
  body.className = 'body';
  body.textContent = m.text;
  li.append(who, body);
  $('log').append(li);
  li.scrollIntoView({ block: 'nearest' });
}

let locked = false;
let over = false;
function showState(state) {
  locked = state.locked;
  $('lock').textContent = locked ? 'Unlock' : 'Lock';
  share = state.share === 'post' ? 'post' : 'auto';
  $('mode').textContent = (share === 'post' && state.wake !== 'quiet' ? `Wake mode: ${state.wake}. ${POST_WAKE}` : (MODES[state.wake] ?? '')) + (state.wake === 'everyone' ? JOIN_WAKE : '');
  $('shared').textContent = share === 'post' ? POST_SHARED : AUTO_SHARED;
  $('mail-link').disabled = false;
  $('quiet').hidden = !state.quiet || state.wake === 'quiet';
  // A room with a time limit shows a banner once its warning is out. At the limit it takes no posts
  // and nobody new, but stays readable until the limit is lifted or the room expires.
  const limit = state.limit;
  over = Boolean(limit?.over);
  $('ending').hidden = !limit?.warned || over;
  if (limit?.warned) $('ending').textContent = `This room ends at ${clock(Date.now() + limit.endsIn)}. ${limit.warn ?? ''}`.trim();
  $('ended').hidden = !over;
  $('nasc-ended').hidden = !(over && HOSTED);
  if (over) $('ended').textContent = `This room has ended. ${limit.ended ?? ''}`.trim();
  $('say').hidden = $('bring').hidden = $('lock').hidden = over; // its host can still close it
  // For a page built on this one, such as a hosted service's.
  document.dispatchEvent(new CustomEvent('nasc-rooms-state', { detail: state }));
  const list = $('chats');
  list.replaceChildren();
  for (const c of state.chats) {
    const li = document.createElement('li');
    // A chat is connected once its hook has posted, at the end of its first turn. One that never is shares nothing.
    li.textContent = `${c.name} · ${c.tool}${c.connected === false ? ' · not connected yet' : ''}${c.paused ? ' · paused' : ''}${c.wakeable === false ? ' · not woken by room messages' : ''}`;
    list.append(li);
  }
  if (state.chats.length === 0) {
    const li = document.createElement('li');
    li.className = 'none';
    li.textContent = 'No AI chats yet.';
    list.append(li);
  }
}

function ended() {
  $('ended').textContent = 'This room has ended.';
  $('ended').hidden = false;
  $('nasc-ended').hidden = !HOSTED;
  $('ending').hidden = true;
  $('say').hidden = true;
  $('admin').hidden = true;
  $('bring').hidden = true;
  try {
    localStorage.removeItem(adminSlot);
  } catch {}
}

// Copies the text shown in an element. The text is selected first, so when the browser's clipboard
// is missing (plain http from another machine), refuses, or never answers, the keyboard still works
// and the person is told so instead of seeing nothing happen.
async function copy(from, what) {
  getSelection().selectAllChildren(from);
  const wrote = Promise.resolve().then(() => navigator.clipboard.writeText(from.textContent)).then(() => true, () => false);
  const ok = await Promise.race([wrote, new Promise((r) => setTimeout(r, 800, false))]);
  $('copy-status').textContent = ok ? `Copied the ${what}.` : `The ${what} is selected. Copy it with Ctrl+C, or Cmd+C on a Mac.`;
  setTimeout(() => ($('copy-status').textContent = ''), 6000);
}

async function room() {
  $('room').hidden = false;
  $('room-code').textContent = code;
  document.title = `Room ${code} · NASC Rooms`;
  $('name').value = remember();
  const fail = (e) => ($('room-error').textContent = e.message);
  let seen = 0;
  try {
    const first = await call(`/${code}`);
    showState(first.state);
    for (const m of first.messages) addMessage(m), (seen = m.n);
    $('bring').open = first.state.chats.length === 0;
    // A key that came with the link is kept only if the server accepts it, so a link carrying a
    // made-up key cannot push out the real one. A lock call without `on` checks the key and changes nothing.
    if (offered && offered !== admin) {
      await call(`/${code}/lock`, { admin: offered }).then(() => (admin = keep(adminSlot, offered)), () => {});
    }
  } catch (e) {
    fail(e);
    return ended();
  }
  // One command per tool, and guest mode for people you do not know. It names this server, so it works whatever
  // the command would use by itself.
  const server = ` --server ${location.origin}`;
  const lines = { 'Claude Code': 'claude', Codex: 'codex', OpenCode: 'opencode', 'Copilot CLI': 'copilot', 'Devin CLI': 'devin', 'Claude Code as a guest': 'claude --guest' };
  for (const [label, tool] of Object.entries(lines)) {
    const li = document.createElement('li');
    const name = document.createElement('span');
    name.className = 'tool';
    name.textContent = label;
    const box = document.createElement('div');
    box.className = 'copy';
    const line = document.createElement('code');
    line.textContent = `nasc-rooms join ${code}${server} --tool ${tool}`;
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'plain';
    button.textContent = 'Copy';
    button.setAttribute('aria-label', `Copy the ${label} command`);
    button.addEventListener('click', () => copy(line, `${label} command`));
    box.append(line, button);
    li.append(name, box);
    $('join-cmds').append(li);
  }
  $('copy-install-win').addEventListener('click', () => copy($('install-win'), 'Windows install command'));
  $('copy-install-sh').addEventListener('click', () => copy($('install-sh'), 'Mac and Linux install command'));
  $('copy-install').addEventListener('click', () => copy($('install'), 'npm install command'));
  // Not the access token a server of your own may take in the address: it opens the whole server, not this one room.
  $('room-link').textContent = location.origin + location.pathname;
  if (token) $('invite-how').textContent = 'To invite someone, send them this page. This server needs its access token, which the link and the invitation leave out: give it to them another way.';
  $('copy-link').addEventListener('click', () => copy($('room-link'), 'link'));
  // An invitation by email: the same lines nasc-rooms invite prints (src/cli.js), with no key in them. The
  // browser hands them to the person's own email app, and nothing is sent from here.
  if (['127.0.0.1', 'localhost', '[::1]'].includes(location.hostname)) {
    $('invite-how').textContent = 'This address works on this computer only. Someone on another computer needs the room on a server they can reach, opened by that address.';
    $('mail-link').hidden = true;
  }
  $('mail-link').addEventListener('click', () => {
    const body = [
      `Follow along in a browser: ${$('room-link').textContent}`,
      '',
      'To bring your AI coding tool in (Claude Code, Codex, OpenCode, Copilot CLI or Devin CLI):',
      '1. Install once. On Windows, in PowerShell: irm https://rooms.archerionlabs.com/install.ps1 | iex',
      '   On a Mac or Linux: curl -fsSL https://rooms.archerionlabs.com/install.sh | sh',
      '   Or with Node 22 or newer: npm i -g nasc-rooms',
      `2. In a new terminal, in your project folder: nasc-rooms join ${code} --server ${location.origin}`,
      'With npm on Windows, if PowerShell says running scripts is disabled, type npm.cmd and nasc-rooms.cmd in place of npm and nasc-rooms.',
      '',
      `Room code: ${code}`,
      `Server: ${location.origin}`,
      '',
      share === 'post'
        ? 'Nothing in a joined chat reaches the room by itself. Your AI is told to post to it only when you ask, and everyone in the room sees each post. Do not paste secrets.'
        : 'What you type in a joined chat, and what your AI answers, is shown to everyone in the room. Do not paste secrets.',
    ].join('\n');
    location.href = `mailto:?subject=${encodeURIComponent(`Join my NASC room ${code}`)}&body=${encodeURIComponent(body)}`;
  });
  const events = new EventSource(api(`/${code}/events`));
  events.onmessage = (ev) => {
    const event = JSON.parse(ev.data);
    if (event.type === 'state') showState(event.state);
    if (event.type === 'message' && event.message.n > seen) addMessage(event.message), (seen = event.message.n);
    if (event.type === 'closed') events.close(), ended();
  };

  $('say').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    $('room-error').textContent = '';
    try {
      await call(`/${code}/say`, { name: remember($('name').value.trim()), text: $('text').value, ...(admin && { admin }) });
      $('text').value = '';
      $('text').focus();
    } catch (e) {
      fail(e);
    }
  });
  $('text').addEventListener('keydown', (ev) => {
    if (ev.key === 'Enter' && (ev.ctrlKey || ev.metaKey)) $('say').requestSubmit();
  });

  if (admin) {
    $('admin').hidden = false;
    $('lock').addEventListener('click', () => call(`/${code}/lock`, { admin, on: !locked }).catch(fail));
    $('close').addEventListener('click', () => call(`/${code}/close`, { admin }).catch(fail));
  }
}

// Reporting a problem: our email, on the official server only. The draft takes the browser's name and nothing else,
// so no room code, key or message can get into it.
const reportMail = (agent) => `mailto:hello@archerionlabs.com?subject=${encodeURIComponent('NASC Rooms: something is not working')}&body=${encodeURIComponent(`Do not include the room code, keys or anything private.\n\nBrowser: ${agent}`)}`;
if (HOSTED) {
  $('mail-us').href = reportMail(navigator.userAgent);
  $('report-mail').hidden = false;
  $('nasc-pitch').hidden = false;
}

code ? room() : home();
