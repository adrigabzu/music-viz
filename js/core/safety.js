(function (root) {
  'use strict';
  const DJV = root.DJV;
  const clamp = (x, lo, hi) => (x < lo ? lo : x > hi ? hi : x);

  // Hard-coded flash safety. Exposure is low-passed (tau 0.25 s) and slew-limited (2 units/s),
  // so rapid input can never produce more than a few small luminance changes per second.
  // Onset pulses are capped at 0.6 and may rise at most 4 units/s.
  function createLimiter() {
    let lp = null, cur = null, pulseCur = 0;

    function exposure(target, dt) {
      if (cur === null) { lp = cur = target; return cur; }
      lp += (target - lp) * (1 - Math.exp(-dt / 0.25));
      cur += clamp(lp - cur, -2 * dt, 2 * dt);
      return cur;
    }

    function pulse(onset, dt) {
      const p = Math.min(onset, 0.6);
      pulseCur = p > pulseCur ? Math.min(p, pulseCur + 4 * dt) : p;
      return pulseCur;
    }

    return { exposure, pulse };
  }

  DJV.safety = { createLimiter };
})(globalThis);
