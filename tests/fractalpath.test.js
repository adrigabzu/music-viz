'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { loadDJV } = require('./helpers/load');

const DJV = loadDJV(['js/core/namespace.js', 'js/core/fractalpath.js']);
const FP = DJV.fractalpath;

const seeded = (seed) => () => { seed = (seed * 16807) % 2147483647; return (seed - 1) / 2147483646; };
const quiet = { onset: 0, energy: 0, swell: 0, section: false };
const make = (seed) => FP.create({ rng: seeded(seed === undefined ? 3 : seed) });
// Runs `sec` seconds at 60 fps and returns every view.
function run(path, sec, sig, opts) {
  const out = [];
  for (let i = 0; i < Math.round(sec * 60); i++) out.push(path.update(1 / 60, sig || quiet, opts || {}));
  return out;
}

// ---- a small CPU Mandelbrot, to check that the loop's end really looks like its start ----
function insideSet(cx, cy, maxIter) {
  const qx = cx - 0.25, q = qx * qx + cy * cy;
  if (q * (q + qx) < 0.25 * cy * cy || (cx + 1) * (cx + 1) + cy * cy < 0.0625) return 1;
  let zx = 0, zy = 0;
  for (let i = 0; i < maxIter; i++) {
    const x2 = zx * zx, y2 = zy * zy; if (x2 + y2 > 4) return 0;
    zy = 2 * zx * zy + cy; zx = x2 - y2 + cx;
  }
  return 1;
}
function render(v, w, h, maxIter) {
  const out = new Uint8Array(w * h), ca = Math.cos(v.angle), sa = Math.sin(v.angle), asp = w / h;
  for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
    const px = ((i + 0.5) / w * 2 - 1) * asp, py = ((j + 0.5) / h * 2 - 1);
    const rx = ca * px - sa * py, ry = sa * px + ca * py;
    out[j * w + i] = insideSet(v.cx + rx * v.scale, v.cy + ry * v.scale, maxIter);
  }
  return out;
}
function iou(a, b) { let i = 0, u = 0; for (let k = 0; k < a.length; k++) { if (a[k] && b[k]) i++; if (a[k] || b[k]) u++; } return u ? i / u : 1; }

test('there are at least four loops, each a different minibrot with a sane size', () => {
  assert.ok(FP.LOOPS.length >= 4);
  const ids = new Set();
  for (const l of FP.LOOPS) {
    ids.add(l.id);
    assert.ok(l.period >= 3 && l.period <= 10, l.id + ' period');
    assert.ok(l.L > 20 && l.L < 3000, l.id + ' scale factor ' + l.L);
    assert.ok(FP.WIDE.scale / l.L >= 5e-4, l.id + ' ends deeper than float32 resolves comfortably');
  }
  assert.strictEqual(ids.size, FP.LOOPS.length);
});

test('starts on the wide view with the first loop at depth 0 and no dissolve', () => {
  const v = make().update(0, quiet, {});
  assert.strictEqual(v.scale, FP.WIDE.scale);
  assert.ok(Math.abs(v.cx - FP.WIDE.cx) < 1e-12 && Math.abs(v.cy - FP.WIDE.cy) < 1e-12);
  assert.strictEqual(v.depth, 0);
  assert.strictEqual(v.mix, 0);
  assert.strictEqual(v.total, 0);
});

test('the end of every loop looks like its start: the minibrot is a copy of the whole set (CPU render, interior overlap)', () => {
  for (let k = 0; k < FP.LOOPS.length; k++) {
    const { a } = FP.viewAt(k, 0), end = FP.viewAt(k, 1);
    const start = render(a, 120, 68, 300), finish = render(end.a, 120, 68, 400 + 80 * FP.LOOPS[k].period);
    const score = iou(start, finish);
    assert.ok(score >= 0.85, `${FP.LOOPS[k].id}: end vs start overlap ${score.toFixed(3)}`);
  }
});

test('the dissolve partner b is the same picture drawn on the whole set: at the loop end it equals the start view, and near the end it still matches a', () => {
  for (let k = 0; k < FP.LOOPS.length; k++) {
    const e = FP.viewAt(k, 1);
    assert.ok(Math.abs(e.b.cx - FP.WIDE.cx) < 1e-9 && Math.abs(e.b.cy - FP.WIDE.cy) < 1e-9, FP.LOOPS[k].id + ' centre');
    assert.ok(Math.abs(e.b.scale / FP.WIDE.scale - 1) < 1e-9, FP.LOOPS[k].id + ' scale');
    assert.ok(Math.abs(Math.atan2(Math.sin(e.b.angle), Math.cos(e.b.angle))) < 1e-9, FP.LOOPS[k].id + ' angle');
    const n = FP.viewAt(k, 0.93);
    const A = render(n.a, 96, 54, 500), B = render(n.b, 96, 54, 300);
    assert.ok(iou(A, B) >= 0.6, `${FP.LOOPS[k].id}: a vs b overlap ${iou(A, B).toFixed(3)} just before the end`);
  }
});

test('the zoom never turns back: total depth only grows, across many loops', () => {
  const path = make();
  let last = -1, loops = new Set(), maxN = 0;
  for (const v of run(path, 1500)) {
    assert.ok(v.total >= last - 1e-12, 'total went backwards');
    last = v.total; loops.add(v.loop); maxN = Math.max(maxN, v.n);
  }
  assert.ok(maxN >= 4, 'completed loops: ' + maxN);
  assert.ok(loops.size >= 2, 'visits more than one loop');
  assert.ok(!('heading' in path.update(1 / 60, quiet, {})), 'there is no zoom-out phase any more');
});

test('within a loop the scale only shrinks; it jumps back up only at the seam, where the dissolve has finished', () => {
  const path = make();
  let prev = null, seams = 0;
  for (const v of run(path, 900)) {
    if (prev) {
      if (v.n === prev.n) assert.ok(v.scale <= prev.scale + 1e-12, 'a grew within a loop');
      else { seams++; assert.ok(prev.mix > 0.97, 'seam crossed before the dissolve finished: mix ' + prev.mix); }
    }
    prev = v;
  }
  assert.ok(seams >= 2, 'seams ' + seams);
});

test('the seam is continuous: what b showed just before is what a shows just after', () => {
  const path = make();
  let prev = null, checked = 0;
  for (const v of run(path, 900)) {
    if (prev && v.n !== prev.n) {
      assert.ok(Math.abs(v.scale / prev.b.scale - 1) < 0.03, `scale ${v.scale} vs ${prev.b.scale}`);
      assert.ok(Math.hypot(v.cx - prev.b.cx, v.cy - prev.b.cy) < 0.03 * v.scale, 'centre jumped');
      assert.ok(Math.abs(Math.atan2(Math.sin(v.angle - prev.b.angle), Math.cos(v.angle - prev.b.angle))) < 0.05, 'angle jumped');
      checked++;
    }
    prev = v;
  }
  assert.ok(checked >= 2);
});

test('the dissolve: mix is 0 early in a loop, rises smoothly to 1 at the end, and never leaves 0..1', () => {
  const path = make();
  let prevMix = 0, prevN = 0, sawMid = false;
  for (const v of run(path, 400)) {
    assert.ok(v.mix >= 0 && v.mix <= 1);
    if (v.n !== prevN) { assert.ok(v.mix < 0.05, 'new loop starts undissolved'); prevMix = 0; prevN = v.n; }
    if (v.depth < 0.5) assert.strictEqual(v.mix, 0);
    assert.ok(v.mix >= prevMix - 1e-9, 'mix fell inside a loop');
    if (v.mix > 0.3 && v.mix < 0.7) sawMid = true;
    prevMix = v.mix;
  }
  assert.ok(sawMid);
});

test('colour counts line up at the seam: a is scaled by 1/period at the end, left alone (full colour detail) for most of the dive', () => {
  for (let k = 0; k < FP.LOOPS.length; k++) {
    assert.strictEqual(FP.viewAt(k, 0).nuA, 1);
    const l = FP.LOOPS[k];
    assert.strictEqual(FP.viewAt(k, 0.5).nuA, 1, l.id + ' colour counts squeezed too early');
    assert.strictEqual(FP.viewAt(k, 1 - 1.2 / l.span).nuA, 1, l.id + ' squeezed before the last e-fold');
    assert.ok(Math.abs(FP.viewAt(k, 1).nuA - 1 / FP.LOOPS[k].period) < 1e-9);
  }
});

test('a beat makes the zoom thump forward, by a bounded amount', () => {
  const calm = make(), beat = make();
  run(calm, 3); run(beat, 3);
  const a = run(calm, 0.4), b = run(beat, 0.4, { ...quiet, onset: 1 });
  const dA = a[a.length - 1].total - a[0].total, dB = b[b.length - 1].total - b[0].total;
  assert.ok(dB > dA * 1.5, `beat ${dB} vs calm ${dA}`);
  assert.ok(dB < dA * 8, `beat ${dB} should stay gentle vs calm ${dA}`);
});

test('a section event gives a push forward (it no longer turns the camera around)', () => {
  const push = make(), calm = make();
  run(push, 20); run(calm, 20);
  const p = [push.update(1 / 60, { ...quiet, section: true }, {}), ...run(push, 179 / 60)];
  const c = run(calm, 3);
  assert.ok(p[p.length - 1].total - p[0].total > 1.8 * (c[c.length - 1].total - c[0].total));
  for (const v of p) assert.ok(v.total >= 0);
});

test('the zoom option scales the speed, and 0 holds the view still once the motion has eased out', () => {
  const slow = make(), fast = make();
  const s = run(slow, 20, quiet, { zoom: 1 }), f = run(fast, 20, quiet, { zoom: 2 });
  const ls = s[s.length - 1].total, lf = f[f.length - 1].total;
  assert.ok(lf > 1.6 * ls && lf < 2.4 * ls, `${lf} vs ${ls}`);
  const still = make();
  run(still, 5); run(still, 8, quiet, { zoom: 0 });
  const h = run(still, 6, { ...quiet, onset: 1, energy: 1 }, { zoom: 0 });
  assert.ok(Math.abs(h[h.length - 1].total - h[0].total) < 1e-4, 'moved');
});

test('the colour phase wraps in [0,1), moves with flow and stands still at flow 0', () => {
  const still = make(), moving = make();
  const a = run(still, 30, quiet, { flow: 0 }), b = run(moving, 120, { ...quiet, energy: 1 }, { flow: 1 });
  assert.strictEqual(a[0].phase, a[a.length - 1].phase);
  assert.ok(b.every((v) => v.phase >= 0 && v.phase < 1));
  assert.ok(new Set(b.map((v) => Math.round(v.phase * 20))).size > 8, 'phase sweeps the gradient');
});

test('the view turns slowly: even at full swell the angle moves under 0.25 rad per second (a seam aside)', () => {
  const views = run(make(), 120, { ...quiet, swell: 1 }, {});
  for (let i = 60; i < views.length; i++) {
    if (views[i].n !== views[i - 60].n) continue;
    assert.ok(Math.abs(views[i].angle - views[i - 60].angle) < 0.25, 'angle jumped in one second');
  }
});

test('absurd inputs keep every number finite', () => {
  const path = make();
  const junk = [{ onset: NaN, energy: Infinity, swell: -5, section: 1 }, { onset: 1e9, energy: 1e9, swell: 1e9, section: true }, undefined];
  for (let i = 0; i < 400; i++) {
    const v = path.update(i % 7 === 0 ? 1e6 : i % 5 === 0 ? -3 : NaN, junk[i % 3], { zoom: i % 2 ? 1e9 : -4, flow: NaN });
    for (const k of ['cx', 'cy', 'scale', 'angle', 'phase', 'depth', 'mix', 'total', 'nuA']) assert.ok(Number.isFinite(v[k]), `${k} at ${i}`);
    assert.ok(v.depth >= 0 && v.depth <= 1 && v.mix >= 0 && v.mix <= 1);
  }
});

test('the same random seed gives the same journey', () => {
  const a = run(make(9), 600).map((v) => v.loop + ':' + v.scale.toFixed(9));
  const b = run(make(9), 600).map((v) => v.loop + ':' + v.scale.toFixed(9));
  assert.deepStrictEqual(a, b);
});
