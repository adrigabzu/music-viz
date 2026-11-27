(function (root) {
  'use strict';
  const DJV = root.DJV;
  const clamp = (x, lo, hi) => (x < lo ? lo : x > hi ? hi : x);

  // Scene contract: { id, name, supports(renderer), init(ctx), resize(w,h,ctx), update(dt,signals,look,ctx),
  //   render(ctx, target|null), dispose(), controls? }. Scenes multiply their final colour by look.exposure.
  function init(canvas, initialSettings) {
    const THREE = root.THREE;
    const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, alpha: false, powerPreference: 'high-performance' });
    renderer.setPixelRatio(1);

    const governor = DJV.governor.create({ targetFps: 50 });
    const limiter = DJV.safety.createLimiter();
    let settings = Object.assign({}, initialSettings);
    governor.setTier(settings.quality);

    let tier = ['low', 'med', 'high'].includes(settings.quality) ? settings.quality : 'med';
    let renderScale = 1, params = governor.params(tier);
    let size = { w: 0, h: 0 };
    let active = null, ctx = null;
    let lost = false, frames = 0, fpsEma = 50, lastNow = performance.now();
    let lastLook = null, lastFlowing = false;
    let autoPalette = { from: 'ember', to: null, t: 0 };
    const probes = [];
    // Pointer for interactive scenes: only counts as active for 4 s after it actually moves
    // (Chrome also sends synthetic moves at unchanged coordinates, which are ignored).
    const pointer = { x: 0.5, y: 0.5, active: false, at: -1e9 };
    root.addEventListener('mousemove', (e) => {
      const x = e.clientX / Math.max(1, root.innerWidth), y = e.clientY / Math.max(1, root.innerHeight);
      if (x === pointer.x && y === pointer.y) return;
      pointer.x = x; pointer.y = y; pointer.at = performance.now();
    });
    const probeCanvas = document.createElement('canvas');
    probeCanvas.width = 64; probeCanvas.height = 36;
    const probeCtx = probeCanvas.getContext('2d', { willReadFrequently: true });

    function currentPaletteArgs() {
      if (settings.palette !== 'auto') return { paletteId: settings.palette };
      return { paletteId: autoPalette.from, nextPaletteId: autoPalette.to, blend: autoPalette.t };
    }

    function computeSize() {
      const dpr = Math.min(root.devicePixelRatio || 1, 2);
      const cssW = Math.max(1, root.innerWidth), cssH = Math.max(1, root.innerHeight);
      let w = cssW * dpr * renderScale, h = cssH * dpr * renderScale;
      const px = w * h;
      if (px > params.maxPixels) { const f = Math.sqrt(params.maxPixels / px); w *= f; h *= f; }
      return { w: Math.max(2, Math.floor(w)), h: Math.max(2, Math.floor(h)) };
    }

    function applySize() {
      const s = computeSize();
      if (s.w === size.w && s.h === size.h) return;
      size = s;
      renderer.setSize(s.w, s.h, false);
      if (active) active.resize(s.w, s.h, ctx);
    }

    function disposeActive() {
      if (active) { try { active.dispose(ctx); } catch (e) { console.error(e); } }
      active = null; ctx = null;
    }

    function buildScene(id) {
      const def = DJV.scenes[id];
      if (!def) return false;
      const sup = def.supports ? def.supports(renderer) : { ok: true };
      if (!sup.ok) { DJV.bus.emit('engine:error', { scene: id, reason: sup.reason }); return false; }
      disposeActive();
      ctx = { THREE, renderer, size: { w: size.w, h: size.h }, tier, params, options: (settings.sceneOptions || {})[id] || {}, debug: {} };
      active = def;
      def.init(ctx);
      def.resize(size.w, size.h, ctx);
      settings.scene = id;
      DJV.bus.emit('engine:scene', { id });
      return true;
    }

    function setScene(id) {
      const ok = buildScene(id);
      if (ok) settings.scene = id;
      return ok;
    }

    function setSettings(patch) {
      const prev = settings;
      settings = Object.assign({}, settings, patch);
      if (patch.quality !== undefined) governor.setTier(patch.quality);
      if (patch.scene !== undefined && patch.scene !== prev.scene && !setScene(patch.scene)) settings.scene = prev.scene;
      if (ctx && active) ctx.options = (settings.sceneOptions || {})[active.id] || {};
      DJV.bus.emit('settings:changed', settings);
    }

    function drawProbes() {
      if (!probes.length) return;
      probeCtx.drawImage(canvas, 0, 0, probeCanvas.width, probeCanvas.height);
      const img = probeCtx.getImageData(0, 0, probeCanvas.width, probeCanvas.height).data;
      const n = probeCanvas.width * probeCanvas.height;
      const lum = new Array(n);
      let sum = 0;
      for (let i = 0; i < n; i++) {
        lum[i] = (0.2126 * img[i * 4] + 0.7152 * img[i * 4 + 1] + 0.0722 * img[i * 4 + 2]) / 255;
        sum += lum[i];
      }
      const mean = sum / n;
      let v = 0; for (let i = 0; i < n; i++) v += (lum[i] - mean) * (lum[i] - mean);
      const std = Math.sqrt(v / n);
      while (probes.length) {
        const p = probes.shift();
        const samples = (p.opts.points || []).map(([x, y]) => {
          const px = clamp(Math.floor(x * probeCanvas.width), 0, probeCanvas.width - 1);
          const py = clamp(Math.floor(y * probeCanvas.height), 0, probeCanvas.height - 1);
          const o = (py * probeCanvas.width + px) * 4;
          return [img[o], img[o + 1], img[o + 2]];
        });
        p.resolve({ mean, std, lum, samples, w: canvas.width, h: canvas.height });
      }
    }

    function tick() {
      requestAnimationFrame(tick);
      if (lost) return;
      const now = performance.now();
      const rawMs = now - lastNow; lastNow = now;
      const dt = clamp(rawMs / 1000, 0, 0.1);
      const gov = governor.update(Math.min(rawMs, 100));
      if (gov.tier !== tier) { tier = gov.tier; params = governor.params(tier); }
      renderScale = gov.renderScale;
      fpsEma += (1000 / Math.max(rawMs, 1) - fpsEma) * 0.05;
      applySize();
      if (!active) return;

      const sampled = DJV.audio.sample(dt, settings.sensitivity);
      const signals = Object.assign({}, sampled.signals);
      signals.onset = limiter.pulse(signals.onset, dt);
      signals.reactivity = settings.reactivity;
      lastFlowing = sampled.flowing;

      const look = DJV.palette.resolveLook(Object.assign({
        mode: settings.mode, accent: settings.accent, accentPulse: signals.swell,
        brightness: settings.brightness,
      }, currentPaletteArgs()));
      look.exposure = limiter.exposure(look.exposure, dt);
      lastLook = look;

      ctx.size.w = size.w; ctx.size.h = size.h; ctx.tier = tier; ctx.params = params;
      pointer.active = now - pointer.at < 4000;
      ctx.pointer = pointer;
      active.update(dt * settings.speed, signals, look, ctx);
      active.render(ctx, null);
      frames++;
      drawProbes();
    }

    canvas.addEventListener('webglcontextlost', (e) => { e.preventDefault(); lost = true; });
    canvas.addEventListener('webglcontextrestored', () => {
      const id = active && active.id;
      size = { w: 0, h: 0 };
      if (id) { active.dispose(ctx); active = null; applySize(); buildScene(id); }
      lost = false; lastNow = performance.now();
    });
    root.addEventListener('resize', () => applySize());

    applySize();
    if (settings.scene) setScene(settings.scene);
    requestAnimationFrame(tick);

    const api = {
      renderer, setScene, setSettings,
      setAutoPalette(from, to, t) { autoPalette = { from, to, t }; },
      getState: () => ({
        sceneId: active && active.id, renderScale, tier, fps: fpsEma, flowing: lastFlowing,
        frames, look: lastLook, params, settings, size: { w: size.w, h: size.h }, debug: ctx ? ctx.debug : null,
      }),
      // Test/debug aid: resolves after the next rendered frame with luminance stats of the canvas.
      probe: (opts) => new Promise((resolve) => probes.push({ opts: opts || {}, resolve })),
    };
    DJV.engineInstance = api;
    return api;
  }

  DJV.engine = { init };
})(globalThis);
