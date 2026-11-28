(function (root) {
  'use strict';
  const DJV = root.DJV;

  // Keeps a point inside a camera's picture. The flock used to be held by a loose ellipsoid, which is not the
  // camera's view: a boid beside the lens, or one that overshot at 2.6 units a second, was off screen. This works
  // in the camera's own space, so it holds for any camera angle and any aspect (a portrait phone as well as a
  // projector).
  //   margin  the hard wall, as a share of the true frame edge (so nothing touches the edge)
  //   soft    where gentle steering back inward begins, as a share of the wall
  //   zmin/zmax  the nearest and farthest distance from the lens a boid may have
  const LIMITS = { margin: 0.9, soft: 0.7, zmin: 2.2, zmax: 11 };
  const STEER = 10;          // inward acceleration at the wall, units per second squared
  const BOUNCE = 0.6;        // how much speed a boid keeps when it meets the wall

  const fin = Number.isFinite;

  // p: camera position; r, u, f: its right, up and forward unit vectors; fov: vertical, in degrees.
  function makeView(p, r, u, f, fovDeg, aspect) {
    const th = Math.tan((fovDeg * Math.PI) / 360);
    return { p: [p[0], p[1], p[2]], r: [r[0], r[1], r[2]], u: [u[0], u[1], u[2]], f: [f[0], f[1], f[2]], th, ta: th * aspect };
  }

  // Moves boid i (at pos[i..i+2], vel[i..i+2]) back inside the picture and turns its velocity inward when it
  // meets the wall. With dt > 0 it also eases boids near the wall inward first, so they curve away rather than
  // slide along the edge.
  function keep(pos, vel, i, view, dt) {
    const { p, r, u, f } = view;
    let px = pos[i], py = pos[i + 1], pz = pos[i + 2];
    let vx = vel[i], vy = vel[i + 1], vz = vel[i + 2];
    if (!fin(px) || !fin(py) || !fin(pz)) { px = p[0] + f[0] * 6; py = p[1] + f[1] * 6; pz = p[2] + f[2] * 6; vx = vy = vz = 0; }
    if (!fin(vx) || !fin(vy) || !fin(vz)) { vx = vy = vz = 0; }
    const hold = (axis, amount, sign) => {                            // move the point and turn its velocity, along `axis`
      px -= axis[0] * amount * sign; py -= axis[1] * amount * sign; pz -= axis[2] * amount * sign;
    };
    const bounce = (axis, sign) => {                                  // remove an outward velocity component (and a little more)
      const v = (vx * axis[0] + vy * axis[1] + vz * axis[2]) * sign;
      if (v > 0) { const k = (1 + BOUNCE) * v * sign; vx -= axis[0] * k; vy -= axis[1] * k; vz -= axis[2] * k; }
    };

    let dx = px - p[0], dy = py - p[1], dz = pz - p[2];
    let zc = dx * f[0] + dy * f[1] + dz * f[2];
    if (zc < LIMITS.zmin) { px += f[0] * (LIMITS.zmin - zc); py += f[1] * (LIMITS.zmin - zc); pz += f[2] * (LIMITS.zmin - zc); bounce(f, -1); zc = LIMITS.zmin; }
    else if (zc > LIMITS.zmax) { px -= f[0] * (zc - LIMITS.zmax); py -= f[1] * (zc - LIMITS.zmax); pz -= f[2] * (zc - LIMITS.zmax); bounce(f, 1); zc = LIMITS.zmax; }

    dx = px - p[0]; dy = py - p[1]; dz = pz - p[2];
    const axes = [[r, view.ta], [u, view.th]];
    for (let a = 0; a < 2; a++) {
      const axis = axes[a][0], lim = zc * axes[a][1] * LIMITS.margin;
      const c = dx * axis[0] + dy * axis[1] + dz * axis[2], sign = c < 0 ? -1 : 1, mag = Math.abs(c);
      if (dt > 0 && mag > LIMITS.soft * lim) {
        const k = Math.min(2, (mag - LIMITS.soft * lim) / ((1 - LIMITS.soft) * lim)) * STEER * dt;
        vx -= axis[0] * sign * k; vy -= axis[1] * sign * k; vz -= axis[2] * sign * k;
      }
      if (mag > lim) { hold(axis, mag - lim, sign); bounce(axis, sign); dx = px - p[0]; dy = py - p[1]; dz = pz - p[2]; }
    }
    pos[i] = px; pos[i + 1] = py; pos[i + 2] = pz;
    vel[i] = vx; vel[i + 1] = vy; vel[i + 2] = vz;
  }

  DJV.frustumKeep = { makeView, keep, LIMITS };
})(globalThis);
