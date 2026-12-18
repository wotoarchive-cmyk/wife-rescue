/** Loads the game the first time the button is pressed. The window itself (and its error panel) is arcade-shell.js. */
import { arcadeShell, checkSprites } from './arcade-shell.js';

// The picture under the arena. Empty: a neutral one is generated from the letters "woto". To use your own, set a path
// such as 'assets/background.webp' (same origin only; the arena is 122:80, about 3:2).
const BACKGROUND = '';

function generatedBackground() {
  const canvas = document.createElement('canvas');
  canvas.width = 1220; canvas.height = 800;
  const x = canvas.getContext('2d');
  const fade = x.createLinearGradient(0, 0, 0, canvas.height);
  fade.addColorStop(0, '#2f6f80'); fade.addColorStop(0.55, '#1f4350'); fade.addColorStop(1, '#14222c');
  x.fillStyle = '#05080b'; x.fillRect(0, 0, canvas.width, canvas.height);
  x.fillStyle = fade; x.font = '700 10px Consolas, Menlo, monospace'; x.textBaseline = 'top';
  const line = 'woto'.repeat(60);
  for (let row = 0; row * 11 < canvas.height; row++) x.fillText(row % 2 ? line.slice(2) : line, 0, row * 11);
  return canvas;
}

const loadImage = (src) => new Promise((resolve, reject) => {
  const image = new Image();
  image.onload = () => resolve(image);
  image.onerror = () => reject(new Error(`picture: ${src}`));
  image.src = src;
});

const dialog = document.querySelector('[data-arcade]');
const opener = document.querySelector('[data-arcade-open]');
const closer = dialog.querySelector('[data-arcade-close]');
const retry = dialog.querySelector('[data-arcade-retry]');

async function load(onError) {
  const [{ mountArcade }, sprites, background] = await Promise.all([
    import('./arcade-game.js'),
    fetch(new URL('./sprites.json', import.meta.url)).then((response) => {
      if (!response.ok) throw new Error(`sprites: ${response.status}`);
      return response.json();
    }).then(checkSprites),
    BACKGROUND ? loadImage(BACKGROUND) : generatedBackground(),
  ]);
  // ?debug exposes test hooks as window.__arcade (invulnerability, spawning, simulated games).
  return mountArcade(dialog, background, { sprites, debug: location.search.includes('debug'), onError });
}

// A small touch device plays in landscape with touch controls. ?phone=1 makes a computer behave like one.
const isPhone = () =>
  (matchMedia('(pointer: coarse)').matches && Math.min(screen.width, screen.height) < 600) || /[?&]phone=1/.test(location.search);

arcadeShell({
  dialog, opener, closer, retry, load, isPhone,
  onStart: (game) => { if (game.debug) window.__arcade = game.debug; },
});

// Reached only when the script arrived and the window is wired: only now can the button do something.
opener.hidden = false;
document.querySelector('[data-arcade-fallback]').hidden = true;
