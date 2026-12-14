// The /open page's one script, and the page works without it. It puts this computer's own download first, and after a
// press of Open NASC Rooms it watches whether the browser seemed to hand the link to a program. No page can ask a
// browser what is installed, so that is a guess: every download stays on the page, and the page says it is a guess.

// The system this browser says it runs on: windows, mac, linux, or mobile for a phone or tablet; undefined when it says
// nothing this knows, as ChromeOS. An iPad says Macintosh, and has a touch screen.
export function systemOf({ userAgent = '', platform = '', userAgentData, maxTouchPoints = 0 } = {}) {
  const said = `${userAgentData?.platform ?? ''} ${platform} ${userAgent}`;
  if (/android|iphone|ipad|ipod/i.test(said) || (/mac/i.test(said) && maxTouchPoints > 1)) return 'mobile';
  if (/\bwin/i.test(said)) return 'windows';
  if (/mac/i.test(said)) return 'mac';
  if (/linux|x11/i.test(said) && !/cros/i.test(said)) return 'linux';
}

// After a press of the button: show('handed') once the browser seems to have handed the link to a program, which it
// shows by this window losing focus or this page being hidden, and show('nothing') when neither came within `wait` ms.
// A sign that comes later, up to `late` ms, still shows 'handed', as when a program took longer to start; after that a
// lost focus is the person's own doing. Returns what stops the watch.
export function watchPress(win, doc, show, { wait = 2500, late = 20_000, clock = globalThis } = {}) {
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

if (typeof document !== 'undefined') {
  const $ = (id) => document.getElementById(id);
  const system = systemOf(navigator);
  const items = [...document.querySelectorAll('#downloads > li[data-system]')];
  const mine = items.find((li) => li.dataset.system === system);
  // The others fold under Other systems; a phone or tablet gets a line instead, and every download folded.
  if (system) {
    const other = document.createElement('details');
    other.className = 'bring';
    const list = Object.assign(document.createElement('ul'), { className: 'cmds' });
    list.append(...items.filter((li) => li !== mine));
    other.append(Object.assign(document.createElement('summary'), { textContent: 'Other systems' }), list);
    $('downloads').after(other);
    $('phone').hidden = system !== 'mobile';
  }
  let stop;
  $('launch').addEventListener('click', () => {
    stop?.();
    $('tried').textContent = '';
    $('retry').hidden = true;
    stop = watchPress(window, document, (what) => {
      if (what === 'handed') {
        $('tried').textContent = '';
        $('retry').hidden = false;
        return;
      }
      $('tried').textContent = 'Nothing opened, so NASC Rooms is probably not on this computer yet. Download it below, open the file, then press Open NASC Rooms again.';
      (mine ?? $('get')).scrollIntoView({ block: 'nearest' }); // brought into view, not focused
    });
  });
  // Tried once as the page loads, as a meeting link does, only in the browsers where that was run: Edge and Chrome, which
  // tell themselves apart from others by userAgentData, and Firefox. There the page stayed as it was, with no error page,
  // whether a program was registered for the link or not; with one, the browser asked first. A reload tries once more.
  if ((navigator.userAgentData || /\bFirefox\//.test(navigator.userAgent)) && system && system !== 'mobile') $('launch').click();
}
