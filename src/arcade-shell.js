/**
 * The game window: opens it, loads the game, starts it, and when anything fails shows the error panel with Retry
 * instead of a black window. The technical detail goes to the console only. The same file is used by the standalone
 * game and by the portfolio. No imports: the page passes everything in.
 *
 * @typedef {{ start(options: { phone: boolean }): void, stop(): void, debug?: unknown }} Game
 */

/**
 * Refuses character drawings the game could not draw, before they turn into a black window.
 * @template T
 * @param {T} sprites
 * @returns {T}
 */
export function checkSprites(sprites) {
  for (const name of ['player', 'octo1', 'octo2']) {
    const d = /** @type {any} */ (sprites)?.[name];
    const grid = (list) => Array.isArray(list) && list.length === d.rows && list.every((row) => typeof row === 'string' && row.length === d.cols);
    const sound = d && d.cols > 0 && d.rows > 0 && Array.isArray(d.palette) && d.palette.length > 0 && grid(d.ink) && grid(d.chars);
    if (!sound) throw new Error(`sprites: "${name}" is missing or malformed`);
  }
  return sprites;
}

/**
 * Wires the buttons of the game window. Call it once per page.
 * @param {object} parts
 * @param {HTMLDialogElement} parts.dialog the game window; `is-loading` and `is-error` on it show the two panels
 * @param {HTMLElement} parts.opener
 * @param {HTMLElement} parts.closer
 * @param {HTMLElement} parts.retry
 * @param {(onError: (error: unknown) => void) => Promise<Game>} parts.load fetches and mounts the game; the game
 *   calls `onError` if it breaks after it has started
 * @param {() => boolean} parts.isPhone
 * @param {(game: Game) => void} [parts.onStart]
 * @param {HTMLElement} [parts.page]
 * @param {(error: unknown) => void} [parts.log]
 */
export function arcadeShell({ dialog, opener, closer, retry, load, isPhone, onStart, page = document.documentElement, log = (error) => console.error(error) }) {
  let loading = null; // the promise of the mounted game, kept between openings
  let running = null; // the game that was started and not yet stopped
  let attempt = 0; // opening, closing, retrying or failing makes any older attempt give up

  const stop = () => {
    const game = running;
    running = null;
    try { game?.stop(); } catch (error) { log(error); }
  };

  const fail = (error) => {
    log(error);
    attempt++;
    stop();
    loading = null; // Retry starts from a freshly mounted game
    if (!dialog.open) return;
    dialog.classList.remove('is-loading');
    dialog.classList.add('is-error');
    retry.focus();
  };

  async function run() {
    const mine = ++attempt;
    dialog.classList.remove('is-error');
    dialog.classList.add('is-loading');
    try {
      loading ??= load(fail).catch((error) => { loading = null; throw error; });
      const game = await loading;
      if (mine !== attempt || !dialog.open) return; // closed or restarted while loading
      dialog.classList.remove('is-loading'); // before start(): a hidden canvas cannot take focus
      running = game;
      game.start({ phone: isPhone() });
      onStart?.(game);
    } catch (error) {
      if (!dialog.open) log(error);
      else if (mine === attempt) fail(error);
    }
  }

  opener.addEventListener('click', () => {
    page.classList.add('arcade-playing');
    dialog.showModal();
    run();
  });
  retry.addEventListener('click', () => {
    if (!dialog.classList.contains('is-error')) return;
    closer.focus(); // Retry is about to disappear: the keyboard stays inside the window
    run();
  });
  closer.addEventListener('click', () => dialog.close());
  // Closing by any route (button, Escape) stops the loop, removes the listeners and releases fullscreen.
  dialog.addEventListener('close', () => {
    attempt++;
    page.classList.remove('arcade-playing');
    stop();
  });
}
