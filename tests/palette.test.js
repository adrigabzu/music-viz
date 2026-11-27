'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { loadDJV } = require('./helpers/load');

const DJV = loadDJV(['js/core/namespace.js', 'js/core/palette.js']);
const P = DJV.palette;
const MODES = ['lantern', 'dusk', 'ember'];
const base = { accent: 0.15, accentPulse: 1, brightness: 1 };
const look = (mode, paletteId, extra) => P.resolveLook({ mode, paletteId, ...base, ...extra });

const lin = (v) => (v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4));
const lum = (c) => 0.2126 * lin(c[0]) + 0.7152 * lin(c[1]) + 0.0722 * lin(c[2]);
function hue(c) {
  const [r, g, b] = c, max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min;
  if (d < 0.02) return null; // greys have no hue
  let h;
  if (max === r) h = ((g - b) / d) % 6; else if (max === g) h = (b - r) / d + 2; else h = (r - g) / d + 4;
  return ((h * 60) + 360) % 360;
}
const warm = (h) => h === null || h >= 330 || h <= 65;

const WARM = ['ember', 'sunset', 'molten-gold', 'candle', 'hot-rose'];

test('palette ids are the five warm palettes, then neon and indigo-copper', () => {
  assert.deepStrictEqual(Array.from(P.IDS), [...WARM, 'neon', 'indigo-copper']);
});

test('every palette x mode has a 5-entry ramp inside [0,1]', () => {
  for (const id of P.IDS) for (const m of MODES) {
    const l = look(m, id);
    assert.strictEqual(l.ramp.length, 5);
    for (const c of [...l.ramp, l.bg, l.accentColor]) {
      assert.strictEqual(c.length, 3);
      c.forEach((v) => assert.ok(v >= 0 && v <= 1, `${id}/${m} component ${v}`));
    }
  }
});

test('background luminance by mode: ember black, dusk dark, lantern bright', () => {
  for (const id of P.IDS) {
    assert.ok(lum(look('ember', id).bg) < 0.02, id + ' ember');
    const d = lum(look('dusk', id).bg);
    assert.ok(d > 0.02 && d < 0.2, `${id} dusk ${d}`);
    assert.ok(lum(look('lantern', id).bg) > 0.55, id + ' lantern');
  }
});

test('additive blending is off only in lantern', () => {
  assert.strictEqual(look('lantern', 'ember').additive, false);
  assert.strictEqual(look('dusk', 'ember').additive, true);
  assert.strictEqual(look('ember', 'ember').additive, true);
});

test('every ramp colour and background of the five original palettes is warm', () => {
  for (const id of WARM) for (const m of MODES) {
    const l = look(m, id);
    for (const c of [...l.ramp, l.bg]) assert.ok(warm(hue(c)), `${id}/${m} hue ${hue(c)}`);
  }
});

const sat = (c) => { const mx = Math.max(...c), mn = Math.min(...c); return mx === 0 ? 0 : (mx - mn) / mx; };
const inHue = (c, lo, hi) => { const h = hue(c); return h !== null && h >= lo && h <= hi; };

test('neon: dark to bright, electric violet, hot magenta and cyan, all fully saturated', () => {
  const r = look('ember', 'neon').ramp;
  for (let i = 1; i < 5; i++) assert.ok(lum(r[i]) > lum(r[i - 1]), `neon ramp luminance rises at ${i}`);
  assert.ok(lum(r[0]) < 0.03, 'darkest stop is near black');
  for (const i of [1, 2, 3]) assert.ok(sat(r[i]) >= 0.9, `neon stop ${i} saturation ${sat(r[i])}`);
  assert.ok(inHue(r[1], 255, 290), 'electric violet');
  assert.ok(inHue(r[2], 300, 335), 'hot magenta');
  assert.ok(inHue(r[3], 170, 200), 'cyan');
});

test('neon in ember sits on black, and its lantern field stays bright', () => {
  assert.deepStrictEqual(Array.from(look('ember', 'neon').bg), [0, 0, 0]);
  assert.ok(lum(look('lantern', 'neon').bg) > 0.55);
});

test('indigo-copper follows the reference image: indigo, copper, peach, lilac, periwinkle', () => {
  const r = look('ember', 'indigo-copper').ramp;
  assert.ok(inHue(r[0], 230, 250) && lum(r[0]) < 0.05, 'deep indigo');
  assert.ok(inHue(r[1], 8, 20), 'copper');
  assert.ok(inHue(r[2], 20, 36) && lum(r[2]) > lum(r[1]), 'peach, lighter than the copper');
  assert.ok(inHue(r[3], 275, 310), 'lilac');
  assert.ok(inHue(r[4], 215, 232), 'periwinkle');
});

test('the cool palettes sit apart from the warm ones: both hold a blue or violet stop', () => {
  for (const id of ['neon', 'indigo-copper']) {
    const r = look('ember', id).ramp;
    assert.ok(r.some((c) => inHue(c, 215, 300)), id + ' has a blue/violet stop');
  }
});

test('accent colour is deep violet or teal', () => {
  const h = hue(look('dusk', 'ember').accentColor);
  assert.ok(h >= 180 && h <= 290, 'accent hue ' + h);
});

test('accent 0 gives accentAmount 0 whatever the pulse', () => {
  assert.strictEqual(look('dusk', 'ember', { accent: 0, accentPulse: 1 }).accentAmount, 0);
});

test('accentAmount is accent times pulse, clamped to 0..1', () => {
  assert.strictEqual(look('dusk', 'ember', { accent: 0.5, accentPulse: 0.5 }).accentAmount, 0.25);
  assert.strictEqual(look('dusk', 'ember', { accent: 1, accentPulse: 5 }).accentAmount, 1);
});

test('blend 0.5 lands between two palettes on the red channel of a ramp entry', () => {
  const a = look('ember', 'ember').ramp[2][0];
  const b = look('ember', 'candle').ramp[2][0];
  const m = look('ember', 'ember', { nextPaletteId: 'candle', blend: 0.5 }).ramp[2][0];
  assert.ok(m >= Math.min(a, b) && m <= Math.max(a, b));
  assert.notStrictEqual(a, b);
});

test('exposure follows brightness', () => {
  assert.strictEqual(look('dusk', 'ember', { brightness: 0.7 }).exposure, 0.7);
});
