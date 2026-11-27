(function () {
  'use strict';

  // Reaction-diffusion (Gray-Scott): two chemicals on a torus, advancing several steps per frame.
  // Feed/kill drift slowly through the spots, stripes and coral regimes, so the pattern keeps changing
  // character; bass seeds new growth at random places. Needs float render targets (no fallback).

  const MAXSEED = 8;
  const VERT = `
    varying vec2 vUv;
    void main() { vUv = position.xy * 0.5 + 0.5; gl_Position = vec4(position.xy, 0.0, 1.0); }`;

  const SIM = `
    varying vec2 vUv;
    uniform sampler2D uState; uniform vec2 uTexel, uGrid; uniform float uF, uK, uAspect, uNoise; uniform int uN;
    uniform vec4 uSeed[${MAXSEED}];
    float hash(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
    void main() {
      if (uNoise > 0.5) {   // fresh field: A = 1 everywhere, B speckled so a dense pattern grows from the start
        float h = hash(floor(vUv * uGrid / 3.0) + 7.7);
        float b0 = h > 0.9 ? 0.5 : 0.0;
        gl_FragColor = vec4(1.0 - 0.5 * b0, b0, 0.0, 1.0);
        return;
      }
      vec2 c = texture2D(uState, vUv).rg;
      vec2 l = -c;
      l += 0.2  * (texture2D(uState, vUv + vec2( uTexel.x, 0.0)).rg + texture2D(uState, vUv + vec2(-uTexel.x, 0.0)).rg
                 + texture2D(uState, vUv + vec2(0.0,  uTexel.y)).rg + texture2D(uState, vUv + vec2(0.0, -uTexel.y)).rg);
      l += 0.05 * (texture2D(uState, vUv + uTexel).rg + texture2D(uState, vUv - uTexel).rg
                 + texture2D(uState, vUv + vec2( uTexel.x, -uTexel.y)).rg + texture2D(uState, vUv + vec2(-uTexel.x, uTexel.y)).rg);
      float abb = c.r * c.g * c.g;
      float a = c.r + (1.0 * l.r - abb + uF * (1.0 - c.r));
      float b = c.g + (0.5 * l.g + abb - (uK + uF) * c.g);
      for (int i = 0; i < ${MAXSEED}; i++) {
        if (i >= uN) break;
        vec2 d = vUv - uSeed[i].xy; d.x *= uAspect;
        float g = exp(-dot(d, d) / uSeed[i].z) * uSeed[i].w;
        b = max(b, g); a = min(a, 1.0 - 0.5 * g);
      }
      gl_FragColor = vec4(clamp(a, 0.0, 1.0), clamp(b, 0.0, 1.0), 0.0, 1.0);
    }`;

  // The display samples bilinearly by hand (the state is Nearest) and lights the B field as a height map.
  const DISPLAY = `
    varying vec2 vUv;
    uniform sampler2D uState; uniform vec2 uTexel, uGrid;
    uniform vec3 uBg, uAccent; uniform vec3 uRamp[5];
    uniform float uAccentAmt, uExposure, uAdditive, uGlow, uBass, uEnergy, uTime;

    float B(vec2 uv) {
      vec2 p = uv * uGrid - 0.5, i = floor(p), f = fract(p);
      vec2 t = uTexel;
      float a = texture2D(uState, (i + 0.5) * t).g, b = texture2D(uState, (i + vec2(1.5, 0.5)) * t).g;
      float c = texture2D(uState, (i + vec2(0.5, 1.5)) * t).g, d = texture2D(uState, (i + 1.5) * t).g;
      return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
    }
    vec3 rampAt(float x) {
      float k = clamp(x, 0.0, 1.0) * 3.0;
      int i = int(floor(k)); float f = fract(k);
      if (i >= 3) return uRamp[4];
      return mix(uRamp[1 + i], uRamp[2 + i], f);
    }
    void main() {
      float b = B(vUv);
      vec2 e = uTexel * 1.2;
      vec2 g = vec2(B(vUv + vec2(e.x, 0.0)) - B(vUv - vec2(e.x, 0.0)), B(vUv + vec2(0.0, e.y)) - B(vUv - vec2(0.0, e.y))) * 5.0;
      float lit = dot(normalize(vec3(-g, 1.0)), normalize(vec3(-0.4, 0.5, 0.75)));
      float m = smoothstep(0.1, 0.32, b);
      float rim = smoothstep(0.05, 0.14, b) * (1.0 - smoothstep(0.14, 0.32, b));
      float hue = clamp(0.3 + 0.3 * sin(vUv.x * 2.6 + uTime * 0.06) * cos(vUv.y * 2.2 - uTime * 0.05) + b * 0.25, 0.0, 0.78);
      vec3 col = rampAt(hue);
      col = mix(col, uAccent, uAccentAmt * smoothstep(0.55, 0.9, b * 2.0));
      vec3 c;
      if (uAdditive > 0.5) {
        vec3 cs = pow(col, vec3(1.3));
        c = uBg + (cs * m * (0.3 + 0.26 * lit + 0.14 * uEnergy) + uRamp[4] * rim * 0.26 * (1.0 + 0.4 * uBass)) * uExposure * uGlow;
      } else {
        c = uBg * mix(vec3(1.0), pow(col, vec3(1.1)) * 1.1, 0.85 * m);
        c = mix(c, uRamp[0], rim * 0.5);
        c *= uExposure;
      }
      gl_FragColor = vec4(clamp(c, 0.0, 1.0), 1.0);
    }`;

  // Feed/kill waypoints: coral, mitosis (spots), worms (stripes), maze.
  const REGIMES = [[0.0545, 0.062], [0.0367, 0.0649], [0.078, 0.061], [0.029, 0.057]];
  const STEPS = { low: 5, med: 8, high: 10 };

  let T, renderer, scene, camera, mesh, simMat, dispMat, st, rtA, rtB, grid, tierName, aspectNow;

  function makeRT(w, h) {
    const useFloat = renderer.extensions.has('EXT_color_buffer_float'); // full float keeps the slow reaction from stalling
    const rt = new T.WebGLRenderTarget(w, h, {
      type: useFloat ? T.FloatType : T.HalfFloatType, format: T.RGBAFormat,
      minFilter: T.NearestFilter, magFilter: T.NearestFilter,
      wrapS: T.RepeatWrapping, wrapT: T.RepeatWrapping,
      depthBuffer: false, stencilBuffer: false, generateMipmaps: false,
    });
    return rt;
  }
  function gridFor(ctx) {
    const long = (ctx.params && ctx.params.gridSize) || 768;
    const a = Math.max(0.3, Math.min(4, ctx.size.w / Math.max(1, ctx.size.h)));
    return a >= 1 ? [long, Math.max(64, Math.round(long / a))] : [Math.max(64, Math.round(long * a)), long];
  }
  function allocate(ctx) {
    if (rtA) { rtA.dispose(); rtB.dispose(); }
    grid = gridFor(ctx);
    rtA = makeRT(grid[0], grid[1]); rtB = makeRT(grid[0], grid[1]);
    aspectNow = ctx.size.w / Math.max(1, ctx.size.h);
    tierName = ctx.tier;
    st.read = rtA; st.write = rtB; st.needsInit = true;
  }

  function blit(mat, target) {
    mesh.material = mat;
    renderer.setRenderTarget(target);
    renderer.render(scene, camera);
  }

  function step(seeds) {
    const u = simMat.uniforms;
    u.uState.value = st.read.texture;
    u.uTexel.value.set(1 / grid[0], 1 / grid[1]);
    u.uAspect.value = grid[0] / grid[1];
    u.uGrid.value.set(grid[0], grid[1]);
    u.uF.value = st.f; u.uK.value = st.k;
    u.uN.value = seeds.length;
    seeds.forEach((s, i) => u.uSeed.value[i].set(s[0], s[1], s[2], s[3]));
    blit(simMat, st.write);
    const t = st.read; st.read = st.write; st.write = t;
  }

  function randSeed(radius) { return [Math.random(), Math.random(), radius || 0.0006, 1]; }

  DJV.registerScene({
    id: 'reaction',
    name: 'Reaction-diffusion',
    controls: [
      { id: 'speed', label: 'Growth speed', min: 0.3, max: 2, default: 1 },
      { id: 'drift', label: 'Pattern drift', min: 0, max: 1, default: 0.5 },
      { id: 'sharp', label: 'Seed size', min: 0.5, max: 2, default: 1 },
    ],
    supports(r) {
      const ok = r && r.capabilities && r.capabilities.isWebGL2 &&
        (r.extensions.has('EXT_color_buffer_float') || r.extensions.has('EXT_color_buffer_half_float'));
      return ok ? { ok: true } : { ok: false, reason: 'Float render targets not supported' };
    },

    init(ctx) {
      T = ctx.THREE; renderer = ctx.renderer;
      scene = new T.Scene(); camera = new T.OrthographicCamera(-1, 1, 1, -1, 0, 1);
      mesh = new T.Mesh(new T.PlaneGeometry(2, 2), null); mesh.frustumCulled = false; scene.add(mesh);
      simMat = new T.ShaderMaterial({
        vertexShader: VERT, fragmentShader: SIM, depthTest: false, depthWrite: false,
        uniforms: {
          uState: { value: null }, uTexel: { value: new T.Vector2() }, uGrid: { value: new T.Vector2() }, uF: { value: 0.0545 }, uK: { value: 0.062 },
          uAspect: { value: 1 }, uNoise: { value: 0 }, uN: { value: 0 }, uSeed: { value: Array.from({ length: MAXSEED }, () => new T.Vector4()) },
        },
      });
      dispMat = new T.ShaderMaterial({
        vertexShader: VERT, fragmentShader: DISPLAY, depthTest: false, depthWrite: false,
        uniforms: {
          uState: { value: null }, uTexel: { value: new T.Vector2() }, uGrid: { value: new T.Vector2() },
          uBg: { value: new T.Vector3() }, uAccent: { value: new T.Vector3() },
          uRamp: { value: [0, 1, 2, 3, 4].map(() => new T.Vector3()) },
          uAccentAmt: { value: 0 }, uExposure: { value: 1 }, uAdditive: { value: 1 }, uGlow: { value: 1 },
          uBass: { value: 0 }, uEnergy: { value: 0 }, uTime: { value: 0 },
        },
      });
      st = { t: 0, f: REGIMES[0][0], k: REGIMES[0][1], acc: 0, seedCd: 0, idle: 0, needsInit: true, pre: 0 };
      rtA = rtB = null;
      allocate(ctx);
    },

    resize(w, h, ctx) {
      if (!rtA) return;
      const a = w / Math.max(1, h);
      if (Math.abs(a - aspectNow) / aspectNow > 0.02 || (ctx && ctx.tier !== tierName)) {
        ctx.size.w = w; ctx.size.h = h; allocate(ctx);
      }
    },

    update(dt, s, look, ctx) {
      const o = ctx.options || {};
      if (ctx.tier !== tierName) allocate(ctx);
      const k = 0.4 + 1.2 * (s.reactivity === undefined ? 0.3 : s.reactivity);
      st.t += dt;

      // Slow walk through the regimes; swell nudges it so a build changes the pattern's character.
      const drift = o.drift === undefined ? 0.5 : o.drift;
      const phase = (st.t / 70) * (0.25 + 1.5 * drift) + 0.3 * s.swell;
      const i0 = Math.floor(phase) % REGIMES.length, f = phase - Math.floor(phase);
      const a = REGIMES[i0], b = REGIMES[(i0 + 1) % REGIMES.length];
      const e = f * f * (3 - 2 * f);
      st.f = a[0] + (b[0] - a[0]) * e; st.k = a[1] + (b[1] - a[1]) * e;

      const size = o.sharp === undefined ? 1 : o.sharp;
      const seeds = [];
      if (st.needsInit) {
        st.needsInit = false;
        // Fresh field, then a long pre-roll so the first frame already has structure.
        simMat.uniforms.uNoise.value = 1; step([]); simMat.uniforms.uNoise.value = 0;
        st.pre = 450;
      }
      if (st.pre > 0) {                  // the rest of the pre-roll, a slice per frame so no single frame stalls
        const n = Math.min(st.pre, 50);
        for (let i = 0; i < n; i++) step([]);
        st.pre -= n;
      }

      // Bass seeds new growth; a quiet trickle keeps the field alive in silence.
      st.seedCd -= dt;
      const bass = Math.min(1.5, s.bass * k);
      if (s.onset * k > 0.35 && st.seedCd <= 0) { st.seedCd = 0.25; for (let i = 0; i < 3; i++) seeds.push(randSeed(0.0007 * size * (0.8 + bass * 0.4))); }
      st.idle += dt;
      if (st.idle > 0.9) { st.idle = 0; seeds.push(randSeed(0.0005 * size)); }

      const speed = o.speed === undefined ? 1 : o.speed;
      st.acc += (STEPS[ctx.tier] || 8) * speed * Math.min(2.5, dt * 60);
      const n = Math.max(1, Math.floor(st.acc)); st.acc -= n;
      for (let i = 0; i < n; i++) { step(i === 0 ? seeds.slice(0, MAXSEED) : []); }

      const u = dispMat.uniforms;
      u.uBg.value.set(look.bg[0], look.bg[1], look.bg[2]);
      look.ramp.forEach((c, i) => u.uRamp.value[i].set(c[0], c[1], c[2]));
      u.uAccent.value.set(look.accentColor[0], look.accentColor[1], look.accentColor[2]);
      u.uAccentAmt.value = look.accentAmount;
      u.uExposure.value = look.exposure;
      u.uAdditive.value = look.additive ? 1 : 0;
      u.uGlow.value = look.mode === 'dusk' ? 0.8 : 1;
      u.uBass.value = bass; u.uEnergy.value = s.energy; u.uTime.value = st.t;
    },

    render(ctx, target) {
      const u = dispMat.uniforms;
      u.uState.value = st.read.texture;
      u.uTexel.value.set(1 / grid[0], 1 / grid[1]);
      u.uGrid.value.set(grid[0], grid[1]);
      mesh.material = dispMat;
      ctx.renderer.setRenderTarget(target || null);
      ctx.renderer.render(scene, camera);
    },

    dispose() {
      if (rtA) { rtA.dispose(); rtB.dispose(); }
      if (simMat) { simMat.dispose(); dispMat.dispose(); }
      if (mesh) mesh.geometry.dispose();
      rtA = rtB = simMat = dispMat = mesh = scene = null;
    },
  });
})();
