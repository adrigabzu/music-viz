'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { loadDJV } = require('./helpers/load');

const DJV = loadDJV(['js/core/namespace.js', 'js/core/analysis.js']);
const SR = 44100, FFT = 2048, BINS = FFT / 2, DT = 1 / 60;
const bin = (f) => Math.round(f * FFT / SR);
const BANDS = { bass: [20, 150], lowMid: [150, 500], mid: [500, 2000], treble: [2000, 10000] };

function spec(levels, floor = -100) {
  const a = new Float32Array(BINS).fill(floor);
  for (const [name, db] of Object.entries(levels)) {
    const [lo, hi] = BANDS[name];
    for (let i = bin(lo); i <= bin(hi); i++) a[i] = db;
  }
  return a;
}
const all = (db) => spec({ bass: db, lowMid: db, mid: db, treble: db });
const make = () => DJV.analysis.createAnalyzer({ sampleRate: SR, fftSize: FFT });

function run(an, seconds, frame, opts) {
  const out = [];
  const n = Math.round(seconds / DT);
  for (let i = 0; i < n; i++) out.push(an.process(frame(i * DT), DT, opts));
  return out;
}

test('bass-only spectrum gives high bass and near-zero treble', () => {
  const r = run(make(), 1, () => spec({ bass: -30 }));
  const last = r[r.length - 1];
  assert.ok(last.bass > 0.7, 'bass ' + last.bass);
  assert.ok(last.treble < 0.1, 'treble ' + last.treble);
});

test('silence gives near-zero fields and levelDb <= -90', () => {
  const r = run(make(), 2, () => all(-100));
  const last = r[r.length - 1];
  for (const k of ['bass', 'lowMid', 'mid', 'treble', 'energy', 'onset', 'swell']) {
    assert.ok(last[k] < 0.05, k + ' ' + last[k]);
  }
  assert.ok(last.levelDb <= -90, 'levelDb ' + last.levelDb);
});

test('a sudden loud spectrum after quiet gives exactly one onset', () => {
  const r = run(make(), 4, (t) => (t < 3 ? all(-100) : all(-30)));
  let crossings = 0, prev = 0;
  r.forEach((s, i) => {
    if (s.onset > 0.5 && prev <= 0.5) { crossings++; assert.ok(i * DT >= 3, 'onset during silence'); }
    prev = s.onset;
  });
  assert.strictEqual(crossings, 1);
});

test('quiet-loud-quiet-loud emits a drop on the return and a breakdown in between', () => {
  const frame = (t) => (t < 10 || t >= 14 ? all(-30) : all(-100));
  const r = run(make(), 15, frame);
  const tAt = (i) => i * DT;
  const drops = r.map((s, i) => [s.section, tAt(i)]).filter(([s, t]) => s === 'drop' && t >= 14);
  const breakdowns = r.map((s, i) => [s.section, tAt(i)]).filter(([s, t]) => s === 'breakdown' && t >= 10 && t < 14);
  assert.ok(drops.length >= 1, 'no drop after the gap');
  assert.ok(breakdowns.length >= 1, 'no breakdown during the gap');
});

test('a rising energy ramp emits a build and no drop', () => {
  const frame = (t) => all(t < 5 ? -50 : Math.min(-20, -50 + (t - 5) * (30 / 8)));
  const r = run(make(), 14, frame);
  assert.ok(r.some((s) => s.section === 'build'), 'no build');
  assert.ok(!r.some((s) => s.section === 'drop'), 'unexpected drop');
});

test('doubling sensitivity raises bass for the same quieter input', () => {
  const frame = (t) => spec({ bass: t < 5 ? -20 : -35 });
  const lo = run(make(), 7, frame, { sensitivity: 1 });
  const hi = run(make(), 7, frame, { sensitivity: 2 });
  assert.ok(hi[hi.length - 1].bass > lo[lo.length - 1].bass);
});

test('AGC: the same pattern at -20 dB and -50 dB gives similar bass', () => {
  const mean = (L) => {
    const frame = (t) => spec({ bass: Math.floor(t / 0.5) % 2 === 0 ? L : L - 20 });
    const r = run(make(), 10, frame);
    const tail = r.slice(-120);
    return tail.reduce((a, s) => a + s.bass, 0) / tail.length;
  };
  assert.ok(Math.abs(mean(-20) - mean(-50)) < 0.25);
});

test('-Infinity bins (digital silence) do not produce NaN', () => {
  const r = run(make(), 1, () => new Float32Array(BINS).fill(-Infinity));
  const last = r[r.length - 1];
  for (const k of ['bass', 'energy', 'onset', 'swell', 'levelDb']) assert.ok(Number.isFinite(last[k]), k);
});
