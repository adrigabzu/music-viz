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
    scene: 'lava', mode: 'dusk', palette: 'auto', sensitivity: 1, speed: 1,
    reactivity: 0.3, accent: 0.15, brightness: 1, liquidLight: false, liquidLightIntensity: 0.5,
    quality: 'auto', autopilot: true, source: 'none', sceneOptions: {},
  });
});

test('the neon and indigo-copper palettes are accepted, unknown ones dropped', () => {
  assert.strictEqual(S.parseParams('?palette=neon').palette, 'neon');
  assert.strictEqual(S.parseParams('?palette=indigo-copper').palette, 'indigo-copper');
  assert.strictEqual(S.parseParams('?palette=vaporwave').palette, undefined);
});

// ---- the oil -> liquid light rename: saved settings and old links must keep working ----
test('legacy scene ids map to the new ones: fluid is liquidlight, liquid is lava', () => {
  assert.strictEqual(S.sanitize({ scene: 'fluid' }).scene, 'liquidlight');
  assert.strictEqual(S.sanitize({ scene: 'liquid' }).scene, 'lava');
  assert.strictEqual(S.sanitize({ scene: 'liquidlight' }).scene, 'liquidlight');
  assert.strictEqual(S.parseParams('?scene=fluid').scene, 'liquidlight');
});

test('legacy oil settings become the liquid light settings; the new names win when both are present', () => {
  const a = S.sanitize({ oil: true, oilIntensity: 0.8 });
  assert.strictEqual(a.liquidLight, true);
  assert.strictEqual(a.liquidLightIntensity, 0.8);
  assert.ok(!('oil' in a) && !('oilIntensity' in a));
  const b = S.sanitize({ oil: true, liquidLight: false, oilIntensity: 0.9, liquidLightIntensity: 0.2 });
  assert.strictEqual(b.liquidLight, false);
  assert.strictEqual(b.liquidLightIntensity, 0.2);
  assert.strictEqual(S.parseParams('?oil=1&oilIntensity=0.7').liquidLight, true);
  assert.strictEqual(S.parseParams('?liquidLight=1&liquidLightIntensity=0.7').liquidLightIntensity, 0.7);
});

test('saved per-scene options follow the renamed scenes', () => {
  const o = S.sanitize({ sceneOptions: { fluid: { swirl: 0.9 }, liquid: { x: 1 }, kaleido: { range: 0.2 } } }).sceneOptions;
  assert.deepStrictEqual(plain(o), { liquidlight: { swirl: 0.9 }, lava: { x: 1 }, kaleido: { range: 0.2 } });
  const both = S.sanitize({ sceneOptions: { fluid: { swirl: 0.9, flow: 0.1 }, liquidlight: { swirl: 0.3 } } }).sceneOptions;
  assert.deepStrictEqual(plain(both), { liquidlight: { swirl: 0.3, flow: 0.1 } });
});

test('a settings blob saved before the rename loads with the new names', () => {
  const storage = { getItem: () => JSON.stringify({ scene: 'fluid', oil: true, oilIntensity: 0.6, palette: 'sunset', sceneOptions: { fluid: { flow: 0.2 } } }), setItem() {} };
  const s = S.load(storage, '');
  assert.strictEqual(s.scene, 'liquidlight');
  assert.strictEqual(s.liquidLight, true);
  assert.strictEqual(s.liquidLightIntensity, 0.6);
  assert.strictEqual(s.palette, 'sunset');
  assert.deepStrictEqual(plain(s.sceneOptions), { liquidlight: { flow: 0.2 } });
  assert.ok(!('oil' in s) && !('oilIntensity' in s));
});

test('the defaults carry the new names only', () => {
  assert.ok(!('oil' in S.defaults) && !('oilIntensity' in S.defaults));
  assert.strictEqual(S.defaults.scene, 'lava');
  assert.deepStrictEqual(Array.from(S.SETS.scene), ['lava', 'liquidlight', 'kaleido', 'reaction', 'neural', 'murmuration', 'mandelbrot']);
});
