(function (root) {
  'use strict';
  const DJV = root.DJV;

  const num = (v, d) => (typeof v === 'number' && Number.isFinite(v) ? v : d);
  const clamp = (x, lo, hi) => (x < lo ? lo : x > hi ? hi : x);

  // Bubbles for the liquid light scene. They are born completely off screen on the edge they drift in from,
  // glide across at a steady pace with a slight sway, and leave off the far side, so they slide into the picture
  // and never appear or pop. Positions are screen fractions (0..1, y up) and radii are fractions of the screen
  // height. Pure bookkeeping: the scene draws them.
  function create(cfg) {
    const rng = (cfg && cfg.rng) || Math.random;
    const max = Math.max(1, Math.floor(num(cfg && cfg.max, 16)));
    const items = [];
    let acc = 0, need = 0.4 + rng() * 1.2, id = 0, t = 0;

    function birth(dx, dy) {
      const r = 0.018 + 0.075 * Math.pow(rng(), 1.6);
      const speed = 0.035 + 0.07 * rng();
      const margin = r + 0.01, along = -0.05 + 1.1 * rng();
      let x, y;
      if (rng() < Math.abs(dx) / (Math.abs(dx) + Math.abs(dy) + 1e-9)) { x = dx > 0 ? -margin : 1 + margin; y = along; }
      else { y = dy > 0 ? -margin : 1 + margin; x = along; }
      items.push({ id: ++id, x, y, r, a: 1, vx: dx * speed, vy: dy * speed, sway: rng() * 6.2832, swayAmp: 0.006 + 0.01 * rng() });
    }

    // dt in seconds; amount 0..1 sets how many are on screen (0 = none); dir is the way they drift (any length).
    function update(dt, amount, dir) {
      dt = clamp(num(dt, 0), 0, 0.1);
      amount = clamp(num(amount, 0), 0, 1);
      let dx = num(dir && dir[0], 1), dy = num(dir && dir[1], 0);
      const len = Math.hypot(dx, dy);
      if (len < 1e-6) { dx = 1; dy = 0; } else { dx /= len; dy /= len; }
      t += dt;

      // Births keep the population near amount x max: rate = target / the time one bubble takes to cross.
      const target = amount * max;
      const cross = (1 / Math.max(Math.abs(dx), Math.abs(dy), 0.3) + 0.2) / 0.07;
      if (target > 0) acc += (dt * target) / cross;
      acc = Math.min(acc, 2);
      while (acc >= need) {
        acc -= need; need = 0.4 + rng() * 1.2;
        if (items.length < Math.min(max, Math.ceil(target))) { obj.total++; birth(dx, dy); }
      }

      for (let i = items.length - 1; i >= 0; i--) {
        const b = items[i];
        b.x += b.vx * dt; b.y += b.vy * dt;
        // a gentle sway across the heading, as a rising bubble wobbles
        const w = Math.cos(t * 0.35 + b.sway) * b.swayAmp * 0.35 * dt * 6;
        b.x += -dy * w; b.y += dx * w;
        const gone = (b.vx < 0 && b.x + b.r < 0) || (b.vx > 0 && b.x - b.r > 1) || (b.vy < 0 && b.y + b.r < 0) || (b.vy > 0 && b.y - b.r > 1);
        if (gone) items.splice(i, 1);
      }
    }

    const obj = { items, total: 0, update, clear() { items.length = 0; acc = 0; } };
    return obj;
  }

  DJV.bubbles = { create };
})(globalThis);
