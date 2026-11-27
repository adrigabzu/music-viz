'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { loadDJV } = require('./helpers/load');

const DJV = loadDJV(['js/core/namespace.js', 'js/core/flow.js']);
const DT = 1 / 60;

function mulberry32(a) {
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const gaps = (times) => times.slice(1).map((t, i) => t - times[i]);

test('flow produces pulses, bass swells and large swells at the planned intervals', () => {
  const flow = DJV.flow.createFlow(mulberry32(7));
  const pulses = [], swells = [], drops = [];
  let pOn = 0, pBass = 0;
  for (let i = 0; i < 300 * 60; i++) {
    const s = flow.step(DT);
    const t = i * DT;
    if (s.onset > 0.3 && pOn <= 0.3) pulses.push(t);
    if (s.bass > 0.6 && pBass <= 0.6) swells.push(t);
    if (s.section === 'drop') drops.push(t);
    pOn = s.onset; pBass = s.bass;
    for (const k of ['bass', 'lowMid', 'mid', 'treble', 'energy', 'onset', 'swell']) {
      assert.ok(s[k] >= 0 && s[k] <= 1, k + ' out of range ' + s[k]);
    }
  }
  const e = DT + 1e-9;
  gaps(pulses).forEach((g) => assert.ok(g >= 1.5 - e && g <= 4 + e, 'pulse gap ' + g));
  gaps(swells).forEach((g) => assert.ok(g >= 8 - e && g <= 16 + e, 'swell gap ' + g));
  gaps(drops).forEach((g) => assert.ok(g >= 45 - e && g <= 90 + e, 'large swell gap ' + g));
  assert.ok(pulses.length > 40 && swells.length > 15 && drops.length >= 3);
});

const real = (levelDb) => ({ bass: 0.5, lowMid: 0.5, mid: 0.5, treble: 0.5, energy: 0.5, onset: 0, swell: 0, levelDb, section: null });
const sup = () => DJV.flow.createSupervisor({ silenceDb: -60, silenceSec: 4, resumeSec: 1, fadeSec: 2 },
  DJV.flow.createFlow(mulberry32(3)));
function feed(s, seconds, sig, alive = true) {
  let r;
  for (let i = 0; i < Math.round(seconds / DT); i++) r = s.update(DT, sig, alive);
  return r;
}

test('live signal stays real', () => {
  const r = feed(sup(), 5, real(-20));
  assert.strictEqual(r.flowing, false);
  assert.strictEqual(r.mix, 0);
  assert.strictEqual(r.signals.bass, 0.5);
});

test('silence flips to flow after 4 s and mix reaches 1 within 2 s', () => {
  const s = sup();
  assert.strictEqual(feed(s, 3.9, real(-70)).flowing, false);
  assert.strictEqual(feed(s, 0.2, real(-70)).flowing, true);
  assert.strictEqual(feed(s, 2.1, real(-70)).mix, 1);
});

test('a dead stream triggers flow immediately', () => {
  const r = feed(sup(), 0.1, real(-20), false);
  assert.strictEqual(r.flowing, true);
});

test('null real signal is treated as dead', () => {
  const s = sup();
  let r;
  for (let i = 0; i < 6; i++) r = s.update(DT, null, true);
  assert.strictEqual(r.flowing, true);
});

test('recovery needs 1 s of live audio, then mix returns to 0 within 2 s', () => {
  const s = sup();
  feed(s, 1, real(-20), false);
  feed(s, 3, real(-20), false);
  assert.strictEqual(feed(s, 0.9, real(-20)).flowing, true);
  assert.strictEqual(feed(s, 0.2, real(-20)).flowing, false);
  assert.strictEqual(feed(s, 2.1, real(-20)).mix, 0);
});

test('a short dropout does not reset the recovery timer into flapping', () => {
  const s = sup();
  feed(s, 5, real(-70));
  feed(s, 0.5, real(-20));
  feed(s, 0.1, real(-70));
  assert.strictEqual(feed(s, 0.6, real(-20)).flowing, true);
});
