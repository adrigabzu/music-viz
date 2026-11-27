'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { loadDJV } = require('./helpers/load');

const DJV = loadDJV(['js/core/namespace.js', 'js/core/governor.js']);
const make = () => DJV.governor.create({ targetFps: 50 });
function feed(g, ms, seconds) {
  let r;
  for (let t = 0; t < seconds * 1000; t += ms) r = g.update(ms);
  return r;
}

test('sustained slow frames lower the render scale, but never below 0.5', () => {
  const g = make();
  assert.ok(feed(g, 30, 4).renderScale < 1);
  assert.ok(feed(g, 60, 60).renderScale >= 0.5);
});

test('fast frames raise the render scale back after hysteresis', () => {
  const g = make();
  const dropped = feed(g, 30, 7).renderScale;
  assert.ok(dropped < 1);
  assert.strictEqual(feed(g, 10, 12).renderScale, 1);
});

test('scale changes only after about 3 s of consistent over or under budget', () => {
  const g = make();
  assert.strictEqual(feed(g, 30, 2.5).renderScale, 1);
  const g2 = make();
  feed(g2, 30, 2); feed(g2, 10, 2); feed(g2, 30, 2);
  assert.strictEqual(g2.update(30).renderScale, 1);
});

test('auto drops to a lower tier when the render scale floor is not enough', () => {
  const g = make();
  assert.strictEqual(feed(g, 40, 60).tier, 'low');
});

test('auto climbs back to high after a long stretch of headroom', () => {
  const g = make();
  feed(g, 40, 60);
  assert.strictEqual(feed(g, 8, 120).tier, 'high');
});

test('pinned tiers expose their parameters and keep render scale at 1', () => {
  const g = make();
  g.setTier('low');
  const r = feed(g, 40, 10);
  assert.strictEqual(r.tier, 'low');
  assert.strictEqual(r.renderScale, 1);
  const low = g.params('low'), med = g.params('med'), high = g.params('high');
  assert.strictEqual(low.maxPixels, 960 * 540);
  assert.strictEqual(low.liquidLightAllowed, false);
  assert.strictEqual(low.transitionMode, 'glow');
  assert.ok(med.maxPixels <= 1920 * 1080 && med.liquidLightAllowed && med.transitionMode === 'crossfade');
  assert.ok(high.maxPixels <= 3840 * 2160 && high.maxPixels > med.maxPixels);
  assert.ok(low.particleScale < med.particleScale && med.particleScale < high.particleScale);
  assert.ok(low.gridSize === 512 && high.gridSize === 1024);
});

// A 60 Hz display delivers 16.7 ms frames at best, so "plenty of headroom" must be judged against that cadence,
// not against a fixed 16 ms (which a 60 Hz display can never beat).
test('on a 60 Hz display the scale recovers after a slow stretch', () => {
  const g = make();
  assert.ok(feed(g, 28, 7).renderScale < 1, 'dropped during the slow stretch');
  assert.strictEqual(feed(g, 1000 / 60, 40).renderScale, 1);
});

test('on a 60 Hz display, repeated slow stretches (crossfades) do not leave it stuck at low', () => {
  const g = make();
  for (let i = 0; i < 6; i++) { feed(g, 28, 7); feed(g, 1000 / 60, 40); }
  const r = feed(g, 1000 / 60, 60);
  assert.strictEqual(r.renderScale, 1);
  assert.notStrictEqual(r.tier, 'low');
});

test('frames flagged as transitioning never count against quality', () => {
  const g = make();
  let r;
  for (let t = 0; t < 60000; t += 40) r = g.update(40, { transitioning: true });
  assert.strictEqual(r.renderScale, 1);
  assert.strictEqual(r.tier, 'med');
});
