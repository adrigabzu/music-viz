(function (root) {
  'use strict';
  const DJV = root.DJV;

  // The wide view: `scale` is half the shorter screen side in complex-plane units, so the whole set shows.
  const WIDE = { cx: -0.55, cy: 0, scale: 1.45 };

  // Places worth zooming into. minScale is how deep each one goes: float32 holds about 7 digits, so
  // nothing goes below 3e-4 (a pixel then still spans several float steps).
  const POIS = [
    { id: 'seahorse', cx: -0.743643887037151, cy: 0.13182590420533, minScale: 6e-4 },
    { id: 'double-spiral', cx: -0.10109636384562, cy: 0.95628651080914, minScale: 6e-4 },
    { id: 'mini-brot', cx: -1.7548776662466927, cy: 0, minScale: 1.2e-3 },
    { id: 'spiral-tail', cx: -0.7746806106269039, cy: -0.1374168856037867, minScale: 8e-4 },
    { id: 'valley', cx: -0.745428, cy: 0.113009, minScale: 4e-4 },
  ];

  const L_WIDE = Math.log(WIDE.scale);
  const IN_RATE = 0.06;      // e-folds per second heading in: the view doubles roughly every 11 s
  const OUT_RATE = 0.3;      // and comes back out about five times faster
  const TAU_V = 0.4;         // velocity smoothing, so turnarounds and thumps are never a jerk
  const TAU_KICK = 0.15;

  const num = (v, d) => (typeof v === 'number' && Number.isFinite(v) ? v : d);
  const clamp = (x, lo, hi) => (x < lo ? lo : x > hi ? hi : x);
  const smooth = (x) => { x = clamp(x, 0, 1); return x * x * (3 - 2 * x); };

  // The camera journey for the Mandelbrot scene. It zooms into one point of interest, turns around at that
  // point's own depth (or earlier, when a section event lands deep in), returns to the wide view, then
  // chooses another point. Beats thump the zoom forward, section events push it, and the colour phase
  // flows on its own. Pure maths: no GPU, no clock.
  function create(cfg) {
    const rng = (cfg && cfg.rng) || Math.random;
    const pois = (cfg && cfg.pois) || POIS;
    let poi = Math.floor(rng() * pois.length) % pois.length;
    let L = L_WIDE, vel = 0, heading = 'in';
    let kick = 0, surge = 0, angle = 0, phase = 0;

    const lMin = () => Math.log(pois[poi].minScale);

    function update(dt, sig, opts) {
      dt = clamp(num(dt, 0), 0, 0.1);
      sig = sig || {}; opts = opts || {};
      const onset = clamp(num(sig.onset, 0), 0, 1), energy = clamp(num(sig.energy, 0), 0, 1.5);
      const swell = clamp(num(sig.swell, 0), 0, 1);
      const zoom = clamp(num(opts.zoom, 1), 0, 4), flow = clamp(num(opts.flow, 1), 0, 4);

      kick += (onset - kick) * (1 - Math.exp(-dt / TAU_KICK));
      surge *= Math.exp(-dt / 1.6);

      const depthNow = (L_WIDE - L) / (L_WIDE - lMin());
      if (sig.section) {
        if (heading === 'in' && depthNow >= 0.5) heading = 'out';
        else surge = Math.min(2, surge + 1);
      }

      const boost = 1 + 0.5 * energy + 3 * kick + 3 * surge;
      let target;
      if (heading === 'in') {
        const arrive = 0.15 + 0.85 * smooth((L - lMin()) / 0.8);        // ease in to the deepest point
        target = -IN_RATE * zoom * boost * arrive;
      } else {
        const leave = 0.3 + 0.7 * smooth((L - lMin()) / 0.8);           // ease out of it
        target = OUT_RATE * Math.max(zoom, 0.25) * leave * (1 + 0.5 * energy);
      }
      vel += (target - vel) * (1 - Math.exp(-dt / TAU_V));
      L = clamp(L + vel * dt, lMin(), L_WIDE);

      if (heading === 'in' && L <= lMin() + 0.1) heading = 'out';
      else if (heading === 'out' && L >= L_WIDE - 1e-3) {
        const prev = poi;
        for (let i = 0; i < 8 && poi === prev; i++) poi = Math.floor(rng() * pois.length) % pois.length;
        if (poi === prev) poi = (poi + 1) % pois.length;
        heading = 'in'; vel = 0; L = L_WIDE;
      }

      angle += dt * (0.012 + 0.05 * swell) * (0.5 + 0.5 * Math.max(zoom, 0.25));
      phase = (phase + dt * flow * (0.02 + 0.05 * Math.min(energy, 1))) % 1;

      const scale = Math.exp(L);
      const p = pois[poi], r = Math.pow(scale / WIDE.scale, 1.4);   // target drifts to the centre as it zooms
      return {
        cx: p.cx + (WIDE.cx - p.cx) * r, cy: p.cy + (WIDE.cy - p.cy) * r,
        scale, angle, phase, heading, poi,
        depth: clamp((L_WIDE - L) / (L_WIDE - lMin()), 0, 1),
      };
    }

    return { update };
  }

  DJV.fractalpath = { create, WIDE, POIS };
})(globalThis);
