'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { loadDJV } = require('./helpers/load');

const DJV = loadDJV(['js/core/namespace.js', 'js/core/settings.js']);
const S = DJV.settings;
const plain = (x) => JSON.parse(JSON.stringify(x));

test('parseParams reads scene, mode and palette', () => {
  assert.deepStrictEqual(plain(S.parseParams('?mode=ember&palette=sunset&scene=neural')),
    { mode: 'ember', palette: 'sunset', scene: 'neural' });
});

test('parseParams drops invalid mode and out-of-range speed', () => {
  assert.deepStrictEqual(plain(S.parseParams('?mode=purple&speed=99')), {});
});

test('load returns defaults when saved JSON is corrupt', () => {
  const storage = { getItem: () => '{not json', setItem() {} };
  assert.deepStrictEqual(plain(S.load(storage, '')), plain(S.defaults));
});

test('load returns defaults when storage throws', () => {
  const storage = { getItem() { throw new Error('denied'); }, setItem() {} };
  assert.deepStrictEqual(plain(S.load(storage, '')), plain(S.defaults));
});

test('load tolerates null storage', () => {
  assert.deepStrictEqual(plain(S.load(null, '')), plain(S.defaults));
});

test('URL params override saved values', () => {
  const storage = { getItem: () => JSON.stringify({ mode: 'lantern', speed: 2 }), setItem() {} };
  const s = S.load(storage, '?mode=ember');
  assert.strictEqual(s.mode, 'ember');
  assert.strictEqual(s.speed, 2);
});

test('save returns false and does not throw when setItem throws', () => {
  const storage = { getItem: () => null, setItem() { throw new Error('quota'); } };
  assert.strictEqual(S.save(storage, S.defaults), false);
});

test('save then load round-trips a changed setting', () => {
  let stored = null;
  const storage = { getItem: () => stored, setItem: (k, v) => { stored = v; } };
  assert.strictEqual(S.save(storage, { ...S.defaults, palette: 'candle' }), true);
  assert.strictEqual(S.load(storage, '').palette, 'candle');
});

test('defaults match the plan', () => {
  assert.deepStrictEqual(plain(S.defaults), {
    scene: 'liquid', mode: 'dusk', palette: 'auto', sensitivity: 1, speed: 1,
    reactivity: 0.3, accent: 0.15, brightness: 1, oil: false, oilIntensity: 0.5,
    quality: 'auto', autopilot: true, source: 'none', sceneOptions: {},
  });
});

test('the neon and indigo-copper palettes are accepted, unknown ones dropped', () => {
  assert.strictEqual(S.parseParams('?palette=neon').palette, 'neon');
  assert.strictEqual(S.parseParams('?palette=indigo-copper').palette, 'indigo-copper');
  assert.strictEqual(S.parseParams('?palette=vaporwave').palette, undefined);
});
