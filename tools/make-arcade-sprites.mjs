/**
 * Turns the hand-made character drawings (a PNG rendering plus its ASCII text, per character) into the sprite data of the game.
 * No dependencies: the PNG is decoded with node:zlib. The source files are only read.
 *
 *   node tools/make-arcade-sprites.mjs <folder with player, octo1v2, octo2v2 .png/.txt> [output.json]
 *
 * How the drawings are built (converter: jasperbernaers.com/image-to-ascii): a grid of 14.4 x 28.8 px cells with a 28.8 px
 * margin, one "w/o/t" letter per cell, black background, and a one-line footer that is not part of the drawing.
 * - octo1v2/octo2v2 (game keys octo1, octo2): the picture had a white background, so it became WHITE letters; the octopus is the coloured letters.
 *   White letters outside the body are dropped; black or white cells enclosed by the body are its eyes, mouth and outlines.
 * - player: white letters are the character, black is transparent (except holes enclosed by it).
 * The text files give the letters and gaps and carry no usable colour, so colours are always sampled from the PNG.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { inflateSync } from 'node:zlib';
import path from 'node:path';

const CELL_W = 14.4, CELL_H = 28.8, MARGIN = 28.8;

function decodePng(file) {
  const buf = readFileSync(file);
  if (buf.readUInt32BE(0) !== 0x89504e47) throw new Error(`${file}: not a PNG`);
  let at = 8, width = 0, height = 0, channels = 0;
  const data = [];
  while (at < buf.length) {
    const len = buf.readUInt32BE(at), type = buf.toString('latin1', at + 4, at + 8), body = buf.subarray(at + 8, at + 8 + len);
    if (type === 'IHDR') {
      width = body.readUInt32BE(0); height = body.readUInt32BE(4);
      channels = { 2: 3, 6: 4 }[body[9]];
      if (body[8] !== 8 || !channels || body[12] !== 0) throw new Error(`${file}: only 8-bit, non-interlaced RGB/RGBA is supported`);
    } else if (type === 'IDAT') data.push(body);
    at += len + 12;
  }
  const raw = inflateSync(Buffer.concat(data)), stride = width * channels, px = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)], src = y * (stride + 1) + 1, row = y * stride;
    for (let x = 0; x < stride; x++) {
      const a = x >= channels ? px[row + x - channels] : 0, b = y ? px[row - stride + x] : 0, c = x >= channels && y ? px[row - stride + x - channels] : 0;
      let add = 0;
      if (filter === 1) add = a;
      else if (filter === 2) add = b;
      else if (filter === 3) add = (a + b) >> 1;
      else if (filter === 4) { const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c); add = pa <= pb && pa <= pc ? a : pb <= pc ? b : c; }
      px[row + x] = (raw[src + x] + add) & 255;
    }
  }
  return { width, height, channels, px };
}

/** The text drawing as rows of characters, ANSI colour codes removed. */
const textRows = (file) => readFileSync(file, 'utf8').replace(/\u001b\[[0-9;]*m/g, '').split(/\r?\n/);

/** The strongest pixel of a cell is the glyph colour at full coverage (the rest is anti-aliasing towards black). */
function cellColour({ width, height, channels, px }, col, row) {
  let best = [0, 0, 0], sum = 0;
  for (let y = Math.ceil(MARGIN + row * CELL_H); y < Math.min(height, Math.floor(MARGIN + (row + 1) * CELL_H)); y++) {
    for (let x = Math.ceil(MARGIN + col * CELL_W); x < Math.min(width, Math.floor(MARGIN + (col + 1) * CELL_W)); x++) {
      const i = (y * width + x) * channels, s = px[i] + px[i + 1] + px[i + 2];
      if (s > sum) { sum = s; best = [px[i], px[i + 1], px[i + 2]]; }
    }
  }
  return best;
}

const neighbours = [[1, 0], [-1, 0], [0, 1], [0, -1]];
function grow(mask, cols, rows, keep) { // one step of dilation (keep = true) or erosion (keep = false)
  return mask.map((v, i) => {
    if (v === keep) return v;
    const c = i % cols, r = Math.floor(i / cols);
    return neighbours.some(([dc, dr]) => c + dc >= 0 && c + dc < cols && r + dr >= 0 && r + dr < rows && mask[(r + dr) * cols + c + dc] === keep) ? keep : v;
  });
}
function fillHoles(mask, cols, rows) {
  const outside = new Array(mask.length).fill(false), stack = [];
  const visit = (c, r) => { const i = r * cols + c; if (c >= 0 && c < cols && r >= 0 && r < rows && !mask[i] && !outside[i]) { outside[i] = true; stack.push([c, r]); } };
  for (let c = 0; c < cols; c++) { visit(c, 0); visit(c, rows - 1); }
  for (let r = 0; r < rows; r++) { visit(0, r); visit(cols - 1, r); }
  while (stack.length) { const [c, r] = stack.pop(); for (const [dc, dr] of neighbours) visit(c + dc, r + dr); }
  return outside.map((o) => !o);
}

function convert(dir, name, kind) {
  const image = decodePng(path.join(dir, `${name}.png`)), text = textRows(path.join(dir, `${name}.txt`));
  const cols = Math.round((image.width - 2 * MARGIN) / CELL_W);
  const rows = Math.min(text.length, Math.floor((image.height - 2 * MARGIN) / CELL_H));
  const cells = [];
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
    const ch = (text[r] ?? '')[c] ?? ' ', rgb = ch === ' ' ? [0, 0, 0] : cellColour(image, c, r);
    const max = Math.max(...rgb), min = Math.min(...rgb);
    const ink = kind === 'white' ? max > 60 : max > 30 && (max - min) / max > 0.14;
    cells.push({ ch, rgb, ink });
  }
  // The silhouette: the ink, with small gaps closed and enclosed areas filled. The player needs a wider closing, so that the
  // round hole of the nib (open to the outside through its narrow slit) is dark like the drawing, not see-through.
  let mask = cells.map((x) => x.ink);
  const gap = kind === 'white' ? 3 : 1;
  for (let k = 0; k < gap; k++) mask = grow(mask, cols, rows, true);
  for (let k = 0; k < gap; k++) mask = grow(mask, cols, rows, false);
  mask = fillHoles(mask, cols, rows);
  let c0 = cols, c1 = 0, r0 = rows, r1 = 0;
  mask.forEach((v, i) => { if (v) { const c = i % cols, r = Math.floor(i / cols); c0 = Math.min(c0, c); c1 = Math.max(c1, c); r0 = Math.min(r0, r); r1 = Math.max(r1, r); } });

  // A small palette (colours rounded to steps of 16), one base-36 digit per cell. ' ' = transparent, '#' = dark inside the body.
  const key = (rgb) => '#' + rgb.map((v) => Math.min(255, Math.round(v / 16) * 16).toString(16).padStart(2, '0')).join('');
  const counts = new Map();
  cells.forEach((x, i) => { if (mask[i] && x.ch !== ' ' && Math.max(...x.rgb) > 30) counts.set(key(x.rgb), (counts.get(key(x.rgb)) ?? 0) + 1); });
  const palette = [...counts].sort((a, b) => b[1] - a[1]).slice(0, 36).map(([k]) => k);
  const nearest = (rgb) => {
    let best = 0, dist = Infinity;
    palette.forEach((hex, i) => { const d = [1, 3, 5].reduce((s, at, j) => s + (parseInt(hex.slice(at, at + 2), 16) - rgb[j]) ** 2, 0); if (d < dist) { dist = d; best = i; } });
    return best;
  };
  const chars = [], ink = [];
  for (let r = r0; r <= r1; r++) {
    let a = '', b = '';
    for (let c = c0; c <= c1; c++) {
      const i = r * cols + c, x = cells[i];
      if (!mask[i]) { a += ' '; b += ' '; }
      else if (x.ch === ' ' || Math.max(...x.rgb) <= 30) { a += ' '; b += '#'; }
      else { a += x.ch; b += nearest(x.rgb).toString(36); }
    }
    chars.push(a); ink.push(b);
  }
  return { cols: c1 - c0 + 1, rows: r1 - r0 + 1, palette, chars, ink };
}

const [dir, out = 'src/sprites.json'] = process.argv.slice(2);
if (!dir) { console.error('usage: node tools/make-arcade-sprites.mjs <drawings folder> [output.json]'); process.exit(1); }
// Which file is which drawing. The octopuses are the second, coarser versions (the first ones are kept in the folder).
const sprites = { player: convert(dir, 'player', 'white'), octo1: convert(dir, 'octo1v2', 'colour'), octo2: convert(dir, 'octo2v2', 'colour') };
writeFileSync(out, JSON.stringify(sprites, null, 1) + '\n');
for (const [name, s] of Object.entries(sprites)) console.log(`${name}: ${s.cols} x ${s.rows} cells, ${s.palette.length} colours`);
console.log(`Wrote ${out}`);
