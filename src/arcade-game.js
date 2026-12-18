// @ts-nocheck
/**
 * Wife Rescue: a playable arena game drawn in characters.
 *
 * A top-down arena, one character that fires by itself, 67 octopuses to defeat, 0 HP loses. Arena, effects and HUD are
 * characters: a 128 x 48 grid (a cell is 1:2, so the picture is exactly 4:3) drawn on one canvas through a glyph atlas.
 * Under them sits the background picture. The player and the enemies are hand-made character drawings (sprites data, made
 * by make-arcade-sprites.mjs), rasterized once per canvas size and drawn as images between the arena and the effects,
 * so that the player can rotate towards its target and spin during the nova.
 *
 * The game starts and stops with its window, keyboard and pointer listeners exist only while it is open, and
 * prefers-reduced-motion switches off blinks, flicker, wobble and the nova spin (the game itself stays playable).
 * Nothing leaves the page: no network request, no storage, no cookies. No imports: the page passes everything in.
 *
 * The file is kept untyped on purpose (// @ts-nocheck): it grew from a demo and retyping it would risk changing it.
 */
export function mountArcade(root, BG2, { sprites: SPRITES, debug = false, onError = (error) => console.error(error) }) {
  const q = (sel) => root.querySelector(sel);
  const cv = q('[data-arcade-canvas]'), stage = q('[data-arcade-stage]'), stickEl = q('[data-arcade-stick]'), knobEl = q('[data-arcade-knob]'), novaBtn = q('[data-arcade-nova]');
  const reduce = matchMedia('(prefers-reduced-motion: reduce)');
  let calm = reduce.matches;
  let phone = false;
  const fl = (rate) => (calm ? 1 : Math.floor(G.time * rate) % 2); // a blink: steady "on" when motion is reduced
  const COLS = 128, ROWS = 48, N = COLS * ROWS;
  const WU = 128, HU = 96;                       // world units: 1 unit = one column; a row = 2 units (cells are 1:2)
  const FIELD = { x0: 7, x1: 121, y0: 14, y1: 86 }; // where the player may move
  const GOAL = 67, MAXHP = 100;
  const BRUTE_FROM = 34;          // kills: the tougher octopus only appears in the second half of the 67
  const BRUTE_EVERY = 3;          // from then on, one standard octopus in three is a tougher one
  const NOVA_R = 32;              // the nova ring grows to this radius; the player's full turn follows it
  const TURN = 20;                // radians per second: how fast the player turns towards its target
  const PLAYER_H = 3.8;           // drawn height of the player, in world units (the width follows the drawing)

  // ---------- palette: the site's own tokens, mixed over the surface colour ----------
  const SURF = '#232a33', SOFT = '#c9cdd2', ACC = '#d8a657', INK = '#e9e6e0';
  const rgb = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
  const mix = (a, b, p) => { const A = rgb(a), B = rgb(b); return '#' + A.map((v, i) => Math.round(v + (B[i] - v) * p).toString(16).padStart(2, '0')).join(''); };
  const TONE = [mix(SURF, SOFT, .09), mix(SURF, SOFT, .16), mix(SURF, SOFT, .26), mix(SURF, SOFT, .40), mix(SURF, SOFT, .58),
    mix(SURF, ACC, .30), mix(SURF, ACC, .48), mix(SURF, ACC, .68), mix(SURF, ACC, .90), mix(ACC, INK, .72)];

  // ---------- helpers ----------
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const rnd = (a = 0, b = 1) => a + Math.random() * (b - a);
  const hash = (x, y, s = 0) => { let h = Math.imul(x | 0, 374761393) ^ Math.imul(y | 0, 668265263) ^ Math.imul(s | 0, 1274126177); h = Math.imul(h ^ (h >>> 13), 1103515245); return ((h ^ (h >>> 16)) >>> 0) / 4294967296; };
  const sm = (t) => t * t * (3 - 2 * t);
  const vnoise = (x, y, s = 0) => { const xi = Math.floor(x), yi = Math.floor(y), xf = sm(x - xi), yf = sm(y - yi); const a = hash(xi, yi, s), b = hash(xi + 1, yi, s), c = hash(xi, yi + 1, s), d = hash(xi + 1, yi + 1, s); return a + (b - a) * xf + (c - a) * yf + (a - b - c + d) * xf * yf; };
  const fbm = (x, y, s = 0) => .55 * vnoise(x, y, s) + .3 * vnoise(x * 2.1, y * 2.1, s + 1) + .15 * vnoise(x * 4.3, y * 4.3, s + 2);
  const lineCh = (dx, dy) => { const a = Math.abs(Math.atan2(dy, dx)), g = a > Math.PI / 2 ? Math.PI - a : a; if (g < .39) return '-'; if (g > 1.18) return '|'; return dx * dy < 0 ? '/' : '\\'; };
  const cc = (s) => s.charCodeAt(0);

  // ---------- cell buffers ----------
  const code = new Uint8Array(N), tone = new Uint8Array(N), over = new Uint8Array(N), lm = new Float32Array(N), back = new Uint8Array(N); // back: 1 = soft dark plate behind a character/effect, 2 = opaque panel
  const gcode = new Uint8Array(N).fill(32), gtone = new Uint8Array(N), gflag = new Uint8Array(N); // ground; flag 2 wall, 4 rune
  const put = (r, c, ch, t) => { if (r < 0 || r >= ROWS || c < 0 || c >= COLS) return; const i = r * COLS + c; code[i] = typeof ch === 'number' ? ch : cc(ch); tone[i] = t; over[i] = 1; }; // over: drawn above the sprites
  const text = (r, c, s, t) => { for (let k = 0; k < s.length; k++) if (s[k] !== ' ') put(r, c + k, s[k], t); };
  const textC = (r, s, t) => text(r, Math.round((COLS - s.length) / 2), s, t);

  // ---------- ground: a stone arena with walls, torches and the coloured picture underneath (see buildBg) ----------
  const TORCHES = [];
  function buildGround() {
    for (let r = 0; r < ROWS; r++) for (let c = 0; c < COLS; c++) {
      const i = r * COLS + c; let ch = 32, tn = 0, fl = 0;
      const wall = r < 4 || r >= 44 || c < 3 || c >= 125;
      if (wall) {
        fl = 2;
        const edge = r === 3 || r === 44 || c === 2 || c === 125;
        if (edge) { ch = (r === 3 || r === 44) ? 61 : 124; tn = 2; }
        else {
          const vertical = c < 3 || c >= 125;
          const mortar = vertical ? (r % 3 === 0) : ((c + (r % 2) * 3) % 6 === 0);
          ch = mortar ? (vertical ? 45 : 124) : (hash(c, r, 1) < .55 ? 35 : 37); tn = mortar ? 0 : 1;
          if (!mortar && hash(c, r, 2) < .1) { ch = 46; tn = 0; }
        }
      } else {
        const sr = Math.floor(r / 6), off = (sr % 2) * 6;
        const onH = r % 6 === 0, onV = (c + off) % 12 === 0;
        const n2 = fbm(c * .15, r * .3, 9), n = fbm(c * .09, r * .18, 3);
        if ((onH || onV) && n2 > .33 && hash(c, r, 3) > .1) { ch = onH ? 45 : 124; tn = 1; }
        else if (hash(c, r, 1) < .2 + (n > .6 ? .1 : 0)) {
          const p = hash(c, r, 2);
          ch = cc(p < .4 ? '.' : p < .66 ? ',' : p < .82 ? "'" : p < .93 ? ':' : '`');
          tn = n > .6 ? 1 : (hash(c, r, 4) < .2 ? 2 : 0);
          if (n > .64 && p > .5) { ch = cc(p > .8 ? '"' : ';'); tn = 1; }
        }
      }
      gcode[i] = ch; gtone[i] = tn; gflag[i] = fl;
    }
    // the arena interior stays empty in the character layer: the coloured WOTO picture is drawn underneath it, see buildBg()
    for (let r = 4; r < 44; r++) for (let c = 3; c < 125; c++) { const k = r * COLS + c; gcode[k] = 32; gtone[k] = 0; gflag[k] = 0; }
    // torches: a flame cell on the wall's lit edge, and a light
    for (const [c, r] of [[30, 4], [98, 4], [30, 43], [98, 43], [3, 17], [3, 31], [124, 17], [124, 31]]) TORCHES.push({ c, r, x: c + .5, y: (r + .5) * 2, ph: Math.random() * 6 });
  }
  buildGround();

  function halo(r, c, rx = 1, ry = 0) { // soft dark plate behind projectiles, nova and danger markers
    for (let dr = -ry; dr <= ry; dr++) for (let dc = -rx; dc <= rx; dc++) { const rr = r + dr, cc2 = c + dc; if (rr < 0 || rr >= ROWS || cc2 < 0 || cc2 >= COLS) continue; const q = rr * COLS + cc2; if (gflag[q] & 2) continue; back[q] = Math.max(back[q], 1); }
  }

  // ---------- sprites: the character drawings, rasterized for the current canvas size ----------
  const makeCanvas = (w, h) => { const c = document.createElement('canvas'); c.width = Math.max(1, Math.round(w)); c.height = Math.max(1, Math.round(h)); return c; };
  const MW = 6, MH = 12; // one drawing cell on the master canvas
  function masters(d) { // the drawing at full size (colour under each letter keeps the shape solid when small) and its silhouette
    const art = makeCanvas(d.cols * MW, d.rows * MH), solid = makeCanvas(art.width, art.height), a = art.getContext('2d'), b = solid.getContext('2d');
    a.font = `700 ${MW / .6}px "IBM Plex Mono", Consolas, monospace`; a.textAlign = 'center'; a.textBaseline = 'middle'; b.fillStyle = '#fff';
    for (let r = 0; r < d.rows; r++) for (let c = 0; c < d.cols; c++) {
      const v = d.ink[r][c]; if (v === ' ') continue;
      const x = c * MW, y = r * MH;
      b.fillRect(x, y, MW, MH);
      a.fillStyle = v === '#' ? '#10141a' : d.palette[parseInt(v, 36)];
      if (v === '#') { a.fillRect(x, y, MW, MH); continue; }
      a.globalAlpha = .72; a.fillRect(x, y, MW, MH); a.globalAlpha = 1; a.fillText(d.chars[r][c], x + MW / 2, y + MH / 2);
    }
    return { art, solid };
  }
  function shrink(src, w, h) { // halve until close, then draw at the final size: a single big step would drop thin lines
    let cur = src;
    while (cur.width > w * 2) { const next = makeCanvas(cur.width / 2, cur.height / 2); next.getContext('2d').drawImage(cur, 0, 0, next.width, next.height); cur = next; }
    const out = makeCanvas(w, h); out.getContext('2d').drawImage(cur, 0, 0, out.width, out.height); return out;
  }
  function tinted(src, colour) { const c = makeCanvas(src.width, src.height), x = c.getContext('2d'); x.drawImage(src, 0, 0); x.globalCompositeOperation = 'source-in'; x.fillStyle = colour; x.fillRect(0, 0, c.width, c.height); return c; }
  function outlined(art, rings) { // art over one or more outlines (widest first), so it never melts into the picture behind it
    const pad = Math.ceil(rings[0][0]) + 1, out = makeCanvas(art.width + pad * 2, art.height + pad * 2), x = out.getContext('2d');
    for (const [radius, shape] of rings) for (let k = 0; k < 12; k++) { const a = k / 12 * Math.PI * 2; x.drawImage(shape, pad + Math.cos(a) * radius, pad + Math.sin(a) * radius); }
    x.drawImage(art, pad, pad); return out;
  }
  const MASTER = {};
  let gfx = {};
  function buildSprites() {
    gfx = {};
    const edge = Math.max(1.5, cw * .34);
    for (const [name, art, wide, tall] of [['player', 'player', 0, PLAYER_H], ...Object.entries(ETYPE).map(([type, d]) => [type, d.art, d.w, 0])]) {
      const d = SPRITES[art], m = (MASTER[art] ??= masters(d)), ratio = d.cols / (d.rows * 2);
      const w = (wide || tall * ratio) * cw, h = (tall || wide / ratio) * cw;
      const small = shrink(m.art, w, h), shape = shrink(m.solid, w, h), dark = tinted(shape, '#07090d');
      const flash = makeCanvas(small.width, small.height), f = flash.getContext('2d');
      f.drawImage(small, 0, 0); f.globalCompositeOperation = 'source-atop'; f.fillStyle = 'rgba(255,238,205,.82)'; f.fillRect(0, 0, flash.width, flash.height);
      const rim = Math.max(1.35, edge * 4 / 9); // the player is small, so its edge is thinner too, but never so thin that it fades
      const rings = name === 'player' ? [[rim * 2, tinted(shape, ACC)], [rim, dark]] : [[edge, dark]]; // the amber edge marks "you"
      gfx[name] = { art: outlined(small, rings), flash: outlined(flash, rings) };
      if (name === 'player') gfx.charged = outlined(small, [[rim * 3.4, tinted(shape, INK)], [rim * 2, tinted(shape, ACC)], [rim, dark]]);
    }
  }
  // world units to canvas pixels, at the centre of the cell the character effects use
  function drawSprite({ image, x, y, angle = 0, sx = 1, sy = 1, snap = false }) {
    let px = (x + .5) * cw, py = (y + 1) * cw;
    if (snap) { px = Math.round(px - image.width / 2) + image.width / 2; py = Math.round(py - image.height / 2) + image.height / 2; } // a small drawing stays sharp on whole pixels
    ctx.save(); ctx.translate(px, py);
    if (angle) ctx.rotate(angle);
    if (sx !== 1 || sy !== 1) ctx.scale(sx, sy);
    ctx.drawImage(image, -image.width / 2, -image.height / 2);
    ctx.restore();
  }

  // ---------- game state ----------
  // Every enemy is drawn as octo1 (w: drawn width in world units), except the brute, drawn as octo2. The brute has the
  // same speed, reach and contact damage as the standard enemy (imp): only its health differs.
  const ETYPE = {
    imp: { hp: 3, spd: 22, r: 2.4, dmg: 8, art: 'octo1', w: 7 },
    bat: { hp: 2, spd: 33, r: 2.4, dmg: 6, art: 'octo1', w: 6 },
    slime: { hp: 9, spd: 11, r: 3.2, dmg: 10, art: 'octo1', w: 8 },
    spider: { hp: 7, spd: 24, r: 3.6, dmg: 12, art: 'octo1', w: 9 },
    ogre: { hp: 45, spd: 13, r: 5.2, dmg: 14, art: 'octo1', w: 13 },
    brute: { hp: 8, spd: 22, r: 2.4, dmg: 8, art: 'octo2', w: 9.5 },
  };
  const DANGER = { imp: 0, bat: 5, slime: 2, spider: 12, ogre: 20, brute: 0 }; // auto-aim prefers the closest enemy, nudged toward the nastier ones
  const G = { state: 'menu', time: 0, frame: 0, endAt: 0, scale: 1, god: false, bot: false, result: null };
  let P, enemies, bolts, parts, pickups, spawns, novas, kills, startedAt, stats;
  let wave, queue, spawnT, restT, idleT, peakAlive, impsLate;
  const input = { keys: new Set(), mx: WU / 2 + 20, my: HU / 2, down: false, rdown: false };

  function reset() {
    P = { x: 64, y: 58, hp: MAXHP, ax: 0, ay: -1, face: 0, spin: null, cool: 0, inv: 0, nova: 0, flash: 0, vx: 0, vy: 0, kx: 0, ky: 0 };
    enemies = []; bolts = []; parts = []; pickups = []; spawns = []; novas = [];
    kills = 0; startedAt = G.time; stats = { shots: 0, hits: 0 }; wave = -1; queue = []; spawnT = 0; restT = 0; idleT = 0; peakAlive = 0; impsLate = 0; P.target = null;
    G.endAt = 0; G.result = null;
  }

  function edgePoint() {
    const e = Math.floor(rnd(0, 4));
    if (e === 0) return { x: rnd(FIELD.x0 + 2, FIELD.x1 - 2), y: FIELD.y0 + 2 };
    if (e === 1) return { x: rnd(FIELD.x0 + 2, FIELD.x1 - 2), y: FIELD.y1 - 2 };
    if (e === 2) return { x: FIELD.x0 + 2, y: rnd(FIELD.y0 + 4, FIELD.y1 - 4) };
    return { x: FIELD.x1 - 2, y: rnd(FIELD.y0 + 4, FIELD.y1 - 4) };
  }
  function queueSpawn(type, at) {
    let pt = at;
    if (!at) { // never directly on the player: at least 46 units away, and not stacked on another marker
      for (let k = 0; k < 24; k++) { pt = edgePoint(); if (Math.hypot(pt.x - P.x, pt.y - P.y) >= 46 && !spawns.some((s) => Math.hypot(s.x - pt.x, s.y - pt.y) < 10)) break; }
    }
    spawns.push({ type, x: pt.x, y: pt.y, t: at ? .5 : rnd(.95, 1.15), delays: 0 });
  }
  function spawnEnemy(type, x, y) {
    enemies.push({ type, x, y, hp: ETYPE[type].hp + ((type === 'imp' || type === 'bat') && wave >= TUNE.hpBonusWave ? 1 : 0), vx: 0, vy: 0, kx: 0, ky: 0, flash: 0, ph: rnd(0, 6.28), dash: rnd(1.5, 3), mode: 'chase', lx: 0, ly: 0, dead: false });
  }
  // The director: waves that grow gradually, with a breather after each one. Nothing spawns on top of the player.
  // Balance knobs (tuned with scripted players, see the report): waves grow gradually, with a breather after each one.
  const TUNE = { base: 5, grow: 2.5, maxSize: 22, int0: .9, intSlope: .06, intMin: .22, capBase: 7, capGrow: 3.0, capMax: 32, hpBonusWave: 5, speedGain: .035, cool: .22, dmgMul: 1.9, breathMul: 1.7 };
  function waveSize(w) { return Math.min(TUNE.maxSize, Math.round(TUNE.base + w * TUNE.grow)); }
  function typeFor(w) {
    const r = Math.random();
    if (w <= 0) return 'imp';
    if (w === 1) return r < .7 ? 'imp' : 'bat';
    if (w === 2) return r < .5 ? 'imp' : r < .78 ? 'bat' : 'slime';
    if (w === 3) return r < .4 ? 'imp' : r < .65 ? 'bat' : r < .85 ? 'slime' : 'spider';
    return r < .3 ? 'imp' : r < .5 ? 'bat' : r < .72 ? 'slime' : 'spider';
  }
  function startWave() {
    wave++; const w = wave, q = [];
    for (let i = 0; i < waveSize(w); i++) q.push(typeFor(w));
    if (w >= 5 && (w === 5 || w % 3 === 2)) q.splice(Math.floor(q.length * .55), 0, 'ogre');
    queue = q; spawnT = .8; restT = 0; idleT = 0;
  }
  function breath() { return wave < 0 ? 3.5 : wave < 2 ? 3 : wave < 4 ? 4 : 5; }
  // From BRUTE_FROM kills on, one standard enemy in BRUTE_EVERY that comes out of the queue is a brute instead (wave size unchanged).
  function nextType() {
    const type = queue.shift();
    return type === 'imp' && kills >= BRUTE_FROM && impsLate++ % BRUTE_EVERY === 0 ? 'brute' : type;
  }
  function director(dt) {
    const alive = enemies.length + spawns.length, cap = Math.min(TUNE.capMax, Math.floor(TUNE.capBase + Math.max(0, wave) * TUNE.capGrow));
    if (queue.length) {
      spawnT -= dt;
      if (spawnT <= 0 && alive < cap) { queueSpawn(nextType()); spawnT = Math.max(TUNE.intMin, TUNE.int0 - wave * TUNE.intSlope) * (wave === 0 ? 1.5 : 1); }
    } else {
      idleT += dt; if (alive <= 1) restT += dt;
      if (restT >= breath() * TUNE.breathMul || idleT > 24) startWave();
    }
  }
  function burst(x, y, n, o = {}) {
    for (let i = 0; i < n; i++) {
      const a = rnd(0, Math.PI * 2), s = rnd(o.s0 ?? 8, o.s1 ?? 40), life = rnd(.3, o.life ?? .8);
      parts.push({ x, y, vx: Math.cos(a) * s, vy: Math.sin(a) * s, life, max: life, chs: o.chs || '*+.:', tone: o.tone ?? 8 });
    }
  }
  function stain(x, y) {
    for (let k = 0; k < 7; k++) {
      const c = Math.round(x + rnd(-4, 4)), r = Math.floor((y + rnd(-3, 3)) / 2);
      if (r < 4 || r >= 44 || c < 3 || c >= 125) continue;
      const i = r * COLS + c; if (gflag[i] & 12) continue;
      gcode[i] = cc(':.,xX'[Math.floor(rnd(0, 5))]); gtone[i] = Math.random() < .25 ? 2 : 1;
    }
  }
  function damageEnemy(e, dmg, kx, ky, power) {
    if (e.dead) return;
    e.hp -= dmg; e.flash = .09;
    const m = e.type === 'ogre' ? .25 : 1;
    e.kx += kx * power * m; e.ky += ky * power * m;
    if (e.hp <= 0) {
      e.dead = true; kills++;
      burst(e.x, e.y - 3, e.type === 'ogre' ? 34 : 15);
      if (Math.random() < (e.type === 'ogre' ? 1 : (P.hp < 40 ? .26 : P.hp < 70 ? .14 : .08))) pickups.push({ x: e.x, y: e.y, t: 10 });
      if (kills >= GOAL && G.state === 'playing') win();
    }
  }
  function win() {
    G.state = 'won'; G.endAt = G.time + 1.3; G.result = { time: G.time - startedAt, hp: P.hp };
    for (const e of enemies) if (!e.dead) { e.dead = true; burst(e.x, e.y - 3, 14); }
    for (let k = 0; k < 4; k++) novas.push({ x: P.x, y: P.y - 8, r: -k * 9, hit: new Set(), vis: true });
    input.down = input.rdown = false;
  }
  function lose() {
    G.state = 'lost'; G.endAt = G.time + 1.3; G.result = { kills };
    burst(P.x, P.y - 8, 40, { tone: 6, s1: 50 }); burst(P.x, P.y - 8, 20, { tone: 3, chs: '#%=:', s1: 30 });
    input.down = input.rdown = false;
  }
  function shoot() {
    const ox = P.x + P.ax * 7, oy = P.y - 4 + P.ay * 7 * .8, v = 105;
    bolts.push({ x: ox, y: oy, vx: P.ax * v, vy: P.ay * v, life: 1.1 });
    stats.shots++;
    burst(ox, oy, 4, { s0: 6, s1: 22, life: .3, tone: 7, chs: '*+.' });
    P.cool = TUNE.cool;
  }
  function castNova() {
    if (P.nova > 0 || G.state !== 'playing') return;
    P.nova = 7;
    P.spin = { x: P.x, y: P.y - 8, r: 0, hit: new Set(), vis: true };
    novas.push(P.spin);
    burst(P.x, P.y - 8, 24, { s1: 60 });
  }

  // ---------- update ----------
  const BOT = { good: { every: .1, noise: .15, novaAt: 4, novaR: 22, p: 1 }, ok: { every: .25, noise: .7, novaAt: 5, novaR: 18, p: .9 }, weak: { every: .45, noise: 1.3, novaAt: 6, novaR: 16, p: .4 }, still: { every: 9, noise: 0, novaAt: 4, novaR: 22, p: 1 }, random: { every: .7, noise: 9, novaAt: 99, novaR: 1, p: 0 } };
  let botT = 0, botAng = null;
  function botInput(dt) { // test-only players. Movement and nova only: the ship aims and fires by itself
    const m = BOT[G.botMode || 'good']; botT -= dt;
    const k = input.keys;
    if (botT <= 0) {
      botT = m.every;
      let mvx = 0, mvy = 0, close = 0;
      for (const e of enemies) { const dx = e.x - P.x, dy = e.y - P.y, d = Math.hypot(dx, dy) + .01; if (d < 30) { const w = (30 - d) / 30; mvx -= dx / d * w * 2.2; mvy -= dy / d * w * 2.2; } if (d < m.novaR) close++; }
      for (const e of enemies) if (e.type === 'spider' && e.mode === 'wind') { const px = -e.ly, py = e.lx, dx = P.x - e.x, dy = P.y - e.y, side = Math.sign(dx * px + dy * py) || 1; mvx += px * side * 2.5; mvy += py * side * 2.5; }
      mvx += (64 - P.x) * .014; mvy += (50 - P.y) * .014;
      for (const [d0, vx, vy] of [[P.x - FIELD.x0, 1, 0], [FIELD.x1 - P.x, -1, 0], [P.y - FIELD.y0, 0, 1], [FIELD.y1 - P.y, 0, -1]]) if (d0 < 14) { mvx += vx * (14 - d0) * .25; mvy += vy * (14 - d0) * .25; }
      let a = Math.atan2(mvy, mvx); const mag = Math.hypot(mvx, mvy);
      if (G.botMode === 'random') a = Math.random() * 6.28;
      else a += (Math.random() - .5) * 2 * m.noise;
      botAng = (G.botMode === 'still' || (mag < .25 && G.botMode !== 'random')) ? null : a;
      if (close >= m.novaAt && P.nova <= 0 && Math.random() < m.p) castNova();
    }
    k.clear();
    if (botAng !== null) { const c = Math.cos(botAng), s2 = Math.sin(botAng); if (c > .38) k.add('d'); if (c < -.38) k.add('a'); if (s2 > .38) k.add('s'); if (s2 < -.38) k.add('w'); }
  }
  function update(dt) {
    G.time += dt;
    if (G.state === 'playing') {
      if (G.bot) botInput(dt);
      const k = input.keys;
      const dx = (k.has('d') || k.has('arrowright') ? 1 : 0) - (k.has('a') || k.has('arrowleft') ? 1 : 0);
      const dy = (k.has('s') || k.has('arrowdown') ? 1 : 0) - (k.has('w') || k.has('arrowup') ? 1 : 0);
      const m = Math.hypot(dx, dy) || 1;
      P.vx = dx / m * 38; P.vy = dy / m * 38;
      P.x = clamp(P.x + (P.vx + P.kx) * dt, FIELD.x0, FIELD.x1); P.y = clamp(P.y + (P.vy + P.ky) * dt, FIELD.y0, FIELD.y1);
      P.kx *= Math.pow(.02, dt); P.ky *= Math.pow(.02, dt);
      P.cool -= dt; P.inv -= dt; P.nova -= dt; P.flash -= dt;
      // auto-target: the closest enemy, nudged toward the dangerous ones; lead the shot; fire at a steady rhythm
      let tgt = null, best = 1e9;
      for (const e of enemies) { if (e.dead) continue; const d = Math.hypot(e.x - P.x, (e.y - 3) - (P.y - 4)); if (d > 95) continue; const sc = d - DANGER[e.type]; if (sc < best) { best = sc; tgt = e; } }
      P.target = tgt;
      if (tgt) {
        const d = Math.hypot(tgt.x - P.x, (tgt.y - 3) - (P.y - 4)), lead = d / 105;
        const ax = tgt.x + tgt.vx * lead * .8 - P.x, ay = (tgt.y - 3) + tgt.vy * lead * .8 - (P.y - 4), al = Math.hypot(ax, ay) || 1;
        P.ax = ax / al; P.ay = ay / al;
        if (P.cool <= 0) shoot();
      }
      // the drawing points up: turn it towards the aim by the shortest way (at once when motion is reduced)
      const turn = Math.atan2(Math.sin(Math.atan2(P.ay, P.ax) + Math.PI / 2 - P.face), Math.cos(Math.atan2(P.ay, P.ax) + Math.PI / 2 - P.face));
      P.face += calm ? turn : clamp(turn, -TURN * dt, TURN * dt);
      if (input.rdown) castNova();
      // spawning: markers first, then the enemy steps out
      director(dt);
      peakAlive = Math.max(peakAlive, enemies.length);
      for (let i = spawns.length - 1; i >= 0; i--) {
        const s = spawns[i]; s.t -= dt;
        if (s.t <= 0) {
          if (Math.hypot(s.x - P.x, s.y - P.y) < 30 && s.delays < 4) { s.t = .5; s.delays++; continue; } // the player stepped near the marker: wait
          spawnEnemy(s.type, s.x, s.y); burst(s.x, s.y - 2, 8, { s1: 20, life: .4, tone: 6 }); spawns.splice(i, 1);
        }
      }
      for (const e of enemies) {
        const d = ETYPE[e.type]; let tx = P.x - e.x, ty = P.y - e.y; const dist = Math.hypot(tx, ty) + .001; tx /= dist; ty /= dist;
        let sp = d.spd * (.92 + TUNE.speedGain * Math.max(0, wave)), px = 0, py = 0;
        if (e.type === 'bat') { const w = Math.sin(G.time * 5 + e.ph); px = -ty * w * .95; py = tx * w * .95; }
        if (e.type === 'slime') sp *= .35 + 1.5 * Math.max(0, Math.sin(G.time * 3.2 + e.ph));
        if (e.type === 'spider') { // telegraphed lunge: stop, show where it will go, then dash along that fixed line
          e.dash -= dt;
          if (e.mode === 'wind') { sp = 0; if (e.dash <= 0) { e.mode = 'lunge'; e.dash = .36; } }
          else if (e.mode === 'lunge') { if (e.dash <= 0) { e.mode = 'chase'; e.dash = rnd(2.6, 3.6); } }
          else if (e.dash <= 0 && dist < 46 && dist > 16) { e.mode = 'wind'; e.dash = .65; e.lx = tx; e.ly = ty; }
        }
        e.vx = (tx + px) * sp; e.vy = (ty + py) * sp;
        if (e.mode === 'lunge') { e.vx = e.lx * 64; e.vy = e.ly * 64; }
        e.x += (e.vx + e.kx) * dt; e.y += (e.vy + e.ky) * dt;
        e.kx *= Math.pow(.015, dt); e.ky *= Math.pow(.015, dt);
        e.x = clamp(e.x, FIELD.x0 - 2, FIELD.x1 + 2); e.y = clamp(e.y, FIELD.y0, FIELD.y1 + 2);
        e.flash -= dt;
      }
      for (let i = 0; i < enemies.length; i++) for (let j = i + 1; j < enemies.length; j++) { // soft separation
        const a = enemies[i], b = enemies[j], dx2 = b.x - a.x, dy2 = b.y - a.y, d = Math.hypot(dx2, dy2) + .001, min = (ETYPE[a.type].r + ETYPE[b.type].r) * .8;
        if (d < min) { const p = (min - d) * .5; a.x -= dx2 / d * p; a.y -= dy2 / d * p; b.x += dx2 / d * p; b.y += dy2 / d * p; }
      }
      for (const e of enemies) { // contact damage
        if (e.dead) continue;
        const d = ETYPE[e.type];
        if (Math.hypot(e.x - P.x, (e.y - 3) - (P.y - 6)) < d.r + 3.2 && P.inv <= 0) {
          if (!G.god) P.hp -= d.dmg * TUNE.dmgMul;
          P.inv = 1.0; P.flash = .2;
          const ddx = P.x - e.x, ddy = P.y - e.y, l = Math.hypot(ddx, ddy) + .01; P.kx += ddx / l * 90; P.ky += ddy / l * 90;
          burst(P.x, P.y - 8, 10, { s1: 36, tone: 8 });
          if (P.hp <= 0) { P.hp = 0; lose(); break; }
        }
      }
    }
    if (G.state === 'playing' || G.state === 'won' || G.state === 'lost') {
      for (let i = bolts.length - 1; i >= 0; i--) {
        const b = bolts[i]; b.x += b.vx * dt; b.y += b.vy * dt; b.life -= dt;
        if (Math.random() < .5) parts.push({ x: b.x, y: b.y, vx: rnd(-6, 6), vy: rnd(-6, 6), life: .25, max: .25, chs: '.+', tone: 6 });
        let used = false;
        for (const e of enemies) {
          if (e.dead) continue;
          if (Math.hypot(e.x - b.x, (e.y - 3) - b.y) < ETYPE[e.type].r + 1.6) {
            const l = Math.hypot(b.vx, b.vy); damageEnemy(e, 1, b.vx / l, b.vy / l, 26); stats.hits++;
            burst(b.x, b.y, 7, { s1: 34, life: .45 }); used = true; break;
          }
        }
        if (used || b.life <= 0 || b.x < 4 || b.x > 124 || b.y < 9 || b.y > 90) { if (!used && b.life > 0) burst(b.x, b.y, 5, { s1: 22, life: .35, tone: 6 }); bolts.splice(i, 1); }
      }
      for (const n of novas) {
        n.r += 85 * dt;
        if (n.r > 0 && G.state === 'playing') for (const e of enemies) {
          if (e.dead || n.hit.has(e)) continue;
          const d = Math.hypot(e.x - n.x, (e.y - 3) - n.y);
          if (d <= n.r + 2 && d < 30) { n.hit.add(e); const l = d + .01; damageEnemy(e, 3, (e.x - n.x) / l, (e.y - n.y) / l, 38); }
        }
        if (n.r > NOVA_R) n.vis = false;
      }
      novas = novas.filter((n) => n.vis);
      enemies = enemies.filter((e) => !e.dead);
      for (let i = pickups.length - 1; i >= 0; i--) {
        const p = pickups[i]; p.t -= dt;
        if (G.state === 'playing' && Math.hypot(p.x - P.x, p.y - P.y) < 6) { P.hp = Math.min(MAXHP, P.hp + 12); burst(p.x, p.y - 2, 10, { s1: 24, tone: 8 }); pickups.splice(i, 1); }
        else if (p.t <= 0) pickups.splice(i, 1);
      }
    }
    for (let i = parts.length - 1; i >= 0; i--) { const p = parts[i]; p.life -= dt; p.x += p.vx * dt; p.y += p.vy * dt; p.vx *= Math.pow(.2, dt); p.vy *= Math.pow(.2, dt); if (p.life <= 0) parts.splice(i, 1); }
  }

  // ---------- compose the frame as characters ----------
  const FONT5 = { A: ['.###.', '#...#', '#####', '#...#', '#...#'], B: ['####.', '#...#', '####.', '#...#', '####.'], C: ['.####', '#....', '#....', '#....', '.####'], D: ['####.', '#...#', '#...#', '#...#', '####.'], E: ['#####', '#....', '####.', '#....', '#####'], F: ['#####', '#....', '####.', '#....', '#....'], I: ['#####', '..#..', '..#..', '..#..', '#####'], L: ['#....', '#....', '#....', '#....', '#####'], N: ['#...#', '##..#', '#.#.#', '#..##', '#...#'], O: ['.###.', '#...#', '#...#', '#...#', '.###.'], R: ['####.', '#...#', '####.', '#..#.', '#...#'], S: ['.####', '#....', '.###.', '....#', '####.'], T: ['#####', '..#..', '..#..', '..#..', '..#..'], U: ['#...#', '#...#', '#...#', '#...#', '.###.'], V: ['#...#', '#...#', '#...#', '.#.#.', '..#..'], W: ['#...#', '#...#', '#.#.#', '##.##', '#...#'], Y: ['#...#', '.#.#.', '..#..', '..#..', '..#..'] };
  function big(r, word, t, shadowT) {
    const at = []; let w = -2; for (const letter of word) { at.push(w + 2); w += letter === ' ' ? 4 : 7; } // a space is narrower than a letter
    const c0 = Math.round((COLS - w) / 2);
    for (let pass = 0; pass < 2; pass++) for (let k = 0; k < word.length; k++) for (let j = 0; j < 5; j++) for (let i = 0; i < 5; i++) if (FONT5[word[k]]?.[j][i] === '#') {
      if (pass === 0) { if (shadowT !== undefined) put(r + j + 1, c0 + at[k] + i + 1, '#', shadowT); } else put(r + j, c0 + at[k] + i, '#', t);
    }
  }
  function addLight(x, y, R, I) {
    const c0 = Math.max(0, Math.floor(x - R * 2.2)), c1 = Math.min(COLS - 1, Math.ceil(x + R * 2.2));
    const r0 = Math.max(0, Math.floor((y - R * 2.2) / 2)), r1 = Math.min(ROWS - 1, Math.ceil((y + R * 2.2) / 2));
    for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) {
      const dx = c + .5 - x, dy = (r + .5) * 2 - y, d2 = (dx * dx + dy * dy) / (R * R);
      lm[r * COLS + c] += I / (1 + d2 * d2 * 2 + d2);
    }
  }
  function dim() { G.veil = 1; } // menus and end screens: the picture is veiled, not removed
  function panel(r0, h, w) {
    const c0 = Math.round((COLS - w) / 2);
    for (let r = r0; r < r0 + h; r++) for (let c = c0; c < c0 + w; c++) { put(r, c, ' ', 0); back[r * COLS + c] = 2; }
    for (let c = c0; c < c0 + w; c++) { put(r0, c, '=', 5); put(r0 + h - 1, c, '=', 5); }
    for (let r = r0; r < r0 + h; r++) { put(r, c0, '|', 5); put(r, c0 + w - 1, '|', 5); }
    for (const [r, c] of [[r0, c0], [r0, c0 + w - 1], [r0 + h - 1, c0], [r0 + h - 1, c0 + w - 1]]) put(r, c, '+', 8);
  }
  function compose() {
    const t = G.time, fstep = Math.floor(t * 6);
    code.set(gcode); tone.set(gtone); over.fill(0); lm.fill(0); back.fill(0); G.veil = 0; drawList.length = 0;
    const alive = G.state !== 'lost';
    for (const q of TORCHES) addLight(q.x, q.y, 15, calm ? .8 : .8 + .15 * Math.sin(t * 9 + q.ph) + .08 * Math.sin(t * 23 + q.ph * 2));
    if (alive) addLight(P.x + P.ax * 6, P.y - 4, 24, 1.6 + .1 * Math.sin(t * 7));
    addLight(64, 48, 14, .28);
    for (const b of bolts) addLight(b.x, b.y, 9, .8);
    for (const n of novas) if (n.r > 0) { const a = Math.max(0, 1 - n.r / 32); addLight(n.x, n.y, Math.max(6, n.r), a * 1.1); }
    for (const p of pickups) addLight(p.x, p.y - 2, 7, .5);
    for (const e of enemies) if (e.flash > 0) addLight(e.x, e.y - 3, 6, .6);
    for (let i = 0; i < N; i++) {
      const l = lm[i], fl = gflag[i]; let tn = tone[i];
      if (fl & 4) { tn = Math.max(tn, 2) + ((Math.sin(t * 2.2 + (i % COLS) * .09 + Math.floor(i / COLS) * .13) > .2) ? 1 : 0); if (tn > 4) tn = 5; }
      if (fl & 2) { // walls keep the torch glow
        if (l > .05) { tn = Math.min(4, tn + (l > .16 ? 1 : 0) + (l > .34 ? 1 : 0)); if (l > .46) tn = Math.max(tn, 5 + Math.min(3, Math.floor((l - .46) * 5))); }
      } else if (fl & 8) { if (l > .5) tn = Math.min(2, tn + 1); }  // the drawing: barely reacts to light
      else if (l > .05) { tn = Math.min(3, tn + (l > .2 ? 1 : 0) + (l > .5 ? 1 : 0)); if (l > .95) tn = Math.max(tn, 5); }
      tone[i] = tn;
    }
    for (const q of TORCHES) { const i = q.r * COLS + q.c, f = calm ? 0 : Math.floor(t * 9 + q.ph) % 3; code[i] = cc('*^"'[f]); tone[i] = f === 0 ? 9 : 8; }
    for (const p of pickups) { const off = !calm && p.t < 2 && fl(8); if (!off) { const r = Math.floor(p.y / 2), c = Math.round(p.x); halo(r, c, 3, 1); text(r, c - 1, '(+)', 8); put(r - 1, c, fl(4) ? '*' : '.', 6); } }
    for (const s of spawns) { const r = Math.floor(s.y / 2), c = Math.round(s.x), f = fl(12); halo(r, c, 4, 1); put(r, c, f ? '+' : 'x', 8); put(r - 1, c, '.', 6); put(r + 1, c, '.', 6); put(r, c - 2, '-', 6); put(r, c + 2, '-', 6); put(r, c - 3, "'", 5); put(r, c + 3, "'", 5); }
    // sprites, back to front
    const list = [];
    if (alive) list.push({ y: P.y, kind: 'p' });
    for (const e of enemies) list.push({ y: e.y, kind: 'e', e });
    list.sort((a, b) => a.y - b.y);
    for (const it of list) {
      if (it.kind === 'p') {
        const blink = calm ? P.flash > 0 : P.inv > 0 && fl(18) === 0;
        const charging = P.spin !== null && P.spin.r <= NOVA_R;
        const turned = charging && !calm ? clamp(P.spin.r / NOVA_R, 0, 1) * Math.PI * 2 : 0; // one full turn while the ring grows
        const image = blink ? gfx.player.flash : charging && calm ? gfx.charged : gfx.player.art; // reduced motion: a steady glow instead
        drawList.push({ image, x: P.x, y: P.y - 4, angle: P.face + turned, snap: true });
      } else {
        const e = it.e, wobble = calm ? 0 : Math.sin(t * (e.type === 'bat' ? 11 : e.type === 'slime' ? 5 : 7) + e.ph);
        drawList.push({ image: e.flash > 0 ? gfx[e.type].flash : gfx[e.type].art, x: e.x, y: e.y - 3, angle: wobble * .08, sx: 1 + wobble * .05, sy: 1 - wobble * .05 });
      }
    }

    for (const e of enemies) if (e.type === 'spider' && e.mode === 'wind') { // lunge warning: a dotted line along the fixed path, and a mark above
      const r0 = Math.floor(e.y / 2), c0 = Math.round(e.x);
      for (let k = 4; k <= 34; k += 3) { const rr = Math.floor((e.y - 3 + e.ly * k) / 2), c3 = Math.round(e.x + e.lx * k); halo(rr, c3, 1, 0); put(rr, c3, fl(14) ? ':' : '.', 9); }
      halo(r0 - 4, c0, 1, 1); put(r0 - 4, c0, fl(14) ? '!' : ' ', 9);
    }
    for (const b of bolts) {
      const l = Math.hypot(b.vx, b.vy), ux = b.vx / l, uy = b.vy / l;
      const clear = (d) => Math.hypot(b.x + ux * d - P.x, b.y + uy * d - (P.y - 4)) > PLAYER_H * .75; // a new shot's tail is not drawn over the player
      for (const [d0, w0] of [[-6, 1], [-3, 1], [0, 2], [2, 1]]) if (clear(d0)) halo(Math.floor((b.y + uy * d0) / 2), Math.round(b.x + ux * d0), w0, 0);
      if (clear(-6)) put(Math.floor((b.y - uy * 6) / 2), Math.round(b.x - ux * 6), '.', 6);
      if (clear(-3)) put(Math.floor((b.y - uy * 3) / 2), Math.round(b.x - ux * 3), '+', 7);
      put(Math.floor(b.y / 2), Math.round(b.x), '@', 9);
      put(Math.floor((b.y + uy * 2) / 2), Math.round(b.x + ux * 2), lineCh(b.vx, b.vy), 8);
    }
    for (const n of novas) {
      if (n.r <= 0) continue;
      const steps = Math.ceil(n.r * 5), fade = clamp(1 - n.r / 34, 0, 1);
      for (let k = 0; k < steps; k++) {
        const a = k / steps * Math.PI * 2, ca = Math.cos(a), sa = Math.sin(a);
        halo(Math.floor((n.y + sa * n.r) / 2), Math.round(n.x + ca * n.r), 1, 0);
        put(Math.floor((n.y + sa * n.r) / 2), Math.round(n.x + ca * n.r), Math.abs(sa) < .5 ? 'O' : 'o', fade > .5 ? 9 : 8);
        if (n.r > 3) put(Math.floor((n.y + sa * (n.r - 2.4)) / 2), Math.round(n.x + ca * (n.r - 2.4)), '+', fade > .4 ? 7 : 6);
        if (n.r > 6 && k % 2 === 0) put(Math.floor((n.y + sa * (n.r - 4.6)) / 2), Math.round(n.x + ca * (n.r - 4.6)), '.', 5);
      }
    }
    for (const p of parts) {
      const f = p.life / p.max, ch = p.chs[Math.min(p.chs.length - 1, Math.floor((1 - f) * p.chs.length))];
      put(Math.floor(p.y / 2), Math.round(p.x), ch, clamp(Math.round(p.tone - (1 - f) * 3), 3, 9));
    }
    // HUD, written onto the top wall
    const hpN = Math.round(P.hp / MAXHP * 20), low = P.hp <= 30, blinkHp = low && fl(4);
    text(1, 6, 'HP [', 4); for (let k = 0; k < 20; k++) put(1, 10 + k, k < hpN ? '#' : '-', k < hpN ? (blinkHp ? 9 : 8) : 1); text(1, 30, ']', 4); text(1, 32, String(Math.ceil(P.hp)).padStart(3, ' '), low ? 9 : 4);
    text(1, 50, 'KILLS ' + String(kills).padStart(2, '0') + '/' + GOAL, 9);
    text(1, 96, 'NOVA', 4);
    if (P.nova <= 0) text(1, 101, '[ READY ]', fl(3) ? 9 : 8);
    else { text(1, 101, '[', 4); const f = Math.round((1 - P.nova / 7) * 7); for (let k = 0; k < 7; k++) put(1, 102 + k, k < f ? '=' : '-', k < f ? 6 : 1); text(1, 109, ']', 4); }
    const BW = 60, bc = Math.round((COLS - BW) / 2), fill = Math.round(kills / GOAL * BW);
    for (let k = 0; k < BW; k++) put(2, bc + k, k < fill ? '=' : '.', k < fill ? 7 : 1);
    if (G.state === 'playing' && P.target && !P.target.dead) { const tr = Math.floor((P.target.y - 3) / 2), tc = Math.round(P.target.x), hw = Math.ceil(ETYPE[P.target.type].w / 2) + 1; put(tr, tc - hw, '[', 9); put(tr, tc + hw, ']', 9); }
    if (G.state === 'playing') text(1, 72, wave < 0 ? 'GET READY' : queue.length === 0 && enemies.length + spawns.length <= 1 ? 'REGROUP' : 'WAVE ' + (wave + 1), queue.length === 0 && enemies.length + spawns.length <= 1 ? 9 : 4);
    if (G.state === 'menu') {
      dim(2); panel(9, 30, 80);
      big(11, 'WIFE RESCUE', 8, 3);
      textC(18, 'ONE SHIP. 67 OCTOPUSES. RESCUE HER.', 4);
      const rows = [['MOVE', phone ? 'DRAG ON THE LEFT SIDE OF THE SCREEN' : 'W A S D  OR  ARROW KEYS'], ['FIRE', 'AUTOMATIC - AIMED AT THE NEAREST / MOST DANGEROUS ENEMY'], ['NOVA', phone ? 'NOVA BUTTON  (7 S COOLDOWN) - CLEARS A CROWD' : 'SPACE  OR  RIGHT CLICK  (7 S COOLDOWN) - CLEARS A CROWD'], ['GOAL', 'DEFEAT 67 OCTOPUSES AND RESCUE HER'], ['LOSE', 'IF YOUR HEALTH REACHES ZERO']];
      rows.forEach(([a, b], k) => { text(21 + k, 32, a, 8); text(21 + k, 40, b, 4); });
      textC(29, fl(2) ? '>> ' + (phone ? 'TAP' : 'PRESS ENTER OR CLICK') + ' TO START <<' : '   ' + (phone ? 'TAP' : 'PRESS ENTER OR CLICK') + ' TO START   ', 9);
      textC(31, phone ? '(+) heals a little' : '(+) heals a little   -   P pauses   -   R restarts', 3);
    } else if (G.state === 'paused') { dim(2); panel(18, 9, 44); textC(20, 'PAUSED', 8); textC(23, phone ? 'TAP TO RESUME' : 'PRESS P OR CLICK TO RESUME', 4); }
    else if ((G.state === 'won' || G.state === 'lost') && t >= G.endAt) {
      dim(2); panel(10, 28, 66);
      if (G.state === 'won') {
        big(13, 'VICTORY', 9, 4);
        textC(21, 'YOU RESCUED HER. 67 / 67 OCTOPUSES DEFEATED', 8);
        const tm = Math.round(G.result.time); textC(23, 'TIME ' + String(Math.floor(tm / 60)).padStart(2, '0') + ':' + String(tm % 60).padStart(2, '0') + '    HEALTH LEFT ' + Math.round(G.result.hp) + '/' + MAXHP, 4);
      } else {
        big(13, 'DEFEAT', 6, 3);
        textC(21, 'SHE IS STILL WAITING TO BE RESCUED', 8);
        textC(23, 'THE OCTOPUSES STOPPED YOUR SHIP AFTER ' + G.result.kills + ' / 67', 4);
        textC(25, 'ACCURACY ' + (stats.shots ? Math.round(stats.hits / stats.shots * 100) : 0) + '%', 4);
      }
      textC(30, fl(2) ? '>> ' + (phone ? 'TAP' : 'PRESS ENTER OR CLICK') + ' TO PLAY AGAIN <<' : '   ' + (phone ? 'TAP' : 'PRESS ENTER OR CLICK') + ' TO PLAY AGAIN   ', 9);
    }
  }

  // ---------- canvas rendering through a glyph atlas ----------
  const ctx = cv.getContext('2d', { alpha: false });
  let cw = 8, ch = 16, atlas = [];
  const bgC = document.createElement('canvas');
  const drawList = []; // the sprites of the current frame, filled by compose()
  function layout() {
    const portrait = root.clientHeight > root.clientWidth;
    root.classList.toggle('is-portrait', phone && portrait);
    const dpr = window.devicePixelRatio || 1;
    // The arena is always 4:3 and never shrunk for a portrait screen (a phone shows the rotate screen instead). It fits the window,
    // leaving room for the close button on a computer; on a phone it takes the whole screen.
    const w = root.clientWidth - (phone ? 0 : 32), h = root.clientHeight - (phone ? 0 : 96);
    const avail = Math.max(240, Math.min(w, h * 4 / 3));
    cw = clamp(Math.floor(avail * dpr / COLS), 3, 14); ch = cw * 2;
    cv.width = COLS * cw; cv.height = ROWS * ch; cv.style.width = cv.width / dpr + 'px'; cv.style.height = cv.height / dpr + 'px';
    atlas = []; buildBg(); buildSprites();
  }
  function buildBg() { // the picture exactly as in the 300x100 woto image: each letter in its own colour, stretched over the 122x40 cells of the arena
    const W = 122 * cw, H = 40 * ch;
    if (bgC.width === W && bgC.height === H) return;
    bgC.width = W; bgC.height = H;
    const x = bgC.getContext('2d');
    if (x && BG2?.width) x.drawImage(BG2, 0, 0, W, H);
  }
  function glyph(c, t, o) {
    const k = (c * 10 + t) * 2 + o; let g = atlas[k];
    if (!g) {
      g = document.createElement('canvas'); g.width = cw; g.height = ch;
      const x = g.getContext('2d'); x.font = `${cw / .6}px "IBM Plex Mono", Consolas, monospace`; x.textAlign = 'center'; x.textBaseline = 'middle';
      const ty = ch / 2 + ch * .03, s0 = String.fromCharCode(c);
      if (o) { x.lineJoin = 'round'; x.lineWidth = Math.max(1.6, cw * .36); x.strokeStyle = 'rgba(8,11,15,.95)'; x.strokeText(s0, cw / 2, ty); }
      x.fillStyle = TONE[t]; x.fillText(s0, cw / 2, ty); atlas[k] = g;
    }
    return g;
  }
  const inArena = (r, c) => r >= 4 && r < 44 && c >= 3 && c < 125;
  function plates(kind, fill) { ctx.fillStyle = fill; for (let r = 0, i = 0; r < ROWS; r++) for (let c = 0; c < COLS; c++, i++) if (back[i] === kind) ctx.fillRect(c * cw, r * ch, cw, ch); }
  function glyphs(layer) { for (let r = 0, i = 0; r < ROWS; r++) for (let c = 0; c < COLS; c++, i++) { const k = code[i]; if (over[i] === layer && k !== 32) ctx.drawImage(glyph(k, tone[i], inArena(r, c) ? 1 : 0), c * cw, r * ch); } }
  function render() {
    ctx.fillStyle = SURF; ctx.fillRect(0, 0, cv.width, cv.height);
    if (bgC.width) ctx.drawImage(bgC, 3 * cw, 4 * ch);
    if (G.veil) { ctx.fillStyle = 'rgba(13,17,23,.62)'; ctx.fillRect(3 * cw, 4 * ch, 122 * cw, 40 * ch); }
    plates(1, 'rgba(10,14,19,.86)');       // behind effects
    glyphs(0);                             // walls
    for (const s of drawList) drawSprite(s);
    plates(2, 'rgba(13,17,23,.95)');       // menu, pause and end panels cover the sprites
    glyphs(1);                             // effects, warnings, HUD, panel text
  }

  // ---------- input: listeners exist only while the game is open ----------
  const GAMEKEYS = new Set(['arrowup', 'arrowdown', 'arrowleft', 'arrowright', ' ', 'w', 'a', 's', 'd']);
  function lockLandscape() { // browsers allow this only after a tap, and usually only in fullscreen; failure is fine, the rotate screen still guards portrait
    try { const p = root.requestFullscreen ? root.requestFullscreen() : null; Promise.resolve(p).catch(() => {}).then(() => screen.orientation && screen.orientation.lock && screen.orientation.lock('landscape')).catch(() => {}); } catch (e) { /* unsupported */ }
  }
  function unlockLandscape() {
    try { if (screen.orientation && screen.orientation.unlock) screen.orientation.unlock(); } catch (e) { /* unsupported */ }
    try { if (document.fullscreenElement && document.exitFullscreen) document.exitFullscreen().catch(() => {}); } catch (e) { /* unsupported */ }
  }
  function startGame() { G.state = 'playing'; reset(); if (phone) lockLandscape(); else cv.focus({ preventScroll: true }); }
  function restartIfOver() { if ((G.state === 'won' || G.state === 'lost') && G.time >= G.endAt) { startGame(); return true; } return false; }
  function toWorld(e) { const r = cv.getBoundingClientRect(); input.mx = (e.clientX - r.left) / r.width * WU; input.my = (e.clientY - r.top) / r.height * HU; }
  function tapAction() { if (G.state === 'menu') { startGame(); return true; } if (G.state === 'paused') { G.state = 'playing'; return true; } return restartIfOver(); }
  function applyStick(dx, dy) { const k = input.keys, m = Math.hypot(dx, dy), th = 12; for (const key of ['a', 'd', 'w', 's']) k.delete(key); if (m < th) return; if (dx > th * .7) k.add('d'); if (dx < -th * .7) k.add('a'); if (dy > th * .7) k.add('s'); if (dy < -th * .7) k.add('w'); }
  let stick = null, novaTxt = '', ctl = null, raf = 0, last = 0;
  function updateTouchUi() { const txt = G.state === 'playing' && P.nova > 0 ? String(Math.ceil(P.nova)) : 'NOVA'; if (txt !== novaTxt) { novaTxt = txt; novaBtn.textContent = txt; novaBtn.disabled = txt !== 'NOVA'; } }
  // ---------- failures: an exception in the loop or in a listener stops the game and is handed to the page ----------
  function halt() {
    cancelAnimationFrame(raf); raf = 0;
    if (ctl) ctl.abort(); ctl = null;
    input.keys.clear(); input.down = input.rdown = false; stick = null; stickEl.style.display = 'none';
  }
  function crash(error) { halt(); onError(error); }
  const guard = (fn) => (e) => { try { fn(e); } catch (error) { crash(error); } };
  function attach(signal) {
    const on = (target, type, fn, opt) => target.addEventListener(type, guard(fn), { signal, ...(opt || {}) });
    on(window, 'keydown', (e) => {
      const k = e.key.toLowerCase();
      const onButton = document.activeElement instanceof HTMLButtonElement; // the close button keeps Enter and Space for itself
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (GAMEKEYS.has(k) && !onButton) e.preventDefault();
      if (k === 'enter' && !onButton) { if (G.state === 'menu') startGame(); else restartIfOver(); return; }
      if (k === 'r' && G.state !== 'menu') { startGame(); return; }
      if (k === 'p') { if (G.state === 'playing') G.state = 'paused'; else if (G.state === 'paused') G.state = 'playing'; return; }
      if (k === ' ') { if (!onButton) castNova(); return; }
      if (GAMEKEYS.has(k)) input.keys.add(k);
    });
    on(window, 'keyup', (e) => input.keys.delete(e.key.toLowerCase()));
    on(window, 'blur', () => { input.keys.clear(); input.down = input.rdown = false; if (G.state === 'playing' && !G.bot) G.state = 'paused'; });
    on(document, 'visibilitychange', () => { if (document.hidden && G.state === 'playing' && !G.bot) G.state = 'paused'; });
    on(cv, 'mousemove', toWorld);
    on(cv, 'mousedown', (e) => {
      toWorld(e); cv.focus();
      if (G.state === 'menu') { startGame(); return; }
      if (G.state === 'paused') { G.state = 'playing'; return; }
      if (restartIfOver()) return;
      if (e.button === 0) input.down = true;
      if (e.button === 2) input.rdown = true;
    });
    on(window, 'mouseup', (e) => { if (e.button === 0) input.down = false; if (e.button === 2) input.rdown = false; });
    on(cv, 'contextmenu', (e) => e.preventDefault());
    on(cv, 'mouseleave', () => { input.down = false; input.rdown = false; });
    // touch: drag on the left side to move, NOVA button on the right
    on(stage, 'touchstart', (e) => {
      e.preventDefault();
      if (tapAction()) return;
      for (const t of e.changedTouches) if (!stick && t.clientX < window.innerWidth * .6) { stick = { id: t.identifier, x0: t.clientX, y0: t.clientY }; stickEl.style.display = 'block'; stickEl.style.left = t.clientX + 'px'; stickEl.style.top = t.clientY + 'px'; knobEl.style.transform = 'translate(0,0)'; }
    }, { passive: false });
    on(stage, 'touchmove', (e) => { e.preventDefault(); for (const t of e.changedTouches) if (stick && t.identifier === stick.id) { let dx = t.clientX - stick.x0, dy = t.clientY - stick.y0; const m = Math.hypot(dx, dy), R = 40; if (m > R) { dx *= R / m; dy *= R / m; } knobEl.style.transform = `translate(${dx}px,${dy}px)`; applyStick(dx, dy); } }, { passive: false });
    const endTouch = (e) => { for (const t of e.changedTouches) if (stick && t.identifier === stick.id) { stick = null; stickEl.style.display = 'none'; applyStick(0, 0); } };
    on(stage, 'touchend', endTouch); on(stage, 'touchcancel', endTouch);
    on(novaBtn, 'pointerdown', (e) => { e.preventDefault(); if (!tapAction()) castNova(); });
    on(window, 'resize', layout);
    on(document, 'fullscreenchange', layout);
    on(window, 'orientationchange', () => setTimeout(() => { if (!signal.aborted) guard(layout)(); }, 150));
    on(reduce, 'change', () => { calm = reduce.matches; });
  }

  // ---------- loop ----------
  function frame(now) {
    try {
      const dt = Math.min(.05, (now - last) / 1000); last = now;
      if (G.state !== 'menu' && G.state !== 'paused') { for (let k = 0; k < G.scale; k++) update(dt); } else G.time += dt;
      if (phone && root.classList.contains('is-portrait') && G.state === 'playing' && !G.bot) G.state = 'paused';
      G.frame++; compose(); render(); if (phone) updateTouchUi();
    } catch (error) { crash(error); return; }
    raf = requestAnimationFrame(frame);
  }

  reset();
  function simulate(mode, maxSec = 600) { // headless balance check: the real game code stepped at 60 Hz with a scripted player (no rendering). Development only.
    const keep = [G.bot, G.botMode, G.god, G.scale, G.state]; G.bot = true; G.botMode = mode; G.god = false; G.scale = 1; G.state = 'playing'; reset(); botT = 0; botAng = null;
    const t0 = G.time; let minHp = MAXHP, peak = 0;
    while (G.state === 'playing' && G.time - t0 < maxSec) { update(1 / 60); minHp = Math.min(minHp, P.hp); peak = Math.max(peak, enemies.length); }
    const out = { mode, state: G.state, kills, hp: Math.round(P.hp), minHp: Math.round(minHp), sec: Math.round(G.time - t0), peak, wave: wave + 1 };
    [G.bot, G.botMode, G.god, G.scale, G.state] = keep; input.keys.clear(); return out;
  }

  return {
    /** Called when the dialog is open and visible. Fonts must already be loaded (the loader waits for them). */
    start(options = {}) {
      phone = !!options.phone;
      root.classList.toggle('is-phone', phone);
      calm = reduce.matches;
      G.state = 'menu'; G.time = 0; input.keys.clear(); input.down = input.rdown = false; stick = null; stickEl.style.display = 'none'; novaTxt = ''; reset();
      layout();
      ctl = new AbortController(); attach(ctl.signal);
      last = performance.now(); cancelAnimationFrame(raf); raf = requestAnimationFrame(frame);
      if (!phone) cv.focus({ preventScroll: true });
    },
    /** Called when the dialog closes: the loop and every listener stop, fullscreen and the orientation lock are released. */
    stop() {
      halt();
      G.state = 'menu';
      unlockLandscape();
    },
    /** Test hooks, only when the page asks for them (the development server does, the production build does not). */
    debug: debug ? { G, input, ETYPE, TUNE, simulate, startGame, castNova, queueSpawn, spawnEnemy, damageEnemy, update, GOAL, BRUTE_FROM, BRUTE_EVERY, NOVA_R, get queue() { return queue; }, set queue(v) { queue = v; }, nextType, get drawList() { return drawList; }, get novas() { return novas; }, get P() { return P; }, get enemies() { return enemies; }, get kills() { return kills; }, set kills(v) { kills = v; }, get stats() { return stats; } } : undefined,
  };
}
