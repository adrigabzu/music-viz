(function () {
  'use strict';

  const VERT = `
    void main() { gl_Position = vec4(position.xy, 0.0, 1.0); }
  `;

  // The Mandelbrot set, escape-time rendered per pixel with smooth colouring and a distance estimate. The
  // distance estimate does two jobs: it inks the filaments (as in the reference image, where every spiral
  // arm is outlined in black) and it anti-aliases the boundary without extra samples. The palette is read as
  // a cyclic gradient over the five ramp colours, so every palette works and the colour phase can flow.
  const FRAG = `
    precision highp float;
    uniform vec2 uRes, uCenter, uCenterB;
    uniform float uScale, uAngle, uPhase, uIter, uTime, uScaleB, uAngleB, uMix, uNuA;
    uniform float uBass, uMid, uTreble, uEnergy, uSwell;
    uniform vec3 uBg;
    uniform vec3 uRamp[5];
    uniform vec3 uAccent;
    uniform float uAccentAmt, uExposure, uAdditive, uDark, uGlow;

    vec3 gradient(float t) {
      float k = fract(t) * 5.0;
      int i = int(floor(k));
      float f = fract(k); f = f * f * (3.0 - 2.0 * f);
      if (i > 4) i = 4;
      int j = i == 4 ? 0 : i + 1;
      return mix(uRamp[i], uRamp[j], f);
    }

    // One view of the set as a colour. The loop's dissolve draws two of these and mixes them.
    vec3 shadeView(vec2 centre, float scale, float angle, float nuScale) {
      float minSide = min(uRes.x, uRes.y);
      vec2 p = (gl_FragCoord.xy - 0.5 * uRes) / minSide * 2.0;           // -1..1 on the shorter side
      float ca = cos(angle), sa = sin(angle);
      p = vec2(ca * p.x - sa * p.y, sa * p.x + ca * p.y);
      vec2 c = centre + p * scale;
      float pix = 2.0 * scale / minSide;                                 // one pixel in the complex plane

      // The main cardioid and the period-2 bulb are inside the set: skip the iterations.
      float qx = c.x - 0.25, q = qx * qx + c.y * c.y;
      bool inside = q * (q + qx) < 0.25 * c.y * c.y || (c.x + 1.0) * (c.x + 1.0) + c.y * c.y < 0.0625;

      bool escaped = false;
      float n = 0.0, de = 0.0, nu = 0.0;
      if (!inside) {
        vec2 z = vec2(0.0), dz = vec2(0.0);
        for (int i = 0; i < 1024; i++) {
          if (float(i) >= uIter) break;
          dz = 2.0 * vec2(z.x * dz.x - z.y * dz.y, z.x * dz.y + z.y * dz.x) + vec2(1.0, 0.0);
          z = vec2(z.x * z.x - z.y * z.y, 2.0 * z.x * z.y) + c;
          float r2 = dot(z, z);
          if (r2 > 65536.0) {
            escaped = true; n = float(i);
            float l2 = log2(r2);
            nu = max(n + 1.0 - log2(0.5 * l2), 0.0) * nuScale;
            de = 0.5 * sqrt(r2) * log(r2) * 0.5 / max(length(dz), 1e-30);
            break;
          }
          if (dot(dz, dz) > 1e30) { escaped = true; n = float(i); nu = n * nuScale; de = 0.0; break; }   // derivative overflow: on the boundary
        }
      }
      if (!(de >= 0.0)) de = 0.0;                                         // NaN guard

      // Interior and the inked boundary share one colour; the exterior is the cyclic palette.
      vec3 ink = uAdditive > 0.5 ? uBg : uRamp[0] * 0.85;
      vec3 c3;
      if (!escaped) {
        c3 = ink;
        if (uAdditive > 0.5) c3 += uRamp[1] * 0.05 * (0.5 + uBass);
      } else {
        float t = max(sqrt(nu) - 1.0, 0.0) * 0.27 + uPhase + 0.015 * uMid;   // far field sits on the first palette colour
        vec3 col = gradient(t);
        float acc = smoothstep(0.82, 1.0, 0.5 + 0.5 * sin(nu * 0.31 + uTime * 0.2));
        col = mix(col, uAccent, uAccentAmt * acc);

        float shade = pow(clamp(de / (pix * 1.4), 0.0, 1.0), 0.45);        // 0 on the boundary, 1 away from it
        float near = 1.0 - exp(-nu * 0.045);                               // brighter toward the set
        float gain = mix(1.0, 0.3 + 0.7 * near, uDark);
        if (uAdditive > 0.5) {
          float halo = exp(-de / (pix * (8.0 + 18.0 * uBass))) * (0.16 + 0.22 * uTreble);
          c3 = uBg + (col * gain * shade * (1.0 + 0.22 * uBass) + uRamp[3] * halo * (1.0 - shade * 0.6)) * uGlow;
        } else {
          vec3 lift = mix(col, vec3(1.0, 0.97, 0.9), 0.28 + 0.3 * (1.0 - near));   // lantern: pale far field, ink at the set
          c3 = mix(ink, lift, shade);
        }
      }
      return clamp(c3, 0.0, 1.0);
    }

    void main() {
      vec3 col = shadeView(uCenter, uScale, uAngle, uNuA);
      if (uMix > 0.001) col = mix(col, shadeView(uCenterB, uScaleB, uAngleB, 1.0), uMix);
      gl_FragColor = vec4(clamp(col * uExposure, 0.0, 1.0), 1.0);
    }
  `;

  const CAPS = { low: 120, med: 220, high: 360 };

  let scene, camera, mesh, mat, time = 0, path = null;

  DJV.registerScene({
    id: 'mandelbrot',
    name: 'Mandelbrot zoom',
    controls: [
      { id: 'zoom', label: 'Zoom speed', min: 0, max: 3, default: 1 },
      { id: 'flow', label: 'Colour flow', min: 0, max: 3, default: 1 },
      { id: 'detail', label: 'Detail', min: 0.5, max: 1.5, default: 1 },
    ],
    supports: () => ({ ok: true }),

    init(ctx) {
      const T = ctx.THREE;
      scene = new T.Scene();
      camera = new T.OrthographicCamera(-1, 1, 1, -1, 0, 1);
      mat = new T.ShaderMaterial({
        vertexShader: VERT, fragmentShader: FRAG, depthTest: false, depthWrite: false,
        uniforms: {
          uRes: { value: new T.Vector2(2, 2) }, uCenter: { value: new T.Vector2(-0.55, 0) }, uCenterB: { value: new T.Vector2(-0.55, 0) },
          uScaleB: { value: 1.45 }, uAngleB: { value: 0 }, uMix: { value: 0 }, uNuA: { value: 1 },
          uScale: { value: 1.45 }, uAngle: { value: 0 }, uPhase: { value: 0 }, uIter: { value: 80 }, uTime: { value: 0 },
          uBass: { value: 0 }, uMid: { value: 0 }, uTreble: { value: 0 }, uEnergy: { value: 0 }, uSwell: { value: 0 },
          uBg: { value: new T.Vector3() },
          uRamp: { value: [0, 1, 2, 3, 4].map(() => new T.Vector3()) },
          uAccent: { value: new T.Vector3() }, uAccentAmt: { value: 0 },
          uExposure: { value: 1 }, uAdditive: { value: 1 }, uDark: { value: 0.3 }, uGlow: { value: 1 },
        },
      });
      mesh = new T.Mesh(new T.PlaneGeometry(2, 2), mat);
      mesh.frustumCulled = false;
      scene.add(mesh);
      time = 0;
      path = DJV.fractalpath.create({});
    },

    resize(w, h) { mat.uniforms.uRes.value.set(w, h); },

    update(dt, s, look, ctx) {
      time += dt;
      const u = mat.uniforms, o = ctx.options || {};
      const k = 0.4 + 1.2 * (s.reactivity === undefined ? 0.3 : s.reactivity);
      const v = path.update(dt, {
        onset: Math.min(1, s.onset * k), energy: s.energy, swell: s.swell, section: !!s.section,
      }, { zoom: o.zoom === undefined ? 1 : o.zoom, flow: o.flow === undefined ? 1 : o.flow });

      const cap = CAPS[ctx.tier] || CAPS.med;
      const detail = o.detail === undefined ? 1 : o.detail;
      // Deeper views need more iterations to resolve the filaments; the tier caps how many we can afford.
      const want = Math.floor((60 + 30 * Math.log(DJV.fractalpath.WIDE.scale / v.scale)) * detail);
      const iterations = Math.max(48, Math.min(cap, want));

      u.uCenter.value.set(v.cx, v.cy);
      u.uScale.value = v.scale; u.uAngle.value = v.angle; u.uPhase.value = v.phase;
      u.uCenterB.value.set(v.b.cx, v.b.cy); u.uScaleB.value = v.b.scale; u.uAngleB.value = v.b.angle;
      u.uMix.value = v.mix; u.uNuA.value = v.nuA;
      u.uIter.value = iterations; u.uTime.value = time;
      u.uBass.value = Math.min(1.5, s.bass * k);
      u.uMid.value = Math.min(1.5, s.mid * k);
      u.uTreble.value = Math.min(1.5, s.treble * k);
      u.uEnergy.value = s.energy; u.uSwell.value = s.swell;
      u.uBg.value.set(look.bg[0], look.bg[1], look.bg[2]);
      look.ramp.forEach((c, i) => u.uRamp.value[i].set(c[0], c[1], c[2]));
      u.uAccent.value.set(look.accentColor[0], look.accentColor[1], look.accentColor[2]);
      u.uAccentAmt.value = look.accentAmount;
      u.uExposure.value = look.exposure;
      u.uAdditive.value = look.additive ? 1 : 0;
      u.uDark.value = look.mode === 'ember' ? 0.8 : look.mode === 'dusk' ? 0.7 : 0;
      u.uGlow.value = look.mode === 'dusk' ? 0.8 : 1;

      const d = ctx.debug;
      d.scale = v.scale; d.depth = v.depth; d.loop = v.loop; d.loops = v.n; d.total = v.total; d.mix = v.mix;
      d.iterations = iterations; d.iterationCap = cap; d.phase = v.phase;
    },

    render(ctx, target) {
      ctx.renderer.setRenderTarget(target || null);
      ctx.renderer.render(scene, camera);
    },

    dispose() {
      if (mesh) { mesh.geometry.dispose(); mat.dispose(); }
      mesh = null; mat = null; scene = null; path = null;
    },
  });
})();
