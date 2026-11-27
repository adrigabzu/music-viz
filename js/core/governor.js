(function (root) {
  'use strict';
  const DJV = root.DJV;

  const TIERS = ['low', 'med', 'high'];
  const PARAMS = {
    low: { maxPixels: 960 * 540, particleScale: 0.34, gridSize: 512, liquidLightAllowed: false, transitionMode: 'glow' },
    med: { maxPixels: 1920 * 1080, particleScale: 0.67, gridSize: 768, liquidLightAllowed: true, transitionMode: 'crossfade' },
    high: { maxPixels: 3840 * 2160, particleScale: 1, gridSize: 1024, liquidLightAllowed: true, transitionMode: 'crossfade' },
  };
  const HYSTERESIS_MS = 3000;
  const HEADROOM_MS = 8000;
  const MIN_SCALE = 0.5;
  const STEP = 0.1;

  function create(cfg) {
    const budget = 1000 / ((cfg && cfg.targetFps) || 50);
    let pinned = null;           // null = auto
    let autoTier = 'med';
    let scale = 1, avg = null, over = 0, under = 0, headroom = 0;
    // The display's own cadence: the fastest frame seen in the last 10-20 s (two rolling 10 s windows).
    let winMin = Infinity, prevMin = Infinity, winMs = 0;

    function setTier(t) {
      pinned = TIERS.includes(t) ? t : null;
      over = under = headroom = 0;
    }

    // opts.transitioning: a crossfade renders two scenes, so its slow frames say nothing about the machine.
    function update(frameMs, opts) {
      if (pinned) return { tier: pinned, renderScale: 1 };
      if (opts && opts.transitioning) return { tier: autoTier, renderScale: scale };
      avg = avg === null ? frameMs : avg + (frameMs - avg) * 0.1;

      if (frameMs >= 4) winMin = Math.min(winMin, frameMs);
      winMs += frameMs;
      if (winMs >= 10000) { prevMin = winMin; winMin = Infinity; winMs = 0; }
      const cadence = Math.min(winMin, prevMin);
      // Headroom is judged against the display cadence, not a fixed 16 ms that a 60 Hz display can never beat.
      const underLimit = Math.max(budget * 0.8, (Number.isFinite(cadence) ? Math.min(cadence, 20) : 0) * 1.1);

      if (avg > budget * 1.1) { over += frameMs; under = 0; headroom = 0; }
      else if (avg < underLimit) { under += frameMs; over = 0; if (scale >= 1) headroom += frameMs; }
      else { over = under = headroom = 0; }

      if (over >= HYSTERESIS_MS) {
        over = 0;
        if (scale > MIN_SCALE + 1e-9) scale = Math.max(MIN_SCALE, +(scale - STEP).toFixed(2));
        else if (autoTier !== 'low') { autoTier = TIERS[TIERS.indexOf(autoTier) - 1]; scale = 0.8; }
      }
      if (under >= HYSTERESIS_MS) {
        under = 0;
        if (scale < 1) scale = Math.min(1, +(scale + STEP).toFixed(2));
      }
      if (headroom >= HEADROOM_MS && autoTier !== 'high') {
        headroom = 0;
        autoTier = TIERS[TIERS.indexOf(autoTier) + 1];
        scale = 0.8;
      }
      return { tier: autoTier, renderScale: scale };
    }

    return { setTier, update, params: (t) => PARAMS[t] || PARAMS.med };
  }

  DJV.governor = { create };
})(globalThis);
