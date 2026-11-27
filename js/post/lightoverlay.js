(function (root) {
  'use strict';
  const DJV = root.DJV;

  // Liquid light overlay: runs over any scene. A slow flow field refracts the picture a little, and a thin-film
  // sheen moves across it. The sheen is built from the palette ramp (never a rainbow), so it stays warm;
  // the deep-violet accent appears only through the Accent slider. Intensity 0 is an exact pass-through.
  const VERT = 'varying vec2 vUv; void main() { vUv = position.xy * 0.5 + 0.5; gl_Position = vec4(position.xy, 0.0, 1.0); }';
  const FRAG = `
    varying vec2 vUv;
    uniform sampler2D tIn;
    uniform vec2 uRes;
    uniform float uTime, uInt, uAdditive, uAccentAmt;
    uniform vec3 uRamp[5];
    uniform vec3 uAccent;

    float hash(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
    float vnoise(vec2 p) {
      vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
      return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x), f.y);
    }
    float fbm(vec2 p) { float a = 0.5, s = 0.0; for (int i = 0; i < 3; i++) { s += a * vnoise(p); p = p * 2.03 + 17.1; a *= 0.5; } return s; }

    void main() {
      vec2 p = (vUv - 0.5) * vec2(uRes.x / uRes.y, 1.0) * 2.2;
      vec2 w = vec2(fbm(p * 0.8 + vec2(0.0, uTime * 0.05)), fbm(p * 0.8 + vec2(7.3, -uTime * 0.04))) - 0.5;
      vec3 src = texture2D(tIn, vUv + w * 0.03 * uInt).rgb;                 // refraction
      float th = fbm(p * 1.3 + w * 1.5 + uTime * 0.03);                     // film thickness
      float band = 0.5 + 0.5 * cos(6.2832 * th * 2.5);
      float e = smoothstep(0.55, 1.0, band);                                // bright fringe
      vec3 film = mix(uRamp[1], uRamp[3], smoothstep(0.2, 0.8, th));
      film = mix(film, uRamp[4], e * 0.5);
      film = mix(film, uAccent, uAccentAmt * smoothstep(0.6, 0.9, vnoise(p * 1.7 + uTime * 0.02)));
      vec3 c;
      if (uAdditive > 0.5) c = src + film * (0.1 + 0.22 * e) * uInt;
      else c = src * mix(vec3(1.0), film * 1.15, 0.3 * uInt * (0.4 + 0.6 * e));   // lantern: warm film through the glass
      gl_FragColor = vec4(clamp(c, 0.0, 1.0), 1.0);
    }`;

  function create(THREE, renderer) {
    const scene = new THREE.Scene();
    const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    const mat = new THREE.ShaderMaterial({
      vertexShader: VERT, fragmentShader: FRAG, depthTest: false, depthWrite: false,
      uniforms: {
        tIn: { value: null }, uRes: { value: new THREE.Vector2(2, 2) }, uTime: { value: 0 }, uInt: { value: 0 },
        uAdditive: { value: 1 }, uAccentAmt: { value: 0 }, uAccent: { value: new THREE.Vector3() },
        uRamp: { value: [0, 1, 2, 3, 4].map(() => new THREE.Vector3()) },
      },
    });
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), mat);
    mesh.frustumCulled = false; scene.add(mesh);

    return {
      // Draws inputTexture through the liquid light overlay into target (null = the canvas).
      render(inputTexture, target, look, intensity, time) {
        const u = mat.uniforms;
        u.tIn.value = inputTexture;
        const img = inputTexture.image;
        u.uRes.value.set((img && img.width) || 2, (img && img.height) || 2);
        u.uTime.value = time; u.uInt.value = Math.max(0, Math.min(1, intensity));
        u.uAdditive.value = look.additive ? 1 : 0; u.uAccentAmt.value = look.accentAmount;
        u.uAccent.value.set(look.accentColor[0], look.accentColor[1], look.accentColor[2]);
        look.ramp.forEach((c, i) => u.uRamp.value[i].set(c[0], c[1], c[2]));
        renderer.setRenderTarget(target);
        renderer.render(scene, camera);
      },
      dispose() { mesh.geometry.dispose(); mat.dispose(); },
    };
  }

  DJV.lightOverlay = { create };
})(globalThis);
