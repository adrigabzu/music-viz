(function (root) {
  'use strict';
  const DJV = root.DJV;

  const hex = (s) => [1, 3, 5].map((i) => parseInt(s.slice(i, i + 2), 16) / 255);
  const mix = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);
  const clamp01 = (x) => (x < 0 ? 0 : x > 1 ? 1 : x);

  // Ramps run dark -> bright. Lantern uses the same ramp as ink on a bright field.
  const RAMPS = {
    'ember': ['#3a0500', '#b3170a', '#ff4d12', '#ff9a1f', '#ffd27a'],
    'sunset': ['#3b0a1e', '#a3194a', '#f0344c', '#ff7a2e', '#ffc27a'],
    'molten-gold': ['#3d2400', '#a86a00', '#e0a000', '#ffcf3d', '#fff0b8'],
    'candle': ['#2a1a0e', '#5c3a1c', '#946030', '#c98f4f', '#f1cf9a'],
    'hot-rose': ['#3d0a1f', '#a31250', '#e8307f', '#ff6b7a', '#ffb199'],
    // Opt-in cool palettes (never part of the Auto drift). Neon is a club set: electric violet, hot
    // magenta and cyan on black. Indigo-copper is read off a reference fractal and is deliberately in
    // reference order (indigo, copper, peach, lilac, periwinkle) rather than strictly dark to bright.
    'neon': ['#14003a', '#7a14ff', '#ff10b0', '#00e5ff', '#d4fff4'],
    'indigo-copper': ['#2c2a74', '#c44324', '#eaa878', '#bf92cf', '#7f9cf8'],
  };
  const IDS = Object.keys(RAMPS);
  const PARSED = {};
  IDS.forEach((id) => { PARSED[id] = RAMPS[id].map(hex); });

  const CREAM = [1, 0.97, 0.9];
  const ACCENT = [0.35, 0.2, 0.8]; // deep violet

  function backgroundFor(mode, ramp) {
    if (mode === 'ember') return [0, 0, 0];
    if (mode === 'dusk') return mix(ramp[0], ramp[1], 0.5);
    return mix(ramp[4], CREAM, 0.5); // lantern: luminous warm field
  }

  function resolveLook(o) {
    const a = PARSED[o.paletteId] || PARSED.ember;
    const b = o.nextPaletteId && PARSED[o.nextPaletteId];
    const t = clamp01(o.blend || 0);
    const ramp = a.map((c, i) => (b && t > 0 ? mix(c, b[i], t) : c.slice()));
    const mode = o.mode === 'lantern' || o.mode === 'ember' ? o.mode : 'dusk';
    return {
      mode,
      bg: backgroundFor(mode, ramp),
      ramp,
      accentColor: ACCENT.slice(),
      accentAmount: clamp01((o.accent || 0) * (o.accentPulse || 0)),
      additive: mode !== 'lantern',
      exposure: o.brightness === undefined ? 1 : o.brightness,
    };
  }

  DJV.palette = { IDS, resolveLook };
})(globalThis);
