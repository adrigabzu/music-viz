'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { loadDJV } = require('./helpers/load');

const DJV = loadDJV(['js/core/namespace.js', 'js/core/bubbles.js']);
const B = DJV.bubbles;

const seeded = (seed) => () => { seed = (seed * 16807) % 2147483647; return (seed - 1) / 2147483646; };
const make = (seed, max) => B.create({ rng: seeded(seed === undefined ? 5 : seed), max });
function run(b, sec, rate) {
  const pops = [];
  for (let i = 0; i < Math.round(sec * 60); i++) pops.push(...b.update(1 / 60, rate));
  return pops;
}

test('no bubbles are born at rate 0', () => {
  const b = make();
  run(b, 20, 0);
  assert.strictEqual(b.items.length, 0);
});

test('births follow the rate (about rate x time) and the cap is never exceeded', () => {
  const b = make(7);
  let born = 0, last = 0;
  for (let i = 0; i < 60 * 120; i++) {
    b.update(1 / 60, 3);
    assert.ok(b.items.length <= 16, 'cap');
    if (b.total > last) { born += b.total - last; last = b.total; }
  }
  assert.ok(born > 3 * 120 * 0.65 && born < 3 * 120 * 1.35, 'born ' + born + ' vs expected ~360');
  const small = make(7, 4);
  run(small, 60, 40);
  assert.ok(small.items.length <= 4, 'custom cap');
});

test('a bubble grows from nothing to its size, lives 0.8 to 3 s, then pops exactly once', () => {
  const b = make(11);
  const seen = new Map();   // id -> {first, last, radii}
  let pops = [];
  for (let i = 0; i < 60 * 40; i++) {
    const p = b.update(1 / 60, 2);
    pops = pops.concat(p.map((q) => q.id));
    for (const it of b.items) {
      const e = seen.get(it.id) || { t0: i, radii: [] };
      e.t1 = i; e.radii.push(it.r); seen.set(it.id, e);
    }
  }
  assert.ok(seen.size > 20);
  for (const [id, e] of seen) {
    if (e.t1 >= 60 * 40 - 200) continue;                    // still alive at the end
    const life = (e.t1 - e.t0) / 60;
    assert.ok(life >= 0.7 && life <= 3.1, `life ${life}`);
    assert.ok(e.radii[0] < e.radii[e.radii.length - 1] * 0.5, 'starts small');
    for (let k = 1; k < e.radii.length; k++) assert.ok(e.radii[k] >= e.radii[k - 1] - 1e-9, 'never shrinks');
    assert.strictEqual(pops.filter((p) => p === id).length, 1, 'popped once');
  }
});

test('a pop reports where and how big the bubble was', () => {
  const b = make(3);
  const pops = run(b, 30, 4);
  assert.ok(pops.length > 10);
  for (const p of pops) {
    assert.ok(p.x >= 0 && p.x <= 1 && p.y >= 0 && p.y <= 1);
    assert.ok(p.r > 0.005 && p.r < 0.2);
  }
});

test('bubbles stay on screen as they rise', () => {
  const b = make(13);
  for (let i = 0; i < 60 * 60; i++) {
    b.update(1 / 60, 5);
    for (const it of b.items) assert.ok(it.x >= 0 && it.x <= 1 && it.y >= 0 && it.y <= 1, `at ${it.x},${it.y}`);
  }
});

test('each live bubble carries what the shader needs: x, y, r, fade in/out alpha and a pop flash', () => {
  const b = make(17);
  run(b, 5, 4);
  assert.ok(b.items.length > 0);
  for (const it of b.items) {
    for (const k of ['x', 'y', 'r', 'a', 'pop']) assert.ok(Number.isFinite(it[k]), k);
    assert.ok(it.a >= 0 && it.a <= 1 && it.pop >= 0 && it.pop <= 1);
  }
});

test('absurd dt and rate keep everything finite and capped', () => {
  const b = make(19);
  for (const [dt, rate] of [[NaN, 5], [1e9, 1e9], [-4, 3], [0.01, NaN], [0.01, -7], [0.01, Infinity], [1, 1e6]]) {
    b.update(dt, rate);
    assert.ok(b.items.length <= 16);
    for (const it of b.items) for (const k of ['x', 'y', 'r', 'a', 'pop']) assert.ok(Number.isFinite(it[k]), k);
  }
});

test('the same seed gives the same bubbles', () => {
  const a = make(23), c = make(23);
  run(a, 20, 3); run(c, 20, 3);
  assert.deepStrictEqual(JSON.parse(JSON.stringify(a.items)), JSON.parse(JSON.stringify(c.items)));
});

test('clear() removes every bubble without reporting pops', () => {
  const b = make(29);
  run(b, 5, 6);
  assert.ok(b.items.length > 0);
  b.clear();
  assert.strictEqual(b.items.length, 0);
});
