(function () {
  'use strict';

  // Murmuration graph: a 3D flock (separation, alignment, cohesion, a roving roost) whose neighbours are
  // joined by lines that fade with distance, as in particles.js, so the flock draws its own web. Bass pulls
  // the flock tight, treble scatters it, swell widens the roost, and the mouse (while it moves) parts the
  // flock like a hand through starlings. Neighbours come from the CPU spatial grid.

  const MAXLINKS = 4;                  // links drawn per boid
  const ROOST = [5.2, 2.9, 2.9];       // the space the roost wanders in
  const SEP = 0.16;                    // personal space

  const LINE_VERT = `
    attribute float aAlpha;
    varying float vAlpha;
    void main() { vAlpha = aAlpha; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`;
  const LINE_FRAG = `
    uniform vec3 uCol; uniform float uExposure, uAmt;
    varying float vAlpha;
    void main() { gl_FragColor = vec4(uCol * uExposure, clamp(vAlpha * uAmt, 0.0, 1.0)); }`;
  const PT_VERT = `
    attribute float aHeat;
    uniform float uScale, uSize;
    varying float vHeat;
    void main() {
      vec4 mv = modelViewMatrix * vec4(position, 1.0);
      vHeat = aHeat;
      gl_PointSize = uScale * uSize * (0.6 + 0.9 * aHeat) / max(0.5, -mv.z);
      gl_Position = projectionMatrix * mv;
    }`;
  const PT_FRAG = `
    uniform vec3 uCool, uHot; uniform float uExposure, uAlpha;
    varying float vHeat;
    void main() {
      float d = length(gl_PointCoord - 0.5) * 2.0; if (d > 1.0) discard;
      float core = smoothstep(0.5, 0.0, d);
      vec3 col = mix(uCool, uHot, clamp(vHeat * 1.3, 0.0, 1.0));
      gl_FragColor = vec4(col * uExposure, clamp((pow(1.0 - d, 1.8) * 0.6 + core * 0.7) * uAlpha, 0.0, 1.0));
    }`;

  let T, scene, camera, lines, points, lineMat, ptMat, lg, pg, grid, st;

  const rnd = (a, b) => a + Math.random() * (b - a);
  const capacityFor = (ctx) => Math.round(1500 + 1500 * ctx.params.particleScale);

  function allocate(ctx) {
    const N = capacityFor(ctx);
    const pos = new Float32Array(N * 3), vel = new Float32Array(N * 3), heat = new Float32Array(N);
    for (let i = 0; i < N; i++) {
      const a = rnd(0, 6.2832), u = rnd(-1, 1), sq = Math.sqrt(1 - u * u), r = 1.6 * Math.cbrt(Math.random());
      pos[i * 3] = r * sq * Math.cos(a); pos[i * 3 + 1] = r * u * 0.8; pos[i * 3 + 2] = r * sq * Math.sin(a);
      const b = rnd(0, 6.2832);
      vel[i * 3] = Math.cos(b) * 0.9; vel[i * 3 + 1] = rnd(-0.2, 0.2); vel[i * 3 + 2] = Math.sin(b) * 0.9;
    }
    const maxSeg = N * MAXLINKS;
    const lpos = new Float32Array(maxSeg * 2 * 3), lalpha = new Float32Array(maxSeg * 2);
    pg = new T.BufferGeometry();
    pg.setAttribute('position', new T.BufferAttribute(pos, 3).setUsage(T.DynamicDrawUsage));
    pg.setAttribute('aHeat', new T.BufferAttribute(heat, 1).setUsage(T.DynamicDrawUsage));
    lg = new T.BufferGeometry();
    lg.setAttribute('position', new T.BufferAttribute(lpos, 3).setUsage(T.DynamicDrawUsage));
    lg.setAttribute('aAlpha', new T.BufferAttribute(lalpha, 1).setUsage(T.DynamicDrawUsage));
    lg.setDrawRange(0, 0);
    pg.boundingSphere = new T.Sphere(new T.Vector3(), 30); lg.boundingSphere = new T.Sphere(new T.Vector3(), 30);
    grid = DJV.spatialGrid.create(0.5);
    st = {
      N, pos, vel, heat, lpos, lalpha, nb: [], t: 0, angle: 0, spreadCd: 0, scatter: 0, frame: 0,
      acc: new Float32Array(N * 3), partners: new Int32Array(N * MAXLINKS), pcount: new Uint8Array(N),
      roost: new T.Vector3(), hand: new T.Vector3(), handOn: false, n: N,
    };
    ctx.debug.boids = N; ctx.debug.spread = 0;
  }

  function build(ctx) {
    if (lines) { scene.remove(lines); scene.remove(points); lg.dispose(); pg.dispose(); }
    allocate(ctx);
    lines = new T.LineSegments(lg, lineMat); lines.frustumCulled = false;
    points = new T.Points(pg, ptMat); points.frustumCulled = false;
    scene.add(lines); scene.add(points);
  }

  // The camera's own basis (right, up, and forward = the negative of its back axis) for keeping the flock in the picture.
  function viewOf(cam) {
    const e = cam.matrixWorld.elements;
    return DJV.frustumKeep.makeView([e[12], e[13], e[14]], [e[0], e[1], e[2]], [e[4], e[5], e[6]], [-e[8], -e[9], -e[10]], cam.fov, cam.aspect);
  }

  // One flock step. dt is clamped by the caller. The neighbour search is staggered: each boid refreshes its
  // flocking accelerations and link partners every third frame (a third of the flock per frame); roost pull,
  // scatter, the mouse and integration run for every boid every frame, and link endpoints and opacity are
  // recomputed from current positions every frame, so nothing looks stale.
  function step(dt, s, o, k, radii, view) {
    const { pos, vel, heat, nb, acc, partners, pcount } = st;
    const n = st.n;
    const cohesion = (o.cohesion === undefined ? 0.5 : o.cohesion) + 0.55 * Math.min(1.2, s.bass * k);   // bass tightens
    st.scatter += ((Math.min(1.2, s.treble * k)) - st.scatter) * Math.min(1, dt * 4);                      // treble scatters
    const linkR = o.linkRadius === undefined ? 0.3 : o.linkRadius;
    const R = Math.max(0.42, linkR);
    const phase = st.frame % 3; st.frame++;
    grid.rebuild(pos, n);
    const vmax = 1.5 + 1.1 * s.energy, vmin = 0.55;
    // roost wanders on a Lissajous path; swell widens it
    const rt = st.t * 0.19, wide = 1 + 0.25 * s.swell;
    st.roost.set(Math.sin(rt) * ROOST[0] * 0.55 * wide, Math.sin(rt * 1.31 + 1) * ROOST[1] * 0.5 * wide, Math.sin(rt * 0.77 + 2) * ROOST[2] * 0.5 * wide);
    const rx = st.roost.x, ry = st.roost.y, rz = st.roost.z;
    const hx = st.hand.x, hy = st.hand.y, hz = st.hand.z;
    const r2link = linkR * linkR;
    let segs = 0, cx = 0, cy = 0, cz = 0;

    for (let i = 0; i < n; i++) {
      const i3 = i * 3;
      const px = pos[i3], py = pos[i3 + 1], pz = pos[i3 + 2];

      if (i % 3 === phase) {                    // refresh this boid's neighbour-dependent accelerations and link partners
        const c = grid.neighbours(i, R, nb);
        let ax = 0, ay = 0, az = 0, sx = 0, sy = 0, sz = 0, mx = 0, my = 0, mz = 0, m = 0, links = 0;
        for (let q = 0; q < c; q++) {
          const j = nb[q], j3 = j * 3;
          const dx = pos[j3] - px, dy = pos[j3 + 1] - py, dz = pos[j3 + 2] - pz;
          const d2 = dx * dx + dy * dy + dz * dz;
          if (d2 < 0.3 * 0.3 + 0.001) {         // perception radius
            m++; ax += vel[j3]; ay += vel[j3 + 1]; az += vel[j3 + 2]; mx += dx; my += dy; mz += dz;
            if (d2 < SEP * SEP && d2 > 1e-6) { const f = 1 / d2; sx -= dx * f * 0.02; sy -= dy * f * 0.02; sz -= dz * f * 0.02; }
          }
          if (j > i && links < MAXLINKS && d2 < r2link) partners[i * MAXLINKS + links++] = j;
        }
        pcount[i] = links;
        let fx = sx * 30, fy = sy * 30, fz = sz * 30;    // per-second accelerations (the old terms divided by dt)
        if (m > 0) {
          const inv = 1 / m, ka = 0.9, kc = cohesion * 0.6;
          fx += (ax * inv - vel[i3]) * ka + mx * inv * kc;
          fy += (ay * inv - vel[i3 + 1]) * ka + my * inv * kc;
          fz += (az * inv - vel[i3 + 2]) * ka + mz * inv * kc;
        }
        acc[i3] = fx; acc[i3 + 1] = fy; acc[i3 + 2] = fz;
        heat[i] += (Math.min(1, c / 22) - heat[i]) * 0.3;
      }

      // links to the stored partners, drawn from current positions: opacity falls with distance
      for (let l = 0, pc = pcount[i]; l < pc; l++) {
        const j = partners[i * MAXLINKS + l], j3 = j * 3;
        if (j >= n) continue;
        const dx = pos[j3] - px, dy = pos[j3 + 1] - py, dz = pos[j3 + 2] - pz, d2 = dx * dx + dy * dy + dz * dz;
        if (d2 >= r2link) continue;
        const a = 1 - Math.sqrt(d2) / linkR, o6 = segs * 6;
        st.lpos[o6] = px; st.lpos[o6 + 1] = py; st.lpos[o6 + 2] = pz;
        st.lpos[o6 + 3] = pos[j3]; st.lpos[o6 + 4] = pos[j3 + 1]; st.lpos[o6 + 5] = pos[j3 + 2];
        st.lalpha[segs * 2] = a; st.lalpha[segs * 2 + 1] = a;
        segs++;
      }

      let fx = acc[i3] * dt, fy = acc[i3 + 1] * dt, fz = acc[i3 + 2] * dt;
      // pulled towards the roost, held inside the space
      fx += (rx - px) * 0.32 * dt; fy += (ry - py) * 0.32 * dt; fz += (rz - pz) * 0.32 * dt;
      const e = (px / radii[0]) ** 2 + (py / radii[1]) ** 2 + (pz / radii[2]) ** 2;
      if (e > 1) { const w = (e - 1) * 1.6 * dt; fx -= px * w; fy -= py * w; fz -= pz * w; }
      // treble scatters: a jitter plus a push away from the roost
      if (st.scatter > 0.05) {
        const sc = st.scatter * dt * 4.5;
        fx += (Math.random() - 0.5) * sc * 1.6 + (px - rx) * 0.4 * sc; fy += (Math.random() - 0.5) * sc * 1.6 + (py - ry) * 0.4 * sc; fz += (Math.random() - 0.5) * sc * 1.6 + (pz - rz) * 0.4 * sc;
      }
      // the mouse parts the flock
      if (st.handOn) {
        const dx = px - hx, dy = py - hy, dz = pz - hz, d2 = dx * dx + dy * dy + dz * dz;
        if (d2 < 1.6 * 1.6) { const d = Math.sqrt(d2) + 0.001, w = (1 - d / 1.6) * 9 * dt; fx += dx / d * w; fy += dy / d * w; fz += dz / d * w; }
      }
      let vx = vel[i3] + fx, vy = vel[i3 + 1] + fy, vz = vel[i3 + 2] + fz;
      const sp = Math.sqrt(vx * vx + vy * vy + vz * vz) + 1e-6;
      const target = Math.min(vmax, Math.max(vmin, sp));
      vx *= target / sp; vy *= target / sp; vz *= target / sp;
      vel[i3] = vx; vel[i3 + 1] = vy; vel[i3 + 2] = vz;
      pos[i3] = px + vx * dt; pos[i3 + 1] = py + vy * dt; pos[i3 + 2] = pz + vz * dt;
      if (view) DJV.frustumKeep.keep(pos, vel, i3, view, dt);   // always in the picture, whatever the camera angle or aspect
      cx += pos[i3]; cy += pos[i3 + 1]; cz += pos[i3 + 2];
    }
    st.cx = cx / n; st.cy = cy / n; st.cz = cz / n;
    lg.setDrawRange(0, segs * 2);
    pg.setDrawRange(0, n);
    pg.getAttribute('position').needsUpdate = true; pg.getAttribute('aHeat').needsUpdate = true;
    lg.getAttribute('position').needsUpdate = true; lg.getAttribute('aAlpha').needsUpdate = true;
  }

  DJV.registerScene({
    id: 'murmuration',
    name: 'Murmuration graph',
    controls: [
      { id: 'flockSize', label: 'Flock size', min: 0.5, max: 1, default: 1 },
      { id: 'linkRadius', label: 'Link radius', min: 0.15, max: 0.5, default: 0.3 },
      { id: 'cohesion', label: 'Cohesion', min: 0, max: 1, default: 0.5 },
      { id: 'nodeSize', label: 'Node size', min: 0.4, max: 3, default: 1 },
    ],
    supports: () => ({ ok: true }),

    init(ctx) {
      T = ctx.THREE;
      scene = new T.Scene();
      camera = new T.PerspectiveCamera(50, ctx.size.w / Math.max(1, ctx.size.h), 0.1, 60);
      camera.position.set(0, 0, 7.6);
      lineMat = new T.ShaderMaterial({
        vertexShader: LINE_VERT, fragmentShader: LINE_FRAG, transparent: true, depthTest: false, depthWrite: false,
        uniforms: { uCol: { value: new T.Vector3() }, uExposure: { value: 1 }, uAmt: { value: 0.3 } },
      });
      ptMat = new T.ShaderMaterial({
        vertexShader: PT_VERT, fragmentShader: PT_FRAG, transparent: true, depthTest: false, depthWrite: false,
        uniforms: {
          uScale: { value: 360 }, uSize: { value: 0.045 }, uCool: { value: new T.Vector3() }, uHot: { value: new T.Vector3() },
          uExposure: { value: 1 }, uAlpha: { value: 1 },
        },
      });
      build(ctx);
      camera.lookAt(0, 0, 0); camera.updateMatrixWorld(true);
      const first = viewOf(camera);
      for (let i = 0; i < 60; i++) step(1 / 30, { bass: 0.3, treble: 0.1, energy: 0.4, swell: 0 }, {}, 1, ROOST, first);
    },

    resize(w, h) { if (camera) { camera.aspect = w / Math.max(1, h); camera.updateProjectionMatrix(); } },

    update(dt, s, look, ctx) {
      const o = ctx.options || {};
      if (capacityFor(ctx) !== st.N) build(ctx);
      const k = 0.4 + 1.2 * (s.reactivity === undefined ? 0.3 : s.reactivity);
      const h = Math.min(dt, 1 / 30);
      st.t += h;
      st.n = Math.max(200, Math.round(st.N * (o.flockSize === undefined ? 1 : o.flockSize)));
      ctx.debug.boids = st.N;

      st.angle += h * 0.03;
      camera.position.set(Math.sin(st.angle) * 7.0, 0.6 * Math.sin(st.angle * 0.7), Math.cos(st.angle) * 7.0);
      camera.lookAt(0, 0, 0);
      camera.updateMatrixWorld(true);

      // The mouse, projected onto the plane through the origin that faces the camera.
      const p = ctx.pointer;
      st.handOn = !!(p && p.active);
      if (st.handOn) {
        const dir = new T.Vector3(p.x * 2 - 1, -(p.y * 2 - 1), 0.5).unproject(camera).sub(camera.position).normalize();
        const nrm = camera.position.clone().normalize(), denom = dir.dot(nrm);
        if (Math.abs(denom) > 1e-4) st.hand.copy(camera.position).addScaledVector(dir, -camera.position.dot(nrm) / denom);
        else st.handOn = false;
      }

      step(h, s, o, k, ROOST, viewOf(camera));

      st.spreadCd -= h;
      if (st.spreadCd <= 0) {             // mean distance from the flock's centre (a debug and test aid)
        st.spreadCd = 0.25;
        let sum = 0, cnt = 0;
        for (let i = 0; i < st.n; i += 5) {
          const dx = st.pos[i * 3] - st.cx, dy = st.pos[i * 3 + 1] - st.cy, dz = st.pos[i * 3 + 2] - st.cz;
          sum += Math.sqrt(dx * dx + dy * dy + dz * dz); cnt++;
        }
        ctx.debug.spread = sum / Math.max(1, cnt);
        // share of the flock outside the picture (a test aid): projected with the camera's own basis
        const e = camera.matrixWorld.elements, th = Math.tan((camera.fov * Math.PI) / 360), ta = th * camera.aspect;
        let off = 0, tot = 0;
        for (let i = 0; i < st.n; i += 3) {
          const dx = st.pos[i * 3] - e[12], dy = st.pos[i * 3 + 1] - e[13], dz = st.pos[i * 3 + 2] - e[14];
          const zc = -(dx * e[8] + dy * e[9] + dz * e[10]), xc = dx * e[0] + dy * e[1] + dz * e[2], yc = dx * e[4] + dy * e[5] + dz * e[6];
          if (zc <= 0.1 || Math.abs(xc) > zc * ta || Math.abs(yc) > zc * th) off++;
          tot++;
        }
        ctx.debug.offscreen = off / Math.max(1, tot);
      }

      const additive = look.additive;
      lineMat.blending = ptMat.blending = additive ? T.AdditiveBlending : T.NormalBlending;
      const r = look.ramp, acc = look.accentColor, am = look.accentAmount;
      const mixc = (c) => [c[0] + (acc[0] - c[0]) * am * 0.5, c[1] + (acc[1] - c[1]) * am * 0.5, c[2] + (acc[2] - c[2]) * am * 0.5];
      const lu = lineMat.uniforms, pu = ptMat.uniforms;
      lu.uExposure.value = pu.uExposure.value = look.exposure;
      pu.uScale.value = ctx.size.h * 0.5;
      const nodeSize = o.nodeSize === undefined ? 1 : o.nodeSize;
      pu.uSize.value = (0.085 + 0.03 * s.swell) * nodeSize;
      ctx.debug.nodeSize = nodeSize;
      if (additive) {
        const l = mixc(r[2]), cool = mixc(r[2]), hot = mixc(r[4]);
        lu.uCol.value.set(l[0], l[1], l[2]); lu.uAmt.value = 0.42;
        pu.uCool.value.set(cool[0], cool[1], cool[2]); pu.uHot.value.set(hot[0], hot[1], hot[2]); pu.uAlpha.value = 0.9;
      } else {
        const l = r[0], cool = r[1], hot = mixc(r[0]);
        lu.uCol.value.set(l[0], l[1], l[2]); lu.uAmt.value = 0.5;
        pu.uCool.value.set(cool[0], cool[1], cool[2]); pu.uHot.value.set(hot[0], hot[1], hot[2]); pu.uAlpha.value = 0.85;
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
      if (lg) lg.dispose(); if (pg) pg.dispose();
      if (lineMat) lineMat.dispose(); if (ptMat) ptMat.dispose();
      lg = pg = lineMat = ptMat = lines = points = scene = camera = st = grid = null;
    },
  });
})();
