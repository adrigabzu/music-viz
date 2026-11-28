(function (root) {
  'use strict';
  const DJV = root.DJV;

  // The wide view: `scale` is half the shorter screen side in complex-plane units, so the whole set shows.
  const WIDE = { cx: -0.55, cy: 0, scale: 1.45 };

  // An endless zoom needs a loop that closes on itself. The Mandelbrot set holds small copies of itself
  // ("minibrots"). If c_main = lambda * (c - ck) maps the neighbourhood of a minibrot centre ck onto the whole
  // set, then zooming from the wide view into that minibrot ends on a picture that looks like the wide view
  // again, and the next dive can start there with no visible step. lambda (modulus L, angle phi) was found by
  // matching the set's interior against each copy (overlap 0.92 to 0.96; tests/fractalpath.test.js re-checks it
  // by rendering). These four were picked from a scan of copies in the upper half of the set because the dive to
  // each one passes through dense spiral terrain (the cleft between the cardioid and the bulbs), which is what
  // gives the picture its filigree. `period` is the copy's period: escape counts there are about period times
  // larger, so colour counts are scaled by 1/period over the last e-fold of the dive.
  const LOOPS = [
    { id: 'valley', period: 9, ck: [-0.10546993816740449, 0.92399952377533379], L: 435.112, phi: 1.725 },
    { id: 'cleft', period: 8, ck: [0.022860533259551664, 0.81366991823463219], L: 1701.647, phi: 5.24 },
    { id: 'coast', period: 9, ck: [-0.92259048806905608, 0.31056692683033466], L: 2103.473, phi: 4.2456 },
    { id: 'garland', period: 7, ck: [-1.0281938524548175, 0.36137651711856172], L: 1029.2, phi: 3.4442 },
  ];

  const L_WIDE = Math.log(WIDE.scale);
  const IN_RATE = 0.07;      // e-folds per second: the view doubles roughly every 10 s
  const TAU_V = 0.4;         // velocity smoothing, so a beat thumps and eases rather than jerks
  const TAU_KICK = 0.15;
  const DISSOLVE = 0.5;      // the last half e-fold of a loop (about 7 s) dissolves into the next

  const num = (v, d) => (typeof v === 'number' && Number.isFinite(v) ? v : d);
  const clamp = (x, lo, hi) => (x < lo ? lo : x > hi ? hi : x);
  const smooth = (x) => { x = clamp(x, 0, 1); return x * x * (3 - 2 * x); };
  const cmul = (a, b) => [a[0] * b[0] - a[1] * b[1], a[0] * b[1] + a[1] * b[0]];
  const rot = (v, t) => { const c = Math.cos(t), s = Math.sin(t); return [c * v[0] - s * v[1], s * v[0] + c * v[1]]; };

  LOOPS.forEach((l) => {
    l.lambda = [l.L * Math.cos(l.phi), l.L * Math.sin(l.phi)];
    l.span = Math.log(l.L);                                  // e-folds from the wide view to the copy
    l.thetaEnd = -l.phi;
    // where the minibrot centre sits on screen: at the start, and at the end (where the whole set's centre sits)
    l.o0 = [(l.ck[0] - WIDE.cx) / WIDE.scale, (l.ck[1] - WIDE.cy) / WIDE.scale];
    l.oEnd = [-WIDE.cx / WIDE.scale, -WIDE.cy / WIDE.scale];
  });

  // The view a loop shows at progress u (0..1). `a` is the dive into the minibrot; `b` is the same picture drawn
  // on the whole set (lambda maps one onto the other), the dissolve partner. g is a global turn added to both.
  function viewAt(k, u, g) {
    const l = LOOPS[k];
    u = clamp(num(u, 0), 0, 1); g = num(g, 0);
    const scale = Math.exp(L_WIDE - u * l.span), s = smooth(u);
    const theta = l.thetaEnd * s + 0.08 * Math.sin(2 * Math.PI * u);
    const o = [l.o0[0] + (l.oEnd[0] - l.o0[0]) * s, l.o0[1] + (l.oEnd[1] - l.o0[1]) * s];
    const ro = rot(o, theta);
    const ca = [l.ck[0] - ro[0] * scale, l.ck[1] - ro[1] * scale];
    const cb = cmul(l.lambda, [ca[0] - l.ck[0], ca[1] - l.ck[1]]);
    return {
      a: { cx: ca[0], cy: ca[1], scale, angle: theta + g },
      b: { cx: cb[0], cy: cb[1], scale: scale * l.L, angle: theta + g + l.phi },
      depth: u,
      nuA: Math.pow(1 / l.period, smooth((u * l.span - (l.span - 2 * DISSOLVE)) / (2 * DISSOLVE))),
    };
  }

  // The camera for the Mandelbrot scene: an endless dive. It zooms into one minibrot, dissolves into the same
  // picture seen on the whole set, and carries on zooming into the next. It never zooms out. Beats thump the
  // zoom forward, section events push it, and the colour phase flows on its own. Pure maths: no GPU, no clock.
  function create(cfg) {
    const rng = (cfg && cfg.rng) || Math.random;
    let k = Math.floor(rng() * LOOPS.length) % LOOPS.length;
    let u = 0, n = 0, base = 0, vel = 0, kick = 0, surge = 0, g = 0, phase = 0;

    function update(dt, sig, opts) {
      dt = clamp(num(dt, 0), 0, 0.1);
      sig = sig || {}; opts = opts || {};
      const onset = clamp(num(sig.onset, 0), 0, 1), energy = clamp(num(sig.energy, 0), 0, 1.5);
      const swell = clamp(num(sig.swell, 0), 0, 1);
      const zoom = clamp(num(opts.zoom, 1), 0, 4), flow = clamp(num(opts.flow, 1), 0, 4);

      kick += (onset - kick) * (1 - Math.exp(-dt / TAU_KICK));
      surge *= Math.exp(-dt / 1.6);
      if (sig.section) surge = Math.min(2, surge + 1);

      const boost = 1 + 0.5 * energy + 3 * kick + 3 * surge;
      vel += (IN_RATE * zoom * boost - vel) * (1 - Math.exp(-dt / TAU_V));

      u += (vel * dt) / LOOPS[k].span;
      if (u >= 1) {                                   // the seam: the dissolve has finished, start the next dive
        const over = (u - 1) * LOOPS[k].span;
        base += LOOPS[k].span; n++;
        const prev = k;
        for (let i = 0; i < 8 && k === prev; i++) k = Math.floor(rng() * LOOPS.length) % LOOPS.length;
        if (k === prev) k = (k + 1) % LOOPS.length;
        u = over / LOOPS[k].span;
      }

      g += dt * (0.012 + 0.05 * swell) * (0.5 + 0.5 * Math.max(zoom, 0.25));
      phase = (phase + dt * flow * (0.02 + 0.05 * Math.min(energy, 1))) % 1;

      const l = LOOPS[k], v = viewAt(k, u, g);
      const mix = smooth(((u * l.span) - (l.span - DISSOLVE)) / DISSOLVE);
      return {
        cx: v.a.cx, cy: v.a.cy, scale: v.a.scale, angle: v.a.angle,
        a: v.a, b: v.b, mix, nuA: v.nuA, phase, depth: v.depth,
        total: base + u * l.span, loop: l.id, n,
      };
    }

    return { update };
  }

  DJV.fractalpath = { create, viewAt, WIDE, LOOPS };
})(globalThis);
