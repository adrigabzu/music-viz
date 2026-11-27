(function () {
  'use strict';

  const VERT = `
    void main() { gl_Position = vec4(position.xy, 0.0, 1.0); }
  `;

  // Kaleidoscopic bloom: a warped, contour-banded noise field folded through a polar mirror. The mirror
  // count only changes when a section event fires (a drop, breakdown or build), with a short crossfade,
  // so the symmetry never shifts mid-phrase.
  const FRAG = `
    precision highp float;
    uniform vec2 uRes;
    uniform float uTime, uBass, uMid, uTreble, uOnset, uSwell, uEnergy;
    uniform vec3 uBg;
    uniform vec3 uRamp[5];
    uniform vec3 uAccent;
    uniform float uAccentAmt, uExposure, uAdditive, uGlow;
    uniform float uSegA, uSegB, uSegMix, uDens, uAngle;

    float hash(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
    float vnoise(vec2 p) {
      vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
      return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x), f.y);
    }
    float fbm(vec2 p) { float a = 0.5, s = 0.0; for (int i = 0; i < 3; i++) { s += a * vnoise(p); p = p * 2.03 + 17.1; a *= 0.5; } return s; }
    vec2 rot(vec2 p, float a) { float c = cos(a), s = sin(a); return mat2(c, -s, s, c) * p; }

    vec3 rampAt(float x) {
      float k = clamp(x, 0.0, 1.0) * 3.0;
      int i = int(floor(k)); float f = fract(k);
      if (i >= 3) return uRamp[4];
      return mix(uRamp[1 + i], uRamp[2 + i], f);
    }

    vec2 fold(vec2 p, float n) {
      float r = length(p), a = atan(p.y, p.x), s = 6.2831853 / n;
      a = mod(a, s); a = abs(a - 0.5 * s);
      return r * vec2(cos(a), sin(a));
    }

    // Returns the scalar field v; the same function is evaluated for both mirror counts while crossfading.
    float field(vec2 p, float n) {
      vec2 q = fold(p, n) * uDens * 2.4;
      float t = uTime;
      vec2 w = vec2(fbm(q * 0.9 + vec2(0.0, t * 0.15)), fbm(q * 0.9 + vec2(5.2, 1.3) - t * 0.12));
      q += (w - 0.5) * (1.8 + 1.2 * uMid);
      float v = fbm(q * 1.3 + 3.0);
      v += 0.2 * sin(length(q) * 5.5 - t * 0.8 - uBass * 2.5);
      return v;
    }

    void main() {
      vec2 p = (gl_FragCoord.xy - 0.5 * uRes) / min(uRes.x, uRes.y);
      p = rot(p, uAngle);
      float r = length(p);

      float v = field(p, uSegA);
      if (uSegMix > 0.001) v = mix(v, field(p, uSegB), smoothstep(0.0, 1.0, uSegMix));

      float band = fract(v * 4.0);
      float edge = 1.0 - smoothstep(0.0, 0.09, min(band, 1.0 - band) * 2.0);   // thin contour lines
      float tone = fract(v * 1.6 + 0.1 * uTime * 0.2);
      vec3 col = rampAt(tone);
      col = mix(col, uAccent, uAccentAmt * smoothstep(0.55, 0.9, vnoise(vec2(v * 6.0, uTime * 0.05))));

      vec3 c;
      if (uAdditive > 0.5) {
        vec3 cs = pow(col, vec3(1.3));
        float petal = 0.32 + 0.22 * sin(v * 9.0 + uTime * 0.3) + 0.18 * uEnergy;
        c = uBg + (cs * petal + uRamp[4] * edge * (0.2 + 0.25 * uTreble) + uRamp[3] * exp(-r * 3.2) * (0.12 + 0.3 * uBass)) * uExposure * uGlow;
        c += cs * 0.07 * uSwell;
      } else {
        vec3 tint = mix(vec3(1.0), pow(col, vec3(1.1)) * 1.15, 0.8);
        c = uBg * tint;
        c = mix(c, uRamp[0], edge * 0.5);
        c *= 1.0 - 0.1 * exp(-r * 3.0) * uBass;
        c *= uExposure;
      }
      gl_FragColor = vec4(clamp(c, 0.0, 1.0), 1.0);
    }
  `;

  let scene, camera, mesh, mat, time = 0, st = null;

  function pickSegments(current, range) {
    const lo = Math.round(9 - 3 * range), hi = Math.round(9 + 3 * range);
    if (lo >= hi) return Math.max(6, Math.min(12, lo));
    let n = current;
    for (let i = 0; i < 8 && n === current; i++) n = lo + Math.floor(Math.random() * (hi - lo + 1));
    if (n === current) n = current < hi ? current + 1 : current - 1;
    return Math.max(6, Math.min(12, n));
  }

  DJV.registerScene({
    id: 'kaleido',
    name: 'Kaleidoscopic bloom',
    controls: [
      { id: 'range', label: 'Segment range', min: 0, max: 1, default: 0.7 },
      { id: 'petals', label: 'Petal density', min: 0.5, max: 2, default: 1 },
      { id: 'drift', label: 'Drift', min: 0, max: 1, default: 0.5 },
    ],
    supports: () => ({ ok: true }),

    init(ctx) {
      const T = ctx.THREE;
      scene = new T.Scene();
      camera = new T.OrthographicCamera(-1, 1, 1, -1, 0, 1);
      mat = new T.ShaderMaterial({
        vertexShader: VERT, fragmentShader: FRAG, depthTest: false, depthWrite: false,
        uniforms: {
          uRes: { value: new T.Vector2(2, 2) }, uTime: { value: 0 },
          uBass: { value: 0 }, uMid: { value: 0 }, uTreble: { value: 0 }, uOnset: { value: 0 },
          uSwell: { value: 0 }, uEnergy: { value: 0 },
          uBg: { value: new T.Vector3() },
          uRamp: { value: [0, 1, 2, 3, 4].map(() => new T.Vector3()) },
          uAccent: { value: new T.Vector3() }, uAccentAmt: { value: 0 },
          uExposure: { value: 1 }, uAdditive: { value: 1 }, uGlow: { value: 1 },
          uSegA: { value: 8 }, uSegB: { value: 8 }, uSegMix: { value: 0 }, uDens: { value: 1 }, uAngle: { value: 0 },
        },
      });
      mesh = new T.Mesh(new T.PlaneGeometry(2, 2), mat);
      mesh.frustumCulled = false;
      scene.add(mesh);
      time = 0;
      st = { seg: 8, from: 8, mix: 1, angle: 0 };
      ctx.debug.segments = st.seg;
    },

    resize(w, h) { mat.uniforms.uRes.value.set(w, h); },

    update(dt, s, look, ctx) {
      time += dt;
      const u = mat.uniforms, o = ctx.options || {};
      const k = 0.4 + 1.2 * (s.reactivity === undefined ? 0.3 : s.reactivity);

      // Mirror count changes only on a section event; crossfade from the old count to the new one.
      if (s.section) {
        st.from = st.seg;
        st.seg = pickSegments(st.seg, o.range === undefined ? 0.7 : o.range);
        if (st.seg !== st.from) st.mix = 0;
      }
      if (st.mix < 1) st.mix = Math.min(1, st.mix + dt / 1.4);
      ctx.debug.segments = st.seg;

      const drift = o.drift === undefined ? 0.5 : o.drift;
      st.angle += dt * (0.02 + 0.12 * drift) * (1 + 0.8 * s.swell);

      u.uTime.value = time;
      u.uBass.value = Math.min(1.5, s.bass * k);
      u.uMid.value = Math.min(1.5, s.mid * k);
      u.uTreble.value = Math.min(1.5, s.treble * k);
      u.uOnset.value = s.onset * k;
      u.uSwell.value = s.swell;
      u.uEnergy.value = s.energy;
      u.uBg.value.set(look.bg[0], look.bg[1], look.bg[2]);
      look.ramp.forEach((c, i) => u.uRamp.value[i].set(c[0], c[1], c[2]));
      u.uAccent.value.set(look.accentColor[0], look.accentColor[1], look.accentColor[2]);
      u.uAccentAmt.value = look.accentAmount;
      u.uExposure.value = look.exposure;
      u.uAdditive.value = look.additive ? 1 : 0;
      u.uGlow.value = look.mode === 'dusk' ? 0.72 : 1;
      u.uSegA.value = st.from; u.uSegB.value = st.seg; u.uSegMix.value = st.mix >= 1 ? 0 : st.mix;
      if (st.mix >= 1) u.uSegA.value = st.seg;
      u.uDens.value = o.petals === undefined ? 1 : o.petals;
      u.uAngle.value = st.angle;
    },

    render(ctx, target) {
      ctx.renderer.setRenderTarget(target || null);
      ctx.renderer.render(scene, camera);
    },

    dispose() {
      if (mesh) { mesh.geometry.dispose(); mat.dispose(); }
      mesh = null; mat = null; scene = null;
    },
  });
})();
