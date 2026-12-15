// The room page's OS detection and button-launch watcher (public/room.js): which system a browser says it runs on, and
// what a press of a Start your AI button leads to, with stand-ins for the window, the page and the clock.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const page = readFileSync(new URL('../public/room.js', import.meta.url), 'utf8');
const { systemOf, watchPress } = new Function(
  `${/\nfunction systemOf\([\s\S]+?\n\}\n/.exec(page)[0]}\n${/\nfunction watchPress\([\s\S]+?\n\}\n/.exec(page)[0]}\nreturn { systemOf, watchPress };`,
)();

test('the page tells the system from what the browser says: Windows, Mac, Linux, a phone or tablet, or nothing it knows', () => {
  for (const [said, system] of [
    [{ userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Safari/537.36 Edg/140.0', platform: 'Win32' }, 'windows'],
    [{ userAgentData: { platform: 'Windows' } }, 'windows'],
    [{ userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15', platform: 'MacIntel' }, 'mac'],
    [{ userAgent: 'Mozilla/5.0 (X11; Linux x86_64; rv:140.0) Gecko/20100101 Firefox/140.0', platform: 'Linux x86_64' }, 'linux'],
    [{ userAgent: 'Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Mobile Safari/537.36', platform: 'Linux armv8l' }, 'mobile'],
    [{ userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1', platform: 'iPhone' }, 'mobile'],
    // An iPad says Macintosh, and has a touch screen; a Mac has none.
    [{ userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15', platform: 'MacIntel', maxTouchPoints: 5 }, 'mobile'],
    [{ userAgent: 'Mozilla/5.0 (X11; CrOS x86_64 16000.0.0) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Safari/537.36', platform: 'Linux x86_64' }, undefined],
    [{}, undefined],
  ]) assert.equal(systemOf(said), system, JSON.stringify(said));
});

// A window and a page that send what a test fires, and a clock moved by hand.
const target = () => {
  const on = new Map();
  return { on, addEventListener: (k, f) => on.set(k, f), removeEventListener: (k, f) => on.get(k) === f && on.delete(k), fire: (k) => on.get(k)?.() };
};
const fakeClock = () => {
  let now = 0;
  const timers = new Map();
  let next = 0;
  return {
    setTimeout: (f, ms) => (timers.set(++next, [now + ms, f]), next),
    clearTimeout: (id) => timers.delete(id),
    tick(ms) {
      now += ms;
      for (const [id, [at, f]] of [...timers]) if (at <= now) timers.delete(id), f();
    },
  };
};

test('after a press, a lost focus or a hidden page within the wait is a hand-off, nothing at all says nothing opened, a late sign still counts, and after that the person is left alone', () => {
  const run = () => {
    const win = target();
    const doc = Object.assign(target(), { hidden: false });
    const clock = fakeClock();
    const shown = [];
    const stop = watchPress(win, doc, (what) => shown.push(what), { wait: 2500, late: 20_000, clock });
    return { win, doc, clock, shown, stop };
  };
  // The browser's question, or the program, takes the focus at once: a hand-off, said once.
  let r = run();
  r.clock.tick(200);
  r.win.fire('blur');
  r.win.fire('blur');
  r.clock.tick(5000);
  assert.deepEqual(r.shown, ['handed']);
  // The program opens its page in a new tab: this page is hidden.
  r = run();
  r.doc.fire('visibilitychange'); // still shown: no sign
  r.doc.hidden = true;
  r.doc.fire('visibilitychange');
  assert.deepEqual(r.shown, ['handed']);
  // Nothing within the wait: nothing opened. A program slow to start still corrects it.
  r = run();
  r.clock.tick(2499);
  assert.deepEqual(r.shown, []);
  r.clock.tick(1);
  assert.deepEqual(r.shown, ['nothing']);
  r.clock.tick(4000);
  r.win.fire('blur');
  assert.deepEqual(r.shown, ['nothing', 'handed']);
  // Once the late time has passed, a lost focus is the person's own doing, and nothing listens any more.
  r = run();
  r.clock.tick(20_000);
  assert.deepEqual([r.shown, r.win.on.size, r.doc.on.size], [['nothing'], 0, 0]);
  // A second press stops the first watch: none of its timers or listeners is left.
  r = run();
  r.stop();
  r.clock.tick(30_000);
  r.win.fire('blur');
  assert.deepEqual([r.shown, r.win.on.size, r.doc.on.size], [[], 0, 0]);
});

test('setupDownload hides Download, folds non-matching systems, cancels watchPress on interaction, and Hide moves focus to the first visible fallback in priority order', () => {
  const setupSrc = /\nlet stopLaunch;[\s\S]+?\nfunction home\(\)/.exec(page)[0].replace(/\nfunction home\(\)$/, '');
  const run = (nav, { homeLinkVis = false, launchBtnVis = true, termSumVis = true } = {}) => {
    const mk = (tag, props = {}) => {
      const listeners = new Map();
      const el = {
        tag, hidden: false, className: '', textContent: '', dataset: {}, children: [], offsetParent: {}, focused: false,
        addEventListener: (k, f) => listeners.set(k, [...(listeners.get(k) ?? []), f]),
        fire: (k, ev = {}) => (listeners.get(k) ?? []).forEach((f) => f(ev)),
        append(...nodes) { this.children.push(...nodes); },
        after(node) { this.afterNode = node; },
        focus() { this.focused = true; focused = this; },
        querySelector(sel) { return sel === 'summary' ? termSummary : null; },
        querySelectorAll(sel) { return sel === '#downloads > li[data-system]' ? items : []; },
        ...props,
      };
      return el;
    };
    let focused = null;
    const items = ['windows', 'mac', 'linux'].map((s) => mk('li', { dataset: { system: s } }));
    const box = mk('section', { id: 'download' });
    const downloads = mk('ul', { id: 'downloads' });
    const hideBtn = mk('button', { id: 'download-hide', hidden: true });
    const phone = mk('p', { id: 'download-phone', hidden: true });
    const homeLink = mk('a', { id: 'home-dl', offsetParent: homeLinkVis ? {} : null });
    const launchBtn = mk('a', { id: 'launch-claude', offsetParent: launchBtnVis ? {} : null });
    const termSummary = mk('summary', { id: 'term-sum', offsetParent: termSumVis ? {} : null });
    const terminal = mk('details', { id: 'terminal' });
    const activeTab = mk('button', { id: 'tab-start', offsetParent: {} });
    const byId = { download: box, downloads, 'download-hide': hideBtn, 'download-phone': phone, terminal };
    const doc = {
      createElement: (tag) => mk(tag),
      querySelector: (sel) => (sel === '#home-download a' ? homeLink : sel === '[role="tab"][aria-selected="true"]' ? activeTab : null),
      querySelectorAll: (sel) => (sel === '#launch a' ? [launchBtn] : sel === '#connect a[href="#download"]' ? [] : sel === 'a[href="#download"]' ? [homeLink] : []),
    };
    let stopped = 0;
    const goCalls = [];
    const env = new Function('$', 'document', 'navigator', 'systemOf', 'goTo', `${setupSrc}\nreturn { setupDownload, setStop: (f) => (stopLaunch = f) };`)(
      (id) => byId[id], doc, nav, systemOf, (...a) => (goCalls.push(a), (box.hidden = false)),
    );
    env.setStop(() => stopped++);
    env.setupDownload();
    return { box, downloads, hideBtn, phone, homeLink, launchBtn, termSummary, activeTab, goCalls, getStopped: () => stopped, getFocused: () => focused };
  };

  // Desktop Windows: hides Download, unhides Hide, folds mac/linux under Other systems; Hide on room page skips hidden #home-download a.
  const win = run({ userAgent: 'Windows NT 10.0' }, { homeLinkVis: false, launchBtnVis: true });
  assert.deepEqual([win.box.hidden, win.hideBtn.hidden, win.downloads.hidden, win.phone.hidden], [true, false, false, true]);
  assert.equal(win.downloads.afterNode.children[0].textContent, 'Other systems');
  assert.deepEqual(win.downloads.afterNode.children[1].children.map((x) => x.dataset.system), ['mac', 'linux']);
  win.box.hidden = false;
  win.box.fire('click');
  assert.equal(win.getStopped(), 1);
  win.hideBtn.fire('click');
  assert.deepEqual([win.box.hidden, win.getFocused()?.id], [true, 'launch-claude']);

  // Non-hosted room page where #launch has no visible button and #home-download is hidden: Hide lands on #terminal summary.
  const selfHosted = run({ userAgent: 'Windows NT 10.0' }, { homeLinkVis: false, launchBtnVis: false, termSumVis: true });
  selfHosted.box.hidden = false;
  selfHosted.hideBtn.fire('click');
  assert.equal(selfHosted.getFocused()?.id, 'term-sum');

  // Mobile: hides #downloads, shows phone notice, labels summary "Downloads for a computer".
  const mob = run({ userAgent: 'iPhone', maxTouchPoints: 5 }, { homeLinkVis: false, launchBtnVis: false, termSumVis: false });
  assert.deepEqual([mob.downloads.hidden, mob.phone.hidden, mob.downloads.afterNode.children[0].textContent], [true, false, 'Downloads for a computer']);
  assert.equal(mob.downloads.afterNode.children[1].children.length, 3);
  mob.box.hidden = false;
  mob.hideBtn.fire('click');
  assert.equal(mob.getFocused()?.id, 'tab-start');

  // Handed never re-hides Download, and ended() cancels watchPress.
  assert.ok(page.includes("if (what === 'handed') {\n            $('launch-status').textContent = '';\n            return;\n          }"));
  assert.ok(page.includes("function ended() {\n  stopLaunch?.();"));
  assert.doesNotMatch(page, /innerHTML|insertAdjacentHTML|document\.write|eval\(|new Function/);
});
