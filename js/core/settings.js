(function (root) {
  'use strict';
  const DJV = root.DJV;
  const KEY = 'djv.settings.v1';

  const defaults = {
    scene: 'liquid', mode: 'dusk', palette: 'auto', sensitivity: 1, speed: 1,
    reactivity: 0.3, accent: 0.15, brightness: 1, oil: false, oilIntensity: 0.5,
    quality: 'auto', autopilot: true, source: 'none', sceneOptions: {},
  };

  const SETS = {
    scene: ['liquid', 'fluid', 'kaleido', 'reaction', 'neural', 'murmuration', 'mandelbrot'],
    mode: ['lantern', 'dusk', 'ember'],
    palette: ['auto', 'ember', 'sunset', 'molten-gold', 'candle', 'hot-rose', 'neon', 'indigo-copper'],
    quality: ['auto', 'low', 'med', 'high'],
    source: ['none', 'system', 'input', 'demo', 'flow'],
  };
  const RANGES = {
    sensitivity: [0.25, 4], speed: [0.25, 3], reactivity: [0, 1],
    accent: [0, 1], brightness: [0.2, 1.5], oilIntensity: [0, 1],
  };
  const BOOLS = ['oil', 'autopilot'];

  function toBool(v) {
    if (typeof v === 'boolean') return v;
    if (v === '1' || v === 'true') return true;
    if (v === '0' || v === 'false') return false;
    return undefined;
  }

  // Returns a validated copy of the known keys in `raw`; invalid values are dropped.
  function sanitize(raw) {
    const out = {};
    if (!raw || typeof raw !== 'object') return out;
    for (const k of Object.keys(SETS)) {
      if (SETS[k].includes(raw[k])) out[k] = raw[k];
    }
    for (const k of Object.keys(RANGES)) {
      if (raw[k] === '' || raw[k] === null || raw[k] === undefined) continue;
      const n = typeof raw[k] === 'number' ? raw[k] : Number(raw[k]);
      if (Number.isFinite(n) && n >= RANGES[k][0] && n <= RANGES[k][1]) out[k] = n;
    }
    for (const k of BOOLS) {
      const b = toBool(raw[k]);
      if (b !== undefined) out[k] = b;
    }
    if (raw.sceneOptions && typeof raw.sceneOptions === 'object' && !Array.isArray(raw.sceneOptions)) {
      out.sceneOptions = raw.sceneOptions;
    }
    return out;
  }

  function parseParams(search) {
    const raw = {};
    try {
      const p = new URLSearchParams(search || '');
      for (const [k, v] of p.entries()) raw[k] = v;
    } catch (e) { return {}; }
    const out = sanitize(raw);
    delete out.sceneOptions;
    delete out.source;
    return out;
  }

  function load(storage, search) {
    let saved = {};
    try {
      const text = storage && storage.getItem(KEY);
      if (text) saved = sanitize(JSON.parse(text));
    } catch (e) { saved = {}; }
    return Object.assign({}, defaults, saved, parseParams(search));
  }

  function save(storage, settings) {
    try {
      storage.setItem(KEY, JSON.stringify(settings));
      return true;
    } catch (e) { return false; }
  }

  DJV.settings = { defaults, parseParams, load, save, sanitize, SETS, RANGES };
})(globalThis);
