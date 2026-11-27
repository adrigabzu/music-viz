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
    const autopilot = DJV.autopilot.create({ minDwell: 90, maxDwell: 240, pauseSec: 180 });
    DJV.bus.on('ui:touch', () => autopilot.touch());   // any control touch pauses the autopilot
    let settings = Object.assign({}, initialSettings);
    governor.setTier(settings.quality);

    let tier = ['low', 'med', 'high'].includes(settings.quality) ? settings.quality : 'med';
    let renderScale = 1, params = governor.params(tier);
    let size = { w: 0, h: 0 };
    let active = null, ctx = null;
    let outgoing = null, transition = null, rtA = null, rtB = null;
    let overlay = null, overlayRT = null, overlayTime = 0;
    const smooth = (x) => { x = clamp(x, 0, 1); return x * x * (3 - 2 * x); };

    // Fullscreen composite used by transitions: mixes two scene textures and optionally a palette glow.
    const blendScene = new THREE.Scene();
    const blendCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    const blendMat = new THREE.ShaderMaterial({
      depthTest: false, depthWrite: false,
      uniforms: { tA: { value: null }, tB: { value: null }, uMix: { value: 0 }, uGlow: { value: 0 }, uGlowCol: { value: new THREE.Vector3() } },
      vertexShader: 'varying vec2 vUv; void main() { vUv = position.xy * 0.5 + 0.5; gl_Position = vec4(position.xy, 0.0, 1.0); }',
      fragmentShader: `varying vec2 vUv; uniform sampler2D tA, tB; uniform float uMix, uGlow; uniform vec3 uGlowCol;
        void main() { vec3 c = mix(texture2D(tA, vUv).rgb, texture2D(tB, vUv).rgb, uMix); gl_FragColor = vec4(mix(c, uGlowCol, uGlow), 1.0); }`,
    });
    const blendQuad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), blendMat);
    blendQuad.frustumCulled = false; blendScene.add(blendQuad);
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
      if (outgoing) outgoing.def.resize(s.w, s.h, outgoing.ctx);
      if (transition) allocTransitionTargets();
    }

    // Transition targets exist only while a transition runs (half resolution), so none leak afterwards.
    function freeTransitionTargets() {
      if (rtA) { rtA.dispose(); rtA = null; }
      if (rtB) { rtB.dispose(); rtB = null; }
    }
    function allocTransitionTargets() {
      freeTransitionTargets();
      const w = Math.max(2, size.w >> 1), h = Math.max(2, size.h >> 1);
      const mk = () => new THREE.WebGLRenderTarget(w, h, { minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, depthBuffer: false, stencilBuffer: false });
      rtA = mk(); rtB = mk();
    }
    function endTransition() {
      if (outgoing) { try { outgoing.def.dispose(outgoing.ctx); } catch (e) { console.error(e); } }
      outgoing = null; transition = null;
      freeTransitionTargets();
    }

    function disposeActive() {
      if (active) { try { active.dispose(ctx); } catch (e) { console.error(e); } }
      active = null; ctx = null;
    }

    // Saved scene options are untrusted (hand-edited or from an older version): keep only the numbers each control
    // declares, clamped to its range, so a bad value can never hang a scene or turn its maths to NaN.
    function cleanOptions(id) {
      const raw = (settings.sceneOptions || {})[id], def = DJV.scenes[id], out = {};
      if (!raw || typeof raw !== 'object' || !def || !def.controls) return out;
      def.controls.forEach((c) => {
        const v = raw[c.id];
        if (typeof v === 'number' && Number.isFinite(v)) out[c.id] = clamp(v, c.min, c.max);
      });
      return out;
    }

    function makeCtx(id) {
      return { THREE, renderer, size: { w: size.w, h: size.h }, tier, params, options: cleanOptions(id), debug: {}, pointer };
    }
    // Initialises a scene without touching the active one; null (with an engine:error) if unsupported.
    function initScene(id) {
      const def = DJV.scenes[id];
      if (!def) return null;
      const sup = def.supports ? def.supports(renderer) : { ok: true };
      if (!sup.ok) { DJV.bus.emit('engine:error', { scene: id, reason: sup.reason }); return null; }
      const c = makeCtx(id);
      def.init(c);
      def.resize(size.w, size.h, c);
      return { def, ctx: c };
    }

    function buildScene(id) {
      const def = DJV.scenes[id];
      if (!def) return false;
      const sup = def.supports ? def.supports(renderer) : { ok: true };
      if (!sup.ok) { DJV.bus.emit('engine:error', { scene: id, reason: sup.reason }); return false; }
      endTransition();
      disposeActive();
      const next = initScene(id);
      if (!next) return false;
      active = next.def; ctx = next.ctx;
      settings.scene = id;
      DJV.bus.emit('engine:scene', { id });
      return true;
    }

    // Switches scene. duration 0 is immediate; otherwise a crossfade (or, at tier low, a fade through a
    // palette glow) of `duration` seconds (default 7). A request during a transition completes that one
    // at once and starts the new one, so rapid requests collapse to the latest and nothing leaks.
    function setScene(id, opts) {
      const dur = opts && opts.duration !== undefined ? opts.duration : 7;
      if (active && active.id === id) return true;
      if (!DJV.scenes[id]) return false;
      if (!active || dur <= 0) return buildScene(id);
      endTransition();
      const next = initScene(id);
      if (!next) return false;
      outgoing = { def: active, ctx };
      active = next.def; ctx = next.ctx;
      transition = { t: 0, dur, mode: params.transitionMode === 'glow' ? 'glow' : 'crossfade' };
      allocTransitionTargets();
      settings.scene = id;
      DJV.bus.emit('engine:scene', { id });
      return true;
    }

    function setSettings(patch) {
      const prev = settings;
      settings = Object.assign({}, settings, patch);
      if (patch.quality !== undefined) governor.setTier(patch.quality);
      if (patch.scene !== undefined && patch.scene !== prev.scene && !setScene(patch.scene, { duration: 0 })) settings.scene = prev.scene;
      if (ctx && active) ctx.options = cleanOptions(active.id);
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
      const gov = governor.update(Math.min(rawMs, 100), { transitioning: !!transition });
      if (gov.tier !== tier) { tier = gov.tier; params = governor.params(tier); DJV.bus.emit('engine:tier', { tier, liquidLightAllowed: !!params.liquidLightAllowed }); }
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

      // Autopilot: scene switches (only on section events, or at max dwell) and the auto-palette drift.
      const offered = DJV.sceneOrder.filter((id) => { const d = DJV.scenes[id]; return d && (!d.supports || d.supports(renderer).ok); });
      const ap = autopilot.update(dt, signals.section, offered, active.id, !!settings.autopilot && !transition, settings.speed);
      autoPalette = ap.paletteBlend;
      if (ap.switchTo) setScene(ap.switchTo);

      pointer.active = now - pointer.at < 4000;
      const sync = (c) => { c.size.w = size.w; c.size.h = size.h; c.tier = tier; c.params = params; c.pointer = pointer; };
      sync(ctx); if (outgoing) sync(outgoing.ctx);
      const sdt = dt * settings.speed;

      // Liquid light overlay: the scene goes to an offscreen target, then through the overlay pass to the canvas.
      const useOverlay = !!settings.liquidLight && !!params.liquidLightAllowed;
      if (useOverlay) {
        if (!overlayRT || overlayRT.width !== size.w || overlayRT.height !== size.h) {
          if (overlayRT) overlayRT.dispose();
          overlayRT = new THREE.WebGLRenderTarget(size.w, size.h, { minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, depthBuffer: false, stencilBuffer: false });
        }
        if (!overlay) overlay = DJV.lightOverlay.create(THREE, renderer);
        overlayTime += dt;
      } else if (overlayRT) { overlayRT.dispose(); overlayRT = null; }
      const out = useOverlay ? overlayRT : null;

      if (transition) {
        transition.t += dt;
        const p = transition.t / transition.dur;
        if (p >= 1) endTransition();
      }
      if (!transition) {
        active.update(sdt, signals, look, ctx);
        active.render(ctx, out);
      } else {
        const p = transition.t / transition.dur, bu = blendMat.uniforms;
        if (transition.mode === 'crossfade') {
          outgoing.def.update(sdt, signals, look, outgoing.ctx); outgoing.def.render(outgoing.ctx, rtA);
          active.update(sdt, signals, look, ctx); active.render(ctx, rtB);
          bu.uMix.value = smooth(p); bu.uGlow.value = 0;
        } else {                                   // glow: one scene at a time, fading through a palette glow
          if (p < 0.5) { outgoing.def.update(sdt, signals, look, outgoing.ctx); outgoing.def.render(outgoing.ctx, rtA); bu.uMix.value = 0; }
          else { active.update(sdt, signals, look, ctx); active.render(ctx, rtB); bu.uMix.value = 1; }
          bu.uGlow.value = 0.6 * smooth(p < 0.5 ? p * 2 : (1 - p) * 2);
        }
        const g = look.ramp[3], h = look.ramp[4];
        bu.uGlowCol.value.set((g[0] * 0.7 + h[0] * 0.3) * look.exposure, (g[1] * 0.7 + h[1] * 0.3) * look.exposure, (g[2] * 0.7 + h[2] * 0.3) * look.exposure);
        bu.tA.value = rtA.texture; bu.tB.value = rtB.texture;
        renderer.setRenderTarget(out);
        renderer.render(blendScene, blendCam);
      }
      if (useOverlay) overlay.render(overlayRT.texture, null, look, (settings.liquidLightIntensity === undefined ? 0.5 : settings.liquidLightIntensity) * (0.8 + 0.2 * signals.energy), overlayTime);
      frames++;
      drawProbes();
    }

    // Builds the wanted scene, or the first supported one if it cannot run here (no black screen).
    function buildWithFallback(id) {
      if (id && buildScene(id)) return true;
      const alt = DJV.sceneOrder.find((s) => s !== id && DJV.scenes[s] && (!DJV.scenes[s].supports || DJV.scenes[s].supports(renderer).ok));
      return alt ? buildScene(alt) : false;
    }

    canvas.addEventListener('webglcontextlost', (e) => { e.preventDefault(); lost = true; });
    canvas.addEventListener('webglcontextrestored', () => {
      const id = active && active.id;
      size = { w: 0, h: 0 };
      try {
        endTransition();
        if (id) { try { active.dispose(ctx); } catch (e) { /* its GL objects are already gone */ } active = null; applySize(); buildWithFallback(id); }
      } catch (e) { console.error(e); }
      lost = false; lastNow = performance.now();       // never stay frozen, even if the rebuild threw
    });
    root.addEventListener('resize', () => applySize());

    applySize();
    if (settings.scene && !setScene(settings.scene)) { if (buildWithFallback(settings.scene)) settings.scene = active.id; }
    requestAnimationFrame(tick);

    const api = {
      renderer, setScene, setSettings,
      touchAutopilot() { autopilot.touch(); },
      setAutoPalette(from, to, t) { autoPalette = { from, to, t }; },
      getState: () => ({
        sceneId: active && active.id, renderScale, tier, fps: fpsEma, flowing: lastFlowing,
        frames, look: lastLook, params, settings, size: { w: size.w, h: size.h }, debug: ctx ? ctx.debug : null,
        transitioning: !!transition, transition: transition ? { mode: transition.mode, progress: transition.t / transition.dur, duration: transition.dur } : null,
      }),
      // Test/debug aid: resolves after the next rendered frame with luminance stats of the canvas.
      probe: (opts) => new Promise((resolve) => probes.push({ opts: opts || {}, resolve })),
    };
    DJV.engineInstance = api;
    return api;
  }

  DJV.engine = { init };
})(globalThis);
