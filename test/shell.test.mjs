// Start-up and crash handling: the real window module and the real game, on a minimal stand-in for the browser.
// The error panel itself is markup and CSS; here "shown" means the dialog carries the class that reveals it.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

/** An event target that knows how many listeners it holds, including those removed by an AbortSignal. */
function target(extra = {}) {
  const listeners = new Map();
  return Object.assign({
    addEventListener(type, fn, options) {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type).add(fn);
      options?.signal?.addEventListener('abort', () => listeners.get(type).delete(fn));
    },
    emit(type, event = {}) { for (const fn of [...(listeners.get(type) ?? [])]) fn({ preventDefault() {}, ...event }); },
    count() { return [...listeners.values()].reduce((sum, set) => sum + set.size, 0); },
  }, extra);
}

function classList() {
  const set = new Set();
  return {
    add: (...names) => names.forEach((n) => set.add(n)),
    remove: (...names) => names.forEach((n) => set.delete(n)),
    contains: (n) => set.has(n),
    toggle(n, force) { if (force ?? !set.has(n)) set.add(n); else set.delete(n); },
  };
}

const faults = { draw: false };
const context = () => new Proxy({}, {
  get: (own, key) => own[key] ?? (() => { if (key === 'drawImage' && faults.draw) throw new Error('boom: drawImage'); }),
  set: (own, key, value) => { own[key] = value; return true; },
});
const element = (extra = {}) => {
  const ctx = context();
  return target({ getContext: () => ctx, focus() { this.focused = (this.focused ?? 0) + 1; }, style: {}, classList: classList(), ...extra });
};

const frames = new Map();
let frameId = 0;
globalThis.requestAnimationFrame = (fn) => { frames.set(++frameId, fn); return frameId; };
globalThis.cancelAnimationFrame = (id) => frames.delete(id);
const runFrame = () => { const queued = [...frames.entries()]; frames.clear(); for (const [, fn] of queued) fn(performance.now() + 16); };
globalThis.window = target({ innerWidth: 1280, devicePixelRatio: 1 });
globalThis.document = target({ createElement: () => element(), activeElement: null, documentElement: { classList: classList() } });
globalThis.matchMedia = () => target({ matches: false });
globalThis.HTMLButtonElement = class {};
globalThis.screen = {};

const { arcadeShell, checkSprites } = await import('../src/arcade-shell.js');
const { mountArcade } = await import('../src/arcade-game.js');
const sprites = JSON.parse(readFileSync(new URL('../src/sprites.json', import.meta.url)));
const settle = () => new Promise((resolve) => setImmediate(resolve));

function setup(load) {
  const dialog = element({ open: false, showModal() { this.open = true; }, close() { this.open = false; this.emit('close'); } });
  const opener = element(), closer = element(), retry = element(), page = { classList: classList() };
  const logged = [];
  arcadeShell({ dialog, opener, closer, retry, load, isPhone: () => false, page, log: (error) => logged.push(error) });
  return {
    dialog, opener, closer, retry, page, logged,
    listeners: () => [dialog, opener, closer, retry].map((t) => t.count()),
    failed: () => dialog.classList.contains('is-error'),
    async open() { opener.emit('click'); await settle(); },
    async again() { retry.emit('click'); await settle(); },
  };
}

/** A game that records what the window asks of it. */
function fakeGame({ throwOnStart = false } = {}) {
  const calls = { start: 0, stop: 0 };
  return { calls, start() { calls.start++; if (throwOnStart) throw new Error('boom: start'); }, stop() { calls.stop++; } };
}

test('a load failure shows the error, logs the detail, and Retry loads again without new listeners', async () => {
  const game = fakeGame();
  let loads = 0;
  const ui = setup(async () => { if (++loads === 1) throw new Error('sprites: 404'); return game; });
  const before = ui.listeners();
  await ui.open();
  assert.ok(ui.failed());
  assert.equal(ui.dialog.classList.contains('is-loading'), false);
  assert.deepEqual(ui.logged.map((e) => e.message), ['sprites: 404']);
  assert.equal(ui.retry.focused, 1, 'the keyboard lands on Retry');
  await ui.again();
  assert.equal(ui.failed(), false);
  assert.deepEqual([loads, game.calls.start], [2, 1]);
  assert.deepEqual(ui.listeners(), before);
});

test('an exception while starting stops the partial game, shows the error, and Retry starts a fresh one', async () => {
  const broken = fakeGame({ throwOnStart: true }), good = fakeGame();
  const queue = [broken, good];
  const ui = setup(async () => queue.shift());
  await ui.open();
  assert.ok(ui.failed());
  assert.deepEqual(broken.calls, { start: 1, stop: 1 });
  await ui.again();
  assert.equal(ui.failed(), false);
  assert.deepEqual(good.calls, { start: 1, stop: 0 });
});

test('a double press on Retry does not start twice', async () => {
  const good = fakeGame();
  let loads = 0;
  const ui = setup(async () => { if (++loads === 1) throw new Error('offline'); return good; });
  await ui.open();
  ui.retry.emit('click');
  ui.retry.emit('click');
  await settle();
  assert.deepEqual([loads, good.calls.start], [2, 1]);
});

test('closing while loading and opening again starts the game once', async () => {
  const game = fakeGame();
  let deliver;
  const ui = setup(() => new Promise((resolve) => { deliver = resolve; }));
  await ui.open();
  ui.closer.emit('click');
  await ui.open();
  deliver(game);
  await settle();
  assert.equal(game.calls.start, 1);
  assert.equal(ui.page.classList.contains('arcade-playing'), true);
});

test('a failure after the window was closed shows nothing, and the next opening loads again', async () => {
  const game = fakeGame();
  let loads = 0, fail;
  const ui = setup(() => { loads++; return loads === 1 ? new Promise((_, reject) => { fail = reject; }) : Promise.resolve(game); });
  await ui.open();
  ui.closer.emit('click');
  fail(new Error('late'));
  await settle();
  assert.equal(ui.failed(), false);
  await ui.open();
  assert.deepEqual([loads, game.calls.start, ui.failed()], [2, 1, false]);
});

test('sprite data: the real file passes, missing or malformed data is refused', () => {
  assert.equal(checkSprites(sprites), sprites);
  const broken = [
    null, {}, [],
    { ...sprites, octo2: undefined },
    { ...sprites, player: { ...sprites.player, ink: sprites.player.ink.slice(1) } },
    { ...sprites, player: { ...sprites.player, chars: null } },
    { ...sprites, octo1: { ...sprites.octo1, cols: 0 } },
    { ...sprites, octo1: { ...sprites.octo1, palette: [] } },
  ];
  for (const data of broken) assert.throws(() => checkSprites(data), /sprites/);
});

// ---------- the real game inside the real window ----------
function realGame() {
  const parts = new Map();
  const part = (selector) => { if (!parts.has(selector)) parts.set(selector, element({ getBoundingClientRect: () => ({ left: 0, top: 0, width: 1024, height: 768 }) })); return parts.get(selector); };
  let dialog;
  const ui = setup(async (onError) => {
    Object.assign(dialog, { querySelector: part, clientWidth: 1280, clientHeight: 800 });
    return mountArcade(dialog, null, { sprites, onError });
  });
  dialog = ui.dialog;
  const gameListeners = () => [globalThis.window, globalThis.document, ...parts.values()].reduce((sum, t) => sum + t.count(), 0);
  return { ...ui, gameListeners, stick: () => part('[data-arcade-stick]') };
}

test('with the real game, an exception during start and then Retry leave one set of listeners and one loop', async () => {
  frames.clear();
  const ui = realGame();
  faults.draw = true;
  await ui.open();
  assert.ok(ui.failed());
  assert.deepEqual([ui.gameListeners(), frames.size], [0, 0]);
  faults.draw = false;
  await ui.again();
  assert.equal(ui.failed(), false);
  const clean = ui.gameListeners();
  assert.ok(clean > 10);
  assert.equal(frames.size, 1);
  ui.closer.emit('click');
  assert.deepEqual([ui.gameListeners(), frames.size], [0, 0]);
  await ui.open();
  assert.deepEqual([ui.gameListeners(), frames.size], [clean, 1]);
  ui.closer.emit('click');
});

test('an exception in the animation loop stops it, removes every listener and shows the error', async () => {
  frames.clear();
  const ui = realGame();
  await ui.open();
  const clean = ui.gameListeners();
  ui.stick().style.display = 'block'; // a finger was on the screen
  faults.draw = true;
  runFrame();
  faults.draw = false;
  assert.ok(ui.failed());
  assert.deepEqual([ui.gameListeners(), frames.size, ui.stick().style.display], [0, 0, 'none']);
  assert.deepEqual(ui.logged.map((e) => e.message), ['boom: drawImage']);
  await ui.again();
  assert.deepEqual([ui.failed(), ui.gameListeners(), frames.size], [false, clean, 1]);
  ui.closer.emit('click');
});

test('an exception in an input handler stops the game the same way', async () => {
  frames.clear();
  const ui = realGame();
  await ui.open();
  faults.draw = true;
  globalThis.window.emit('resize'); // layout() redraws the drawings
  faults.draw = false;
  assert.ok(ui.failed());
  assert.deepEqual([ui.gameListeners(), frames.size], [0, 0]);
});

// ---------- the panel in the page ----------
test('the page carries the message, the Retry command and the Close command; the panel wins over the phone overlays', () => {
  const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  assert.match(html, /role="alert">The game couldn't start\. Try again or close this window\.</);
  assert.match(html, /<button type="button"[^>]*data-arcade-retry[^>]*>Retry<\/button>/);
  assert.match(html, /data-arcade-close/);
  const css = readFileSync(new URL('../style.css', import.meta.url), 'utf8');
  assert.match(css, /\.arcade-dialog\.is-error \.arcade-failure\s*\{\s*display:\s*flex/);
  assert.match(css, /\.arcade-dialog\.is-error\[open\] \.arcade-rotate/);
});
