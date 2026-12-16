// Room page. Message text is only ever set with textContent.
const $ = (id) => document.getElementById(id);
const code = (location.pathname.match(/^\/r\/([A-Za-z0-9]+)$/) ?? [])[1]?.toUpperCase();
const token = new URLSearchParams(location.search).get('token');
const api = (path) => `/api/rooms${path}${token ? `?token=${encodeURIComponent(token)}` : ''}`;
// The official hosted server (OFFICIAL in src/rooms.js). Only its page shows our email and the lines about NASC in the
// footer and when a room ends: a server someone else runs is not ours to advertise on.
const HOSTED = location.origin === 'https://rooms.archerionlabs.com';
// The tools a room page's buttons name, by the names NASC Rooms takes in a link (LINK_TOOLS in src/link.js), and their labels.
const LAUNCH = { claude: 'Claude Code', codex: 'Codex', opencode: 'OpenCode', copilot: 'Copilot CLI', devin: 'Devin CLI', 'codex-app': 'The Codex desktop app', 'claude-app': 'The Claude Code desktop app' };
// The system this browser says it runs on: windows, mac, linux, or mobile for a phone or tablet; undefined when it says
// nothing this knows, as ChromeOS. An iPad says Macintosh, and has a touch screen.
function systemOf({ userAgent = '', platform = '', userAgentData, maxTouchPoints = 0 } = {}) {
  const said = `${userAgentData?.platform ?? ''} ${platform} ${userAgent}`;
  if (/android|iphone|ipad|ipod/i.test(said) || (/mac/i.test(said) && maxTouchPoints > 1)) return 'mobile';
  if (/\bwin/i.test(said)) return 'windows';
  if (/mac/i.test(said)) return 'mac';
  if (/linux|x11/i.test(said) && !/cros/i.test(said)) return 'linux';
}
// A computer, not a phone or tablet: Windows, a Mac or Linux.
const desktop = (nav = {}) => ['windows', 'mac', 'linux'].includes(systemOf(nav));
// After a press of a Start your AI button: show('handed') once the browser seems to have handed the link to a program,
// which it shows by this window losing focus or this page being hidden, and show('nothing') when neither came within
// `wait` ms. A sign that comes later, up to `late` ms, still shows 'handed'; after that a lost focus is the person's
// own doing. Returns what stops the watch.
function watchPress(win, doc, show, { wait = 2500, late = 20_000, clock = globalThis } = {}) {
  let handed = false;
  const sign = () => {
    if (handed) return;
    handed = true;
    show('handed');
  };
  const hidden = () => doc.hidden && sign();
  const stop = () => {
    clock.clearTimeout(soon);
    clock.clearTimeout(end);
    win.removeEventListener('blur', sign);
    doc.removeEventListener('visibilitychange', hidden);
  };
  win.addEventListener('blur', sign);
  doc.addEventListener('visibilitychange', hidden);
  const soon = clock.setTimeout(() => handed || show('nothing'), wait);
  const end = clock.setTimeout(stop, late);
  return stop;
}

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
const askedTab = /^#[a-z-]+$/.test(location.hash) ? location.hash.slice(1) : null; // a link to a tab, as #chat, or a part, as #download
let admin = code ? keep(adminSlot) : null;
if (location.hash) history.replaceState(null, '', location.pathname + location.search);

// Tabs over the sections of `box` that carry data-tab, the tab's label, put in `place`, the page's header. A section's
// data-name, or else its id, is its tab's name, which a link's #name opens too. Without this script there are no tabs
// and every section shows, one under the other. The arrow keys, Home and End move along the tabs, and a tab shows its
// section as it takes the focus. news() counts something new on a tab not shown and says so politely; the
// count goes when the tab is opened. Nothing about the tabs is stored.
let tabsNow;
function tabs(box, label, wanted, place) {
  const bar = Object.assign(document.createElement('div'), { className: 'tabs' });
  bar.setAttribute('role', 'tablist');
  bar.setAttribute('aria-label', label);
  const told = Object.assign(document.createElement('p'), { className: 'sr' });
  told.setAttribute('role', 'status');
  const all = [...box.children].filter((panel) => panel.dataset.tab).map((panel) => {
    const name = panel.dataset.name ?? panel.id;
    const tab = Object.assign(document.createElement('button'), { type: 'button', id: `tab-${name}` });
    const count = Object.assign(document.createElement('span'), { className: 'count', hidden: true });
    tab.append(panel.dataset.tab, count);
    tab.setAttribute('role', 'tab');
    tab.setAttribute('aria-controls', panel.id);
    panel.setAttribute('role', 'tabpanel');
    panel.setAttribute('aria-labelledby', tab.id);
    panel.tabIndex = 0;
    const t = { name, tab, panel, count, n: 0 };
    tab.addEventListener('click', () => pick(t.name, false, true));
    return t;
  });
  let shown;
  // Shows the tab of that name, if there is one, and says whether it did. `focus`: the person moved to it by a key or a
  // link on the page, so it takes the focus. `person`: they picked it, by those or a click, so a section that starts off
  // the screen is brought up under the header.
  function pick(name, focus, person = focus) {
    const t = all.find((x) => x.name === name);
    if (!t) return false;
    shown = t;
    document.documentElement.dataset.tab = t.name; // for room.css, which lays Chat out as a messaging app
    for (const x of all) {
      x.tab.setAttribute('aria-selected', String(x === t));
      x.tab.tabIndex = x === t ? 0 : -1;
      x.panel.hidden = x !== t;
    }
    t.n = 0;
    t.count.hidden = true;
    if (focus) t.tab.focus();
    const top = person && t.panel.getBoundingClientRect().top;
    if (person && (top < place.getBoundingClientRect().bottom || top > innerHeight)) t.panel.scrollIntoView({ block: 'start' });
    return true;
  }
  bar.addEventListener('keydown', (ev) => {
    const i = Math.max(0, all.findIndex((x) => x.tab === document.activeElement));
    const to = { ArrowRight: i + 1, ArrowLeft: i - 1, Home: 0, End: all.length - 1 }[ev.key];
    if (to === undefined) return;
    ev.preventDefault();
    pick(all[(to + all.length) % all.length].name, true);
  });
  bar.append(...all.map((x) => x.tab));
  place.append(bar, told);
  pick(wanted) || pick(all[0].name);
  return {
    pick,
    news(name) {
      const t = all.find((x) => x.name === name);
      if (t === shown) return;
      t.n++;
      t.count.hidden = false;
      t.count.replaceChildren(String(t.n), Object.assign(document.createElement('span'), { className: 'sr', textContent: ' new' }));
      told.textContent = `${t.panel.dataset.tab}: ${t.n} new.`;
    },
    // A quiet note after a tab's label, such as how many AI chats the room has, read as part of its name.
    note(name, text) {
      const t = all.find((x) => x.name === name);
      t.quiet ??= Object.assign(document.createElement('span'), { className: 'quiet' });
      t.count.before(t.quiet);
      t.quiet.replaceChildren(...(text ? [Object.assign(document.createElement('span'), { className: 'sr', textContent: ', ' }), text] : []));
    },
  };
}
// A link to #name opens that tab, or, for a part of one, as #download, the tab it is in with that part brought into
// view. True when there was such a tab or part.
function goTo(name, person) {
  if (tabsNow?.pick(name, person)) return true;
  const part = /^[a-z-]+$/.test(name ?? '') ? document.getElementById(name) : null;
  const panel = part?.closest('[role="tabpanel"]');
  if (!part || (panel && !tabsNow.pick(panel.dataset.name ?? panel.id, false, person))) return false;
  if (part.id === 'download') part.hidden = false;
  sizeHead(); // as the page opens, before the header was first measured
  part.scrollIntoView({ block: 'start' });
  // Followed by the person, the focus goes with them, not left on a link that may be hidden now.
  if (person) (part.hasAttribute('tabindex') || (part.tabIndex = -1), part.focus({ preventScroll: true }));
  return true;
}
// A link to #name on this page, such as Download NASC Rooms, goes there; the address keeps no #.
addEventListener('hashchange', () => goTo(location.hash.slice(1), true) && history.replaceState(null, '', location.pathname + location.search));
// The header stays at the top of the window, so what the page scrolls to, a focused control or a #name, stops under it
// and not behind it: the page's scroll-padding-top follows the header's height (room.css).
const sizeHead = () => document.documentElement.style.setProperty('--head', `${$('top').offsetHeight}px`);
new ResizeObserver(sizeHead).observe($('top'));
// The same for the top of the voice notes, which stays in view as they scroll on Chat: a Copy button reached by Tab stops
// under it.
new ResizeObserver(() => $('notes').style.setProperty('--notes-head', `${$('notes-head').offsetHeight}px`)).observe($('notes-head'));

// Keeps `scroller` at its end while the person is there, as `list` grows, as anything else in the scroller changes, or as
// the scroller changes size, as when Chat opens. Scrolled up, they keep their place, and `button` shows when something
// new comes to take them back down, and hands the focus to the scroller. Only the person's own scrolling moves them off
// the end: the first scroll to where toEnd moved the scroller is its own, even when it arrives after the scroller shrank.
// The button's own showing and hiding, which may sit inside the scroller, is no change to follow. In a window too short
// to pin, the list does not scroll and the page does: the end is then the page's end, where the newest is brought into
// view, and once the list scrolls again, a person who was reading higher up keeps that message and gets the button.
function follow(scroller, list, button) {
  let down = true;
  let aimed = null;
  let reading = null;
  const paged = () => getComputedStyle(scroller).overflowY === 'visible'; // room.css scrolls it only where Chat is pinned
  let wasPaged = paged();
  const toEnd = () => {
    const was = scroller.scrollTop;
    down = true;
    scroller.scrollTop = scroller.scrollHeight;
    if (scroller.scrollTop !== was) aimed = scroller.scrollTop; // only a move has a scroll event to come
  };
  const show = (on) => button.hidden === !on || (button.hidden = !on);
  scroller.addEventListener('scroll', () => {
    if (wasPaged) return; // a list that did not scroll until now: the browser putting back the place it last had
    if (scroller.scrollTop === aimed) return void (aimed = null); // toEnd's own, once: a later scroll there is someone's
    down = scroller.scrollTop + scroller.clientHeight >= scroller.scrollHeight - 40;
    if (down) show(false);
  });
  addEventListener('scroll', () => {
    const page = document.scrollingElement;
    if (!scroller.offsetParent || !paged()) return;
    down = page.scrollTop + page.clientHeight >= page.scrollHeight - 40;
    reading = down ? null : [...list.children].find((item) => item.getBoundingClientRect().bottom > 0) ?? null;
  });
  new MutationObserver((changes) => {
    changes = changes.filter((c) => !button.parentElement.contains(c.target));
    if (!changes.length) return;
    const added = changes.some((c) => c.target === list && c.addedNodes.length);
    if (scroller.offsetParent && paged()) return void (added && down && document.scrollingElement.scrollTo(0, document.scrollingElement.scrollHeight));
    if (down) toEnd();
    else if (added) show(true);
  }).observe(scroller, { childList: true, subtree: true, characterData: true, attributes: true });
  new ResizeObserver(() => {
    const now = paged();
    if (!now && down) toEnd();
    else if (!now && wasPaged) reading?.scrollIntoView({ block: 'start' }), show(true);
    wasPaged = now;
  }).observe(scroller);
  button.addEventListener('click', () => (toEnd(), show(false), scroller.focus({ preventScroll: true })));
}

async function call(path, body) {
  const res = await fetch(api(path), body && { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.message ?? 'That did not work. Try again.');
  return data;
}
// Kept in this browser for every room (`keep`, localStorage; the page works without it): the name, push to talk, the
// answer to Transcribe my voice in rooms? and the long notices already seen. The name goes out only on what it names.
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
const AUTO_SHARED = 'Everyone with the code sees what is typed in a joined chat and each AI answer. Anyone here can save a copy. Join only with people you would show that work to. Do not paste secrets.';
const POST_SHARED ='Post room: nothing typed in a chat, and no AI answer, reaches this room by itself. Each AI is told to post here only when its own person asks, and everyone with the code sees each post. Anyone here can save a copy. Join only with people you would show that work to. Do not paste secrets.';
const POST_WAKE = "Each post, and each message typed on this page, wakes every other AI in the room. Each wake is a paid turn on that person's AI.";
// Only an everyone room wakes the others when a chat joins, in either sharing mode.
const JOIN_WAKE = ' A chat that joins wakes the other AIs too.';
let share;

// Download NASC Rooms: hidden until a Start your AI button seems not to open NASC Rooms, or the person asks for it.
// Keeps only this computer's own download prominent and folds the others under Other systems.
let stopLaunch;
let downloadFrom = null;
function setupDownload() {
  const box = $('download');
  const system = systemOf(navigator);
  const items = [...box.querySelectorAll('#downloads > li[data-system]')];
  const mine = items.find((li) => li.dataset.system === system);
  if (system) {
    const other = document.createElement('details');
    other.className = 'bring';
    const list = Object.assign(document.createElement('ul'), { className: 'cmds' });
    list.append(...items.filter((li) => li !== mine));
    other.append(Object.assign(document.createElement('summary'), { textContent: mine ? 'Other systems' : 'Downloads for a computer' }), list);
    $('downloads').after(other);
    $('downloads').hidden = !mine;
    $('download-phone').hidden = system !== 'mobile';
  }
  box.hidden = true;
  $('download-hide').hidden = false;
  // Interacting inside Download cancels any running button watch so a blur (clicking a download or switching windows)
  // never touches the status line while the person is installing.
  for (const ev of ['click', 'focusin']) box.addEventListener(ev, () => stopLaunch?.());
  $('download-hide').addEventListener('click', () => {
    box.hidden = true;
    const back = [
      downloadFrom,
      ...document.querySelectorAll('#launch a'),
      ...document.querySelectorAll('#connect a[href="#download"]'),
      $('terminal')?.querySelector('summary'),
      document.querySelector('#home-download a'),
      document.querySelector('[role="tab"][aria-selected="true"]'),
    ].find((el) => el?.offsetParent);
    back?.focus();
  });
  for (const link of document.querySelectorAll('a[href="#download"]')) {
    link.addEventListener('click', (ev) => {
      ev.preventDefault();
      stopLaunch?.();
      downloadFrom = link;
      goTo('download', true);
    });
  }
}

function home() {
  $('home').hidden = false;
  $('home-download').after($('download'));
  setupDownload();
  tabsNow = tabs($('home-tabs'), 'Start a room or join one', askedTab, $('top'));
  goTo(askedTab);
  const fail = (e) => ($('home-error').textContent = e.message);
  const syncHomeVoice = () => {
    const on = $('home-voice').checked;
    if (!on) $('home-voice-notes').checked = false;
    $('home-voice-notes-row').hidden = !on || !HOSTED;
  };
  $('home-voice').addEventListener('change', syncHomeVoice);
  syncHomeVoice();
  $('start-room').addEventListener('click', async () => {
    try {
      const voiceOn = $('home-voice').checked;
      const transcribeOn = voiceOn && HOSTED && $('home-voice-notes').checked;
      const room = await call('', {
        wake: document.querySelector('input[name="wake"]:checked').value,
        ...(voiceOn && { voice: true }),
        ...(transcribeOn && { transcribe: true }),
      });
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

// Align your own messages and your own AI on the left; other people and their AIs on the right.
function isMine(m, myName) {
  if (!myName || m.role === 'notice') return false;
  const me = String(myName).trim().toLowerCase();
  if (!me) return false;
  const from = String(m.from ?? '').trim().toLowerCase();
  if (m.role === 'ai') {
    const cut = from.lastIndexOf("'s ");
    if (cut < 0) return false;
    const owner = from.slice(0, cut);
    return owner === me || owner.replace(/\s*\(\d+\)$/, '') === me;
  }
  return from === me || from.replace(/\s*\(\d+\)$/, '') === me;
}
function applyMessageSide(li, myName) {
  if (li.dataset.role === 'notice') return;
  const hasName = Boolean(String(myName ?? '').trim());
  const mine = hasName && isMine({ from: li.dataset.from, role: li.dataset.role }, myName);
  li.classList.toggle('mine', mine);
  li.classList.toggle('other', hasName && !mine);
}
function syncMessageSides() {
  const myName = $('name').value.trim();
  for (const li of $('log').children) applyMessageSide(li, myName);
}

const roomMessages = [];
function formatTranscript(roomCode, messages, notes) {
  const lines = [`# NASC Room ${roomCode}`, '', `Saved ${new Date().toISOString()}`, ''];
  if (messages.length) {
    lines.push('## Conversation', '');
    for (const m of messages) {
      const role = m.role === 'ai' ? 'AI' : m.role === 'notice' ? 'notice' : m.via === 'page' ? 'person, on the page' : 'person';
      const when = m.at ? new Date(m.at).toISOString() : '';
      lines.push(`### ${m.from} (${role})${when ? ` [${when}]` : ''}`, '', String(m.text ?? ''), '');
    }
  }
  if (notes.length) {
    lines.push('## Voice notes', '');
    for (const n of notes) {
      const when = n.at ? new Date(n.at).toISOString() : '';
      const voiceTag = n.voice ? `, voice ${n.voice}` : '';
      lines.push(`### Note ${n.n}: ${n.from}${voiceTag}${when ? ` [${when}]` : ''}`, '', String(n.text ?? ''), '');
    }
  }
  return lines.join('\n').trimEnd() + '\n';
}
function updateSaveCopy() {
  const btn = $('save-copy');
  if (!btn) return;
  const has = roomMessages.length > 0 || noteItems.size > 0;
  btn.hidden = !has;
  $('save-pitch').hidden = !has || !HOSTED;
}

function addMessage(m) {
  roomMessages.push(m);
  const li = document.createElement('li');
  if (m.role === 'ai' || m.role === 'notice') li.className = m.role === 'ai' ? 'ai' : 'note';
  li.dataset.from = m.from;
  li.dataset.role = m.role;
  applyMessageSide(li, $('name').value.trim());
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
  $('log').append(li); // follow() keeps it in view if the person is at the end
  updateSaveCopy();
}

let locked = false;
let over = false;
let wakeMode = 'everyone';
let roomIgnorePage = false;
let allIgnorePage = false;
function showState(state) {
  locked = state.locked;
  roomIgnorePage = state.ignorePage === true;
  wakeMode = state.wake;
  $('lock').textContent = locked ? 'Unlock' : 'Lock';
  $('page-chat-switch').textContent = roomIgnorePage ? 'Allow browser chat' : 'Block browser chat';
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
  // A room that has ended takes nobody new and no posts; its host can still close it.
  if (over) stopLaunch?.();
  $('say').hidden = $('lock').hidden = $('page-chat-switch').hidden = $('connect').hidden = $('invite').hidden = over;
  // For a page built on this one, such as a hosted service's.
  document.dispatchEvent(new CustomEvent('nasc-rooms-state', { detail: state }));
  const list = $('chats');
  list.replaceChildren();
  for (const c of state.chats) list.append(Object.assign(document.createElement('li'), { textContent: `${c.name} · ${c.tool}${chatNotes(c).map((n) => ` · ${n}`).join('')}` }));
  // The same, short, over the message box on Chat, so a person typing there sees why an AI may not answer.
  const noted = state.chats.filter((c) => chatNotes(c).length);
  $('chat-ais').textContent = state.chats.length ? `${state.chats.length} AI ${state.chats.length === 1 ? 'chat' : 'chats'}${noted.map((c, i) => `${i ? ';' : ':'} ${c.name} · ${c.tool} ${chatNotes(c).join(', ')}`).join('')}.` : 'No AI chats yet.';
  allIgnorePage = state.chats.length > 0 && state.chats.every((c) => c.ignorePage === true);
  $('chat-ignore-note').hidden = over || (!roomIgnorePage && !allIgnorePage);
  if (roomIgnorePage) {
    $('chat-ignore-text').textContent = 'Browser chat is blocked for AIs in this room. Messages typed here appear in the log but will not reach or wake AIs.';
    $('chat-ignore-allow').hidden = !admin;
  } else if (allIgnorePage) {
    $('chat-ignore-text').textContent = 'Every AI in this room joined with Ignore browser chat on. Messages typed here appear in the log but will not reach or wake those AIs. Rejoin with "Ignore browser chat" unchecked so they can read this tab.';
    $('chat-ignore-allow').hidden = true;
  }
  if (state.chats.length === 0) {
    const li = document.createElement('li');
    li.className = 'none';
    li.textContent = 'No AI chats yet.';
    list.append(li);
  }
  tabsNow.note('start', state.chats.length ? `${state.chats.length} AI` : '');
  // Room pages following the room live, this one included. Plain text and no live region, so a screen reader is not
  // interrupted each time it changes.
  $('watching').textContent = `${state.watching} ${state.watching === 1 ? 'page' : 'pages'} watching`;
  showVoice(state);
  // Plain text, no live region, so a screen reader is not told after every clip.
  $('notes-used').hidden = !state.voiceNotes;
  if (state.voiceNotes) $('notes-used').textContent = notesUsed(state.voiceNotes);
}
// What a chat's line in the room says about it. A chat is connected once its hook has posted, at the end of its first turn;
// one that never is shares nothing. One whose join chose so never reads what is typed here, so a person typing here
// knows why its AI does not answer.
const chatNotes = (c) => [c.connected === false && 'not connected yet', c.paused && 'paused', c.wakeable === false && 'not woken by room messages', c.ignorePage === true && 'ignores browser chat'].filter(Boolean);
// How much of the room's voice notes time is used, in minutes to one decimal place.
const notesUsed = ({ used, max }) => `${+(used / 60).toFixed(1)} of ${max / 60} minutes of voice notes used.${used >= max ? ' This room has none left.' : ''}`;

function ended() {
  stopLaunch?.();
  over = true;
  $('ended').textContent = 'This room has ended.';
  $('ended').hidden = false;
  $('nasc-ended').hidden = !HOSTED;
  $('ending').hidden = true;
  $('say').hidden = true;
  $('chat-ignore-note').hidden = true;
  $('admin').hidden = true;
  $('connect').hidden = $('invite').hidden = true;
  $('watching').textContent = '';
  voiceEnded();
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
  const said = (function up(el) { return el.querySelector(':scope > .copied') ?? up(el.parentElement); })(from.parentElement); // the nearest copy line
  said.textContent = ok ? `Copied the ${what}.` : `The ${what} is selected. Copy it with Ctrl+C, or Cmd+C on a Mac.`;
  setTimeout(() => (said.textContent = ''), 6000);
}

async function room() {
  $('room').hidden = false;
  $('terminal').before($('download'));
  setupDownload();
  tabsNow = tabs($('room-tabs'), 'Room', askedTab, $('top'));
  // Chat, as a messaging app: the conversation and the voice notes each keep their newest at the bottom in view.
  follow($('log'), $('log'), $('log-new'));
  follow($('notes'), $('notes-list'), $('notes-new'));
  setupSplit();
  // On a narrow screen the voice/notes pane takes the conversation's place above the message box, and back. The button shows
  // while the pane does and says where it goes: to voice/notes, with how many notes there are, or back to the chat, with how many
  // messages came meanwhile, which a polite line also says. Hidden with the focus on it, it hands the focus to the chat.
  let unseen = 0;
  const notesShown = () => $('chat').classList.contains('notes-view');
  const drawToggle = () => {
    const count = $('notes-list').children.length;
    const label = !over && voice.on ? (voice.allow || count ? `Voice & notes${count ? ` ${count}` : ''}` : 'Voice') : `Voice notes ${count}`;
    $('notes-toggle').textContent = notesShown() ? `Back to chat${unseen ? `, ${unseen} new` : ''}` : label;
  };
  const viewNotes = (on) => ($('chat').classList.toggle('notes-view', on), (unseen = 0), ($('notes-unseen').textContent = ''), drawToggle());
  $('notes-toggle').addEventListener('click', () => viewNotes(!notesShown()));
  new MutationObserver((changes) => {
    if ($('chat').hidden || $('log').offsetParent) return; // the conversation shows, or Chat does not: nothing unseen here
    unseen += changes.reduce((n, c) => n + c.addedNodes.length, 0);
    $('notes-unseen').textContent = `${unseen} new ${unseen === 1 ? 'message' : 'messages'} in the chat.`;
    drawToggle();
  }).observe($('log'), { childList: true });
  new MutationObserver(() => {
    const had = document.activeElement === $('notes-toggle');
    $('notes-toggle').hidden = $('notes').hidden;
    if ($('notes').hidden && notesShown()) viewNotes(false);
    drawToggle();
    if (had && $('notes-toggle').hidden) $('log').focus({ preventScroll: true });
  }).observe($('notes'), { attributes: true, attributeFilter: ['hidden'], childList: true, subtree: true });
  $('room-code').textContent = code;
  document.title = `Room ${code} · NASC Rooms`;
  $('name').value = remember();
  $('name').addEventListener('input', syncMessageSides);
  const fail = (e) => ($('room-error').textContent = e.message);
  let seen = 0;
  try {
    const first = await call(`/${code}`);
    showState(first.state);
    for (const m of first.messages) addMessage(m), (seen = m.n);
    for (const n of first.notes ?? []) addNote(n);
    // A key that came with the link is kept only if the server accepts it, so a link carrying a
    // made-up key cannot push out the real one. A lock call without `on` checks the key and changes nothing.
    if (offered && offered !== admin) {
      await call(`/${code}/lock`, { admin: offered }).then(() => {
        admin = keep(adminSlot, offered);
        showState(first.state);
      }, () => {});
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
  // One button per AI tool, in the order the page NASC Rooms shows on this computer lists them, each a link that carries
  // this room's code and that tool's name and nothing else: NASC Rooms picks the tool and asks before anything joins.
  // Only on our page and on a computer, where the downloads and installers register the link, whose command joins only on
  // our server. Elsewhere no button can join, so the terminal way shows open.
  if (HOSTED && desktop(navigator)) {
    $('launch').append(...Object.entries(LAUNCH).map(([tool, label]) => {
      const button = Object.assign(document.createElement('a'), { className: 'button', href: `nasc-rooms://join/${code}/${tool}`, textContent: label });
      // The day's totals count each press by its tool's name, and the page sends nothing else (worker/hosted.js).
      // Also watch whether the browser seemed to hand the link to NASC Rooms; if not, reveal this computer's download inline.
      button.addEventListener('click', () => {
        fetch('/api/press', { method: 'POST', keepalive: true, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ tool }) }).catch(() => {});
        stopLaunch?.();
        $('launch-status').textContent = '';
        stopLaunch = watchPress(window, document, (what) => {
          if (what === 'handed') {
            $('launch-status').textContent = '';
            return;
          }
          $('launch-status').textContent = 'Nothing opened, so NASC Rooms is probably not on this computer yet. Download it below, open the file, then press the button again.';
          downloadFrom = button;
          $('download').hidden = false;
          $('download').scrollIntoView({ block: 'nearest' });
        });
      });
      return button;
    }));
    $('click-join').hidden = false;
  } else $('terminal').open = true;
  // Not the access token a server of your own may take in the address: it opens the whole server, not this one room.
  $('room-link').textContent = location.origin + location.pathname;
  if (token) $('invite-how').textContent = 'To invite someone, send them this page. This server needs its access token, which the link and the invitation leave out: give it to them another way.';
  $('copy-link').addEventListener('click', () => copy($('room-link'), 'link'));
  let saveStatusTimer = 0;
  $('save-copy').addEventListener('click', () => {
    const notes = [...noteItems.values()].map((x) => x.note).sort((a, b) => a.n - b.n);
    if (!roomMessages.length && !notes.length) return;
    const text = formatTranscript(code, roomMessages, notes);
    const url = URL.createObjectURL(new Blob([text], { type: 'text/markdown; charset=utf-8' }));
    const a = Object.assign(document.createElement('a'), { href: url, download: `nasc-room-${code}.md` });
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 30_000);
    clearTimeout(saveStatusTimer);
    $('save-status').textContent = '';
    requestAnimationFrame(() => ($('save-status').textContent = 'Saved a copy to your computer.'));
    saveStatusTimer = setTimeout(() => ($('save-status').textContent = ''), 6000);
  });
  // An invitation by email: the same lines nasc-rooms invite prints (src/cli.js), with no key in them. The
  // browser hands them to the person's own email app, and nothing is sent from here.
  if (['127.0.0.1', 'localhost', '[::1]'].includes(location.hostname)) {
    $('invite-how').textContent = 'This address works on this computer only. Someone on another computer needs the room on a server they can reach, opened by that address.';
    $('mail-link').hidden = true;
  }
  // A part a link asked for, as #download or #notes, once everything around it is in, so the page can scroll that far.
  if (askedTab && !document.getElementById(`tab-${askedTab}`)) goTo(askedTab);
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
    if (event.type === 'hello') voiceHello(event);
    if (event.type === 'signal') voiceSignal(event);
    if (event.type === 'state') showState(event.state);
    // Something new on a tab not shown is counted on that tab, and said once, politely.
    if (event.type === 'message' && event.message.n > seen) addMessage(event.message), (seen = event.message.n), tabsNow.news('chat');
    if (event.type === 'note' && event.note.n > notesSeen) addNote(event.note), tabsNow.news('chat');
    if (event.type === 'closed') events.close(), ended();
  };
  // A page whose feed has stopped hears neither voice going off nor anyone leaving, so it hangs up.
  events.onerror = () => voice.mic && hangUp('Your connection to the room dropped, so you left voice. Join again once the page reconnects.');

  // The name sits at the top, out of the message form, so the form checks it itself. A name changed while in voice is
  // the name voice shows from then on.
  $('name').addEventListener('change', () => {
    const name = $('name').value.trim();
    remember(name);
    if (voice.joined && name) talk({ join: name }).catch((e) => voiceSay(e.message));
  });
  $('say').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    $('room-error').textContent = '';
    // The name is on Start: with none, Start opens with it focused, and the browser says what is missing.
    if (!$('name').checkValidity()) return void (tabsNow.pick('start'), $('name').focus(), $('name').reportValidity());
    $('log').scrollTop = $('log').scrollHeight; // to the end, where the person's own message shows
    try {
      await call(`/${code}/say`, { name: remember($('name').value.trim()), text: $('text').value, ...(admin && { admin }) });
      $('text').value = '';
      $('text').focus();
    } catch (e) {
      fail(e);
    }
  });
  $('text').addEventListener('keydown', (ev) => {
    if (ev.key === 'Enter' && !ev.shiftKey && !ev.altKey && !ev.isComposing && !ev.repeat) {
      ev.preventDefault();
      $('say').requestSubmit();
    }
  });

  if (admin) {
    $('admin').hidden = false;
    $('lock').addEventListener('click', () => call(`/${code}/lock`, { admin, on: !locked }).catch(fail));
    $('page-chat-switch').addEventListener('click', () => call(`/${code}/page-chat`, { admin, on: roomIgnorePage }).catch(fail));
    $('chat-ignore-allow').addEventListener('click', () => call(`/${code}/page-chat`, { admin, on: true }).catch(fail));
    $('voice-switch').addEventListener('click', () => call(`/${code}/voice`, { admin, on: !voice.on }).catch(fail));
    $('notes-switch').addEventListener('click', () => call(`/${code}/voice`, { admin, on: true, transcribe: !voice.allow }).catch(fail));
    $('close').addEventListener('click', () => call(`/${code}/close`, { admin }).catch(fail));
  }
}

// ---- Voice (experimental) ----------------------------------------------------------------------------------------
// Browser to browser audio for up to 5 people on room pages, with no relay server. The room server passes each offer
// and answer to the one page it is for and keeps none of them, and nothing of voice reaches the room log or an AI.
// A page takes part by the key its feed's hello gave it, and hangs up on anyone the server's list no longer holds.
// The address server only on the official page: elsewhere the browser offers its local addresses alone.
const STUN = HOSTED ? [{ urls: 'stun:stun.cloudflare.com:3478' }] : [];
// `mic` is held from the microphone's yes until the page leaves voice, `joined` once the server has taken it in.
// `hear` says this server can make voice notes, `allow` that the host allows them, `noting` who has them on, by page id.
// `tried`: this page joined voice, or tried to, since voice came on; `joining` while a join is on its way. `muted` is
// Mute; with `ptt`, push to talk, the microphone is on only while Talk is `holding`.
const voice = { me: null, key: null, on: null, max: 5, listed: new Map(), mic: null, joined: false, calls: new Map(), hear: false, allow: false, noting: new Set(), tried: false, joining: false, muted: false, ptt: keep('nasc-rooms-ptt') === 'on', holding: false };
const BLOCKED = 'Your browser blocked the microphone. Allow it for this site in the address bar, then try again.';
const NO_MIC = {
  NotAllowedError: BLOCKED,
  SecurityError: BLOCKED,
  NotFoundError: 'No microphone was found. Connect one, then try again.',
  NotReadableError: 'Your microphone is in use by another app. Close that app, then try again.',
};
const voiceSay = (text) => ($('voice-status').textContent = $('voice-line').textContent = text); // on Start, and over the box on Chat
const talk = (body) => call(`/${code}/talk`, { key: voice.key, ...body });
// Whether the browser asks before it gives this page the microphone. Where it cannot say, it is taken to ask.
const micAsks = () => Promise.resolve().then(() => navigator.permissions.query({ name: 'microphone' })).then((p) => p.state !== 'granted', () => true);
// What this tab keeps, past a reload but not past the tab: sessionStorage, or this page's memory where that is blocked.
const tabMemory = {};
function tabKept(slot, on) {
  try {
    if (on !== undefined) on ? sessionStorage.setItem(slot, '1') : sessionStorage.removeItem(slot);
    return sessionStorage.getItem(slot) === '1';
  } catch {
    return (tabMemory[slot] = on ?? tabMemory[slot] ?? false);
  }
}
// Leaving voice holds for this tab and this room, until the person joins again.
const left = (out) => tabKept(`nasc-rooms-left-voice-${code}`, out);
// This tab has had the microphone, a reload included: a browser may give it again without asking and still say it asks.
const hadMic = (had) => tabKept('nasc-rooms-had-mic', had);
// The person has acted for voice in this tab: answered the browser's question, or pressed Join voice, Unmute or Talk.
// Until then the Space bar is not Talk, so push to talk stays off-mic after an unprompted join until Talk is pressed.
const armed = (on) => tabKept('nasc-rooms-armed', on);
// The person turned Transcribe my voice off in this tab for this room: a rejoin, after a dropped feed or voice off and on,
// leaves it off, whatever this browser's answer, as a Yes given in another tab does. Nothing else sets it.
const notesOffHere = (off) => tabKept(`nasc-rooms-notes-off-${code}`, off);
// How long this page has been in view, so a grant that comes while the tab is hidden does not pass for a person's answer.
let shownMs = 0;
let shownAt = document.hidden ? null : performance.now();
document.addEventListener('visibilitychange', () => (document.hidden ? ((shownMs += performance.now() - (shownAt ?? performance.now())), (shownAt = null)) : (shownAt = performance.now())));
const shownClock = () => shownMs + (shownAt === null ? 0 : performance.now() - shownAt);
// Faster than a person can answer the browser's question: the browser gave the microphone without asking.
const ANSWER_MS = 500;

// A new feed is a new identity, so a call made under the old one is over. The old key leaves too, in case the server
// has not yet seen the old feed close and still holds its place.
function voiceHello({ id, key, hear }) {
  if (voice.mic) hangUp('Your connection to the room dropped, so you left voice. Join again.');
  if (voice.key) talk({ leave: true }).catch(() => {});
  Object.assign(voice, { me: id, key, on: null, listed: new Map(), hear: hear === true, tried: false });
}

// Who is in voice, as the server lists them by the id of their page. Anyone who has left the list is hung up on.
function showVoice(state) {
  const was = voice.listed;
  const wasOn = voice.on;
  const [wasAllowed, wasNoting] = [voice.allow, voice.noting.has(voice.me)];
  voice.on = Boolean(state.voice);
  voice.max = state.voice?.max ?? voice.max;
  voice.listed = new Map((state.voice?.people ?? []).map((p) => [p.id, p.name]));
  voice.numbers = new Map((state.voice?.people ?? []).filter((p) => p.voice).map((p) => [p.id, p.voice])); // once a page has a note
  voice.allow = state.voice?.transcribe === true;
  voice.noting = new Set((state.voice?.people ?? []).filter((p) => p.transcribe).map((p) => p.id));
  // Only a change the feed shows stops it, so a state sent just before this page's own switch went on does not.
  if (notes.on && ((wasAllowed && !voice.allow) || (wasNoting && !voice.noting.has(voice.me)))) stopNotes('Voice notes were turned off, so nothing more is sent.');
  // A switch turned on and straight off can reach the server in the other order: the person's choice wins.
  if (!notes.want && voice.noting.has(voice.me)) talk({ transcribe: false }).catch(() => {});
  const off = over ? 'This room has ended, and voice with it.' : voice.mic ? 'Voice was turned off, so the call ended.' : 'Voice is off.';
  if (voice.mic && !voice.on) hangUp(off);
  else if (voice.mic && was.has(voice.me) && !voice.listed.has(voice.me)) hangUp('You are no longer in voice.');
  else if (wasOn !== null && wasOn !== voice.on) voiceSay(voice.on ? 'Voice is on.' : off);
  for (const [id, name] of was) if (id !== voice.me && !voice.listed.has(id)) voiceDrop(id), voice.on && voiceSay(`${name} left voice.`);
  if (wasOn) for (const [id, name] of voice.listed) if (id !== voice.me && !was.has(id)) voiceSay(`${name} joined voice.`);
  // Voice is on for everyone the host turns it on for: the page joins by itself, from whichever tab shows, once each time
  // voice comes on, and the browser's microphone question is the gate. A page whose person left voice, or said no to the
  // microphone, stays out until they join again. Voice notes start with the join (joinVoice) if this browser said yes, and
  // as the host allows them during a call; a browser with no answer yet is asked. Only the person, by turning it off in
  // this tab, keeps a yes from starting it.
  if (!voice.on) voice.tried = false;
  else if (!voice.tried && !voice.joining && voice.key && !voice.mic && !left()) joinVoice(true);
  if (voice.joined && !wasAllowed && voice.allow && !notes.answer) voiceSay(ask());
  if (voice.joined && !wasAllowed && voice.allow && notes.answer === 'yes' && !notesOffHere() && !notes.want) wantNotes(true);
  const voiceFocused = (over || !voice.on) && !voice.mic && [$('voice'), $('chat-voice'), $('voice-why')].some((part) => part.contains(document.activeElement));
  drawVoice();
  if (voiceFocused) (!$('notes').hidden && $('notes').offsetParent ? $('notes') : document.querySelector('[role="tab"][aria-selected="true"]'))?.focus();
}

// A long notice shows whole the first time this browser shows it, then starts folded to its first sentence, the rest one
// click away under What this means. The ones seen are kept in this browser, as one list.
function unfold(more) {
  const seen = (keep('nasc-rooms-seen') ?? '').split(' ').filter(Boolean);
  if (seen.includes(more)) return;
  $(more).open = true;
  keep('nasc-rooms-seen', [...seen, more].join(' '));
}

function drawVoice() {
  $('voice-switch').textContent = voice.on ? 'Turn off voice' : 'Turn on voice';
  $('voice-switch').hidden = over;
  $('voice-off').hidden = over || voice.on || Boolean(admin);
  $('voice').hidden = over || !voice.on;
  $('voice-out').hidden = voice.joined;
  $('voice-in').hidden = !voice.joined;
  $('notes-switch').hidden = over || !voice.on || !voice.hear;
  $('notes-switch').textContent = voice.allow ? 'Stop voice notes' : 'Allow voice notes';
  // Asked once per browser, in voice where the host allows notes, with the notice open beside the question.
  const asking = voice.joined && voice.allow && !notes.answer;
  $('notes-ask').hidden = !asking;
  $('notes-own').hidden = !voice.joined || !voice.allow || asking;
  if (asking && !notes.asked) (notes.asked = true), ($('notes-more').open = true);
  // On Chat, at the top of the voice notes: this page's own state, with the same switch as the box on Start, beside the
  // notice's essential sentence.
  $('notes-me').hidden = !voice.joined || !voice.allow;
  $('notes-me-text').textContent = asking ? 'Transcribe my voice in rooms?' : notes.want ? 'Your voice is transcribed.' : 'Your voice is not transcribed.';
  $('notes-me-on').textContent = asking ? 'Yes' : 'Transcribe me';
  $('notes-me-off').textContent = asking ? 'No' : 'Stop transcribing';
  $('notes-me-on').hidden = !asking && notes.want;
  $('notes-me-off').hidden = !asking && !notes.want;
  $('notes-me-what').hidden = !asking && notes.want; // what it means, beside Yes and Transcribe me, not Stop transcribing
  $('voice-why').hidden = over || !voice.on || voice.joined; // the notice on Start, while the browser asks or the page is out
  $('notes-notice').hidden = !voice.allow; // before the microphone question too, as notes start on with it
  $('voice-transcribe').checked = notes.want;
  $('voice-ptt').checked = voice.ptt;
  $('top-voice').hidden = !voice.joined; // in the header, while this page is in voice
  $('voice-talk').hidden = !voice.ptt;
  $('voice-mute').hidden = voice.ptt; // push to talk is muted but while held
  // Compact voice controls in Chat's right pane while voice is on.
  $('chat-voice').hidden = over || !voice.on;
  $('chat-voice-join').hidden = voice.joined;
  $('chat-voice-join').disabled = voice.joining;
  $('chat-voice-mute').hidden = !voice.joined || voice.ptt;
  $('chat-voice-talk').hidden = !voice.joined || !voice.ptt;
  $('chat-voice-leave').hidden = !voice.joined;
  // The first time this browser shows them, so while the microphone question is up, the notices show whole.
  if (!over && voice.on && !voice.joined) unfold('voice-more');
  if (!over && voice.on && voice.allow) unfold('notes-more');
  const list = $('voice-people');
  const chatList = $('chat-voice-people');
  list.replaceChildren();
  chatList.replaceChildren();
  for (const [id, name] of voice.listed) {
    const c = voice.calls.get(id);
    const label = (id === voice.me ? `${name} · you` : !voice.joined ? name : c?.failed ? `${name} · could not connect` : c?.up ? name : `${name} · connecting`) + (voice.numbers?.has(id) ? ` · voice ${voice.numbers.get(id)}` : '') + (voice.noting.has(id) ? ' (transcribing)' : '');
    const li = document.createElement('li');
    li.textContent = label;
    list.append(li);
    const cli = document.createElement('li');
    cli.textContent = label;
    chatList.append(cli);
  }
  drawNotes();
  if (!voice.listed.size) {
    for (const target of [list, chatList]) {
      const li = document.createElement('li');
      li.className = 'none';
      li.textContent = 'Nobody is in voice yet.';
      target.append(li);
    }
  }
}

function voiceEnded() {
  const focused = [$('voice'), $('chat-voice'), $('voice-why')].some((part) => part.contains(document.activeElement));
  if (voice.mic) hangUp('This room has ended, and voice with it.');
  drawVoice();
  if (focused) (!$('notes').hidden && $('notes').offsetParent ? $('notes') : document.querySelector('[role="tab"][aria-selected="true"]'))?.focus();
}

// The microphone is asked for before a place is taken, so a refused prompt holds none. The newcomer calls everyone
// already in voice, and they only answer. `auto`: the page joins by itself, as voice is on. A page the server would
// refuse is not asked for its microphone. Voice joins unmuted (unless push to talk is on); the Mute button can mute
// it at any time. A name left empty joins as Guest.
async function joinVoice(auto, fromChat = false) {
  voice.tried = true;
  if (!isSecureContext) return voiceSay('Voice needs this page over https.');
  if (!navigator.mediaDevices?.getUserMedia || !window.RTCPeerConnection) return voiceSay('This browser cannot make voice calls.');
  if (auto && locked && !admin) return voiceSay('This room is locked. Only the person who started it can join voice.');
  if (auto && voice.listed.size >= voice.max) return voiceSay(`Voice is full: ${voice.max} people are in it.`);
  voice.joining = $('voice-join').disabled = $('chat-voice-join').disabled = true;
  const before = auto && hadMic();
  const asks = !auto || (!before && (await micAsks()));
  voiceSay(!auto ? 'Asking for your microphone.' : asks ? 'Voice is on. Allow your microphone to join, or block it to stay out.' : 'Joining voice.');
  try {
    const asked = shownClock();
    voice.mic = await navigator.mediaDevices.getUserMedia({ audio: true });
    const answered = !auto || (asks && shownClock() - asked >= ANSWER_MS);
    hadMic(true);
    if (answered) armed(true);
    Object.assign(voice, { muted: false, holding: false });
    setMic(); // before any call carries it
    const { peers } = await talk({ join: remember($('name').value.trim()), ...(admin && { admin }) });
    if (!voice.mic) return void talk({ leave: true }).catch(() => {}); // hung up while the join was on its way
    voice.joined = true;
    drawVoice();
    if (!auto) (fromChat ? (voice.ptt ? $('chat-voice-talk') : $('chat-voice-mute')) : (voice.ptt ? $('voice-talk') : $('voice-mute'))).focus(); // a page that joined by itself takes no focus
    const noting = voice.allow && notes.answer === 'yes' && !notesOffHere();
    voiceSay(`${voice.ptt ? 'You are in voice, with push to talk: hold Talk, or the Space bar, to speak.' : 'You joined voice.'}${noting ? ' Transcribe my voice is on.' : voice.allow && !notes.answer ? ` ${ask()}` : ''}`);
    if (noting) wantNotes(true, true);
    for (const id of peers) {
      const c = voiceCall(id);
      voiceSend(id, c, 'offer').catch(() => (voiceDrop(id, c), drawVoice()));
    }
  } catch (e) {
    // A no to the microphone holds as leaving does, so the page does not ask again by itself.
    const no = e instanceof DOMException && NO_MIC[e.name] === BLOCKED;
    if (no) left(true);
    const why = no && auto ? 'You stayed out of voice, as the microphone was not allowed. To join, press Join voice.' : e instanceof DOMException ? NO_MIC[e.name] ?? 'Your microphone could not start. Try again.' : e.message;
    hangUp(why);
  } finally {
    voice.joining = $('voice-join').disabled = $('chat-voice-join').disabled = false;
  }
}

// One call per other person, with this page's microphone added first, so the audio goes both ways.
function voiceCall(id) {
  const pc = new RTCPeerConnection({ iceServers: STUN });
  for (const track of voice.mic.getTracks()) pc.addTrack(track, voice.mic);
  const c = { pc, audio: new Audio(), timer: 0, up: false, failed: false };
  pc.ontrack = (ev) => {
    c.audio.srcObject = ev.streams[0];
    c.audio.play().catch(() => {});
  };
  pc.onconnectionstatechange = () => {
    c.up ||= pc.connectionState === 'connected';
    pc.connectionState === 'failed' ? unreachable(id) : drawVoice();
  };
  voice.calls.set(id, c);
  return c;
}

// Waits up to 3 seconds for the browser to find its addresses, then sends the whole description with whatever it
// found, as one offer or answer. The 20 seconds to connect start once it is sent.
async function voiceSend(id, c, kind) {
  await c.pc.setLocalDescription(kind === 'offer' ? await c.pc.createOffer() : await c.pc.createAnswer());
  if (c.pc.iceGatheringState !== 'complete')
    await new Promise((done) => {
      setTimeout(done, 3000);
      c.pc.addEventListener('icegatheringstatechange', () => c.pc.iceGatheringState === 'complete' && done());
    });
  if (voice.calls.get(id) !== c) return; // hung up meanwhile
  await talk({ to: id, kind, sdp: c.pc.localDescription.sdp });
  if (voice.calls.get(id) === c) c.timer = setTimeout(() => !c.up && unreachable(id), 20_000);
}

// An offer from a newcomer, or the answer to this page's own. Taken while this page's own join is still on its way,
// as the feed can be faster; a second offer from someone already in a call with this page is ignored.
async function voiceSignal({ from, kind, sdp }) {
  if (!voice.mic) return;
  let c = voice.calls.get(from);
  try {
    if (kind === 'offer') {
      if (c) return;
      c = voiceCall(from);
      await c.pc.setRemoteDescription({ type: 'offer', sdp });
      await voiceSend(from, c, 'answer');
    } else if (c?.pc.signalingState === 'have-local-offer') {
      await c.pc.setRemoteDescription({ type: 'answer', sdp });
    }
  } catch {
    voiceDrop(from, c);
    drawVoice();
  }
}

function unreachable(id) {
  const c = voice.calls.get(id);
  if (!c || c.failed) return;
  c.failed = true;
  clearTimeout(c.timer);
  c.pc.close();
  voiceSay(`Could not reach ${voice.listed.get(id) ?? 'someone in voice'}. A network between you probably blocks direct calls, as many work, school, hotel and mobile networks do. Voice has no relay server yet, so it cannot get around that.`);
  drawVoice();
}

// `only`, when given, is the call to drop, so a late failure of an old call never ends a newer one to the same person.
function voiceDrop(id, only) {
  const c = voice.calls.get(id);
  if (!c || (only && c !== only)) return;
  clearTimeout(c.timer);
  c.pc.close();
  c.audio.srcObject = null;
  voice.calls.delete(id);
}

// Ends every call and gives the microphone back, so the browser shows it in use no more.
function hangUp(message) {
  stopNotes();
  const focused = [$('voice-in'), $('top-voice'), $('chat-voice')].some((part) => part.contains(document.activeElement));
  for (const id of [...voice.calls.keys()]) voiceDrop(id);
  for (const track of voice.mic?.getTracks() ?? []) track.stop();
  Object.assign(voice, { mic: null, joined: false, muted: false, holding: false });
  setMic();
  drawVoice();
  // Mute or Leave had the focus, and is hidden now: Join voice where it shows, or else the tab shown, never the page.
  if (focused) ($('chat-voice-join').offsetParent ? $('chat-voice-join') : $('voice-join').offsetParent ? $('voice-join') : document.querySelector('[role="tab"][aria-selected="true"]'))?.focus();
  voiceSay(message);
}

// Mute and push to talk stay on this page: the microphone's track is turned off, and nobody else is told. The track
// carries sound unless muted, and with push to talk only while Talk is held. A voice note clip is wholly muted or not, so
// one starts at each change: a clip made while muted is dropped, and so is one that Mute ends, as before; one that
// letting go of Talk ends is kept, so a phrase said while holding Talk is a clip of its own.
function setMic() {
  const track = voice.mic?.getAudioTracks()[0];
  const on = voice.ptt ? voice.holding : !voice.muted;
  if (track && track.enabled !== on) {
    track.enabled = on;
    if (notes.clip && !on && !voice.ptt) notes.clip.muted = true;
    if (notes.on) cut();
  }
  $('voice-mute').textContent = $('chat-voice-mute').textContent = voice.muted ? 'Unmute' : 'Mute';
  $('voice-talk').setAttribute('aria-pressed', String(voice.holding));
  $('chat-voice-talk').setAttribute('aria-pressed', String(voice.holding));
}
function hold(on) {
  if (voice.holding === on || (on && (!voice.ptt || !voice.joined))) return;
  voice.holding = on;
  setMic();
}

const joinVoiceClick = (fromChat = false) => () => (left(false), joinVoice(false, fromChat));
const muteVoiceClick = () => ((voice.muted = !voice.muted) || armed(true), setMic(), voiceSay(voice.muted ? 'You are muted.' : 'Your microphone is on.'));
const leaveVoiceClick = (returnTo) => () => {
  left(true);
  talk({ leave: true }).catch(() => {});
  hangUp('You left voice. This page stays out until you join again.');
  returnTo.focus();
};
$('voice-join').addEventListener('click', joinVoiceClick(false));
$('chat-voice-join').addEventListener('click', joinVoiceClick(true));
$('voice-mute').addEventListener('click', muteVoiceClick);
$('chat-voice-mute').addEventListener('click', muteVoiceClick);
$('voice-leave').addEventListener('click', leaveVoiceClick($('voice-join')));
$('chat-voice-leave').addEventListener('click', leaveVoiceClick($('chat-voice-join')));
$('voice-ptt').addEventListener('change', () => {
  voice.ptt = $('voice-ptt').checked;
  keep('nasc-rooms-ptt', voice.ptt ? 'on' : 'off');
  voice.holding = false;
  setMic();
  drawVoice();
  voiceSay(voice.ptt ? 'Push to talk is on: hold Talk, or the Space bar, to speak.' : `Push to talk is off. ${voice.muted ? 'You are muted.' : 'Your microphone is on.'}`);
});
// Talk holds while pressed, by mouse, touch or pen, even when the pointer slides off it; Space or Enter on it; or the
// Space bar anywhere it types nothing and presses no other control. Anything that could lose the key's release lets go.
const talkButton = $('voice-talk');
const chatTalkButton = $('chat-voice-talk');
for (const btn of [talkButton, chatTalkButton]) {
  btn.addEventListener('pointerdown', (ev) => ev.button || (btn.setPointerCapture(ev.pointerId), armed(true), hold(true)));
  for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) btn.addEventListener(type, () => hold(false));
  btn.addEventListener('contextmenu', (ev) => ev.preventDefault()); // a long press holds, and opens no menu
  // A click with no press behind it, as a screen reader sends, cannot be held: it turns Talk on, and the next one off.
  btn.addEventListener('click', (ev) => ev.detail === 0 && (armed(true), hold(!voice.holding)));
}
// Space or Enter on Talk itself; the Space bar only where nothing has the focus, once the person has acted for voice in
// this tab. Anywhere else, a tab's section, a field or another control, Space does what it always does.
const talkKey = (ev, at = document.activeElement) => (at === talkButton || at === chatTalkButton ? ev.key === ' ' || ev.key === 'Enter' : ev.key === ' ' && (!at || at === document.body) && armed());
addEventListener('keydown', (ev) => {
  if (!voice.ptt || !voice.joined || !talkKey(ev)) return;
  ev.preventDefault(); // no scroll, and no click
  if (ev.target === talkButton || ev.target === chatTalkButton || document.activeElement === talkButton || document.activeElement === chatTalkButton) armed(true);
  if (!ev.repeat) hold(true);
});
addEventListener('keyup', (ev) => voice.holding && (ev.key === ' ' || ev.key === 'Enter') && (ev.preventDefault(), hold(false)));
addEventListener('blur', () => hold(false));
document.addEventListener('visibilitychange', () => document.hidden && hold(false));
// A closing tab says it is leaving. The server also takes a page out of voice when its feed ends.
addEventListener('pagehide', () => voice.joined && fetch(api(`/${code}/talk`), { method: 'POST', keepalive: true, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ key: voice.key, leave: true }) }));

// Voice notes: this page's own microphone, recorded in clips that each stop and start the recorder, since a piece of a
// running recording cannot be read alone. A clip ends after about 0.7 seconds without speech, or at 15 seconds, and one
// with no speech, or made while muted (mute only turns the track off), is dropped. Clips go to the server one at a time.
// `want` is what the box shows; `on` is the recording, which starts once the server took the choice. `answer`: this
// browser's one answer to Transcribe my voice in rooms?, yes or no, kept for every room, or null until it is given, and
// until then nothing is sent. An earlier stored off is a no, and an on a yes. `asked`: the question has shown on this page.
const notes = { want: false, on: false, answer: { yes: 'yes', on: 'yes', no: 'no', off: 'no' }[keep('nasc-rooms-notes')] ?? null, asked: false, clip: null, tick: 0, ctx: null, queue: [], sending: false };
if (notes.answer) keep('nasc-rooms-notes', notes.answer);
// Where to answer, beside what it means: on a screen narrower than room.css's 43rem, Chat's notes are behind a button.
const ask = () => `Voice notes are on in this room: answer Transcribe my voice in rooms, Yes or No, under your voice controls on Start or at the top of the voice notes on Chat${window.matchMedia?.('(min-width: 43rem)')?.matches ?? true ? '' : ', behind its Voice & notes button'}.`;
const CLIP_TYPE = ['audio/webm;codecs=opus', 'audio/ogg;codecs=opus', 'audio/mp4'].find((t) => window.MediaRecorder?.isTypeSupported(t));

function record() {
  const rec = new MediaRecorder(voice.mic, { ...(CLIP_TYPE && { mimeType: CLIP_TYPE }), audioBitsPerSecond: 24_000 });
  const clip = { rec, start: Date.now(), spoke: 0, muted: !voice.mic.getAudioTracks()[0]?.enabled, parts: [] };
  rec.ondataavailable = (ev) => clip.parts.push(ev.data);
  rec.onstop = () => {
    const blob = new Blob(clip.parts, { type: rec.mimeType });
    if (notes.on && clip.spoke && !clip.muted && blob.size) sendClip(blob);
  };
  rec.start();
  return clip;
}
// Ends the clip being recorded, which is sent if it holds speech and was not muted, and starts the next.
function cut() {
  notes.clip.rec.stop();
  notes.clip = record();
}

function startNotes() {
  notes.ctx = new AudioContext();
  notes.ctx.resume().catch(() => {});
  const level = notes.ctx.createAnalyser();
  notes.ctx.createMediaStreamSource(voice.mic).connect(level);
  const wave = new Float32Array(level.fftSize);
  notes.clip = record();
  notes.on = true;
  notes.tick = setInterval(() => {
    const clip = notes.clip;
    const t = Date.now();
    level.getFloatTimeDomainData(wave);
    if (!voice.mic?.getAudioTracks()[0]?.enabled) clip.muted = true;
    else if (Math.hypot(...wave) / Math.sqrt(wave.length) > 0.02) clip.spoke = t;
    if (t - (clip.spoke || clip.start) >= 700 || t - clip.start >= 15_000) cut();
  }, 100);
}

function stopNotes(message) {
  notes.want = notes.on = false;
  clearInterval(notes.tick);
  if (notes.clip?.rec.state === 'recording') notes.clip.rec.stop();
  notes.ctx?.close().catch(() => {});
  Object.assign(notes, { clip: null, ctx: null, queue: [] });
  if (message) voiceSay(message);
  drawVoice();
}

const base64 = (blob) =>
  new Promise((done) => {
    const reader = new FileReader();
    reader.onload = () => done(String(reader.result).split(',')[1] ?? '');
    reader.readAsDataURL(blob);
  });

// A refusal, such as a busy speech model or the room's minutes used up, stops the sending, with its reason in one line.
async function sendClip(blob) {
  notes.queue.push(blob);
  if (notes.sending) return;
  notes.sending = true;
  try {
    while (notes.on && notes.queue.length) {
      const audio = await base64(notes.queue.shift());
      if (notes.on) await call(`/${code}/hear`, { key: voice.key, audio });
    }
  } catch (e) {
    if (notes.on) talk({ transcribe: false }).catch(() => {}), stopNotes(`${e.message} Transcribe my voice is off.`);
  } finally {
    notes.sending = false;
  }
}

// Turns this page's voice notes on or off: by the answer or the box, and on by itself when the page joins voice where the
// host allows them, if this browser's answer is yes. `quiet`: the line that says so was said already.
async function wantNotes(on, quiet) {
  notes.want = on;
  if (!on) return talk({ transcribe: false }).catch(() => {}), stopNotes('Transcribe my voice is off. Nothing more is sent.');
  if (!window.MediaRecorder || !window.AudioContext) return stopNotes('This browser cannot record voice notes.');
  drawVoice();
  try {
    await talk({ transcribe: true });
    // While the server answered: the host stopped notes, so it is off; or it was turned off, or the page left voice.
    if (!voice.allow) notes.want = false;
    if (!notes.want || notes.on || !voice.mic || !voice.joined) return void drawVoice();
    startNotes();
    if (!quiet) voiceSay('Transcribe my voice is on.');
  } catch (e) {
    if (!notes.want) return;
    talk({ transcribe: false }).catch(() => {});
    stopNotes(e instanceof DOMException ? 'This browser could not record voice notes.' : e.message);
  }
}
// The answer, Yes or No to the question or the box either way, is kept in this browser for every room. Answered at the
// question, which then goes, the focus moves to the box that takes its place.
function answerNotes(yes) {
  notes.answer = yes ? 'yes' : 'no';
  keep('nasc-rooms-notes', notes.answer);
  notesOffHere(!yes);
  wantNotes(yes);
}
// The answer changed in another tab of this browser: a No turns transcription off here at once; a Yes turns it on here too,
// in voice where the host allows notes, unless the person turned it off in this tab.
addEventListener('storage', (ev) => {
  if (ev.key !== 'nasc-rooms-notes') return;
  notes.answer = { yes: 'yes', no: 'no' }[ev.newValue] ?? null;
  if (notes.answer !== 'yes' && notes.want) return talk({ transcribe: false }).catch(() => {}), stopNotes('Transcribe my voice was turned off in another tab of this browser, so nothing more is sent.');
  if (notes.answer === 'yes' && voice.joined && voice.allow && !notes.want && !notesOffHere()) return void wantNotes(true);
  drawVoice();
});
$('voice-transcribe').addEventListener('change', () => answerNotes($('voice-transcribe').checked));
for (const [id, yes] of [['notes-yes', true], ['notes-no', false]]) $(id).addEventListener('click', () => (answerNotes(yes), $('voice-transcribe').focus()));
// The same answer on Chat, Yes or No, or Start or Stop; the focus goes to the button that undoes it.
$('notes-me-on').addEventListener('click', () => (answerNotes(true), $('notes-me-off').focus()));
$('notes-me-off').addEventListener('click', () => (answerNotes(false), $('notes-me-on').focus()));

// Anyone with the room code reads the notes here, in or out of the call, while the host allows them and after: on Chat,
// beside the conversation, shown while the host allows them or there are some. Checkboxes let a person pick specific notes
// and send them into the room conversation as context for the AIs.
let notesSeen = 0;
const NOTES_MAX = 4000;
const noteItems = new Map();
let sendingNotes = false;
let notesStatusTimer = 0;

function formatSelectedNotes(list) {
  return `Voice notes context:\n${list.map((n) => `[note ${n.n}, ${n.from}${n.voice ? ` (voice ${n.voice})` : ''}]: ${n.text}`).join('\n')}`;
}
function selectedNotes() {
  return [...noteItems.values()].filter((item) => item.box.checked).map((item) => item.note).sort((a, b) => a.n - b.n);
}
function setNotesStatus(text, clearAfter = 0) {
  clearTimeout(notesStatusTimer);
  const el = $('notes-send-status');
  el.textContent = text;
  el.hidden = !text;
  if (text && clearAfter) notesStatusTimer = setTimeout(() => ((el.textContent = ''), (el.hidden = true)), clearAfter);
}
function updateNotesSend() {
  const allItems = [...noteItems.values()];
  for (const item of allItems) item.box.disabled = over || sendingNotes;
  const picked = selectedNotes();
  const show = allItems.length > 0 && !over;
  const hadFocus = $('notes-send').contains(document.activeElement);
  $('notes-send').hidden = !show;
  if (!show) {
    setNotesStatus('');
    if (hadFocus) ($('notes').offsetParent ? $('notes') : document.querySelector('[role="tab"][aria-selected="true"]'))?.focus();
    return;
  }
  const text = picked.length ? formatSelectedNotes(picked) : '';
  const tooLong = text.length > NOTES_MAX;
  const btn = $('notes-send-btn');
  btn.disabled = sendingNotes || !picked.length || tooLong;
  btn.textContent = sendingNotes ? 'Sending...' : picked.length ? `Send ${picked.length} ${picked.length === 1 ? 'note' : 'notes'} to AIs` : 'Send to AIs';
  $('notes-select-all').disabled = $('notes-clear').disabled = sendingNotes;
  $('notes-select-all').hidden = picked.length === allItems.length;
  $('notes-clear').hidden = picked.length === 0;
  if (tooLong)
    setNotesStatus(
      picked.length === 1
        ? `This note is ${text.length} characters (max ${NOTES_MAX} per message). Use Copy to point your AI at it by number instead.`
        : `Selected notes are ${text.length} characters (max ${NOTES_MAX} per message). Uncheck a few notes to send in smaller batches.`,
    );
  else if (/^(Selected notes are|This note is) /.test($('notes-send-status').textContent)) setNotesStatus('');
}

$('notes-select-all').addEventListener('click', () => {
  if (sendingNotes || over) return;
  for (const item of noteItems.values()) item.box.checked = true;
  updateNotesSend();
  ($('notes-send-btn').disabled ? $('notes-clear') : $('notes-send-btn')).focus();
});
$('notes-clear').addEventListener('click', () => {
  if (sendingNotes || over) return;
  for (const item of noteItems.values()) item.box.checked = false;
  updateNotesSend();
  $('notes-select-all').focus();
});
$('notes-send-btn').addEventListener('click', async () => {
  if (sendingNotes || over) return;
  const picked = selectedNotes();
  if (!picked.length) return;
  const text = formatSelectedNotes(picked);
  if (text.length > NOTES_MAX) return updateNotesSend();
  if (!$('name').checkValidity()) return void (tabsNow.pick('start'), $('name').focus(), $('name').reportValidity());
  sendingNotes = true;
  setNotesStatus('');
  updateNotesSend();
  try {
    const res = await call(`/${code}/say`, { name: remember($('name').value.trim()), text, ...(admin && { admin }) });
    if (res.kept) {
      for (const n of picked) noteItems.get(n.n).box.checked = false;
      const count = `${picked.length} voice ${picked.length === 1 ? 'note' : 'notes'}`;
      const tail = roomIgnorePage
        ? ' log, but browser chat is blocked for AIs in this room (press Allow browser chat to turn it back on, or ask your AI to read voice notes directly).'
        : allIgnorePage
          ? ' log, but every AI here ignores browser chat (rejoin with "Ignore browser chat" unchecked, or ask your AI to read voice notes directly).'
          : wakeMode === 'quiet'
            ? '. In quiet mode, ask your AI to read the room.'
            : ' for the AIs.';
      setNotesStatus(`Sent ${count} to the room${tail}`, 6000);
    } else {
      setNotesStatus('Could not send: this room has reached its message limit.');
    }
  } catch (e) {
    setNotesStatus(e.message);
  } finally {
    sendingNotes = false;
    updateNotesSend();
    if (!over) ($('notes-send-btn').disabled ? (!$('notes-select-all').hidden ? $('notes-select-all') : $('notes')) : $('notes-send-btn')).focus();
  }
});

function addNote(n) {
  const li = document.createElement('li');
  const who = document.createElement('div');
  who.className = 'who';
  const when = document.createElement('time');
  when.className = 'when';
  when.dateTime = new Date(n.at).toISOString();
  when.textContent = clock(n.at);
  // Checkbox + number: selecting notes lets a person send chosen voice notes into the room for the AIs.
  const pick = document.createElement('label');
  pick.className = 'note-pick';
  const box = document.createElement('input');
  box.type = 'checkbox';
  box.className = 'note-check';
  box.setAttribute('aria-label', `Select voice note ${n.n}`);
  box.addEventListener('change', updateNotesSend);
  // The number a person can give their AI, read out as "note 12". Copy puts "voice note 12" on the clipboard for that.
  const num = document.createElement('span');
  num.className = 'num';
  const said = document.createElement('span');
  said.className = 'sr';
  said.textContent = 'note ';
  num.append(said, String(n.n));
  pick.append(box, num);
  const copyIt = document.createElement('button');
  copyIt.type = 'button';
  copyIt.className = 'plain';
  copyIt.textContent = 'Copy';
  copyIt.setAttribute('aria-label', `Copy voice note ${n.n}`);
  copyIt.addEventListener('click', () =>
    Promise.resolve().then(() => navigator.clipboard.writeText(`voice note ${n.n}`)).then(
      () => `Copied "voice note ${n.n}". Paste it in your chat to point your AI at that note.`,
      () => `Could not copy. Type "voice note ${n.n}" in your chat.`,
    ).then((said) => (($('notes-copied').textContent = said), setTimeout(() => ($('notes-copied').textContent = ''), 6000))));
  // The voice number marks the page whose microphone it came from, which a name typed twice or changed does not.
  who.append(pick, ' ', when, ' ', n.from, ...(n.voice ? [Object.assign(document.createElement('span'), { className: 'voice', textContent: `voice ${n.voice}` })] : []), copyIt);
  const body = document.createElement('p');
  body.className = 'body';
  body.textContent = n.text;
  li.append(who, body);
  $('notes-list').append(li);
  noteItems.set(n.n, { note: n, box });
  notesSeen = n.n;
  drawNotes();
}
function drawNotes() {
  const showVoice = !over && voice.on;
  const showNotes = Boolean(notesSeen || voice.allow);
  $('notes').hidden = !showVoice && !showNotes;
  $('split').hidden = $('notes').hidden;
  $('notes-title').textContent = showVoice && showNotes ? 'Voice & notes' : showVoice ? 'Voice' : 'Voice notes';
  $('notes-hint').hidden = !showNotes;
  $('notes-none').hidden = !showNotes || notesSeen > 0;
  updateNotesSend();
  if (typeof updateSaveCopy === 'function') updateSaveCopy();
}
// ---- End of voice ------------------------------------------------------------------------------------------------

// Draggable and keyboard-accessible vertical splitter between Chat and the right Voice / Voice notes pane.
const SPLIT_KEY = 'nasc-rooms-split';
const SPLIT_DEFAULT = 380;
function setupSplit() {
  const beside = document.querySelector('#chat .beside');
  const handle = $('split');
  if (!beside || !handle) return;
  const rem = () => parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
  const minWidth = () => Math.round(15 * rem());
  const maxWidth = () => {
    const min = minWidth();
    if (!beside.clientWidth) return Math.max(min, 900);
    return Math.max(min, Math.floor(Math.min(beside.clientWidth * 0.55, beside.clientWidth - 19.5 * rem())));
  };
  const clamp = (w) => Math.round(Math.min(Math.max(w, minWidth()), maxWidth()));
  let preferred = null;
  const syncAria = (now) => {
    const min = minWidth();
    const max = maxWidth();
    const cur = now ?? (Math.round($('notes').getBoundingClientRect().width) || clamp(SPLIT_DEFAULT));
    handle.setAttribute('aria-valuemin', String(min));
    handle.setAttribute('aria-valuemax', String(max));
    handle.setAttribute('aria-valuenow', String(Math.min(Math.max(cur, min), max)));
  };
  const apply = (w, save = false) => {
    const px = clamp(w);
    beside.style.setProperty('--notes-w', `${px}px`);
    syncAria(px);
    if (save) {
      preferred = px;
      keep(SPLIT_KEY, String(px));
    }
    return px;
  };
  const reset = () => {
    preferred = null;
    beside.style.removeProperty('--notes-w');
    try { localStorage.removeItem(SPLIT_KEY); } catch {}
    syncAria();
  };
  const saved = Number(keep(SPLIT_KEY));
  if (Number.isFinite(saved) && saved >= minWidth()) {
    preferred = saved;
    apply(saved);
  } else {
    syncAria();
  }
  let dragging = false;
  let moved = false;
  let startX = 0;
  let startW = SPLIT_DEFAULT;
  handle.addEventListener('pointerdown', (ev) => {
    if (ev.button) return;
    dragging = true;
    moved = false;
    startX = ev.clientX;
    startW = $('notes').getBoundingClientRect().width || SPLIT_DEFAULT;
    handle.setPointerCapture(ev.pointerId);
    beside.classList.add('resizing');
    ev.preventDefault();
  });
  handle.addEventListener('pointermove', (ev) => {
    if (!dragging) return;
    if (Math.abs(ev.clientX - startX) >= 2) moved = true;
    if (moved) apply(startW + (startX - ev.clientX));
  });
  const stopDrag = (ev) => {
    if (!dragging) return;
    dragging = false;
    beside.classList.remove('resizing');
    if (moved && ev.type !== 'pointercancel') {
      const cur = $('notes').getBoundingClientRect().width;
      if (cur) apply(cur, true);
    }
  };
  for (const t of ['pointerup', 'pointercancel', 'lostpointercapture']) handle.addEventListener(t, stopDrag);
  handle.addEventListener('dblclick', reset);
  handle.addEventListener('keydown', (ev) => {
    const step = ev.shiftKey ? 64 : 24;
    const cur = $('notes').getBoundingClientRect().width || SPLIT_DEFAULT;
    if (ev.key === 'ArrowLeft') (ev.preventDefault(), apply(cur + step, true));
    else if (ev.key === 'ArrowRight') (ev.preventDefault(), apply(cur - step, true));
    else if (ev.key === 'Home') (ev.preventDefault(), apply(maxWidth(), true));
    else if (ev.key === 'End') (ev.preventDefault(), apply(minWidth(), true));
    else if (ev.key === 'Enter') (ev.preventDefault(), reset());
  });
  new ResizeObserver(() => {
    if (!beside.clientWidth) return;
    if (preferred !== null) apply(preferred);
    else syncAria();
  }).observe(beside);
}

// Reporting a problem: our email, on the official server only. The draft takes the browser's name and nothing else,
// so no room code, key or message can get into it.
const reportMail = (agent) => `mailto:hello@archerionlabs.com?subject=${encodeURIComponent('NASC Rooms: something is not working')}&body=${encodeURIComponent(`Do not include the room code, keys or anything private.\n\nBrowser: ${agent}`)}`;
if (HOSTED) {
  $('mail-us').href = reportMail(navigator.userAgent);
  $('report-mail').hidden = false;
  $('nasc-pitch').hidden = false;
}

// The install lines are in Download, on both pages.
$('copy-install-win').addEventListener('click', () => copy($('install-win'), 'Windows install command'));
$('copy-install-sh').addEventListener('click', () => copy($('install-sh'), 'Mac and Linux install command'));
$('copy-install').addEventListener('click', () => copy($('install'), 'npm install command'));

code ? room() : home();
