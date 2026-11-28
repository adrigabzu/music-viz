(function () {
  'use strict';

  // Neural web, with ideas from particles.js: a living network whose nodes are born beside existing ones,
  // link to their nearest neighbours, drift so links stretch, fade with length and break; nodes have random
  // opacity (twinkling), random size and mixed shapes; and a "hand" (a wandering virtual one, or your mouse
  // while you move it) works the network with particles.js's four interactions, driven by the music:
  //   grab    - lines from nearby nodes to the hand, brighter with the mids
  //   repulse - a beat shoves nearby nodes away, with the bass setting how hard
  //   bubble  - treble swells the nodes near the hand
  //   push    - a strong beat births four new nodes at the hand
  // Beats also launch a shock-shell of light through the web; swell pulls the camera in.

  const EDGES = 3;                 // links owned by each node
  const LIFE = 100;                // seconds a node lives at growth = 0.5
  const MAXLEN = 0.78;             // links fade out as they stretch towards this length
  const RADII = [4.6, 2.5, 2.5];   // ellipsoid the web fills (wide, for projectors)
  const PUSH_NB = 4;               // particles.js push: nodes per push

  const COMMON = `
    uniform float uTime, uAmp, uWaveR, uWaveAmp, uRepel, uRepelDist;
    uniform vec3 uWaveC, uHand;
    vec3 disp(vec3 p) {
      return uAmp * vec3(sin(uTime * 0.31 + p.y * 1.7 + p.z), sin(uTime * 0.27 + p.z * 1.3 + 2.0 + p.x), sin(uTime * 0.34 + p.x * 1.5 + 4.0 + p.y));
    }
    // drift, plus the repulse shove away from the hand
    vec3 place(vec3 base) {
      vec3 p = base + disp(base);
      vec3 d = p - uHand; float l = length(d);
      return p + d / max(l, 0.001) * uRepel * smoothstep(uRepelDist, 0.0, l) * uRepelDist * 0.45;
    }
    float waveAt(vec3 p) { float q = (distance(p, uWaveC) - uWaveR) / 0.45; return exp(-q * q) * uWaveAmp; }
    float lifeAt(vec2 l) { return smoothstep(0.0, 2.5, uTime - l.x) * smoothstep(0.0, 5.0, l.y - uTime); }
  `;

  const LINE_VERT = COMMON + `
    attribute vec3 aOther; attribute float aAlong, aPhase; attribute vec2 aLife;
    varying float vAlpha, vLife, vWave, vAlong, vPhase;
    void main() {
      vec3 a = place(position), b = place(aOther);
      vec3 p = aAlong < 0.5 ? a : b;
      float len = distance(a, b);
      vAlpha = 1.0 - smoothstep(${MAXLEN.toFixed(2)} * 0.55, ${MAXLEN.toFixed(2)}, len);   // opacity falls with distance
      vLife = lifeAt(aLife);
      vWave = waveAt(p);
      vAlong = aAlong; vPhase = aPhase;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
    }`;
  const LINE_FRAG = `
    uniform float uTime, uPulseSpeed, uExposure, uLineAmt, uPulseAmt;
    uniform vec3 uLine, uPulse;
    varying float vAlpha, vLife, vWave, vAlong, vPhase;
    void main() {
      float s = fract(uTime * uPulseSpeed + vPhase);
      float pq = (vAlong - s) * 4.5;
      float pulse = exp(-pq * pq);
      float a = vAlpha * vLife * (uLineAmt + pulse * uPulseAmt + vWave);
      vec3 col = mix(uLine, uPulse, clamp(pulse + vWave, 0.0, 1.0));
      gl_FragColor = vec4(col * uExposure, clamp(a, 0.0, 1.0));
    }`;

  // grab: one line per node to the hand, drawn only while the node is within reach.
  const GRAB_VERT = COMMON + `
    attribute float aAlong; attribute vec2 aLife;
    uniform float uGrabDist, uGrabAmt;
    varying float vAlpha;
    void main() {
      vec3 n = place(position);
      float dist = distance(n, uHand);
      vAlpha = (1.0 - dist / uGrabDist) * step(dist, uGrabDist) * uGrabAmt * lifeAt(aLife);
      vec3 p = aAlong < 0.5 ? n : uHand;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
    }`;
  const GRAB_FRAG = `
    uniform vec3 uGrab; uniform float uExposure;
    varying float vAlpha;
    void main() { gl_FragColor = vec4(uGrab * uExposure, clamp(vAlpha, 0.0, 1.0)); }`;

  const PT_VERT = COMMON + `
    attribute float aSize; attribute vec2 aLife; attribute vec4 aRand;   // opacity, twinkle phase, twinkle speed, shape
    uniform float uScale, uBloom, uBubble, uBubbleDist;
    varying float vLife, vWave, vOpa, vShape;
    void main() {
      vec3 p = place(position);
      vec4 mv = modelViewMatrix * vec4(p, 1.0);
      vLife = lifeAt(aLife);
      vWave = waveAt(p);
      vOpa = aRand.x * (0.7 + 0.3 * sin(uTime * aRand.z + aRand.y * 6.2832));   // random opacity, animated
      vShape = aRand.w;
      float bub = 1.0 + uBubble * 3.0 * smoothstep(uBubbleDist, 0.0, distance(p, uHand));
      gl_PointSize = aSize * uScale * uBloom * bub * (1.0 + 1.6 * vWave) / max(0.5, -mv.z);
      gl_Position = projectionMatrix * mv;
    }`;
  const PT_FRAG = `
    uniform vec3 uCore, uHalo; uniform float uExposure;
    varying float vLife, vWave, vOpa, vShape;
    void main() {
      vec2 q = gl_PointCoord - 0.5; q.y = -q.y;
      float a; vec3 col;
      if (vShape < 0.6) {                                   // soft glowing circle
        float d = length(q) * 2.0; if (d > 1.0) discard;
        float core = smoothstep(0.45, 0.0, d);
        a = pow(1.0 - d, 2.2) * 0.55 + core * 0.9; col = mix(uHalo, uCore, core);
      } else if (vShape < 0.78) {                           // triangle
        float e = min(q.y + 0.25, (0.5 - q.y - abs(q.x) * 1.7320508) * 0.5); if (e < 0.0) discard;
        a = smoothstep(0.0, 0.05, e) * 0.95; col = mix(uHalo, uCore, smoothstep(0.0, 0.18, e));
      } else if (vShape < 0.9) {                            // diamond
        float d = (abs(q.x) + abs(q.y)) * 2.0; if (d > 1.0) discard;
        a = smoothstep(1.0, 0.8, d) * 0.95; col = mix(uHalo, uCore, smoothstep(0.8, 0.2, d));
      } else {                                              // ring
        float d = length(q) * 2.0; if (d > 1.0) discard;
        a = smoothstep(0.5, 0.7, d) * (1.0 - smoothstep(0.85, 1.0, d)) * 0.95; col = uCore;
      }
      a = a * vLife * vOpa + vWave * 0.5 * a;
      gl_FragColor = vec4(col * uExposure, clamp(a, 0.0, 1.0));
    }`;

  let T, scene, camera, lines, points, grab, lineMat, ptMat, grabMat, lg, pg, gg, st;

  const rnd = (a, b) => a + Math.random() * (b - a);
  function inside(x, y, z) { return (x / RADII[0]) ** 2 + (y / RADII[1]) ** 2 + (z / RADII[2]) ** 2 <= 1; }
  const capacityFor = (ctx) => Math.round(2000 + 4000 * ctx.params.particleScale);

  function allocate(ctx) {
    const N = capacityFor(ctx);
    const SEG = N * EDGES;
    const pos = new Float32Array(N * 3), size = new Float32Array(N), nLife = new Float32Array(N * 2), rand4 = new Float32Array(N * 4);
    const lp = new Float32Array(SEG * 2 * 3), lo = new Float32Array(SEG * 2 * 3);
    const along = new Float32Array(SEG * 2), phase = new Float32Array(SEG * 2), lLife = new Float32Array(SEG * 2 * 2);
    const gpos = new Float32Array(N * 2 * 3), gAlong = new Float32Array(N * 2), gLife = new Float32Array(N * 2 * 2);
    for (let s = 0; s < SEG; s++) { along[s * 2] = 0; along[s * 2 + 1] = 1; }
    for (let i = 0; i < N; i++) {
      nLife[i * 2] = 1e9; nLife[i * 2 + 1] = -1e9; size[i] = 0.04 + 0.1 * Math.pow(Math.random(), 3);
      rand4[i * 4] = rnd(0.4, 1); rand4[i * 4 + 1] = Math.random(); rand4[i * 4 + 2] = rnd(0.5, 2.2); rand4[i * 4 + 3] = Math.random();
      gAlong[i * 2] = 0; gAlong[i * 2 + 1] = 1;
      gLife[i * 4] = 1e9; gLife[i * 4 + 1] = -1e9; gLife[i * 4 + 2] = 1e9; gLife[i * 4 + 3] = -1e9;
    }
    for (let s = 0; s < SEG; s++) { lLife[s * 4] = 1e9; lLife[s * 4 + 1] = -1e9; lLife[s * 4 + 2] = 1e9; lLife[s * 4 + 3] = -1e9; }

    const sphere = () => new T.Sphere(new T.Vector3(), 20);
    lg = new T.BufferGeometry();
    lg.setAttribute('position', new T.BufferAttribute(lp, 3));
    lg.setAttribute('aOther', new T.BufferAttribute(lo, 3));
    lg.setAttribute('aAlong', new T.BufferAttribute(along, 1));
    lg.setAttribute('aPhase', new T.BufferAttribute(phase, 1));
    lg.setAttribute('aLife', new T.BufferAttribute(lLife, 2));
    pg = new T.BufferGeometry();
    pg.setAttribute('position', new T.BufferAttribute(pos, 3));
    pg.setAttribute('aSize', new T.BufferAttribute(size, 1));
    pg.setAttribute('aLife', new T.BufferAttribute(nLife, 2));
    pg.setAttribute('aRand', new T.BufferAttribute(rand4, 4));
    gg = new T.BufferGeometry();
    gg.setAttribute('position', new T.BufferAttribute(gpos, 3));
    gg.setAttribute('aAlong', new T.BufferAttribute(gAlong, 1));
    gg.setAttribute('aLife', new T.BufferAttribute(gLife, 2));
    lg.boundingSphere = sphere(); pg.boundingSphere = sphere(); gg.boundingSphere = sphere();

    st = {
      N, SEG, pos, size, nLife, lp, lo, phase, lLife, gpos, gLife,
      birth: new Float32Array(N).fill(1e9), death: new Float32Array(N).fill(-1e9),
      counter: 0, t: 0, acc: 0, dirty: false, uploadCd: 0, angle: 0,
      wave: { c: new T.Vector3(), r: 99, amp: 0, cd: 0 },
      hand: new T.Vector3(), handU: new T.Vector3(), handTarget: new T.Vector3(), repel: 0, beatCd: 0, pushCd: 0, pushes: 0,
    };
    ctx.debug.nodes = N; ctx.debug.pushes = 0; ctx.debug.pushSize = PUSH_NB; ctx.debug.handReal = false;
  }

  const alive = (j, t) => st.birth[j] <= t && st.death[j] > t;

  // Birth a node at world time t, linked to its nearest living neighbours. `at` (optional) places it near
  // a point (used by push); otherwise it branches off a living node or seeds a new cluster.
  function spawn(t, life, at) {
    const slot = st.counter % st.N;
    if (st.death[slot] > t) return false;           // slot still alive: wait for it to age out
    let px = 0, py = 0, pz = 0, found = false;
    if (at) {
      for (let tries = 0; tries < 6 && !found; tries++) {
        const x = at.x + rnd(-0.35, 0.35), y = at.y + rnd(-0.35, 0.35), z = at.z + rnd(-0.35, 0.35);
        if (inside(x, y, z)) { px = x; py = y; pz = z; found = true; }
      }
    }
    if (!found && Math.random() < 0.65) {            // branch off a random living node
      for (let tries = 0; tries < 8 && !found; tries++) {
        const parent = Math.floor(Math.random() * st.N);
        if (!alive(parent, t)) continue;
        const d = rnd(0.2, 0.42), ang = rnd(0, 6.2832), u = rnd(-1, 1), sq = Math.sqrt(1 - u * u);
        const x = st.pos[parent * 3] + d * sq * Math.cos(ang), y = st.pos[parent * 3 + 1] + d * u, z = st.pos[parent * 3 + 2] + d * sq * Math.sin(ang);
        if (inside(x, y, z)) { px = x; py = y; pz = z; found = true; }
      }
    }
    if (!found) {                                    // or seed a new cluster anywhere inside the volume
      do { px = rnd(-RADII[0], RADII[0]); py = rnd(-RADII[1], RADII[1]); pz = rnd(-RADII[2], RADII[2]); } while (!inside(px, py, pz));
    }
    // nearest living neighbours (brute force: cheap at a few dozen births a second)
    const best = [];
    for (let j = 0; j < st.N; j++) {
      if (!alive(j, t)) continue;
      const dx = st.pos[j * 3] - px, dy = st.pos[j * 3 + 1] - py, dz = st.pos[j * 3 + 2] - pz;
      const d2 = dx * dx + dy * dy + dz * dz;
      if (d2 > MAXLEN * MAXLEN * 0.8) continue;
      if (best.length < EDGES) { best.push([d2, j]); best.sort((a, b) => a[0] - b[0]); }
      else if (d2 < best[EDGES - 1][0]) { best[EDGES - 1] = [d2, j]; best.sort((a, b) => a[0] - b[0]); }
    }
    st.pos[slot * 3] = px; st.pos[slot * 3 + 1] = py; st.pos[slot * 3 + 2] = pz;
    st.birth[slot] = t; st.death[slot] = t + life;
    st.nLife[slot * 2] = t; st.nLife[slot * 2 + 1] = t + life;
    for (let k = 0; k < 2; k++) {                    // grab line vertices (node end and hand end) share the node's life
      const v = slot * 2 + k;
      st.gpos[v * 3] = px; st.gpos[v * 3 + 1] = py; st.gpos[v * 3 + 2] = pz;
      st.gLife[v * 2] = t; st.gLife[v * 2 + 1] = t + life;
    }
    for (let e = 0; e < EDGES; e++) {
      const s = slot * EDGES + e, v = s * 2;
      const nb = best[e];
      if (!nb) { st.lLife[v * 2] = 1e9; st.lLife[v * 2 + 1] = -1e9; st.lLife[(v + 1) * 2] = 1e9; st.lLife[(v + 1) * 2 + 1] = -1e9; continue; }
      const j = nb[1], death = Math.min(t + life, st.death[j]);
      for (let k = 0; k < 2; k++) {
        const o = (v + k) * 3;
        st.lp[o] = px; st.lp[o + 1] = py; st.lp[o + 2] = pz;
        st.lo[o] = st.pos[j * 3]; st.lo[o + 1] = st.pos[j * 3 + 1]; st.lo[o + 2] = st.pos[j * 3 + 2];
        st.lLife[(v + k) * 2] = t; st.lLife[(v + k) * 2 + 1] = death;
        st.phase[v + k] = (slot * 0.618 + e * 0.37) % 1;
      }
    }
    st.counter++; st.dirty = true;
    return true;
  }

  function upload() {
    ['position', 'aOther', 'aPhase', 'aLife'].forEach((n) => { lg.getAttribute(n).needsUpdate = true; });
    ['position', 'aLife'].forEach((n) => { pg.getAttribute(n).needsUpdate = true; gg.getAttribute(n).needsUpdate = true; });
    st.dirty = false;
  }

  function build(ctx) {
    if (lines) { scene.remove(lines); scene.remove(points); scene.remove(grab); lg.dispose(); pg.dispose(); gg.dispose(); }
    allocate(ctx);
    lines = new T.LineSegments(lg, lineMat); lines.frustumCulled = false;
    grab = new T.LineSegments(gg, grabMat); grab.frustumCulled = false;
    points = new T.Points(pg, ptMat); points.frustumCulled = false;
    scene.add(lines); scene.add(grab); scene.add(points);
    // Pre-grow: backdate births so the web is already part-formed on the first frame.
    const n = Math.round(st.N * 0.55);
    for (let i = 0; i < n; i++) spawn(-LIFE * 0.9 + (LIFE * 0.9 * i) / n, LIFE);
    st.t = 0; upload();
  }

  // The hand: your mouse while it is moving, otherwise a slow wandering path through the web.
  function handTarget(ctx, t, out) {
    const p = ctx.pointer;
    if (p && p.active) {
      const dir = new T.Vector3(p.x * 2 - 1, -(p.y * 2 - 1), 0.5).unproject(camera).sub(camera.position).normalize();
      const n = camera.position.clone().normalize();                      // plane through the origin facing the camera
      const denom = dir.dot(n);
      if (Math.abs(denom) > 1e-4) {
        const k = -camera.position.dot(n) / denom;
        out.copy(camera.position).addScaledVector(dir, k);
        return true;
      }
    }
    out.set(Math.sin(t * 0.21) * RADII[0] * 0.6, Math.sin(t * 0.33 + 1) * RADII[1] * 0.6, Math.sin(t * 0.17 + 2) * RADII[2] * 0.5);
    return false;
  }

  DJV.registerScene({
    id: 'neural',
    name: 'Neural web',
    controls: [
      { id: 'density', label: 'Node density', min: 0.4, max: 1, default: 0.8 },
      { id: 'growth', label: 'Growth rate', min: 0, max: 1, default: 0.5 },
      { id: 'camera', label: 'Camera drift', min: 0, max: 1, default: 0.5 },
      { id: 'nodeSize', label: 'Node size', min: 0.4, max: 3, default: 1 },
      { id: 'spread', label: 'Network spread', min: 0.5, max: 1.6, default: 1 },
    ],
    supports: () => ({ ok: true }),

    init(ctx) {
      T = ctx.THREE;
      scene = new T.Scene();
      camera = new T.PerspectiveCamera(50, ctx.size.w / Math.max(1, ctx.size.h), 0.1, 60);
      camera.position.set(0, 0, 7.4);
      const shared = () => ({
        uTime: { value: 0 }, uAmp: { value: 0.12 }, uWaveR: { value: 99 }, uWaveAmp: { value: 0 }, uWaveC: { value: new T.Vector3() },
        uHand: { value: new T.Vector3() }, uRepel: { value: 0 }, uRepelDist: { value: 1.6 }, uExposure: { value: 1 },
      });
      const mat = (v, f, extra) => new T.ShaderMaterial({
        vertexShader: v, fragmentShader: f, transparent: true, depthTest: false, depthWrite: false,
        uniforms: Object.assign(shared(), extra),
      });
      lineMat = mat(LINE_VERT, LINE_FRAG, {
        uPulseSpeed: { value: 0.35 }, uLineAmt: { value: 0.35 }, uPulseAmt: { value: 1.2 },
        uLine: { value: new T.Vector3() }, uPulse: { value: new T.Vector3() },
      });
      grabMat = mat(GRAB_VERT, GRAB_FRAG, { uGrabDist: { value: 2 }, uGrabAmt: { value: 0.3 }, uGrab: { value: new T.Vector3() } });
      ptMat = mat(PT_VERT, PT_FRAG, {
        uScale: { value: 360 }, uBloom: { value: 1 }, uBubble: { value: 0 }, uBubbleDist: { value: 1.8 },
        uCore: { value: new T.Vector3() }, uHalo: { value: new T.Vector3() },
      });
      build(ctx);
    },

    resize(w, h) { if (camera) { camera.aspect = w / Math.max(1, h); camera.updateProjectionMatrix(); } },

    update(dt, s, look, ctx) {
      const o = ctx.options || {};
      if (capacityFor(ctx) !== st.N) build(ctx);   // quality tier changed
      const k = 0.4 + 1.2 * (s.reactivity === undefined ? 0.3 : s.reactivity);
      st.t += dt;
      const t = st.t;
      const density = o.density === undefined ? 0.8 : o.density;
      const growth = o.growth === undefined ? 0.5 : o.growth;
      const camDrift = o.camera === undefined ? 0.5 : o.camera;
      const mid = Math.min(1.5, s.mid * k), bass = Math.min(1.5, s.bass * k), treb = Math.min(1.5, s.treble * k);
      const onset = s.onset * k;

      // Camera first: the hand's ray needs the current view.
      st.angle += dt * (0.015 + 0.07 * camDrift);
      const radius = 7.4 * (1 - 0.16 * s.swell);
      camera.position.set(Math.sin(st.angle) * radius, 0.9 * Math.sin(st.angle * 0.6), Math.cos(st.angle) * radius);
      camera.lookAt(0, 0, 0);
      camera.updateMatrixWorld(true);

      // Spread: the stored network keeps its own coordinates; the whole of it is stretched on screen, so turning the
      // slider morphs it smoothly (1.5 takes all the screen). Depth stretches less, so nothing swells into the lens.
      const spreadTarget = o.spread === undefined ? 1 : o.spread;
      st.spread = st.spread === undefined ? spreadTarget : st.spread + (spreadTarget - st.spread) * Math.min(1, dt * 3);
      const sz = 1 + (st.spread - 1) * 0.4;
      [lines, points, grab].forEach((m) => { if (m) m.scale.set(st.spread, st.spread, sz); });
      ctx.debug.spread = st.spread;

      // Hand, eased so a mouse jump glides. It lives in screen-space coordinates; the network's own are divided by the spread.
      ctx.debug.handReal = handTarget(ctx, t, st.handTarget);
      st.hand.lerp(st.handTarget, Math.min(1, dt * 7));
      st.handU.copy(st.hand).divideScalar(st.spread);

      // Growth: births per second keep the living population near density * capacity.
      const life = LIFE / (0.4 + 1.2 * growth);
      st.acc += dt * (st.N * density / life) * (1 + 0.8 * mid);
      let births = 0;
      while (st.acc >= 1 && births < 12) { st.acc -= 1; if (spawn(t, life)) births++; else break; }
      if (st.acc > 4) st.acc = 4;

      // push: a strong beat births PUSH_NB nodes at the hand.
      st.pushCd -= dt;
      if (onset > 0.34 && st.pushCd <= 0) {
        st.pushCd = 0.7;
        for (let i = 0; i < PUSH_NB; i++) spawn(t, life, st.handU);
        st.pushes++; ctx.debug.pushes = st.pushes;
      }
      st.uploadCd -= dt;
      if (st.dirty && st.uploadCd <= 0) { upload(); st.uploadCd = 0.2; }

      // repulse: a beat gives a short envelope (about 0.6 s); bass sets the strength.
      st.beatCd -= dt;
      if (onset > 0.3 && st.beatCd <= 0) { st.beatCd = 0.35; st.repel = 1; }
      st.repel = Math.max(0, st.repel - dt / 0.6);

      // Shock-shell from a beat.
      const w = st.wave;
      w.cd -= dt; w.r += dt * (3.2 + 2 * bass); w.amp = Math.max(0, w.amp - dt * 0.35);
      if (onset > 0.4 && w.cd <= 0) {
        w.cd = 0.9; w.r = 0; w.amp = Math.min(1.2, 0.6 + 0.6 * onset);
        let tries = 0, j;
        do { j = Math.floor(Math.random() * st.N); tries++; } while (!alive(j, t) && tries < 20);
        if (alive(j, t)) w.c.set(st.pos[j * 3], st.pos[j * 3 + 1], st.pos[j * 3 + 2]);
      }

      const additive = look.additive;
      lineMat.blending = ptMat.blending = grabMat.blending = additive ? T.AdditiveBlending : T.NormalBlending;
      const mats = [lineMat.uniforms, ptMat.uniforms, grabMat.uniforms];
      const amp = 0.1 + 0.12 * mid;
      mats.forEach((u) => {
        u.uTime.value = t; u.uAmp.value = amp;
        u.uWaveR.value = w.r; u.uWaveAmp.value = w.amp; u.uWaveC.value.copy(w.c);
        u.uHand.value.copy(st.handU);
        u.uRepel.value = st.repel * Math.min(1.2, 0.5 + 0.6 * bass);
        u.uExposure.value = look.exposure;
      });
      const u = lineMat.uniforms, p = ptMat.uniforms, g = grabMat.uniforms;
      u.uPulseSpeed.value = 0.25 + 0.4 * s.energy;
      p.uScale.value = ctx.size.h * 0.5 * (o.nodeSize === undefined ? 1 : o.nodeSize);
      ctx.debug.pointScale = p.uScale.value;
      p.uBloom.value = 1 + 0.5 * s.swell + 0.2 * bass;
      p.uBubble.value = 0.3 + 0.9 * Math.min(1, treb);                // bubble: treble swells the nodes by the hand
      g.uGrabDist.value = 2.0 + 1.0 * s.swell;
      g.uGrabAmt.value = 0.12 + 0.45 * Math.min(1, mid);               // grab: the mids draw lines to the hand
      const r = look.ramp, acc = look.accentColor, am = look.accentAmount;
      const mixc = (c) => [c[0] + (acc[0] - c[0]) * am * 0.6, c[1] + (acc[1] - c[1]) * am * 0.6, c[2] + (acc[2] - c[2]) * am * 0.6];
      if (additive) {
        const l = mixc(r[2]), pu = mixc(r[4]), c = mixc(r[3]);
        u.uLine.value.set(l[0], l[1], l[2]); u.uPulse.value.set(pu[0], pu[1], pu[2]);
        u.uLineAmt.value = 0.2; u.uPulseAmt.value = 0.9;
        p.uCore.value.set(pu[0], pu[1], pu[2]); p.uHalo.value.set(c[0], c[1], c[2]);
        g.uGrab.value.set(pu[0], pu[1], pu[2]);
      } else {
        const l = r[0], pu = mixc(r[1]), c = mixc(r[2]);
        u.uLine.value.set(l[0], l[1], l[2]); u.uPulse.value.set(pu[0], pu[1], pu[2]);
        u.uLineAmt.value = 0.5; u.uPulseAmt.value = 0.9;
        p.uCore.value.set(r[0][0], r[0][1], r[0][2]); p.uHalo.value.set(c[0], c[1], c[2]);
        g.uGrab.value.set(pu[0], pu[1], pu[2]);
      }
      this._bg = look.bg;
    },

    render(ctx, target) {
      const bg = this._bg || [0, 0, 0];
      // The clear colour is encoded for the screen (sRGB) but stored raw in a render target.
      ctx.renderer.setClearColor(new T.Color().setRGB(bg[0], bg[1], bg[2], target ? T.LinearSRGBColorSpace : T.SRGBColorSpace), 1);
      ctx.renderer.setRenderTarget(target || null);
      ctx.renderer.clear();
      ctx.renderer.render(scene, camera);
      ctx.renderer.setClearColor(0x000000, 1);
    },

    dispose() {
      if (lg) lg.dispose(); if (pg) pg.dispose(); if (gg) gg.dispose();
      if (lineMat) lineMat.dispose(); if (ptMat) ptMat.dispose(); if (grabMat) grabMat.dispose();
      lg = pg = gg = lineMat = ptMat = grabMat = lines = points = grab = scene = camera = st = null;
    },
  });
})();
