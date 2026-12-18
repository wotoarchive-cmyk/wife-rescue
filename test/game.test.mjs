// The rules, run headlessly: the real game module with the few browser objects it touches at start-up stubbed out.
// Nothing is rendered here; drawing, rotation on screen and touch need a browser.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

globalThis.matchMedia = () => ({ matches: false, addEventListener() {} });
const element = () => ({ getContext: () => ({}), focus() {}, style: {}, classList: { toggle() {} } });
globalThis.document = { createElement: element, activeElement: null };
const { mountArcade } = await import('../src/arcade-game.js');
const sprites = JSON.parse(readFileSync(new URL('../src/sprites.json', import.meta.url)));
const dt = 1 / 60;

function newGame() {
  const game = mountArcade({ querySelector: element, classList: { toggle() {} } }, null, { sprites, debug: true }).debug;
  game.startGame();
  game.queue = [];
  return game;
}

test('the three drawings are present and consistent', () => {
  assert.deepEqual(Object.keys(sprites).sort(), ['octo1', 'octo2', 'player']);
  for (const s of Object.values(sprites)) {
    assert.equal(s.ink.length, s.rows);
    assert.equal(s.chars.length, s.rows);
    for (const row of [...s.ink, ...s.chars]) assert.equal(row.length, s.cols);
  }
});

test('the tougher octopus never comes out before the 34th kill, then replaces one standard enemy in three', () => {
  const game = newGame();
  const take = (kills, queue) => { game.kills = kills; game.queue = [...queue]; return queue.map(() => game.nextType()); };
  const queue = ['imp', 'bat', 'imp', 'slime', 'imp', 'spider', 'imp', 'ogre'];
  assert.deepEqual(take(33, queue), queue);
  game.startGame();
  assert.deepEqual(take(34, queue), ['brute', 'bat', 'imp', 'slime', 'imp', 'spider', 'brute', 'ogre']);
});

test('both octopuses deal the same contact damage', () => {
  const hurt = ['imp', 'brute'].map((type) => {
    const game = newGame();
    game.spawnEnemy(type, game.P.x, game.P.y - 3);
    game.update(dt);
    return 100 - game.P.hp;
  });
  assert.equal(hurt[0], hurt[1]);
  assert.ok(hurt[0] > 0);
});

test('the tougher octopus takes more bolts and survives a nova', () => {
  const hits = ['imp', 'brute'].map((type) => {
    const game = newGame();
    game.G.god = true;
    game.spawnEnemy(type, 94, 54);
    const enemy = game.enemies[0];
    for (let i = 0; i < 600 && !enemy.dead; i++) { Object.assign(enemy, { x: 94, y: 54, kx: 0, ky: 0 }); game.update(dt); }
    assert.ok(enemy.dead);
    return game.stats.hits;
  });
  assert.deepEqual(hits, [3, 8]);
  const game = newGame();
  game.spawnEnemy('brute', 70, 58);
  game.damageEnemy(game.enemies[0], 3, 0, 0, 0); // one nova
  assert.equal(game.enemies[0].dead, false);
});

test('the player turns towards the target it is shooting at', () => {
  for (let k = 0; k < 8; k++) {
    const game = newGame();
    game.G.god = true;
    const a = (k * Math.PI) / 4;
    game.spawnEnemy('imp', 64 + Math.cos(a) * 28, 54 + Math.sin(a) * 24);
    game.enemies[0].hp = 999;
    for (let i = 0; i < 30; i++) game.update(dt);
    const enemy = game.enemies[0];
    const want = Math.atan2(enemy.y - 3 - (game.P.y - 4), enemy.x - game.P.x) + Math.PI / 2;
    assert.ok(Math.abs(Math.atan2(Math.sin(want - game.P.face), Math.cos(want - game.P.face))) < 0.06, `direction ${k}`);
  }
});

test('the nova keeps its 7 second cooldown and its ring ends at the radius the spin uses', () => {
  const game = newGame();
  game.castNova();
  const ring = game.P.spin;
  assert.equal(game.P.nova, 7);
  let seconds = 0;
  while (game.novas.includes(ring)) { game.update(dt); seconds += dt; }
  assert.ok(ring.r > game.NOVA_R);
  assert.ok(seconds > 0.36 && seconds < 0.41, `ring lasted ${seconds}`);
  game.castNova();
  assert.equal(game.P.spin, ring, 'no second nova during the cooldown');
});

test('victory at 67 kills, defeat at 0 HP, and a new game starts clean', () => {
  const game = newGame();
  game.kills = 66;
  game.spawnEnemy('imp', 90, 54);
  game.damageEnemy(game.enemies[0], 99, 0, 0, 0);
  assert.equal(game.G.state, 'won');
  game.startGame();
  game.queue = [];
  assert.deepEqual([game.G.state, game.kills, game.P.hp, game.P.spin], ['playing', 0, 100, null]);
  game.P.hp = 5;
  game.spawnEnemy('brute', game.P.x, game.P.y - 3);
  game.update(dt);
  assert.deepEqual([game.G.state, game.P.hp], ['lost', 0]);
});

test('a whole game can be played to the end', () => {
  const game = newGame();
  const result = game.simulate('good');
  assert.ok(['won', 'lost'].includes(result.state));
});
