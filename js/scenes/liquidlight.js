(function () {
  'use strict';

  // Liquid light: three sheets of liquid drops, each drifting its own way over a shared, swirling flow.
  // The flow is a real Navier-Stokes solver (curl/vorticity, pressure projection, semi-Lagrangian
  // advection) in the manner of Pavel Dobryakov's WebGL fluid simulation (MIT). Each layer's dye is
  // thresholded into crisp drops with a dark rim, then composited like the liquids of a liquid light show:
  // as translucent glass on the backlight (lantern) or as luminous drops on a dark field.
  // The music is the hand that drops the liquid: bass makes big slow drops, mids medium ones, treble
  // fine specks; beats pop clusters; drops fire a ring; breakdowns calm everything.

  const MAXS = 24;     // splats batched into one pass
  const LAYERS = 3;

  const VERT = `
    varying vec2 vUv, vL, vR, vT, vB;
    uniform vec2 texelSize;
    void main() {
      vUv = position.xy * 0.5 + 0.5;
      vL = vUv - vec2(texelSize.x, 0.0); vR = vUv + vec2(texelSize.x, 0.0);
      vT = vUv + vec2(0.0, texelSize.y); vB = vUv - vec2(0.0, texelSize.y);
      gl_Position = vec4(position.xy, 0.0, 1.0);
    }`;
  const HEAD = 'varying vec2 vUv, vL, vR, vT, vB;\n';

  const F = {
    splat: HEAD + `
      uniform sampler2D uTarget; uniform float aspect; uniform int uN;
      uniform vec4 uP[${MAXS}]; uniform vec4 uC[${MAXS}];
      void main() {
        vec4 base = texture2D(uTarget, vUv), add = vec4(0.0);
        for (int i = 0; i < ${MAXS}; i++) {
          if (i >= uN) break;
          vec2 p = vUv - uP[i].xy; p.x *= aspect;
          add += exp(-dot(p, p) / uP[i].z) * uC[i];
        }
        gl_FragColor = base + add;
      }`,
    // uScale / uDrift let each dye layer ride the shared flow at its own speed and in its own direction.
    advect: HEAD + `
      uniform sampler2D uVelocity, uSource; uniform vec2 texelSize, uDrift;
      uniform float dt, dissipation, uScale, uEmptyOutside;
      void main() {
        vec2 v = texture2D(uVelocity, vUv).xy * uScale + uDrift;
        vec2 coord = vUv - dt * v * texelSize;
        vec4 src = texture2D(uSource, coord);
        // Liquid entering from off-screen is empty, not a smear of whatever sits on the edge.
        if (uEmptyOutside > 0.5 && (coord.x < 0.0 || coord.x > 1.0 || coord.y < 0.0 || coord.y > 1.0)) src = vec4(0.0);
        gl_FragColor = src / (1.0 + dissipation * dt);
      }`,
    curl: HEAD + `
      uniform sampler2D uVelocity;
      void main() {
        float L = texture2D(uVelocity, vL).y, R = texture2D(uVelocity, vR).y;
        float T = texture2D(uVelocity, vT).x, B = texture2D(uVelocity, vB).x;
        gl_FragColor = vec4(0.5 * (R - L - T + B), 0.0, 0.0, 1.0);
      }`,
    vorticity: HEAD + `
      uniform sampler2D uVelocity, uCurl; uniform float curl, dt;
      void main() {
        float L = texture2D(uCurl, vL).x, R = texture2D(uCurl, vR).x;
        float T = texture2D(uCurl, vT).x, B = texture2D(uCurl, vB).x, C = texture2D(uCurl, vUv).x;
        vec2 force = 0.5 * vec2(abs(T) - abs(B), abs(R) - abs(L));
        force /= length(force) + 0.0001;
        force *= curl * C; force.y *= -1.0;
        vec2 v = texture2D(uVelocity, vUv).xy + force * dt;
        gl_FragColor = vec4(clamp(v, -1000.0, 1000.0), 0.0, 1.0);
      }`,
    divergence: HEAD + `
      uniform sampler2D uVelocity;
      void main() {
        float L = texture2D(uVelocity, vL).x, R = texture2D(uVelocity, vR).x;
        float T = texture2D(uVelocity, vT).y, B = texture2D(uVelocity, vB).y;
        vec2 C = texture2D(uVelocity, vUv).xy;
        if (vL.x < 0.0) L = -C.x; if (vR.x > 1.0) R = -C.x;
        if (vT.y > 1.0) T = -C.y; if (vB.y < 0.0) B = -C.y;
        gl_FragColor = vec4(0.5 * (R - L + T - B), 0.0, 0.0, 1.0);
      }`,
    clear: HEAD + `
      uniform sampler2D uTexture; uniform float value;
      void main() { gl_FragColor = value * texture2D(uTexture, vUv); }`,
    pressure: HEAD + `
      uniform sampler2D uPressure, uDivergence;
      void main() {
        float L = texture2D(uPressure, vL).x, R = texture2D(uPressure, vR).x;
        float T = texture2D(uPressure, vT).x, B = texture2D(uPressure, vB).x;
        float div = texture2D(uDivergence, vUv).x;
        gl_FragColor = vec4((L + R + B + T - div) * 0.25, 0.0, 0.0, 1.0);
      }`,
    gradient: HEAD + `
      uniform sampler2D uPressure, uVelocity;
      void main() {
        float L = texture2D(uPressure, vL).x, R = texture2D(uPressure, vR).x;
        float T = texture2D(uPressure, vT).x, B = texture2D(uPressure, vB).x;
        vec2 v = texture2D(uVelocity, vUv).xy - vec2(R - L, T - B);
        gl_FragColor = vec4(v, 0.0, 1.0);
      }`,
    // Dye holds colour*mass in rgb and mass in a. A drop is where mass passes the threshold; its
    // outline is the band just inside that threshold, its lens highlight comes from the mass slope.
    display: HEAD + `
      uniform sampler2D uL0, uL1, uL2;
      uniform vec2 uTexel;
      uniform vec3 uBg, uAccent; uniform vec3 uRamp[5];
      uniform float uAccentAmt, uExposure, uAdditive, uTh, uShade, uGlow, uTime, uPulse;
      uniform vec2 uOff[3];

      float h21(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
      float vn(vec2 p) {
        vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
        return mix(mix(h21(i), h21(i + vec2(1.0, 0.0)), f.x), mix(h21(i + vec2(0.0, 1.0)), h21(i + vec2(1.0, 1.0)), f.x), f.y);
      }

      vec2 h22(vec2 p) { return vec2(h21(p), h21(p + 19.19)); }

      // A full-screen sheet of liquid at one pattern size: soft-edged patches of smoothly varying colour,
      // each crossed by fine curved cell lines. Clear gaps let the sheets beneath show through.
      struct Field { vec3 col; float a, edge, rim, halo; };
      Field sheet(vec2 q, vec2 off, float scale, float seed, float cov, vec3 c0, vec3 c1) {
        vec2 p = q * scale + off;
        p += (vec2(vn(p * 0.8 + seed + uTime * 0.03), vn(p * 0.8 + seed + 7.1 - uTime * 0.025)) - 0.5) * (1.0 + 0.6 * uPulse);
        float n = 0.55 * vn(p + seed) + 0.3 * vn(p * 2.1 + seed * 1.3 + 3.0) + 0.15 * vn(p * 4.3 + seed * 0.7);
        float th = mix(0.62, 0.4, cov);
        float w = max(fwidth(n), 0.002);
        Field F;
        F.a = smoothstep(th - w, th + w, n);
        F.rim = F.a * (1.0 - smoothstep(th, th + 0.045, n));
        F.halo = (1.0 - F.a) * smoothstep(th - 0.12, th, n);
        F.col = mix(c0, c1, smoothstep(0.3, 0.7, vn(p * 0.5 + seed + 9.0)));
        F.col = mix(F.col, uAccent, step(1.0 - uAccentAmt * 0.35, vn(p * 0.9 + seed + 20.0)) * 0.9);
        // fine cell lines (Worley border), warped by the same flow
        vec2 pc = p * 2.6, ip = floor(pc), fp = fract(pc);
        float d1 = 8.0, d2 = 8.0;
        for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
          vec2 g = vec2(float(x), float(y));
          vec2 o = 0.5 + 0.5 * sin(uTime * 0.25 + 6.2831 * h22(ip + g + seed));
          float d = length(g + o - fp);
          if (d < d1) { d2 = d1; d1 = d; } else if (d < d2) d2 = d;
        }
        F.edge = 1.0 - smoothstep(0.0, 0.07, d2 - d1);
        return F;
      }
      vec3 sheetAdd(vec3 c, Field F) {
        vec3 body = pow(F.col, vec3(1.3)) * 0.72 * (1.0 - 0.2 * F.edge);
        c += F.col * F.halo * 0.13 * uGlow;
        c = mix(c, body, F.a * 0.72);
        return c + mix(uRamp[4], uAccent, uAccentAmt * 0.5) * F.rim * (0.3 + 0.2 * uPulse);
      }
      vec3 sheetGlass(vec3 c, Field F) {
        c *= mix(vec3(1.0), pow(F.col, vec3(1.1)) * 1.1, F.a * 0.55);
        c *= 1.0 - 0.12 * F.edge * F.a;
        c *= 1.0 - 0.07 * F.halo;
        return c * (1.0 - 0.36 * F.rim);
      }

      struct Drop { vec3 hue; float a, rim, lit, halo, m; };

      Drop probe(sampler2D t) {
        vec4 d = texture2D(t, vUv);
        float m = d.a;
        float Lm = texture2D(t, vL).a, Rm = texture2D(t, vR).a;
        float Tm = texture2D(t, vT).a, Bm = texture2D(t, vB).a;
        vec2 g = vec2(Rm - Lm, Tm - Bm) * uShade;
        float w = max(fwidth(m), 0.0015);
        Drop o;
        o.m = m;
        o.a = smoothstep(uTh - w, uTh + w, m);
        o.rim = o.a * (1.0 - smoothstep(uTh, uTh + 0.16 + 2.0 * w, m));
        o.lit = dot(normalize(vec3(-g, 1.0)), normalize(vec3(-0.45, 0.55, 0.7)));
        o.halo = (1.0 - o.a) * smoothstep(0.05, uTh, m);
        o.hue = d.rgb / max(m, 0.0001);
        return o;
      }

      vec3 additive(vec3 c, Drop o) {
        vec3 body = o.hue * (0.58 + 0.5 * o.lit) * (0.82 + 0.18 * smoothstep(uTh, 1.6, o.m));
        vec3 edge = mix(uRamp[4], uAccent, uAccentAmt);
        c += o.hue * o.halo * 0.26 * uGlow;
        c = mix(c, body + c * 0.18, o.a * 0.9);
        c = mix(c, edge * 0.85, o.rim * 0.22 * o.a);
        return c;
      }
      vec3 glass(vec3 c, Drop o) {
        vec3 tint = pow(o.hue, vec3(1.1)) * (0.78 + 0.34 * o.lit);
        c *= mix(vec3(1.0), tint, o.a * 0.92);
        c *= 1.0 - 0.34 * o.rim;
        c *= 1.0 - 0.06 * o.halo;
        return c;
      }

      void main() {
        Drop a = probe(uL0), b = probe(uL1), c2 = probe(uL2);
        // Three sheets of base liquid at different cell sizes, each its own colours and direction.
        vec2 q = (vUv - 0.5) * vec2(uTexel.y / uTexel.x, 1.0);
        Field s0 = sheet(q, uOff[0], 0.8, 1.0, 0.44, mix(uRamp[0], uRamp[1], 0.7), uRamp[1]);
        Field s1 = sheet(q, uOff[1], 1.6, 11.0, 0.4, uRamp[2], mix(uRamp[2], uRamp[3], 0.4));
        Field s2 = sheet(q, uOff[2], 3.2, 23.0, 0.36, uRamp[3], mix(uRamp[3], uRamp[4], 0.5));
        vec3 c = uBg;
        if (uAdditive > 0.5) { c = sheetAdd(c, s0); c = sheetAdd(c, s1); c = sheetAdd(c, s2); }
        else { c = sheetGlass(c, s0); c = sheetGlass(c, s1); c = sheetGlass(c, s2); }
        if (uAdditive > 0.5) { c = additive(c, a); c = additive(c, b); c = additive(c, c2); }
        else { c = glass(c, a); c = glass(c, b); c = glass(c, c2); }
        gl_FragColor = vec4(clamp(c * uExposure, 0.0, 1.0), 1.0);
      }`,
  };

  const clamp01 = (x) => (x < 0 ? 0 : x > 1 ? 1 : x);
  const rnd = (a, b) => a + Math.random() * (b - a);
  const TIERS = {
    low: { sim: 56, dye: 320, iters: 10 },
    med: { sim: 96, dye: 448, iters: 14 },
    high: { sim: 128, dye: 640, iters: 18 },
  };
  // Per layer: where it sits in the ramp, drop size (gaussian radius param), travel direction and speed.
  const LAYER = [
    { band: [0.0, 0.45], radius: [0.0016, 0.0032], dir: 0.4, speed: 7 },
    { band: [0.3, 0.8], radius: [0.0006, 0.0013], dir: 0.4 + 2.1, speed: 15 },
    { band: [0.55, 0.95], radius: [0.00016, 0.0004], dir: 0.4 + 4.2, speed: 27 },
  ];

  let T, renderer, scene, camera, mesh, mats, rt, tierName, aspect;
  let queue, st, warmed;

  function makeRT(w, h, filter) {
    return new T.WebGLRenderTarget(w, h, {
      type: T.HalfFloatType, format: T.RGBAFormat, minFilter: filter, magFilter: filter,
      depthBuffer: false, stencilBuffer: false, generateMipmaps: false,
    });
  }
  function dbl(w, h, filter) {
    const o = { a: makeRT(w, h, filter), b: makeRT(w, h, filter), texel: new T.Vector2(1 / w, 1 / h) };
    o.read = o.a; o.write = o.b;
    o.swap = () => { const t = o.read; o.read = o.write; o.write = t; };
    return o;
  }
  const fit = (short) => (aspect >= 1 ? [Math.round(short * aspect), short] : [short, Math.round(short / aspect)]);

  function buildTargets() {
    const tier = TIERS[tierName];
    const [sw, sh] = fit(tier.sim), [dw, dh] = fit(tier.dye);
    if (rt) disposeTargets();
    rt = {
      vel: dbl(sw, sh, T.LinearFilter),
      layers: Array.from({ length: LAYERS }, () => dbl(dw, dh, T.LinearFilter)),
      press: dbl(sw, sh, T.NearestFilter),
      div: makeRT(sw, sh, T.NearestFilter), curl: makeRT(sw, sh, T.NearestFilter),
      aspect,
    };
  }
  function disposeTargets() {
    if (!rt) return;
    const all = [rt.vel.a, rt.vel.b, rt.press.a, rt.press.b, rt.div, rt.curl];
    rt.layers.forEach((l) => all.push(l.a, l.b));
    all.forEach((r) => r.dispose());
    rt = null;
  }

  function material(frag, uniforms) {
    return new T.ShaderMaterial({
      vertexShader: VERT, fragmentShader: frag, depthTest: false, depthWrite: false,
      uniforms: Object.assign({ texelSize: { value: new T.Vector2(1, 1) } }, uniforms),
    });
  }
  const tex = () => ({ value: null });

  function pass(mat, target, texel) {
    if (texel) mat.uniforms.texelSize.value.copy(texel);
    mesh.material = mat;
    renderer.setRenderTarget(target);
    renderer.render(scene, camera);
  }

  // ---------- splat queue (layer -1 = flow impulse only) ----------
  function push(layer, x, y, dx, dy, col, mass, radius) {
    if (queue.length < MAXS) queue.push({ layer, x, y, dx, dy, col, mass, radius });
  }
  function runSplat(target, entries, fill) {
    const u = mats.splat.uniforms;
    u.aspect.value = aspect;
    u.uN.value = entries.length;
    u.uTarget.value = target.read.texture;
    entries.forEach((q, i) => {
      u.uP.value[i].set(q.x, q.y, q.radius * (aspect > 1 ? aspect : 1), 0);
      fill(u.uC.value[i], q);
    });
    pass(mats.splat, target.write, target.texel);
    target.swap();
  }
  function flushSplats() {
    if (!queue.length) return;
    runSplat(rt.vel, queue, (v, q) => v.set(q.dx, q.dy, 0, 0));
    for (let l = 0; l < LAYERS; l++) {
      const es = queue.filter((q) => q.layer === l);
      if (es.length) runSplat(rt.layers[l], es, (v, q) => v.set(q.col[0] * q.mass, q.col[1] * q.mass, q.col[2] * q.mass, q.mass));
    }
    queue.length = 0;
  }

  function rampAt(look, x, deep) {
    const r = look.ramp, n = deep ? 2 : 3;
    const k = clamp01(x) * n, i = Math.min(Math.floor(k), n - 1), f = k - i;
    const a = r[1 + i], b = r[2 + i];
    return [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f, a[2] + (b[2] - a[2]) * f];
  }
  function pick(look, layer) {
    // A rare deep-violet drop, gated by the Accent slider (accentAmount is 0 when the slider is 0).
    if (look.accentAmount > 0.02 && Math.random() < look.accentAmount * 0.5) return look.accentColor;
    const b = LAYER[layer].band;
    return rampAt(look, rnd(b[0], b[1]), !look.additive);
  }

  function drop(layer, look, x, y, scale) {
    const L = LAYER[layer];
    if (x === undefined) {
      // Half the drops form upstream of their layer's drift, so layers visibly stream across the screen.
      const dv = st.dir[layer];
      x = rnd(0.04, 0.96); y = rnd(0.04, 0.96);
      if (Math.random() < 0.5) { x = clamp01(x - dv[0] * rnd(0.3, 0.46)); y = clamp01(y - dv[1] * rnd(0.3, 0.46)); }
    }
    const s = scale === undefined ? 1 : scale;
    push(layer, x, y, rnd(-1, 1) * 40, rnd(-1, 1) * 40, pick(look, layer), rnd(1.4, 2.0), rnd(L.radius[0] * 0.5, L.radius[1] * 1.5) * (0.6 + 0.4 * s));
  }

  // ---------- the hand that drops the liquid ----------
  function emit(dt, s, look, o, k) {
    const flow = o.flow === undefined ? 0.6 : o.flow;
    const calmF = 1 - 0.7 * st.calm;
    st.calm = Math.max(0, st.calm - dt / 12);
    st.t += dt;
    const mid = Math.min(1.5, s.mid * k), bass = Math.min(1.5, s.bass * k), treb = Math.min(1.5, s.treble * k);
    const lively = 0.7 + 0.9 * s.energy + 0.6 * s.swell + 0.3 * mid;

    // Each layer travels its own way; the direction wanders slowly so it never feels like a conveyor belt.
    for (let i = 0; i < LAYERS; i++) {
      const ang = LAYER[i].dir + 0.7 * Math.sin(st.t * 0.045 * (1 + i * 0.5) + i * 2.1);
      const sp = LAYER[i].speed * lively;
      st.dir[i] = [Math.cos(ang), Math.sin(ang)];
      st.drift[i] = [Math.cos(ang) * sp, Math.sin(ang) * sp];
    }

    // A gentle wheel of stirring in the shared flow, so drops stretch and fold as they travel.
    st.wheel += dt * (0.28 + 0.45 * mid + 0.3 * s.swell);
    const push_ = dt * (90 + 260 * mid + 140 * bass) * (0.4 + flow);
    for (let i = 0; i < 3; i++) {
      const a = st.wheel + (i / 3) * Math.PI * 2;
      const R = 0.2 + 0.1 * i + 0.05 * Math.sin(st.t * 0.4 + i * 1.7);
      push(-1, 0.5 + (R * Math.cos(a)) / aspect, 0.5 + R * Math.sin(a), -Math.sin(a) * push_, Math.cos(a) * push_, [0, 0, 0], 0, 0.006);
    }

    // Drops: big and slow for bass, medium for mids, fine specks for treble.
    const rate = [(1.0 + 2.2 * bass), (3.2 + 3.2 * mid), (6.0 + 9.0 * treb)];
    for (let i = 0; i < LAYERS; i++) {
      st.acc[i] = Math.min(4, st.acc[i] + dt * rate[i] * flow * calmF * 1.3);
      for (let n = 0; n < 2 && st.acc[i] >= 1; n++, st.acc[i] -= 1) drop(i, look);
    }

    // Beats pop a cluster of drops with a little outward shove.
    st.onsetCd -= dt;
    const on = Math.min(1.2, s.onset * k);
    if (on > 0.3 && st.onsetCd <= 0) {
      st.onsetCd = 0.22;
      const cx = rnd(0.2, 0.8), cy = rnd(0.2, 0.8), layer = Math.random() < 0.5 ? 0 : 1;
      for (let i = 0; i < 3; i++) {
        const a = rnd(0, 6.283), r = rnd(0.02, 0.07);
        drop(layer, look, clamp01(cx + (r * Math.cos(a)) / aspect), clamp01(cy + r * Math.sin(a)), 0.7 + 0.5 * on);
      }
      push(-1, cx, cy, 0, 0, [0, 0, 0], 0, 0.004);
    }

    // Sections.
    if (s.section === 'drop') {
      st.calm = 0;
      for (let i = 0; i < 8; i++) {
        const a = (i / 8) * 6.283;
        drop(i % LAYERS, look, 0.5 + (0.22 * Math.cos(a)) / aspect, 0.5 + 0.22 * Math.sin(a), 1.2);
        push(-1, 0.5 + (0.22 * Math.cos(a)) / aspect, 0.5 + 0.22 * Math.sin(a), Math.cos(a) * 260, Math.sin(a) * 260, [0, 0, 0], 0, 0.005);
      }
    } else if (s.section === 'breakdown') st.calm = 1;
  }

  // ---------- one solver step ----------
  function step(dt, o) {
    const tier = TIERS[tierName];
    const swirl = 3 + 30 * (o.swirl === undefined ? 0.4 : o.swirl);
    const fade = 0.06 + 0.6 * (o.fade === undefined ? 0.3 : o.fade);
    const M = mats, vel = rt.vel, press = rt.press;
    M.curl.uniforms.uVelocity.value = vel.read.texture;
    pass(M.curl, rt.curl, vel.texel);
    M.vorticity.uniforms.uVelocity.value = vel.read.texture;
    M.vorticity.uniforms.uCurl.value = rt.curl.texture;
    M.vorticity.uniforms.curl.value = swirl; M.vorticity.uniforms.dt.value = dt;
    pass(M.vorticity, vel.write, vel.texel); vel.swap();
    M.divergence.uniforms.uVelocity.value = vel.read.texture;
    pass(M.divergence, rt.div, vel.texel);
    M.clear.uniforms.uTexture.value = press.read.texture; M.clear.uniforms.value.value = 0.8;
    pass(M.clear, press.write, press.texel); press.swap();
    M.pressure.uniforms.uDivergence.value = rt.div.texture;
    for (let i = 0; i < tier.iters; i++) {
      M.pressure.uniforms.uPressure.value = press.read.texture;
      pass(M.pressure, press.write, vel.texel); press.swap();
    }
    M.gradient.uniforms.uPressure.value = press.read.texture;
    M.gradient.uniforms.uVelocity.value = vel.read.texture;
    pass(M.gradient, vel.write, vel.texel); vel.swap();

    const A = M.advect.uniforms;
    A.dt.value = dt; A.uScale.value = 1; A.uDrift.value.set(0, 0); A.uEmptyOutside.value = 0;
    A.uVelocity.value = vel.read.texture; A.uSource.value = vel.read.texture; A.dissipation.value = 0.5;
    pass(M.advect, vel.write, vel.texel); vel.swap();

    A.uVelocity.value = vel.read.texture;
    A.dissipation.value = fade; A.uEmptyOutside.value = 1;
    for (let l = 0; l < LAYERS; l++) {
      const layer = rt.layers[l];
      A.uScale.value = 0.14 + 0.1 * l;   // upper layers are carried less by the shared flow, more by their drift
      A.uDrift.value.set(st.drift[l][0], st.drift[l][1]);
      A.uSource.value = layer.read.texture;
      pass(M.advect, layer.write, vel.texel); layer.swap();
    }
  }

  const sizeAspect = (w, h) => Math.max(0.3, Math.min(4, w / Math.max(1, h)));

  DJV.registerScene({
    id: 'liquidlight',
    name: 'Liquid light',
    controls: [
      { id: 'swirl', label: 'Swirl', min: 0, max: 1, default: 0.4 },
      { id: 'fade', label: 'Fade', min: 0, max: 1, default: 0.3 },
      { id: 'flow', label: 'Flow', min: 0, max: 1, default: 0.6 },
    ],
    supports(r) {
      const ok = r && r.capabilities && r.capabilities.isWebGL2 &&
        (r.extensions.has('EXT_color_buffer_float') || r.extensions.has('EXT_color_buffer_half_float'));
      return ok ? { ok: true } : { ok: false, reason: 'Needs WebGL2 with float render targets' };
    },

    init(ctx) {
      T = ctx.THREE; renderer = ctx.renderer;
      scene = new T.Scene(); camera = new T.OrthographicCamera(-1, 1, 1, -1, 0, 1);
      mesh = new T.Mesh(new T.PlaneGeometry(2, 2), null); mesh.frustumCulled = false; scene.add(mesh);
      const vecs = () => Array.from({ length: MAXS }, () => new T.Vector4());
      mats = {
        splat: material(F.splat, { uTarget: tex(), aspect: { value: 1 }, uN: { value: 0 }, uP: { value: vecs() }, uC: { value: vecs() } }),
        advect: material(F.advect, { uVelocity: tex(), uSource: tex(), dt: { value: 0.016 }, dissipation: { value: 0.2 }, uScale: { value: 1 }, uEmptyOutside: { value: 0 }, uDrift: { value: new T.Vector2() } }),
        curl: material(F.curl, { uVelocity: tex() }),
        vorticity: material(F.vorticity, { uVelocity: tex(), uCurl: tex(), curl: { value: 30 }, dt: { value: 0.016 } }),
        divergence: material(F.divergence, { uVelocity: tex() }),
        clear: material(F.clear, { uTexture: tex(), value: { value: 0.8 } }),
        pressure: material(F.pressure, { uPressure: tex(), uDivergence: tex() }),
        gradient: material(F.gradient, { uPressure: tex(), uVelocity: tex() }),
        display: material(F.display, {
          uL0: tex(), uL1: tex(), uL2: tex(), uTexel: { value: new T.Vector2(1, 1) },
          uBg: { value: new T.Vector3() }, uAccent: { value: new T.Vector3() },
          uRamp: { value: [0, 1, 2, 3, 4].map(() => new T.Vector3()) },
          uAccentAmt: { value: 0 }, uExposure: { value: 1 }, uAdditive: { value: 1 },
          uTh: { value: 0.35 }, uShade: { value: 2.5 }, uGlow: { value: 1 }, uTime: { value: 0 }, uPulse: { value: 0 }, uOff: { value: [0, 1, 2].map(() => new T.Vector2()) },
        }),
      };
      tierName = TIERS[ctx.tier] ? ctx.tier : 'med';
      aspect = sizeAspect(ctx.size.w, ctx.size.h);
      rt = null; buildTargets();
      queue = []; warmed = false;
      st = {
        t: 0, wheel: Math.random() * 6.28, onsetCd: 0, calm: 0, pre: 0, acc: [0.5, 0.5, 0.5],
        dir: LAYER.map((l) => [Math.cos(l.dir), Math.sin(l.dir)]), drift: LAYER.map(() => [0, 0]),
        off: [[0, 0], [3.7, 1.9], [8.1, 5.3]], pulse: 0,
      };
    },

    resize(w, h, ctx) {
      if (!rt) return;
      const a = sizeAspect(w, h);
      const tier = TIERS[ctx && ctx.tier] ? ctx.tier : tierName;
      if (Math.abs(a - rt.aspect) / rt.aspect > 0.02 || tier !== tierName) {
        aspect = a; tierName = tier; buildTargets(); warmed = false;
      }
    },

    update(dt, s, look, ctx) {
      const o = ctx.options || {};
      if (ctx.tier !== tierName && TIERS[ctx.tier]) { tierName = ctx.tier; buildTargets(); warmed = false; }
      const k = 0.4 + 1.2 * (s.reactivity === undefined ? 0.3 : s.reactivity);
      const h = Math.min(dt, 1 / 30);
      if (!warmed) { warmed = true; st.pre = 90; }
      if (st.pre > 0) {                    // pre-roll so the first frames are not an empty field, a slice per frame
        const calmSig = { bass: 0.35, mid: 0.4, treble: 0.2, energy: 0.4, onset: 0, swell: 0.2, section: null };
        const n = Math.min(st.pre, 15);
        for (let i = 0; i < n; i++) { emit(1 / 30, calmSig, look, o, k); flushSplats(); step(1 / 30, o); }
        st.pre -= n;
      }
      emit(h, s, look, o, k);
      flushSplats();
      step(h, o);

      const u = mats.display.uniforms;
      u.uBg.value.set(look.bg[0], look.bg[1], look.bg[2]);
      look.ramp.forEach((c, i) => u.uRamp.value[i].set(c[0], c[1], c[2]));
      u.uAccent.value.set(look.accentColor[0], look.accentColor[1], look.accentColor[2]);
      u.uAccentAmt.value = look.accentAmount;
      u.uExposure.value = look.exposure;
      u.uAdditive.value = look.additive ? 1 : 0;
      u.uGlow.value = look.mode === 'dusk' ? 0.8 : 1;
      u.uTime.value = st.t;
      // The sheets slide along their layer's direction; larger cells travel slower on screen.
      const lively = 0.6 + 0.9 * s.energy + 0.6 * s.swell;
      const SCALE = [0.8, 1.6, 3.2], SPEED = [0.012, 0.022, 0.04];
      for (let i = 0; i < LAYERS; i++) {
        st.off[i][0] -= st.dir[i][0] * SPEED[i] * SCALE[i] * lively * h;
        st.off[i][1] -= st.dir[i][1] * SPEED[i] * SCALE[i] * lively * h;
        u.uOff.value[i].set(st.off[i][0], st.off[i][1]);
      }
      st.pulse += (Math.min(1, s.bass * k) - st.pulse) * Math.min(1, h * 6);
      u.uPulse.value = st.pulse;
      u.uShade.value = 2.5 * (1 / rt.layers[0].texel.y) / 450; // lighting steady across dye resolutions
    },

    render(ctx, target) {
      const u = mats.display.uniforms;
      u.uL0.value = rt.layers[0].read.texture;
      u.uL1.value = rt.layers[1].read.texture;
      u.uL2.value = rt.layers[2].read.texture;
      u.uTexel.value.copy(rt.layers[0].texel);
      mats.display.uniforms.texelSize.value.copy(rt.layers[0].texel);
      mesh.material = mats.display;
      ctx.renderer.setRenderTarget(target || null);
      ctx.renderer.render(scene, camera);
    },

    dispose() {
      disposeTargets();
      if (mats) Object.values(mats).forEach((m) => m.dispose());
      if (mesh) mesh.geometry.dispose();
      mats = null; mesh = null; scene = null; queue = null;
    },
  });
})();
