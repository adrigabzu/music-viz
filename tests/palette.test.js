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

test('palette ids are the five warm palettes', () => {
  assert.deepStrictEqual(Array.from(P.IDS), ['ember', 'sunset', 'molten-gold', 'candle', 'hot-rose']);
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

test('every ramp colour and background is warm', () => {
  for (const id of P.IDS) for (const m of MODES) {
    const l = look(m, id);
    for (const c of [...l.ramp, l.bg]) assert.ok(warm(hue(c)), `${id}/${m} hue ${hue(c)}`);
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
