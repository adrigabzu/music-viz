(function (root) {
  'use strict';
  const DJV = root.DJV;

  const TIERS = ['low', 'med', 'high'];
  const PARAMS = {
    low: { maxPixels: 960 * 540, particleScale: 0.34, gridSize: 512, oilAllowed: false, transitionMode: 'glow' },
    med: { maxPixels: 1920 * 1080, particleScale: 0.67, gridSize: 768, oilAllowed: true, transitionMode: 'crossfade' },
    high: { maxPixels: 3840 * 2160, particleScale: 1, gridSize: 1024, oilAllowed: true, transitionMode: 'crossfade' },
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

    function setTier(t) {
      pinned = TIERS.includes(t) ? t : null;
      over = under = headroom = 0;
    }

    function update(frameMs) {
      if (pinned) return { tier: pinned, renderScale: 1 };
      avg = avg === null ? frameMs : avg + (frameMs - avg) * 0.1;

      if (avg > budget * 1.1) { over += frameMs; under = 0; headroom = 0; }
      else if (avg < budget * 0.8) { under += frameMs; over = 0; if (scale >= 1) headroom += frameMs; }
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
