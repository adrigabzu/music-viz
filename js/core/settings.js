(function (root) {
  'use strict';
  const DJV = root.DJV;
  const KEY = 'djv.settings.v1';

  const defaults = {
    scene: 'lava', mode: 'dusk', palette: 'auto', sensitivity: 1, speed: 1,
    reactivity: 0.3, accent: 0.15, brightness: 1, liquidLight: false, liquidLightIntensity: 0.5,
    quality: 'auto', autopilot: true, source: 'none', sceneOptions: {},
  };

  const SETS = {
    scene: ['lava', 'liquidlight', 'kaleido', 'reaction', 'neural', 'murmuration', 'mandelbrot'],
    mode: ['lantern', 'dusk', 'ember'],
    palette: ['auto', 'ember', 'sunset', 'molten-gold', 'candle', 'hot-rose', 'neon', 'indigo-copper'],
    quality: ['auto', 'low', 'med', 'high'],
    source: ['none', 'system', 'input', 'demo', 'flow'],
  };
  const RANGES = {
    sensitivity: [0.25, 4], speed: [0.25, 3], reactivity: [0, 1],
    accent: [0, 1], brightness: [0.2, 1.5], liquidLightIntensity: [0, 1],
  };
  const BOOLS = ['liquidLight', 'autopilot'];

  // Names used before the "oil" -> "liquid light" rename. Old saved settings and old links still load.
  const SCENE_ALIASES = { fluid: 'liquidlight', liquid: 'lava' };
  const KEY_ALIASES = { oil: 'liquidLight', oilIntensity: 'liquidLightIntensity' };

  function migrate(raw) {
    if (!raw || typeof raw !== 'object') return raw;
    const out = Object.assign({}, raw);
    for (const legacy of Object.keys(KEY_ALIASES)) {
      if (!(legacy in out)) continue;
      const now = KEY_ALIASES[legacy];
      if (!(now in out)) out[now] = out[legacy];
      delete out[legacy];
    }
    if (Object.prototype.hasOwnProperty.call(SCENE_ALIASES, out.scene)) out.scene = SCENE_ALIASES[out.scene];
    const so = out.sceneOptions;
    if (so && typeof so === 'object' && !Array.isArray(so)) {
      const merged = {};
      for (const k of Object.keys(so)) {                      // legacy keys first, so the new name wins on a clash
        if (!Object.prototype.hasOwnProperty.call(SCENE_ALIASES, k)) continue;
        merged[SCENE_ALIASES[k]] = so[k];
      }
      for (const k of Object.keys(so)) {
        if (Object.prototype.hasOwnProperty.call(SCENE_ALIASES, k)) continue;
        const a = merged[k], b = so[k];
        merged[k] = a && b && typeof a === 'object' && typeof b === 'object' ? Object.assign({}, a, b) : b;
      }
      out.sceneOptions = merged;
    }
    return out;
  }

  function toBool(v) {
    if (typeof v === 'boolean') return v;
    if (v === '1' || v === 'true') return true;
    if (v === '0' || v === 'false') return false;
    return undefined;
  }

  // Returns a validated copy of the known keys in `raw`; invalid values are dropped.
  function sanitize(input) {
    const out = {};
    if (!input || typeof input !== 'object') return out;
    const raw = migrate(input);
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
