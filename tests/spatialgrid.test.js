const test = require('node:test');
const assert = require('node:assert');
const { loadDJV } = require('./helpers/load');

const DJV = loadDJV(['js/core/namespace.js', 'js/core/spatialgrid.js']);

function randomPoints(n, seed) {
  let s = seed;
  const rnd = () => { s = (s * 1664525 + 1013904223) % 4294967296; return s / 4294967296; };
  const p = new Float32Array(n * 3);
  for (let i = 0; i < n * 3; i++) p[i] = rnd();
  return p;
}
function brute(p, n, i, r) {
  const out = [];
  for (let j = 0; j < n; j++) {
    if (j === i) continue;
    const dx = p[j * 3] - p[i * 3], dy = p[j * 3 + 1] - p[i * 3 + 1], dz = p[j * 3 + 2] - p[i * 3 + 2];
    if (dx * dx + dy * dy + dz * dz <= r * r) out.push(j);
  }
  return out.sort((a, b) => a - b);
}

test('neighbours equals brute force for 500 random points at radius 0.1', () => {
  const n = 500, p = randomPoints(n, 7);
  const g = DJV.spatialGrid.create(0.1);
  g.rebuild(p, n);
  for (let i = 0; i < n; i++) {
    const out = [];
    const c = g.neighbours(i, 0.1, out);
    assert.strictEqual(c, out.length);
    assert.deepStrictEqual(out.slice(0, c).sort((a, b) => a - b), brute(p, n, i, 0.1), 'point ' + i);
  }
});

test('works when the radius is larger than the cell size', () => {
  const n = 300, p = randomPoints(n, 11);
  const g = DJV.spatialGrid.create(0.05);
  g.rebuild(p, n);
  for (let i = 0; i < n; i += 7) {
    const out = [];
    const c = g.neighbours(i, 0.17, out);
    assert.deepStrictEqual(out.slice(0, c).sort((a, b) => a - b), brute(p, n, i, 0.17));
  }
});

test('zero points returns zero neighbours and does not throw', () => {
  const g = DJV.spatialGrid.create(0.1);
  g.rebuild(new Float32Array(0), 0);
  assert.strictEqual(g.neighbours(0, 0.1, []), 0);
});

test('a point exactly on a cell edge is found from both sides', () => {
  const p = new Float32Array([0.0999, 0.5, 0.5, 0.1001, 0.5, 0.5, 0.1, 0.5, 0.5]);
  const g = DJV.spatialGrid.create(0.1);
  g.rebuild(p, 3);
  const a = [], b = [], c = [];
  g.neighbours(0, 0.01, a); g.neighbours(1, 0.01, b); g.neighbours(2, 0.01, c);
  assert.ok(a.includes(1) && a.includes(2), 'left of the edge sees both');
  assert.ok(b.includes(0) && b.includes(2), 'right of the edge sees both');
  assert.ok(c.includes(0) && c.includes(1), 'on the edge sees both');
});

test('rebuild can be called again with different points', () => {
  const g = DJV.spatialGrid.create(0.1);
  g.rebuild(randomPoints(100, 1), 100);
  const p = randomPoints(40, 2);
  g.rebuild(p, 40);
  const out = [];
  const c = g.neighbours(3, 0.2, out);
  assert.deepStrictEqual(out.slice(0, c).sort((a, b) => a - b), brute(p, 40, 3, 0.2));
});
