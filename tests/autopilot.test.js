const test = require('node:test');
const assert = require('node:assert');
const { loadDJV } = require('./helpers/load');

const DJV = loadDJV(['js/core/namespace.js', 'js/core/autopilot.js']);
const IDS = ['liquid', 'fluid', 'kaleido', 'reaction', 'neural', 'murmuration'];

function seeded(seed) { let s = seed; return () => { s = (s * 1664525 + 1013904223) % 4294967296; return s / 4294967296; }; }
const make = () => DJV.autopilot.create({ minDwell: 90, maxDwell: 240, pauseSec: 180, rng: seeded(5) });
// Advances `seconds` in 1 s steps with `section` given each step; returns the first switch time or null.
function run(ap, seconds, section, opts = {}) {
  for (let t = 1; t <= seconds; t++) {
    const r = ap.update(1, typeof section === 'function' ? section(t) : section, opts.ids || IDS, opts.current || 'liquid', opts.enabled !== false, opts.speed || 1);
    if (r.switchTo) return { t, id: r.switchTo };
  }
  return null;
}

test('never switches before 90 s, even with a section event every second', () => {
  assert.strictEqual(run(make(), 89, 'drop'), null);
});

test('switches on the first section event after 90 s', () => {
  const ap = make();
  const hit = run(ap, 200, (t) => (t === 130 ? 'drop' : null));
  assert.strictEqual(hit.t, 130);
  const ap2 = make();
  assert.strictEqual(run(ap2, 200, (t) => (t >= 90 ? 'build' : null)).t, 90);
});

test('forces a switch at 240 s when no section event arrives', () => {
  const hit = run(make(), 300, null);
  assert.strictEqual(hit.t, 240);
});

test('switchTo is never the current scene and is always one of the offered ids', () => {
  for (let seed = 1; seed < 40; seed++) {
    const ap = DJV.autopilot.create({ minDwell: 90, maxDwell: 240, pauseSec: 180, rng: seeded(seed) });
    const offered = ['kaleido', 'neural', 'murmuration']; // the others are disabled / greyed out
    const hit = run(ap, 300, 'drop', { ids: offered, current: 'kaleido' });
    assert.ok(hit && offered.includes(hit.id) && hit.id !== 'kaleido', 'seed ' + seed + ' -> ' + (hit && hit.id));
  }
});

test('with nothing else to switch to it never switches', () => {
  assert.strictEqual(run(make(), 400, 'drop', { ids: ['liquid'], current: 'liquid' }), null);
});

test('touch() suppresses switching for 180 s and then it resumes', () => {
  const ap = make();
  run(ap, 100, null);                 // dwell is now past the minimum
  ap.touch();
  assert.strictEqual(run(ap, 179, 'drop'), null, 'quiet for the pause');
  assert.ok(run(ap, 5, 'drop'), 'resumes after the pause');
});

test('enabled:false never switches, not even at max dwell', () => {
  assert.strictEqual(run(make(), 1000, 'drop', { enabled: false }), null);
});

test('speed 2 halves the dwell times: minimum becomes 45 s, maximum 120 s', () => {
  assert.strictEqual(run(make(), 44, 'drop', { speed: 2 }), null);
  const hit = run(make(), 100, 'drop', { speed: 2 });
  assert.ok(hit && hit.t >= 45 && hit.t <= 46, 'first switch at ' + (hit && hit.t));
  assert.strictEqual(run(make(), 200, null, { speed: 2 }).t, 120);
});

test('after a switch the dwell timer restarts', () => {
  const ap = make();
  const first = run(ap, 300, 'drop');
  assert.ok(first);
  assert.strictEqual(run(ap, 89, 'drop', { current: first.id }), null);
});

test('a scene change made by someone else also restarts the dwell timer', () => {
  const ap = make();
  run(ap, 80, null);
  ap.update(1, null, IDS, 'neural', true, 1);                   // current changed manually
  assert.strictEqual(run(ap, 85, 'drop', { current: 'neural' }), null);
});

test('palette blend advances monotonically between rollovers, uses known palettes, and has no mode field', () => {
  const ap = make();
  let last = null;
  for (let i = 0; i < 400; i++) {
    const r = ap.update(1, null, IDS, 'liquid', true, 1);
    const b = r.paletteBlend;
    assert.ok(!('mode' in r) && !('mode' in b));
    assert.ok(b.t >= 0 && b.t <= 1);
    assert.notStrictEqual(b.from, b.to);
    assert.ok(DJV.autopilot.PALETTES.includes(b.from) && DJV.autopilot.PALETTES.includes(b.to));
    if (last && last.from === b.from && last.to === b.to) assert.ok(b.t >= last.t, 'monotonic');
    if (last && (last.from !== b.from)) assert.strictEqual(last.to, b.from, 'rolls over seamlessly');
    last = b;
  }
});

test('the auto palette drift only ever offers the five warm palettes', () => {
  assert.deepStrictEqual(Array.from(DJV.autopilot.PALETTES), ['ember', 'sunset', 'molten-gold', 'candle', 'hot-rose']);
});
