// The /open page's script, public/launch.js: which system a browser says it runs on, and what a press of Open NASC Rooms
// leads to, with stand-ins for the window, the page and the clock. Loading it here touches no page: it wires itself
// only where there is a document.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { systemOf, watchPress } from '../public/launch.js';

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

test('the page tries by itself on load only in the browsers where that was run, never on a phone, and only by the same click a press makes', async () => {
  const { readFileSync } = await import('node:fs');
  const script = readFileSync(new URL('../public/launch.js', import.meta.url), 'utf8');
  assert.ok(script.includes("if ((navigator.userAgentData || /\\bFirefox\\//.test(navigator.userAgent)) && system && system !== 'mobile') $('launch').click();"));
  assert.equal(script.match(/\.click\(\)/g).length, 1); // once, on load: nothing calls it again
  assert.doesNotMatch(script, /innerHTML|insertAdjacentHTML|document\.write|eval\(|new Function|location\s*=|location\.(href|assign|replace)/);
});
