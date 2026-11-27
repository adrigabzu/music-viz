(function () {
  'use strict';

  const VERT = `
    void main() { gl_Position = vec4(position.xy, 0.0, 1.0); }
  `;

  // Oil-and-water light show: metaball blobs in a domain-warped flow, with cell borders,
  // an iridescent rim, and two lighting models (additive glow vs. translucent glass on a backlight).
  const FRAG = `
    precision highp float;
    #define MAXB 12
    uniform vec2 uRes;
    uniform float uTime, uBass, uMid, uTreble, uOnset, uSwell, uEnergy;
    uniform vec3 uBg;
    uniform vec3 uRamp[5];
    uniform vec3 uAccent;
    uniform float uAccentAmt, uExposure, uAdditive, uCell, uVisc, uSwirl, uGlow;
    uniform int uCount;

    float hash(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
    vec2 hash2(vec2 p) { return vec2(hash(p), hash(p + 19.19)); }
    float vnoise(vec2 p) {
      vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
      return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x), f.y);
    }
    float fbm(vec2 p) { float a = 0.5, s = 0.0; for (int i = 0; i < 3; i++) { s += a * vnoise(p); p = p * 2.03 + 17.1; a *= 0.5; } return s; }
    vec2 rot(vec2 p, float a) { float c = cos(a), s = sin(a); return mat2(c, -s, s, c) * p; }

    // Worley distance gap F2 - F1: small near cell borders.
    float cellGap(vec2 p) {
      vec2 i = floor(p), f = fract(p);
      float d1 = 8.0, d2 = 8.0;
      for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
        vec2 g = vec2(float(x), float(y));
        vec2 o = hash2(i + g);
        o = 0.5 + 0.5 * sin(uTime * 0.35 + 6.2831 * o);
        float d = length(g + o - f);
        if (d < d1) { d2 = d1; d1 = d; } else if (d < d2) d2 = d;
      }
      return d2 - d1;
    }

    vec3 rampAt(float x) {           // x in 0..1 across ramp[1..4]
      float k = clamp(x, 0.0, 1.0) * 3.0;
      int i = int(floor(k)); float f = fract(k);
      if (i >= 3) return uRamp[4];
      return mix(uRamp[1 + i], uRamp[2 + i], f);
    }

    void main() {
      vec2 p = (gl_FragCoord.xy - 0.5 * uRes) / min(uRes.x, uRes.y);
      p *= 1.7 / uCell;
      float t = uTime * mix(0.14, 0.05, uVisc);

      // slow swirl, stronger away from the centre
      float sw = uSwirl * (0.5 + 0.9 * uMid);
      p = rot(p, sw * 0.4 * sin(t * 0.7) * (1.0 - 0.5 * smoothstep(0.0, 1.6, length(p))));

      // domain warp: organic convection
      float warpAmt = mix(0.34, 0.16, uVisc) * (0.7 + 0.9 * uMid);
      vec2 q = vec2(fbm(p * 1.1 + vec2(t * 0.9, 3.1)), fbm(p * 1.1 + vec2(7.7, -t * 0.8)));
      p += (q - 0.5) * 2.0 * warpAmt;

      // metaball field with finite support, so blobs stay separate and merge only when close.
      // Each ball carries a ramp colour that blends where blobs meet.
      float f = 0.0, wsum = 1e-4; vec3 col = vec3(0.0);
      float rScale = 1.0 + 0.3 * uBass + 0.1 * uOnset;
      for (int i = 0; i < MAXB; i++) {
        if (i >= uCount) break;
        float fi = float(i);
        vec2 c = vec2(sin(t * (0.37 + 0.05 * fi) + fi * 1.7) * 1.25, cos(t * (0.31 + 0.04 * fi) + fi * 2.3) * 0.7);
        c += 0.12 * vec2(sin(t * 1.3 + fi), cos(t * 1.1 + fi * 0.7)) * (1.0 + uBass);
        float r = (0.17 + 0.07 * hash(vec2(fi, 3.0))) * rScale;
        float R = r * 2.4;
        vec2 d = p - c;
        float u = max(0.0, 1.0 - dot(d, d) / (R * R));
        float inf = u * u * u;
        f += inf;
        // additive modes use the three deeper ramp colours; the palest stays for rims and highlights
        vec3 ci = uRamp[1 + int(mod(fi * 2.0 + floor(fi / 4.0), uAdditive > 0.5 ? 3.0 : 4.0))];
        col += ci * inf; wsum += inf;
      }
      col /= wsum;

      // accent patches, only as strong as accent * swell
      float accentPatch = smoothstep(0.45, 0.85, fbm(p * 1.6 + t));
      col = mix(col, uAccent, uAccentAmt * accentPatch * 0.75);

      float e = (f - 0.3) * 1.8;                           // 0 on the blob edge
      float alpha = smoothstep(-0.04, 0.08, e);
      float cells = smoothstep(0.0, 0.1, cellGap(p * 4.4 + q * 1.5));
      float rippleW = 0.07 + 0.05 * uTreble;
      float band = exp(-pow(e / rippleW, 2.0)) * (1.0 + 0.5 * uTreble * sin(e * 55.0 - uTime * 3.0));
      float phase = 0.5 + 0.5 * sin(e * 12.0 + t * 4.0 + fbm(p * 2.0) * 3.0);
      vec3 film = rampAt(phase);

      vec3 c;
      if (uAdditive > 0.5) {
        vec3 cs = pow(col, vec3(1.3));                        // richer amber, avoids khaki mid-tones
        vec3 body = cs * (0.42 + 0.16 * cells + 0.18 * uEnergy);
        float halo = smoothstep(-0.9, 0.0, e) * (1.0 - alpha);
        c = uBg + (body * alpha + mix(cs, uRamp[2], 0.5) * halo * 0.3 + film * band * (0.75 + 0.5 * uTreble)) * uExposure * uGlow;
        c += cs * 0.08 * uSwell * alpha;
      } else {
        vec3 tint = mix(vec3(1.0), col * 1.2, 0.8 * alpha);
        tint *= 1.0 - alpha * (1.0 - cells) * 0.16;          // darker cell borders inside the glass
        c = uBg * tint;
        c *= 1.0 - 0.07 * smoothstep(-0.9, 0.0, e) * (1.0 - alpha);   // soft shadow outside
        c = mix(c, uRamp[0], band * 0.5);                    // umber rim
        c += film * 0.07 * band * (1.0 - uEnergy * 0.5);
        c *= uExposure;
      }
      gl_FragColor = vec4(clamp(c, 0.0, 1.0), 1.0);
    }
  `;

  let scene, camera, mesh, mat, time = 0;

  DJV.registerScene({
    id: 'liquid',
    name: 'Liquid light show',
    controls: [
      { id: 'cellScale', label: 'Cell scale', min: 0.5, max: 2, default: 1 },
      { id: 'viscosity', label: 'Viscosity', min: 0, max: 1, default: 0.5 },
      { id: 'swirl', label: 'Swirl', min: 0, max: 1, default: 0.4 },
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
          uCell: { value: 1 }, uVisc: { value: 0.5 }, uSwirl: { value: 0.4 }, uCount: { value: 10 },
        },
      });
      mesh = new T.Mesh(new T.PlaneGeometry(2, 2), mat);
      mesh.frustumCulled = false;
      scene.add(mesh);
      time = 0;
    },

    resize(w, h) { mat.uniforms.uRes.value.set(w, h); },

    update(dt, s, look, ctx) {
      time += dt;
      const u = mat.uniforms, o = ctx.options || {};
      const k = 0.4 + 1.2 * (s.reactivity === undefined ? 0.3 : s.reactivity);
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
      u.uGlow.value = look.mode === 'dusk' ? 0.78 : 1; // dusk: moderate glow
      u.uCell.value = o.cellScale === undefined ? 1 : o.cellScale;
      u.uVisc.value = o.viscosity === undefined ? 0.5 : o.viscosity;
      u.uSwirl.value = o.swirl === undefined ? 0.4 : o.swirl;
      u.uCount.value = Math.round(5 + 5 * ctx.params.particleScale);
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
