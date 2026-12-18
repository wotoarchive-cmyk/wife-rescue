# Wife Rescue

A small top-down arena game drawn in ASCII characters on a `<canvas>`. You fly a ship that fires by itself at the
closest or most dangerous enemy; you move, dodge and use the nova. Defeat **67 octopuses** to rescue her before your
health reaches zero.

## Play

Needs [Node.js](https://nodejs.org) 18 or later, only for the little local server. No packages to install.

```bash
node serve.mjs          # then open http://localhost:8080/
node serve.mjs --lan    # to open it from a phone on the same network
```

Any static web server works too: serve this folder and open `index.html`. It does not run from `file://`.

## Controls

| Action | Computer | Phone (landscape) |
| --- | --- | --- |
| Start / play again | Enter or click | Tap |
| Move | `W A S D` or arrow keys | Drag on the left side |
| Fire | Automatic | Automatic |
| Nova (7 s cooldown) | Space or right click | NOVA button |
| Pause | `P` | Turn the phone upright |
| Restart | `R` | — |
| Close | Esc or Close | Close |

With the system setting for reduced motion (`prefers-reduced-motion`) there is no blinking, no wobble and no nova spin:
the player keeps facing its target and glows while the nova is out.

## Rules in numbers

| Enemy | Health | Contact damage* | Appears |
| --- | --- | --- | --- |
| Standard octopus | 3 (4 from wave 6) | 8 | from the start |
| Fast, weaving | 2 (3 from wave 6) | 6 | from wave 2 |
| Pulsing | 9 | 10 | from wave 3 |
| Lunging (dotted warning line) | 7 | 12 | from wave 4 |
| Big | 45 | 14 | from wave 6 |
| **Tough octopus** | **8** | **8**, like the standard one | **from the 34th kill**, replacing 1 standard in 3 |

\* Multiplied by 1.9 in the game. A bolt does 1, the nova 3. Health pickups give 12.

## Layout

```
index.html, style.css    the page and the game window
src/main.js              loading, background picture, phone detection
src/arcade-shell.js      the game window: open, close, error panel and Retry
src/arcade-game.js       the whole game: rules, input, drawing
src/sprites.json         the player and octopus drawings (characters and colours)
tools/                   turns drawings (PNG + text) into sprites.json
test/                    rule and failure-handling tests, run with: npm test
```

`src/arcade-game.js` has no imports and can be embedded anywhere: `mountArcade(rootElement, backgroundImageOrCanvas,
{ sprites, debug, onError })` returns `{ start, stop }`. If the game breaks while running, it stops itself and passes
the exception to `onError`. The root element needs the `data-arcade-*` children shown in `index.html`.

## If the game cannot start

A failed download, unreadable drawings or an exception (at start-up or later) stops the game and shows a message with
**Retry** and **Close**; the technical detail is in the browser console. A browser that keeps a failed module download
may need the page to be reloaded.

If the page's own script never runs (opened straight from disk, not delivered, JavaScript off), there is no dead
button: after a few seconds the page explains how to start the local server.

## Background picture

The default background is generated. To use your own, set `BACKGROUND` in `src/main.js`.

## New drawings

`tools/make-arcade-sprites.mjs` expects a folder with `player`, `octo1v2` and `octo2v2`, each as `.png` and `.txt`, made
with an image-to-ASCII converter using a 14.4 × 28.8 px cell grid and a black background.

```bash
node tools/make-arcade-sprites.mjs path/to/drawings
```

## Dependencies

None at run time and none for development: the server, the converter and the tests use Node's own modules. The text
uses IBM Plex Mono if it is installed, otherwise Consolas, Menlo or the default monospace font.

## Testing

`npm test` checks the rules headlessly. It does not check what is on screen or touch input. Open `?debug` for test hooks
(`window.__arcade`), and `?phone=1` to try the phone layout on a computer.

## Licence

**The MIT licence covers the source code only.** See [LICENSE](LICENSE).

The artwork is **not** under MIT: the illustrations, character drawings, sprites, ASCII art and the data representing
their image, including `src/sprites.json`, are © 2026 WOTO, all rights reserved. See
[ASSETS-LICENSE.md](ASSETS-LICENSE.md). Credits are in [CREDITS.md](CREDITS.md).
