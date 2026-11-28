'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { loadDJV } = require('./helpers/load');

const DJV = loadDJV(['js/core/namespace.js', 'js/core/bubbles.js']);
const B = DJV.bubbles;

const seeded = (seed) => () => { seed = (seed * 16807) % 2147483647; return (seed - 1) / 2147483646; };
const make = (seed, max) => B.create({ rng: seeded(seed === undefined ? 5 : seed), max });
const RIGHT = [1, 0], DOWN_LEFT = [-0.6, -0.8];
function run(b, sec, amount, dir) { for (let i = 0; i < Math.round(sec * 60); i++) b.update(1 / 60, amount, dir || RIGHT); }

test('amount 0 means no bubbles are ever born', () => {
  const b = make();
  run(b, 30, 0);
  assert.strictEqual(b.items.length, 0);
  assert.strictEqual(b.total, 0);
});

test('the number on screen settles near amount x max and never exceeds the cap', () => {
  for (const amount of [0.25, 0.5, 1]) {
    const b = make(7, 16);
    run(b, 60, amount);
    let sum = 0, n = 0;
    for (let i = 0; i < 60 * 30; i++) { b.update(1 / 60, amount, RIGHT); assert.ok(b.items.length <= 16); sum += b.items.length; n++; }
    const mean = sum / n;
    assert.ok(mean > amount * 16 * 0.55 && mean <= amount * 16 + 1.5, `amount ${amount}: mean ${mean.toFixed(1)}`);
  }
  const small = make(7, 4); run(small, 40, 1);
  assert.ok(small.items.length <= 4, 'custom cap');
});

test('bubbles slide in: every one is born completely off screen on the edge it drifts in from', () => {
  const b = make(11);
  const born = [];
  const seen = new Set();
  for (let i = 0; i < 60 * 60; i++) {
    b.update(1 / 60, 1, DOWN_LEFT);
    for (const it of b.items) if (!seen.has(it.id)) { seen.add(it.id); born.push({ x: it.x, y: it.y, r: it.r, dx: 0 }); }
  }
  assert.ok(born.length > 20);
  for (const p of born) {
    const off = p.x + p.r <= 0 || p.x - p.r >= 1 || p.y + p.r <= 0 || p.y - p.r >= 1;
    assert.ok(off, `born on screen at ${p.x.toFixed(2)},${p.y.toFixed(2)} r ${p.r.toFixed(3)}`);
    // drifting down-left, so it can only enter across the right edge (x>1) or the top edge (y>1)
    assert.ok(p.x - p.r >= 1 - 1e-9 || p.y - p.r >= 1 - 1e-9, 'born on the wrong side');
  }
});

test('they glide: constant heading, speed between 0.02 and 0.14 screens per second, no jumps, and they leave the far side without popping', () => {
  const b = make(13);
  const track = new Map();
  for (let i = 0; i < 60 * 90; i++) {
    b.update(1 / 60, 1, RIGHT);
    for (const it of b.items) {
      const t = track.get(it.id) || { pts: [] };
      t.pts.push([it.x, it.y, it.r, it.a]); track.set(it.id, t);
    }
  }
  let finished = 0;
  for (const [, t] of track) {
    const p = t.pts;
    for (let i = 1; i < p.length; i++) {
      const vx = (p[i][0] - p[i - 1][0]) * 60;
      assert.ok(vx > 0.015 && vx < 0.16, 'speed ' + vx);          // drifting right
      assert.ok(Math.abs(p[i][1] - p[i - 1][1]) < 0.01, 'sideways jump');
      assert.ok(Math.abs(p[i][2] - p[i - 1][2]) < 1e-9, 'a bubble changed size');
      assert.strictEqual(p[i][3], 1, 'fading instead of sliding');
    }
    const last = p[p.length - 1];
    if (last[0] - last[2] > 0.95) finished++;
  }
  assert.ok(finished >= 8, 'bubbles that crossed the screen and left: ' + finished);
});

test('sizes vary from small to large', () => {
  const b = make(17);
  const radii = new Set();
  for (let i = 0; i < 60 * 60; i++) { b.update(1 / 60, 1, RIGHT); for (const it of b.items) radii.add(it.r.toFixed(3)); }
  const r = [...radii].map(Number);
  assert.ok(Math.min(...r) < 0.03 && Math.max(...r) > 0.06 && Math.max(...r) <= 0.1, `${Math.min(...r)}..${Math.max(...r)}`);
  assert.ok(radii.size > 15);
});

test('turning the amount down lets the bubbles on screen finish crossing, and no new ones come', () => {
  const b = make(19);
  run(b, 40, 1);
  const before = b.total;
  run(b, 60, 0);
  assert.strictEqual(b.total, before, 'born after turning it down');
  assert.strictEqual(b.items.length, 0, 'they all slid out');
});

test('absurd dt, amount and direction keep everything finite and capped', () => {
  const b = make(23);
  for (const [dt, a, d] of [[NaN, 1, RIGHT], [1e9, 1e9, RIGHT], [-4, 1, RIGHT], [0.01, NaN, RIGHT], [0.01, -7, RIGHT], [0.01, 1, [0, 0]], [0.01, 1, [NaN, 3]], [1, 1e6, RIGHT]]) {
    b.update(dt, a, d);
    assert.ok(b.items.length <= 16);
    for (const it of b.items) for (const k of ['x', 'y', 'r', 'a']) assert.ok(Number.isFinite(it[k]), k);
  }
});

test('the same seed gives the same bubbles', () => {
  const a = make(29), c = make(29);
  run(a, 20, 1); run(c, 20, 1);
  assert.deepStrictEqual(JSON.parse(JSON.stringify(a.items)), JSON.parse(JSON.stringify(c.items)));
});

test('clear() removes every bubble', () => {
  const b = make(31);
  run(b, 20, 1);
  assert.ok(b.items.length > 0);
  b.clear();
  assert.strictEqual(b.items.length, 0);
});
