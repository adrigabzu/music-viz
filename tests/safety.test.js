'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { loadDJV } = require('./helpers/load');

const DJV = loadDJV(['js/core/namespace.js', 'js/core/safety.js']);

function reversalsPerSecond(samples, dt, minSwing) {
  // Counts direction reversals whose swing from the previous extremum exceeds minSwing, per 1 s window.
  const events = [];
  let dir = 0, extremum = samples[0];
  samples.forEach((v, i) => {
    if (dir >= 0 && v < extremum - minSwing) { if (dir !== 0) events.push(i * dt); dir = -1; extremum = v; }
    else if (dir <= 0 && v > extremum + minSwing) { if (dir !== 0) events.push(i * dt); dir = 1; extremum = v; }
    else if ((dir >= 0 && v > extremum) || (dir <= 0 && v < extremum)) extremum = v;
  });
  let worst = 0;
  for (const t of events) worst = Math.max(worst, events.filter((e) => e >= t && e < t + 1).length);
  return worst;
}

test('a 10 Hz square wave on exposure comes out nearly flat and never flashes more than 3 per second', () => {
  const lim = DJV.safety.createLimiter();
  const dt = 1 / 240, out = [];
  for (let i = 0; i < 2 * 240; i++) out.push(lim.exposure(Math.floor(i * dt * 20) % 2 === 0 ? 1 : 0, dt));
  const tail = out.slice(240);
  assert.ok(Math.max(...tail) - Math.min(...tail) < 0.15, 'p2p ' + (Math.max(...tail) - Math.min(...tail)));
  assert.ok(reversalsPerSecond(out, dt, 0.1) <= 3);
});

test('a 0 to 1 exposure step takes at least 0.4 s to reach 0.9', () => {
  const lim = DJV.safety.createLimiter();
  const dt = 1 / 240;
  for (let i = 0; i < 240; i++) lim.exposure(0, dt);
  let t = 0, v = 0;
  while (v < 0.9 && t < 5) { v = lim.exposure(1, dt); t += dt; }
  assert.ok(t >= 0.4, 'took ' + t);
});

test('exposure starts at the first target instead of ramping from zero', () => {
  const lim = DJV.safety.createLimiter();
  assert.ok(Math.abs(lim.exposure(0.8, 1 / 60) - 0.8) < 0.01);
});

test('onset pulse is capped at 0.6 and rises no faster than 4 per second', () => {
  const lim = DJV.safety.createLimiter();
  const dt = 1 / 240;
  let prev = 0, maxRate = 0, max = 0;
  for (let i = 0; i < 240; i++) {
    const v = lim.pulse(1, dt);
    maxRate = Math.max(maxRate, (v - prev) / dt); max = Math.max(max, v); prev = v;
  }
  assert.ok(max <= 0.6 + 1e-9, 'max ' + max);
  assert.ok(maxRate <= 4 + 1e-6, 'rate ' + maxRate);
});

test('pulse follows a falling onset down', () => {
  const lim = DJV.safety.createLimiter();
  for (let i = 0; i < 120; i++) lim.pulse(1, 1 / 60);
  for (let i = 0; i < 120; i++) lim.pulse(0, 1 / 60);
  assert.ok(lim.pulse(0, 1 / 60) < 0.05);
});
