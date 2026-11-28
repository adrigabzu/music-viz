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
      uniform float uLamp, uBacklight, uPressAmt, uBeads;
      uniform vec2 uPressPos;
      uniform vec3 uDish[3];
      uniform vec3 uCols[4];
      uniform int uNB;
      uniform vec4 uBub[16];

      float h21(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
      float vn(vec2 p) {
        vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
        return mix(mix(h21(i), h21(i + vec2(1.0, 0.0)), f.x), mix(h21(i + vec2(0.0, 1.0)), h21(i + vec2(1.0, 1.0)), f.x), f.y);
      }

      vec2 h22(vec2 p) { return vec2(h21(p), h21(p + 19.19)); }

      // A full-screen sheet of liquid, in the manner of the real shows: big rounded lobes divided by thin dark
      // seams, a bright lip just inside each seam, concentric wrinkle ridges in some lobes, pebbly foam beads
      // along the seams (and all over some lobes), each lobe its own colour from a high-contrast set. Lobes
      // that are left clear let the sheets beneath show through.
      struct Field { vec3 col; float a, edge, rim, halo; };
      struct Cell { float d1, d2; vec2 id; };
      Cell worley(vec2 p, float seed, float wob) {
        vec2 ip = floor(p), fp = fract(p);
        Cell c; c.d1 = 8.0; c.d2 = 8.0; c.id = vec2(0.0);
        for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
          vec2 g = vec2(float(x), float(y));
          vec2 o = 0.5 + wob * sin(uTime * 0.2 + 6.2831 * h22(ip + g + seed));
          float d = length(g + o - fp);
          if (d < c.d1) { c.d2 = c.d1; c.d1 = d; c.id = ip + g; } else if (d < c.d2) c.d2 = d;
        }
        return c;
      }
      // One of the four contrast colours; pair 0/1/2 prefers (dark, mid) / (mid, complement) / (bright, complement).
      vec3 pickCol(float x, int pair) {
        int i = int(floor(fract(x) * 2.0));
        int k = pair == 0 ? i : pair == 1 ? 1 + 2 * i : 2 + i;
        return uCols[k > 3 ? 3 : k];
      }
      Field sheet(vec2 q, vec2 off, float scale, float seed, float cov, int pair) {
        vec2 p = q * scale + off;
        p += (vec2(vn(p * 0.8 + seed + uTime * 0.03), vn(p * 0.8 + seed + 7.1 - uTime * 0.025)) - 0.5) * (1.0 + 0.6 * uPulse);
        p += (vec2(vn(p * 3.1 + seed), vn(p * 3.1 + seed + 4.7)) - 0.5) * 0.3;          // wavy outlines
        Cell c = worley(p, seed, 0.42);
        float e = 0.5 * (c.d2 - c.d1);                                                  // distance to the seam
        float h = h21(c.id + seed), h2 = h21(c.id * 1.7 + seed + 3.0), h3 = h21(c.id * 2.3 + seed + 8.0), h4 = h21(c.id * 3.1 + seed + 13.0);
        float w = max(fwidth(e), 0.002);
        Field F;
        F.a = step(h2, cov) * smoothstep(0.0, w * 2.0 + 0.004, e);
        F.edge = 1.0 - smoothstep(0.012, 0.045, e);
        F.rim = F.a * smoothstep(0.045, 0.06, e) * (1.0 - smoothstep(0.06, 0.12, e));
        F.halo = (1.0 - F.a) * (1.0 - smoothstep(0.0, 0.2, e)) * 0.6;
        // colour: darker at the lobe's edge, lighter toward its core, from two colours of the contrast set
        vec3 ca = pickCol(h, pair), cb = uCols[int(floor(fract(h3 * 3.7) * 4.0)) % 4];
        float core = smoothstep(0.03, 0.34, e);
        vec3 col = mix(ca * 0.72, cb, core * (0.35 + 0.65 * h4));
        col = mix(col, uAccent, step(1.0 - uAccentAmt * 0.35, h4) * 0.9);
        // concentric wrinkle ridges in some lobes
        float ridges = smoothstep(0.86, 0.97, sin(e * 62.0 + h * 6.2831)) * step(0.5, h3) * smoothstep(0.05, 0.12, e);
        col *= 1.0 - 0.45 * ridges;
        // fine pebbly grain, as on the real films: tiny dark pores, denser along the seams. Always on.
        float pores = smoothstep(0.64, 0.82, vn(p * 34.0 + seed));
        col *= 1.0 - 0.16 * pores * (0.5 + 0.5 * (1.0 - smoothstep(0.03, 0.3, e)));
        // foam beads: small bright bubbles with a dark lip, dense along the seams, everywhere in foamy lobes.
        // They look like bubbles, so they belong to the Bubbles slider and are absent at 0.
        if (uBeads > 0.01) {
          Cell f = worley(p * 9.0 + 3.3, seed + 9.0, 0.38);
          float bead = 1.0 - smoothstep(0.16, 0.27, f.d1);
          float lip = smoothstep(0.26, 0.31, f.d1) * (1.0 - smoothstep(0.31, 0.4, f.d1));
          float foam = mix(1.0 - smoothstep(0.03, 0.22, e), 1.0, step(0.7, h4)) * 0.9 * uBeads;
          col = col * (1.0 - 0.3 * lip * foam) + (col * 0.5 + 0.2) * bead * foam * 0.5;
        }
        F.col = clamp(col, 0.0, 1.0);
        return F;
      }

      // m is how much of this layer's projector reaches this pixel (1 = the whole screen, as before).
      vec3 sheetAdd(vec3 c, Field F, float m) {
        float a = F.a * m;
        vec3 body = pow(F.col, vec3(1.1)) * 0.95 * (1.0 - 0.75 * F.edge) * (1.0 + 0.18 * uPulse);   // the bass brightens the lobes
        c += F.col * F.halo * m * 0.13 * uGlow;
        c = mix(c, body, a * 0.92);
        return c + mix(uRamp[4], uAccent, uAccentAmt * 0.5) * F.rim * m * (0.22 + 0.16 * uPulse);
      }
      vec3 sheetGlass(vec3 c, Field F, float m) {
        float a = F.a * m;
        c *= mix(vec3(1.0), mix(vec3(1.0), F.col, 0.8) * 1.12, a * 0.5);
        c *= 1.0 - 0.32 * F.edge * F.a * m;
        c *= 1.0 - 0.07 * F.halo * m;
        return c * (1.0 - 0.2 * F.rim * m);
      }

      float pow2(float x) { return x * x; }

      struct Drop { vec3 hue; float a, rim, lit, halo, m, spec; };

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
        // a curved catch-light along the lit edge of a drop, like the glint on a glass bead
        float gl = length(g);
        o.spec = smoothstep(0.7, 0.98, dot(-g / (gl + 0.0001), normalize(vec2(-0.45, 0.55)))) * smoothstep(0.04, 0.3, gl) * o.a;
        o.halo = (1.0 - o.a) * smoothstep(0.05, uTh, m);
        o.hue = d.rgb / max(m, 0.0001);
        return o;
      }

      vec3 additive(vec3 c, Drop o, float m) {
        float a = o.a * m, halo = o.halo * m, rim = o.rim * m;
        vec3 body = o.hue * (0.58 + 0.5 * o.lit) * (0.82 + 0.18 * smoothstep(uTh, 1.6, o.m));
        vec3 edge = mix(uRamp[4], uAccent, uAccentAmt);
        c += o.hue * halo * 0.26 * uGlow;
        c = mix(c, body + c * 0.18, a * 0.9);
        c = mix(c, edge * 0.85, rim * 0.22 * a);
        c += mix(uRamp[4], vec3(1.0), 0.6) * o.spec * m * 0.5 * uGlow;
        return c;
      }
      vec3 glass(vec3 c, Drop o, float m) {
        float a = o.a * m;
        vec3 tint = pow(o.hue, vec3(1.1)) * (0.78 + 0.34 * o.lit);
        c *= mix(vec3(1.0), tint, a * 0.65);
        c *= 1.0 - 0.34 * o.rim * m;
        c *= 1.0 - 0.06 * o.halo * m;
        c += vec3(0.22) * o.spec * m;
        return c;
      }

      // One projector's round pool of light: full inside, fading to nothing at its edge.
      float dishMask(vec2 q, vec3 d) { return 1.0 - smoothstep(0.55, 1.0, length(q - d.xy) / d.z); }

      void main() {
        Drop a = probe(uL0), b = probe(uL1), c2 = probe(uL2);
        float asp = uTexel.y / uTexel.x;
        // Three sheets of base liquid at different cell sizes, each its own colours and direction.
        vec2 q = (vUv - 0.5) * vec2(asp, 1.0);
        Field s0 = sheet(q, uOff[0], 1.3, 1.0, 0.92, 0);
        Field s1 = sheet(q, uOff[1], 2.4, 11.0, 0.5, 1);
        Field s2 = sheet(q, uOff[2], 4.2, 23.0, 0.4, 2);

        // The lamp: brightest in the middle, falling away toward the edges of the beam.
        float hot = 1.0 - smoothstep(0.0, 1.45, length(q) / 0.62);
        float vig = 1.0 - uLamp * (uAdditive > 0.5 ? 0.5 : 0.3) * (1.0 - hot);
        vec3 lampCol = vec3(1.0, 0.92, 0.78);

        // On a dark screen each layer is its own projector: a round pool of light, and the pools add up.
        float m0 = 1.0, m1 = 1.0, m2 = 1.0;
        if (uAdditive > 0.5) {
          m0 = mix(1.0, dishMask(q, uDish[0]), uLamp);
          m1 = mix(1.0, dishMask(q, uDish[1]), uLamp);
          m2 = mix(1.0, dishMask(q, uDish[2]), uLamp);
        }

        vec3 c = uBg;
        if (uAdditive > 0.5) {
          c = sheetAdd(c, s0, m0); c = sheetAdd(c, s1, m1); c = sheetAdd(c, s2, m2);
          c = additive(c, a, m0); c = additive(c, b, m1); c = additive(c, c2, m2);
          c += lampCol * clamp(m0 + m1 + m2 - 1.0, 0.0, 2.0) * 0.035 * uLamp * uGlow;     // where pools overlap
          if (uBacklight > 0.001) {
            // Stained glass lit from behind: the lamp's light through every liquid it crosses, so overlaps
            // multiply into deeper colour, and clear gaps stay dark on this dark screen.
            vec3 tr = vec3(1.0);
            tr = sheetGlass(tr, s0, m0); tr = sheetGlass(tr, s1, m1); tr = sheetGlass(tr, s2, m2);
            tr = glass(tr, a, m0); tr = glass(tr, b, m1); tr = glass(tr, c2, m2);
            float clear = (1.0 - 0.9 * s0.a * m0) * (1.0 - 0.9 * s1.a * m1) * (1.0 - 0.9 * s2.a * m2)
                        * (1.0 - 0.9 * a.a * m0) * (1.0 - 0.9 * b.a * m1) * (1.0 - 0.9 * c2.a * m2);
            c = mix(c, uBg + lampCol * tr * (1.0 - clear) * 0.55 * uGlow, uBacklight);
          }
        } else {
          c = sheetGlass(c, s0, 1.0); c = sheetGlass(c, s1, 1.0); c = sheetGlass(c, s2, 1.0);
          c = glass(c, a, 1.0); c = glass(c, b, 1.0); c = glass(c, c2, 1.0);
        }
        c *= vig;
        if (uAdditive > 0.5) c += lampCol * 0.05 * hot * hot * hot * uLamp * uGlow;     // the hotspot's glow

        // Bubbles: clear vapour (less dye, more lamp), a dark refracting rim and a bright catch-light. They slide in
        // from off screen, so they are simply moved circles: no growing, fading or popping.
        for (int i = 0; i < 16; i++) {
          if (i >= uNB) break;
          vec4 B = uBub[i];
          vec2 d = (vUv - B.xy) * vec2(asp, 1.0);
          float rr = B.z, dist = length(d);
          float t = (dist - rr) / (rr * 0.1 + 0.0016);
          float rim = exp(-t * t);
          float inner = 1.0 - smoothstep(rr * 0.5, rr, dist);
          float hl = rim * clamp(0.5 + 0.5 * dot(normalize(d + vec2(1e-5)), vec2(-0.6, 0.8)), 0.0, 1.0);
          if (uAdditive > 0.5) {
            c = mix(c, c * 0.8 + uRamp[4] * 0.2, inner * 0.5);
            c -= c * rim * 0.25;
            c += mix(uRamp[4], vec3(1.0), 0.5) * hl * 0.55 * uGlow;
          } else {
            c = mix(c, uBg * vig, inner * 0.45);
            c *= 1.0 - 0.3 * rim;
            c += vec3(0.2) * hl;
          }
        }

        // A pressed glass: the liquid thins and a brief soft bloom of lamp light shows (no ring: it looked like a bubble).
        if (uPressAmt > 0.001) {
          float pd = length((vUv - uPressPos) * vec2(asp, 1.0));
          float bloom = exp(-pd * pd / 0.014);
          float lift = uPressAmt * 0.26 * bloom;
          c = uAdditive > 0.5 ? c + mix(uRamp[4], vec3(1.0), 0.4) * lift * uGlow : mix(c, vec3(1.0), lift * 0.7);
        }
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
    { band: [0.0, 0.45], radius: [0.0016, 0.0032], dir: 0.4, speed: 5 },
    { band: [0.3, 0.8], radius: [0.0006, 0.0013], dir: 0.4 + 2.1, speed: 9 },
    { band: [0.55, 0.95], radius: [0.00016, 0.0004], dir: 0.4 + 4.2, speed: 15 },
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

  // ---------- colour: a high-contrast set, as in the real shows (blue against magenta, green against orange) ----------
  function rgb2hsv([r, g, b]) {
    const mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn;
    let h = 0;
    if (d > 0) h = mx === r ? ((g - b) / d) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
    return [((h * 60) + 360) % 360, mx === 0 ? 0 : d / mx, mx];
  }
  function hsv2rgb(h, s, v) {
    const f = (n) => { const k = (n + h / 60) % 6; return v - v * s * Math.max(0, Math.min(k, 4 - k, 1)); };
    return [f(5), f(3), f(1)];
  }
  const mix3 = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
  // [deep, mid, bright, complement]. At contrast 0 these are just parts of the palette's own ramp; as the
  // contrast rises the colours get more saturated, the deep one darker, and the complement (the hue opposite
  // the mid colour) takes over from the ramp's fourth colour.
  function contrastCols(look, c) {
    const R = look.ramp;
    const sat = (col, k, floor) => { const [h, s, v] = rgb2hsv(col); return hsv2rgb(h, clamp01(Math.max(s * k, floor || 0)), v); };
    const comp = (col) => { const [h, s, v] = rgb2hsv(col); return hsv2rgb((h + 180) % 360, clamp01(Math.max(s, 0.75)), Math.max(v, 0.85)); };
    // Every colour stays saturated (no greys, as in the real shows). On the bright screen colours act as
    // gels that multiply, so they must stay light or three of them stack into mud.
    const glass = !look.additive;
    const deep = glass ? mix3(R[0], R[2], 0.55) : mix3(R[0], [0.01, 0.01, 0.04], 0.85 * c);
    return [
      deep,
      sat(R[2], 1 + 0.35 * c, 0.6 * c),
      sat(mix3(R[4], [1, 1, 1], glass ? 0 : 0.12 * c), 1 + 0.2 * c, 0.6 * c),
      mix3(R[3], comp(R[2]), c),
    ];
  }
  // Which of [deep, mid, bright, complement, ink] each layer's drops are made of.
  const MIX = [[0, 0.4, 0.2, 0.4], [0, 0.3, 0.35, 0.35], [0, 0.2, 0.3, 0.3]];
  function pick(look, layer) {
    // A rare deep-violet drop, gated by the Accent slider (accentAmount is 0 when the slider is 0).
    if (look.accentAmount > 0.02 && Math.random() < look.accentAmount * 0.5) return look.accentColor;
    const c = st.contrast;
    // Black ink specks, as in the real shows: mostly fine ones, a few medium.
    if (Math.random() < c * [0.0, 0.05, 0.18][layer]) return mix3(st.cols[0], [0, 0, 0], 0.6);
    const w = MIX[layer];
    let x = Math.random() * (w[1] + w[2] + w[3]);
    for (let i = 1; i < 4; i++) { x -= w[i]; if (x <= 0) return st.cols[i]; }
    return st.cols[3];
  }

  // A new drop is born on the edge its layer drifts in from, so it slides into view instead of appearing. The
  // exception is the very first fill, so the screen is not empty at the start. `along` (0..1) picks the point
  // along that edge.
  function entry(layer, along) {
    const dv = st.dir[layer], ax = Math.abs(dv[0]), ay = Math.abs(dv[1]);
    const t = 0.06 + 0.88 * (along === undefined ? Math.random() : along);
    // the layer enters across the vertical edges in proportion to how sideways it drifts
    if (Math.random() < ax / (ax + ay + 1e-6)) return [dv[0] > 0 ? 0 : 1, t];
    return [t, dv[1] > 0 ? 0 : 1];
  }
  function drop(layer, look, x, y, scale) {
    const L = LAYER[layer];
    if (x === undefined) {
      if (st.filling) { x = rnd(0.04, 0.96); y = rnd(0.04, 0.96); }
      else [x, y] = entry(layer);
    }
    if (!st.filling) {
      st.spawns++;
      st.spawnEdgeMax = Math.max(st.spawnEdgeMax, Math.min(x, 1 - x, y, 1 - y));
    }
    const s = scale === undefined ? 1 : scale;
    push(layer, x, y, rnd(-1, 1) * 8, rnd(-1, 1) * 8, pick(look, layer), rnd(1.4, 2.0), rnd(L.radius[0] * 0.5, L.radius[1] * 1.5) * (0.6 + 0.4 * s));
  }

  // ---------- the hand that drops the liquid ----------
  function emit(dt, s, look, o, k) {
    const flow = o.flow === undefined ? 0.6 : o.flow;
    const dropsAmt = o.drops === undefined ? 0 : o.drops;      // 0: no drops at all, just the lobed sheets
    st.contrast = o.contrast === undefined ? 0.7 : o.contrast;
    st.cols = contrastCols(look, st.contrast);
    const calmF = 1 - 0.7 * st.calm;
    st.calm = Math.max(0, st.calm - dt / 12);
    st.t += dt;
    const mid = Math.min(1.5, s.mid * k), bass = Math.min(1.5, s.bass * k), treb = Math.min(1.5, s.treble * k);
    const lively = 0.7 + 0.9 * s.energy + 0.6 * s.swell + 0.3 * mid;

    // Each layer travels its own way; the direction wanders slowly so it never feels like a conveyor belt.
    for (let i = 0; i < LAYERS; i++) {
      const ang = LAYER[i].dir + 0.7 * Math.sin(st.t * 0.045 * (1 + i * 0.5) + i * 2.1);
      const sp = LAYER[i].speed * lively * (TIERS[tierName].sim / 96);   // same screen speed on every tier
      st.dir[i] = [Math.cos(ang), Math.sin(ang)];
      st.drift[i] = [Math.cos(ang) * sp, Math.sin(ang) * sp];
    }

    // A gentle wheel of stirring in the shared flow, so drops stretch and fold as they travel.
    st.wheel += dt * (0.28 + 0.45 * mid + 0.3 * s.swell);
    const push_ = dt * (22 + 70 * mid + 36 * bass) * (0.4 + flow);   // a gentle stir: hard stirring shears round drops into smears
    for (let i = 0; i < 3; i++) {
      const a = st.wheel + (i / 3) * Math.PI * 2;
      const R = 0.2 + 0.1 * i + 0.05 * Math.sin(st.t * 0.4 + i * 1.7);
      push(-1, 0.5 + (R * Math.cos(a)) / aspect, 0.5 + R * Math.sin(a), -Math.sin(a) * push_, Math.cos(a) * push_, [0, 0, 0], 0, 0.006);
    }

    // Drops: big and slow for bass, medium for mids, fine specks for treble.
    const rate = [(1.0 + 2.2 * bass), (3.2 + 3.2 * mid), (6.0 + 9.0 * treb)];
    for (let i = 0; i < LAYERS; i++) {
      st.acc[i] = Math.min(4, st.acc[i] + dt * rate[i] * flow * calmF * 1.3 * dropsAmt);
      for (let n = 0; n < 2 && st.acc[i] >= 1; n++, st.acc[i] -= 1) drop(i, look);
    }

    // Beats send in a short string of drops along one edge, which slide in together.
    st.onsetCd -= dt;
    const on = Math.min(1.2, s.onset * k);
    if (dropsAmt > 0.01 && on > 0.3 && st.onsetCd <= 0) {
      st.onsetCd = 0.22;
      const layer = Math.random() < 0.5 ? 0 : 1, at = rnd(0.15, 0.85);
      const [ex, ey] = entry(layer, at), horizontal = ey === 0 || ey === 1;
      for (let i = 0; i < 3; i++) {
        const o2 = (i - 1) * 0.07;
        drop(layer, look, horizontal ? clamp01(ex + o2) : ex, horizontal ? ey : clamp01(ey + o2), 0.7 + 0.5 * on);
      }
    }

    // A strong beat presses the glass: the liquid is shoved outward from one spot and a bloom of lamp light shows.
    const press = o.press === undefined ? 0.5 : o.press;
    st.pressCd -= dt;
    st.pressAmt = Math.max(0, st.pressAmt - dt / 0.9);
    if (press > 0.02 && on > 0.38 && st.pressCd <= 0) {
      st.pressCd = 1.5; st.presses++; st.pressAmt = press;
      const px = rnd(0.25, 0.75), py = rnd(0.25, 0.75);
      st.pressPos = [px, py];
      for (let i = 0; i < 8; i++) {
        const a = (i / 8) * 6.283;
        push(-1, px + (0.05 * Math.cos(a)) / aspect, py + 0.05 * Math.sin(a), Math.cos(a) * 220 * press, Math.sin(a) * 220 * press, [0, 0, 0], 0, 0.004);
      }
    }

    // Sections: a drop sends a wave of drops in along the edges.
    if (s.section === 'drop' && dropsAmt > 0.01) {
      st.calm = 0;
      for (let i = 0; i < 8; i++) drop(i % LAYERS, look, undefined, undefined, 1.2);
    } else if (s.section === 'breakdown') st.calm = 1;
  }

  // ---------- one solver step ----------
  function step(dt, o) {
    const tier = TIERS[tierName];
    const swirl = 3 + 30 * (o.swirl === undefined ? 0.15 : o.swirl);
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
      { id: 'swirl', label: 'Swirl', min: 0, max: 1, default: 0.15 },
      { id: 'fade', label: 'Fade', min: 0, max: 1, default: 0.3 },
      { id: 'flow', label: 'Flow', min: 0, max: 1, default: 0.6 },
      { id: 'lamp', label: 'Projector lamp', min: 0, max: 1, default: 0.5 },
      { id: 'drops', label: 'Drops', min: 0, max: 1, default: 0 },
      { id: 'bubbles', label: 'Bubbles', min: 0, max: 1, default: 0 },
      { id: 'press', label: 'Glass press', min: 0, max: 1, default: 0.5 },
      { id: 'backlight', label: 'Backlight', min: 0, max: 1, default: 0.3 },
      { id: 'contrast', label: 'Colour contrast', min: 0, max: 1, default: 0.7 },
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
          uLamp: { value: 0.5 }, uBacklight: { value: 0.3 }, uBeads: { value: 0 }, uPressAmt: { value: 0 }, uPressPos: { value: new T.Vector2(0.5, 0.5) },
          uDish: { value: [0, 1, 2].map(() => new T.Vector3()) },
          uCols: { value: [0, 1, 2, 3].map(() => new T.Vector3()) },
          uNB: { value: 0 }, uBub: { value: Array.from({ length: 16 }, () => new T.Vector4()) },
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
        bub: DJV.bubbles.create({ max: 16 }), bubSeen: 0, bubOnScreen: 0,
        spawns: 0, spawnEdgeMax: 0, filling: false, quiet: 0, solverSteps: 0, contrast: 0.7, cols: [[0, 0, 0], [1, 0, 0], [1, 1, 0], [0, 1, 1]], pressCd: 0, pressAmt: 0, pressPos: [0.5, 0.5], presses: 0,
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
      // Drops are the only thing the fluid solver draws. With none, it is skipped once the old dye has faded
      // below sight, which makes the default scene much cheaper.
      const drops = o.drops === undefined ? 0 : o.drops;
      const dissipation = 0.06 + 0.6 * (o.fade === undefined ? 0.3 : o.fade);
      if (drops > 0.01) st.quiet = 0; else st.quiet += h;
      const solving = drops > 0.01 || st.quiet < 3.7 / dissipation;
      if (!warmed) { warmed = true; st.pre = drops > 0.01 ? 90 : 0; }
      if (st.pre > 0) {                    // pre-roll so the first frames are not an empty field, a slice per frame
        const calmSig = { bass: 0.35, mid: 0.4, treble: 0.2, energy: 0.4, onset: 0, swell: 0.2, section: null };
        const n = Math.min(st.pre, 15);
        st.filling = true;
        for (let i = 0; i < n; i++) { emit(1 / 30, calmSig, look, o, k); flushSplats(); step(1 / 30, o); st.solverSteps++; }
        st.filling = false;
        st.pre -= n;
      }
      emit(h, s, look, o, k);
      if (solving) { flushSplats(); step(h, o); st.solverSteps++; } else queue.length = 0;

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

      // The rig: lamp, backlight, one slowly wandering round projector per layer and the press bloom.
      u.uLamp.value = o.lamp === undefined ? 0.5 : o.lamp;
      u.uBacklight.value = o.backlight === undefined ? 0.3 : o.backlight;
      u.uBeads.value = o.bubbles === undefined ? 0 : o.bubbles;
      ctx.debug.beads = u.uBeads.value;
      const RAD = [1.3, 1.15, 1.0];
      for (let i = 0; i < 3; i++) {
        u.uDish.value[i].set(
          0.18 * aspect * Math.cos(st.t * 0.05 * (i + 1) + i * 2.1),
          0.14 * Math.sin(st.t * 0.04 * (i + 1) + i * 1.3), RAD[i]);
      }
      for (let i = 0; i < 4; i++) u.uCols.value[i].set(st.cols[i][0], st.cols[i][1], st.cols[i][2]);
      // Bubbles drift the way the middle layer does, and are drawn as moved circles.
      st.bub.update(h, o.bubbles === undefined ? 0 : o.bubbles, st.dir[1]);
      const bs = st.bub.items;
      for (const b of bs) if (b.id > st.bubSeen) {     // a new bubble must start completely off screen
        st.bubSeen = b.id;
        if (!(b.x + b.r <= 0 || b.x - b.r >= 1 || b.y + b.r <= 0 || b.y - b.r >= 1)) st.bubOnScreen++;
      }
      for (let i = 0; i < bs.length; i++) u.uBub.value[i].set(bs[i].x, bs[i].y, bs[i].r, bs[i].a);
      u.uNB.value = bs.length;
      u.uPressAmt.value = st.pressAmt;
      u.uPressPos.value.set(st.pressPos[0], st.pressPos[1]);
      const dbg = ctx.debug;
      dbg.bubbles = bs.length; dbg.bubblesBorn = st.bub.total; dbg.bubbleBirthsOnScreen = st.bubOnScreen; dbg.presses = st.presses; dbg.solverSteps = st.solverSteps; dbg.spawns = st.spawns; dbg.spawnEdgeMax = st.spawnEdgeMax;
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
