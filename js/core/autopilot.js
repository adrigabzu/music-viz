(function (root) {
  'use strict';
  const DJV = root.DJV;

  const PALETTES = ['ember', 'sunset', 'molten-gold', 'candle', 'hot-rose'];
  const PALETTE_SEC = 40;   // one palette blend lasts this long (at speed 1)

  // Decides when the scene changes and how the auto palette drifts. It never touches the brightness mode.
  // A scene switch needs the minimum dwell AND a section event (or the maximum dwell); any control touch
  // pauses switching. `speed` scales every timer (speed 2 halves the dwell times).
  function create(cfg) {
    const minDwell = cfg.minDwell === undefined ? 90 : cfg.minDwell;
    const maxDwell = cfg.maxDwell === undefined ? 240 : cfg.maxDwell;
    const pauseSec = cfg.pauseSec === undefined ? 180 : cfg.pauseSec;
    const rng = cfg.rng || Math.random;
    let dwell = 0, pause = 0, lastId = null;

    const otherThan = (list, x) => { const c = list.filter((v) => v !== x); return c[Math.floor(rng() * c.length) % c.length]; };
    const pal = { from: PALETTES[0], to: otherThan(PALETTES, PALETTES[0]), t: 0 };

    function update(dt, section, sceneIds, currentId, enabled, speed) {
      const d = dt * (speed > 0 ? speed : 1);

      // The palette drifts continuously; rolling over from A->B to B->C is seamless.
      pal.t += d / PALETTE_SEC;
      if (pal.t >= 1) { pal.from = pal.to; pal.to = otherThan(PALETTES, pal.from); pal.t = 0; }
      const paletteBlend = { from: pal.from, to: pal.to, t: pal.t };

      if (lastId !== null && currentId !== lastId) dwell = 0;      // someone else changed the scene
      lastId = currentId;
      if (!enabled) return { switchTo: null, paletteBlend };

      pause = Math.max(0, pause - d);
      dwell += d;
      const candidates = (sceneIds || []).filter((id) => id !== currentId);
      if (pause > 0 || candidates.length === 0) return { switchTo: null, paletteBlend };
      if ((dwell >= minDwell && section) || dwell >= maxDwell) {
        const switchTo = candidates[Math.floor(rng() * candidates.length) % candidates.length];
        dwell = 0; lastId = switchTo;
        return { switchTo, paletteBlend };
      }
      return { switchTo: null, paletteBlend };
    }

    return { update, touch() { pause = pauseSec; } };
  }

  DJV.autopilot = { create, PALETTES };
})(globalThis);
