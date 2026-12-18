// When the page's script never runs (not delivered, broken, JavaScript off, or opened from disk) there is no dead
// button: the page itself says what to do. When it does run, the button appears and the instructions go.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const css = readFileSync(new URL('../style.css', import.meta.url), 'utf8');

const element = () => ({ hidden: false, addEventListener() {}, classList: { add() {}, remove() {}, contains: () => false } });

/** Runs the real src/main.js on a stand-in page that starts as index.html does: button hidden, instructions shown. */
async function runLoader(name, { dialogMissing = false } = {}) {
  const opener = Object.assign(element(), { hidden: true }), fallback = element();
  const dialog = Object.assign(element(), { querySelector: element });
  const bySelector = { '[data-arcade]': dialogMissing ? null : dialog, '[data-arcade-open]': opener, '[data-arcade-fallback]': fallback };
  globalThis.document = { querySelector: (selector) => bySelector[selector], documentElement: element() };
  const error = await import(`../src/main.js?${name}`).then(() => null, (reason) => reason);
  return { opener, fallback, error };
}

test('when the script runs, the button appears and the instructions go', async () => {
  const { opener, fallback, error } = await runLoader('normal');
  assert.equal(error, null);
  assert.deepEqual([opener.hidden, fallback.hidden], [false, true]);
});

test('when the script fails before the window is wired, the instructions stay and no button appears', async () => {
  const { opener, fallback, error } = await runLoader('broken', { dialogMissing: true });
  assert.ok(error);
  assert.deepEqual([opener.hidden, fallback.hidden], [true, false]);
});

test('the page alone tells how to run the game, with no inline script or style', () => {
  assert.match(html, /<button type="button"[^>]*data-arcade-open[^>]* hidden>/);
  assert.match(html, /<div class="arcade-fallback" data-arcade-fallback>/);
  assert.match(html, /<code>node serve\.mjs<\/code>/);
  assert.match(html, /<a href="http:\/\/localhost:8080\/">/);
  assert.doesNotMatch(html, /<script(?![^>]*\ssrc=)[^>]*>|\son[a-z]+=|\sstyle=/);
});

test('the instructions wait before showing, so a script still on its way does not flash them', () => {
  const rule = css.match(/\.arcade-fallback\s*\{([^}]*)\}/)?.[1] ?? '';
  assert.match(rule, /visibility:\s*hidden/);
  assert.match(rule, /animation:\s*arcade-fallback 0s linear 4s forwards/);
  assert.doesNotMatch(rule, /display:/, 'a display value would override the hidden attribute the script sets');
});
