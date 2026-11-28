'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { loadDJV } = require('./helpers/load');

const DJV = loadDJV(['js/core/namespace.js', 'js/core/frustumkeep.js']);
const FK = DJV.frustumKeep;

const seeded = (seed) => () => { seed = (seed * 16807) % 2147483647; return (seed - 1) / 2147483646; };
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const norm = (v) => { const l = Math.hypot(...v); return v.map((x) => x / l); };
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

// A camera at `pos` looking at the origin, like the scene's orbiting camera.
function lookAtOrigin(pos, fov, aspect) {
  const f = norm([-pos[0], -pos[1], -pos[2]]);
  const r = norm(cross(f, [0, 1, 0])), u = cross(r, f);
  return FK.makeView(pos, r, u, f, fov, aspect);
}
function camCoords(view, p) {
  const d = [p[0] - view.p[0], p[1] - view.p[1], p[2] - view.p[2]];
  return { x: dot(d, view.r), y: dot(d, view.u), z: dot(d, view.f) };
}
const VIEWS = () => [
  lookAtOrigin([0, 0, 7], 50, 16 / 9), lookAtOrigin([7, 0.4, 0], 50, 16 / 9), lookAtOrigin([4.9, 0.3, -5], 50, 9 / 16),
  lookAtOrigin([-6, -0.5, 3.5], 50, 1), lookAtOrigin([0.5, 0.4, -7], 50, 21 / 9),
];

test('after keep(), every boid anywhere in space is inside the picture, for any camera angle and aspect', () => {
  const rnd = seeded(5);
  for (const view of VIEWS()) {
    const pos = new Float32Array(3 * 400), vel = new Float32Array(3 * 400);
    for (let i = 0; i < 400; i++) {
      for (let k = 0; k < 3; k++) { pos[i * 3 + k] = (rnd() - 0.5) * 60; vel[i * 3 + k] = (rnd() - 0.5) * 3; }
      FK.keep(pos, vel, i * 3, view, 1 / 60);
      const c = camCoords(view, [pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2]]);
      const tol = 2e-4;                                              // positions are float32
      assert.ok(c.z >= FK.LIMITS.zmin - tol && c.z <= FK.LIMITS.zmax + tol, `depth ${c.z}`);
      assert.ok(Math.abs(c.x) <= c.z * view.ta * FK.LIMITS.margin + tol, `x ${c.x} at depth ${c.z}`);
      assert.ok(Math.abs(c.y) <= c.z * view.th * FK.LIMITS.margin + tol, `y ${c.y} at depth ${c.z}`);
    }
  }
});

test('a boid comfortably inside is left exactly as it was', () => {
  const view = lookAtOrigin([0, 0, 7], 50, 16 / 9);
  const pos = new Float32Array([0.5, 0.3, 0.2]), vel = new Float32Array([0.4, -0.2, 0.1]);
  const p0 = Array.from(pos), v0 = Array.from(vel);
  FK.keep(pos, vel, 0, view, 1 / 60);
  assert.deepStrictEqual(Array.from(pos), p0);
  assert.deepStrictEqual(Array.from(vel), v0);
});

test('a boid pushed through the edge bounces back in: it ends up moving inward', () => {
  const view = lookAtOrigin([0, 0, 7], 50, 16 / 9);
  for (const sign of [1, -1]) for (const axis of ['x', 'y']) {
    const dir = axis === 'x' ? view.r : view.u, lim = axis === 'x' ? view.ta : view.th;
    // at depth 7, well beyond the edge, moving outward
    const p = [view.f[0] * 7 + dir[0] * sign * 7 * lim * 1.5, view.f[1] * 7 + dir[1] * sign * 7 * lim * 1.5, view.f[2] * 7 + dir[2] * sign * 7 * lim * 1.5].map((v, i) => v + view.p[i]);
    const pos = new Float32Array(p), vel = new Float32Array([dir[0] * sign * 2, dir[1] * sign * 2, dir[2] * sign * 2]);
    FK.keep(pos, vel, 0, view, 1 / 60);
    const outward = dot([vel[0], vel[1], vel[2]], dir) * sign;
    assert.ok(outward <= 1e-6, `${axis}${sign}: still heading out at ${outward}`);
  }
});

test('near the edge a boid is steered inward before it ever hits the wall (position untouched, velocity eased)', () => {
  const view = lookAtOrigin([0, 0, 7], 50, 16 / 9);
  const zc = 7, edge = zc * view.ta * FK.LIMITS.margin;
  const x = edge * (FK.LIMITS.soft + 0.5 * (1 - FK.LIMITS.soft));    // inside the wall, past the soft line
  const pos = new Float32Array([x, 0, 0]), vel = new Float32Array([1.5, 0, 0]);
  FK.keep(pos, vel, 0, view, 1 / 60);
  assert.strictEqual(pos[0], Math.fround(x), 'position moved before the wall');
  assert.ok(vel[0] < 1.5 - 1e-4, 'not steered inward: ' + vel[0]);
});

test('keep() is idempotent: a second call changes nothing', () => {
  const rnd = seeded(9), view = lookAtOrigin([4.9, 0.3, -5], 50, 9 / 16);
  for (let i = 0; i < 100; i++) {
    const pos = new Float32Array([(rnd() - 0.5) * 40, (rnd() - 0.5) * 40, (rnd() - 0.5) * 40]), vel = new Float32Array([rnd() - 0.5, rnd() - 0.5, rnd() - 0.5]);
    FK.keep(pos, vel, 0, view, 0);                                    // dt 0: no soft steering, hard rule only
    const p1 = Array.from(pos), v1 = Array.from(vel);
    FK.keep(pos, vel, 0, view, 0);
    p1.forEach((v, k) => assert.ok(Math.abs(v - pos[k]) < 1e-5));
    v1.forEach((v, k) => assert.ok(Math.abs(v - vel[k]) < 1e-5));
  }
});

test('non-finite boids are brought back into view instead of poisoning the flock', () => {
  const view = lookAtOrigin([0, 0, 7], 50, 16 / 9);
  const pos = new Float32Array([NaN, Infinity, 3]), vel = new Float32Array([NaN, 1, Infinity]);
  FK.keep(pos, vel, 0, view, 1 / 60);
  for (const v of [...pos, ...vel]) assert.ok(Number.isFinite(v));
  const c = camCoords(view, [pos[0], pos[1], pos[2]]);
  assert.ok(c.z >= FK.LIMITS.zmin - 1e-4 && Math.abs(c.x) <= c.z * view.ta && Math.abs(c.y) <= c.z * view.th);
});

test('the limits leave room: the wall sits inside the frame and the roost fits', () => {
  assert.ok(FK.LIMITS.margin > 0.6 && FK.LIMITS.margin < 1);
  assert.ok(FK.LIMITS.soft > 0.4 && FK.LIMITS.soft < FK.LIMITS.margin);
  assert.ok(FK.LIMITS.zmin >= 1.5 && FK.LIMITS.zmax > FK.LIMITS.zmin + 4);
});
