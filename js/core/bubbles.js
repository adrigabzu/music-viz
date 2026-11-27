(function (root) {
  'use strict';
  const DJV = root.DJV;

  const num = (v, d) => (typeof v === 'number' && Number.isFinite(v) ? v : d);
  const clamp = (x, lo, hi) => (x < lo ? lo : x > hi ? hi : x);

  // Heat bubbles for the liquid light scene. In a real show the projector lamp slowly boils the water and
  // throws up vapour bubbles that swell, drift and pop. Positions are screen fractions (0..1) and radii are
  // fractions of the screen height. Pure bookkeeping: the scene draws them and reacts to the pops.
  function create(cfg) {
    const rng = (cfg && cfg.rng) || Math.random;
    const max = Math.max(1, Math.floor(num(cfg && cfg.max, 16)));
    const items = [];
    let acc = 0, need = 0.4 + rng() * 1.2, id = 0;

    function birth() {
      const spread = () => (rng() + rng() + rng() - 1.5) * 0.36;      // bunched toward the lamp's centre
      items.push({
        id: ++id,
        x: clamp(0.5 + spread(), 0.03, 0.97), y: clamp(0.5 + spread(), 0.03, 0.97),
        r: 0, a: 0, pop: 0,
        age: 0, life: 0.8 + rng() * 2.2, rmax: 0.012 + rng() * 0.05, rise: 0.01 + rng() * 0.03,
      });
    }

    // dt in seconds; rate is births per second. Returns the bubbles that popped during this step.
    function update(dt, rate) {
      dt = clamp(num(dt, 0), 0, 0.1);
      rate = clamp(num(rate, 0), 0, 60);
      acc += dt * rate;
      while (acc >= need) {
        acc -= need; need = 0.4 + rng() * 1.2;
        if (items.length < max) obj.total++, birth();
      }
      acc = Math.min(acc, 2);                                          // a long stall never queues a burst

      const pops = [];
      for (let i = items.length - 1; i >= 0; i--) {
        const b = items[i];
        b.age += dt;
        const t = b.age / b.life;
        if (t >= 1) { pops.push({ id: b.id, x: b.x, y: b.y, r: b.rmax }); items.splice(i, 1); continue; }
        b.r = b.rmax * (2 * t - t * t);                                // swells fast, then settles
        b.y = Math.min(0.97, b.y + b.rise * dt);                       // heat carries it up
        b.a = Math.min(1, t * 8);
        b.pop = t > 0.88 ? (t - 0.88) / 0.12 : 0;
      }
      return pops.reverse();
    }

    const obj = { items, total: 0, update, clear() { items.length = 0; acc = 0; } };
    return obj;
  }

  DJV.bubbles = { create };
})(globalThis);
