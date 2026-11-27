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

test('starts on the wide view, heading in, depth 0', () => {
  const v = make().update(0, quiet, {});
  assert.strictEqual(v.scale, FP.WIDE.scale);
  assert.strictEqual(v.depth, 0);
  assert.strictEqual(v.heading, 'in');
});

test('with no audio the camera zooms steadily in: the scale never grows while heading in', () => {
  const views = run(make(), 40);
  for (let i = 1; i < views.length; i++) assert.ok(views[i].scale <= views[i - 1].scale + 1e-12, 'step ' + i);
  assert.ok(views[views.length - 1].scale < FP.WIDE.scale * 0.3, 'zoomed in by 40 s');
});

test('every point of interest is a sane, float32-safe target that starts on screen', () => {
  assert.ok(FP.POIS.length >= 4);
  const ids = new Set();
  for (const p of FP.POIS) {
    ids.add(p.id);
    assert.ok(p.minScale >= 3e-4, p.id + ' deeper than float32 can resolve');
    assert.ok(p.minScale < FP.WIDE.scale / 100, p.id + ' barely zooms');
    assert.ok(Math.abs(p.cx + 0.75) <= 1.3 && Math.abs(p.cy) <= 1.2, p.id + ' outside the set\'s bounding box');
    const dx = Math.abs(p.cx - FP.WIDE.cx) / FP.WIDE.scale, dy = Math.abs(p.cy - FP.WIDE.cy) / FP.WIDE.scale;
    assert.ok(dx <= 1 && dy <= 0.95, `${p.id} starts off screen (${dx.toFixed(2)}, ${dy.toFixed(2)})`);
  }
  assert.strictEqual(ids.size, FP.POIS.length, 'unique ids');
});

test('the target drifts toward screen centre as it zooms and never leaves the screen', () => {
  const path = make();
  let last = Infinity;
  for (const v of run(path, 200)) {
    const p = FP.POIS[v.poi];
    const off = Math.hypot((p.cx - v.cx) / v.scale, (p.cy - v.cy) / v.scale);
    assert.ok(off <= 1.3, 'target offset ' + off);
    if (v.heading === 'in') { assert.ok(off <= last + 1e-9, 'target moving away from centre'); last = off; } else last = Infinity;
  }
});

test('it bottoms out at the point\'s own minimum scale, turns, returns to the wide view, then picks another point', () => {
  const path = make();
  const views = run(path, 900);
  const seen = new Set(views.map((v) => v.poi));
  assert.ok(views.some((v) => v.heading === 'out'), 'turned around');
  assert.ok(seen.size >= 2, 'visited another point: ' + [...seen]);
  for (const v of views) {
    assert.ok(v.scale >= FP.POIS[v.poi].minScale * 0.999, 'below minScale: ' + v.scale);
    assert.ok(v.scale <= FP.WIDE.scale * 1.0001, 'beyond the wide view: ' + v.scale);
  }
  const first = views.findIndex((v) => v.heading === 'out');
  assert.ok(views.slice(first).some((v) => v.scale > FP.WIDE.scale * 0.98), 'returned to wide');
});

test('a section event deep in the zoom turns the camera around; early on it only gives a push', () => {
  const deep = make(), early = make(), base = make();
  run(deep, 80);
  const dv = run(deep, 1, { ...quiet, section: true });
  assert.ok(dv.some((v) => v.depth >= 0.5), 'precondition: deep enough');
  const after = run(deep, 4);
  assert.strictEqual(after[after.length - 1].heading, 'out');

  const s0 = run(early, 5).pop().scale; run(base, 5);
  const pushed = [early.update(1 / 60, { ...quiet, section: true }, {}), ...run(early, 179 / 60)];
  const calm = run(base, 3);
  assert.strictEqual(pushed[0].heading, 'in');
  const logPush = Math.log(s0 / pushed[pushed.length - 1].scale), logCalm = Math.log(s0 / calm[calm.length - 1].scale);
  assert.ok(logPush > 1.8 * logCalm, `push ${logPush} vs calm ${logCalm}`);
});

test('a beat makes the zoom thump forward, by a bounded amount', () => {
  const calm = make(), beat = make();
  run(calm, 3); run(beat, 3);
  const a = run(calm, 0.4), b = run(beat, 0.4, { ...quiet, onset: 1 });
  const logA = Math.log(a[0].scale / a[a.length - 1].scale), logB = Math.log(b[0].scale / b[b.length - 1].scale);
  assert.ok(logB > logA * 1.5, `beat ${logB} vs calm ${logA}`);
  assert.ok(logB < logA * 8, `beat ${logB} should stay gentle vs calm ${logA}`);
});

test('the zoom option scales the speed', () => {
  const slow = make(), fast = make();
  const s = run(slow, 20, quiet, { zoom: 1 }), f = run(fast, 20, quiet, { zoom: 2 });
  const ls = Math.log(FP.WIDE.scale / s[s.length - 1].scale), lf = Math.log(FP.WIDE.scale / f[f.length - 1].scale);
  assert.ok(lf > 1.6 * ls && lf < 2.4 * ls, `${lf} vs ${ls}`);
});

test('the colour phase wraps in [0,1), moves with flow and stands still at flow 0', () => {
  const still = make(), moving = make();
  const a = run(still, 30, quiet, { flow: 0 }), b = run(moving, 120, { ...quiet, energy: 1 }, { flow: 1 });
  assert.strictEqual(a[0].phase, a[a.length - 1].phase);
  assert.ok(b.every((v) => v.phase >= 0 && v.phase < 1));
  assert.ok(new Set(b.map((v) => Math.round(v.phase * 20))).size > 8, 'phase sweeps the gradient');
});

test('the view turns slowly: even at full swell the angle moves under 0.25 rad per second', () => {
  const views = run(make(), 30, { ...quiet, swell: 1 }, {});
  for (let i = 60; i < views.length; i++) assert.ok(Math.abs(views[i].angle - views[i - 60].angle) < 0.25);
});

test('absurd inputs keep every number finite and in bounds', () => {
  const path = make();
  const junk = [{ onset: NaN, energy: Infinity, swell: -5, section: 1 }, { onset: 1e9, energy: 1e9, swell: 1e9, section: true }, undefined];
  for (let i = 0; i < 400; i++) {
    const v = path.update(i % 7 === 0 ? 1e6 : i % 5 === 0 ? -3 : NaN, junk[i % 3], { zoom: i % 2 ? 1e9 : -4, flow: NaN });
    for (const k of ['cx', 'cy', 'scale', 'angle', 'phase', 'depth']) assert.ok(Number.isFinite(v[k]), `${k} at ${i}`);
    assert.ok(v.scale >= FP.POIS[v.poi].minScale * 0.999 && v.scale <= FP.WIDE.scale * 1.0001);
    assert.ok(v.depth >= 0 && v.depth <= 1);
  }
});

test('the same random seed gives the same journey', () => {
  const a = run(make(9), 600).map((v) => v.poi + ':' + v.scale.toFixed(9));
  const b = run(make(9), 600).map((v) => v.poi + ':' + v.scale.toFixed(9));
  assert.deepStrictEqual(a, b);
});

test('zoom 0 holds the view still once the motion in progress has eased out', () => {
  const path = make();
  run(path, 5);
  run(path, 8, quiet, { zoom: 0 });
  const a = run(path, 6, { ...quiet, onset: 1, energy: 1 }, { zoom: 0 });
  assert.ok(Math.abs(Math.log(a[0].scale / a[a.length - 1].scale)) < 1e-4, 'scale moved');
});
