'use strict';
// The bar above the app: the time left, how the team is, and the ways to it. The front puts this script into the app's
// pages and answers /_stack/state, from which everything here is drawn.
(() => {
  // Not again inside a frame.
  if (window.top !== window) return;

  // Paperclip has to be called back within 30 seconds of being so: this, and the 3 the front waits for its answer.
  const EVERY = 10000;
  const WAIT = 8000;
  // When the minutes change colour: time enough to finish something, and not most of the hour.
  const SOON = 300000;

  // The included key, or one of the person's own, no longer does the work: only another key helps.
  const KEY_TROUBLE = {
    dollar: 'The included AI dollar is used up.',
    refused: 'The AI key was refused.',
    'no money': 'There is no money left on the AI key.',
  };
  // In a trial that takes no other key its team has done what it could.
  const USED_UP = 'The AI dollar of your trial is used up, but the app goes on.';

  const look = `
div { position: fixed; inset: 0 0 auto; z-index: 2147483647; box-sizing: border-box; min-height: 44px; padding: 0 12px;
  display: flex; flex-wrap: wrap; align-items: center; column-gap: 14px;
  background: #fff; color: #17182b; box-shadow: inset 0 -1px #d9dde5; font: 14px/1.3 system-ui, sans-serif; }
time, span { padding: 6px 0; }
time { font-weight: 600; font-variant-numeric: tabular-nums; white-space: nowrap; }
.soon { color: #d3261a; }
nav { display: flex; margin-left: auto; }
a, button { display: flex; align-items: center; box-sizing: border-box; min-width: 44px; min-height: 44px; justify-content: center; padding: 0 10px;
  border: 0; background: none; color: inherit; font: inherit; font-weight: 600; white-space: nowrap; cursor: pointer;
  text-decoration: underline; text-decoration-color: #b4bac7; text-underline-offset: .2em; }
a:hover, button:hover { text-decoration-color: currentColor; }
/* 44 px to press, 34 to see. */
.main { margin-left: 6px; padding: 0 14px; border: solid transparent; border-width: 5px 0; border-radius: 17px / 22px; background: #17182b padding-box; color: #fff; text-decoration: none; }
.main:hover { background-color: #2a2c4a; }
a:focus-visible, button:focus-visible { outline: 3px solid #2448e8; outline-offset: -3px; }
[hidden] { display: none; }
@media (max-width: 480px) {
  div { padding: 0 8px; column-gap: 6px; font-size: 13px; }
  /* What it says stays beside the time, in two lines where it is long. 80 px: the time at its longest and the gap. */
  span { max-width: calc(100% - 80px); }
  a, button { padding: 0 5px; }
  .main { margin-left: 2px; padding: 0 9px; }
}`;

  // Style sheets made here are not stopped by a content security policy that forbids inline styles.
  const sheet = (text) => {
    const made = new CSSStyleSheet();
    made.replaceSync(text);
    return made;
  };
  const make = (tag, text = '', attributes = {}) => {
    const node = document.createElement(tag);
    node.textContent = text;
    for (const name in attributes) node.setAttribute(name, attributes[name]);
    return node;
  };

  // In its own shadow tree, so that neither styles the other.
  const host = make('stack-bar');
  const strip = make('div', '', { role: 'region', 'aria-label': 'About this app' });
  // A timer is not read out by itself, a status is.
  const time = make('time', '', { role: 'timer' });
  const note = make('span', '', { role: 'status' });
  const links = make('nav');
  const key = make('a');
  const undo = make('button');
  const yes = make('button', 'Yes');
  const no = make('button', 'No');
  const door = make('a');
  const fresh = make('button', 'Show it');
  const back = make('a', 'Back to StackRun');
  fresh.className = 'main';
  back.className = 'main';
  yes.className = 'main';
  links.append(undo, no, yes, key, door, fresh, back);
  strip.append(time, note, links);
  const shadow = host.attachShadow({ mode: 'open' });
  shadow.adoptedStyleSheets = [sheet(look)];
  shadow.append(strip);
  // The bar takes a second line where the words need one, and the app makes room for it.
  const room = sheet('');
  new ResizeObserver(() => room.replaceSync(`:root{--stack-bar:${strip.offsetHeight}px}`)).observe(strip);

  let state = null;
  let version; // the one this page is of
  // The end by this browser's steady clock, from the seconds the front says are left: the visitor's clock plays no part.
  let end = Infinity;
  let asks = false; // "Undo the last change?" waits for an answer
  let words = ''; // what came of a press
  let tick;

  function show() {
    clearTimeout(tick);
    const left = end - performance.now();
    const over = left <= 0;
    const away = state.team === 'away';
    const needsKey = !away && (state.trouble === 'dollar' && !state.ownKey ? USED_UP : KEY_TROUBLE[state.trouble]);
    const quiet = !over && !asks;
    const changed = state.version !== version;
    const redo = state.undo === 'redo';

    time.textContent = over ? 'Your trial time is over.' : `${Math.ceil(left / 60000)} min left`;
    time.className = left <= SOON ? 'soon' : '';
    let says = '';
    if (asks) says = `${redo ? 'Bring the change back?' : 'Undo the last change?'} Your expenses stay.`;
    else if (words) says = words;
    else if (changed) says = 'The app has changed.';
    else if (state.busy) says = 'A change is being put in.';
    else if (away) says = 'Your AI team is away. The app goes on without it.';
    else if (state.trouble === 'not started') says = 'Your AI team has not started yet. It tries again.';
    // Whatever else there is to say: the way to another key does not stand there without its reason.
    if (needsKey && !asks) says = `${says} ${needsKey}`.trim();
    note.textContent = over ? '' : says;
    note.hidden = !note.textContent;

    // On a phone there is no room for it beside "Show it", so then it is there only when it is needed. Where the trial
    // takes no other key, its page on StackRun is what helps.
    key.hidden = !quiet || away || (!needsKey && (changed || !state.ownKey));
    if (state.ownKey) key.textContent = state.key === 'own' ? 'Your AI key' : 'Use your own key';
    else key.textContent = 'Your trial on StackRun';
    key.className = needsKey && !changed ? 'main' : '';
    key.href = state.ownKey ? `${state.door}?to=key` : state.page;
    // A team that has done what it could takes no new wish, but the last one and what became of it stand there.
    const usedUp = needsKey && !state.ownKey;
    door.hidden = !quiet || away || Boolean(usedUp ? changed : needsKey);
    door.textContent = usedUp ? 'Your AI team' : 'Change it with your AI team';
    door.className = changed || usedUp ? '' : 'main';
    door.href = state.door;
    fresh.hidden = !quiet || !changed;
    undo.hidden = !quiet || !state.undo;
    undo.textContent = redo ? 'Redo' : 'Undo';
    yes.hidden = over || !asks;
    no.hidden = yes.hidden;
    back.hidden = !over;
    back.href = state.page;
    // Again when the number changes.
    if (left > 0) tick = setTimeout(show, left % 60000 || 60000);
  }

  let next;
  let looking = false;
  async function check() {
    if (looking) return;
    looking = true;
    clearTimeout(next);
    try {
      const answer = await fetch('/_stack/state', { cache: 'no-store', signal: AbortSignal.timeout(WAIT) });
      if (answer.status === 403 && state) end = performance.now();
      if (answer.ok) {
        state = await answer.json();
        version ??= state.version;
        end = performance.now() + state.left * 1000;
        asks &&= Boolean(state.undo);
      }
    } catch { /* The app is being started again, or the visitor is offline: what is shown stays, and the clock runs on. */ }
    looking = false;
    if (state) {
      show();
      if (!host.isConnected) document.documentElement.insertBefore(host, document.body);
    }
    if (end > performance.now()) next = setTimeout(check, EVERY);
  }

  // Only when asked: somebody may be typing.
  fresh.addEventListener('click', () => location.reload());
  undo.addEventListener('click', () => {
    words = '';
    asks = true;
    show();
    no.focus();
  });
  no.addEventListener('click', () => {
    asks = false;
    show();
    undo.focus();
  });
  yes.addEventListener('click', async () => {
    asks = false;
    words = 'One moment, the app is back in a few seconds.';
    state.undo = null;
    show();
    // The front answers when the other version is up.
    const done = await fetch('/_stack/undo', { method: 'POST' }).then((answer) => answer.ok, () => false);
    if (done) return location.reload();
    words = 'That did not work. The app runs on as it was.';
    await check();
    words = ''; // shown until the next look
  });

  // Only now: a framework that takes over the page it sent has to find it as it was sent.
  const start = () => setTimeout(() => {
    document.adoptedStyleSheets = [...document.adoptedStyleSheets, room];
    check();
  }, 100);
  if (document.readyState === 'complete') start();
  else window.addEventListener('load', start);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') check();
  });
})();
