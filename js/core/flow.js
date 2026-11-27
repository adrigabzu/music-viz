(function (root) {
  'use strict';
  const DJV = root.DJV;
  const clamp01 = (x) => (x < 0 ? 0 : x > 1 ? 1 : x);
  const lerp = (a, b, t) => a + (b - a) * t;

  // Synthetic "energy" signal used when there is no audio: slow bass swells,
  // soft pulses, and an occasional large swell, in the same shape as analysis output.
  function createFlow(rng) {
    const R = (a, b) => a + (b - a) * rng();
    let t = 0;
    let nextPulse = R(1.5, 4), nextBass = R(8, 16), nextLarge = R(45, 90);
    let pulse = 0, bassT = Infinity, swell = 0, swellPeak = 0;

    function step(dt) {
      t += dt;
      pulse *= Math.exp(-dt / 0.4);
      let section = null;

      if (t >= nextPulse) { pulse = 0.5; nextPulse = t + R(1.5, 4); }
      if (t >= nextBass) { bassT = 0; nextBass = t + R(8, 16); }
      if (t >= nextLarge) { section = 'drop'; swellPeak = 1; nextLarge = t + R(45, 90); }

      bassT += dt;
      let env = 0;
      if (bassT < 2) env = 0.5 - 0.5 * Math.cos(Math.PI * bassT / 2);
      else if (bassT < 6) env = 0.5 + 0.5 * Math.cos(Math.PI * (bassT - 2) / 4);

      swell += (swellPeak - swell) * (1 - Math.exp(-dt / 0.8));
      swellPeak *= Math.exp(-dt / 6);

      const bass = 0.25 + 0.55 * env;
      const lowMid = 0.3 + 0.15 * Math.sin(0.5 * t);
      const mid = 0.3 + 0.12 * Math.sin(0.37 * t + 1);
      const treble = 0.2 + 0.1 * Math.sin(0.8 * t + 2) + 0.15 * pulse;
      const energy = 0.4 * bass + 0.2 * lowMid + 0.25 * mid + 0.15 * treble;
      return {
        bass: clamp01(bass), lowMid: clamp01(lowMid), mid: clamp01(mid), treble: clamp01(treble),
        energy: clamp01(energy), onset: clamp01(pulse), swell: clamp01(swell),
        levelDb: -30, section,
      };
    }
    return { step };
  }

  const FIELDS = ['bass', 'lowMid', 'mid', 'treble', 'energy', 'onset', 'swell', 'levelDb'];
  const ZERO = { bass: 0, lowMid: 0, mid: 0, treble: 0, energy: 0, onset: 0, swell: 0, levelDb: -100, section: null };

  // Decides when real audio counts as lost and cross-fades real <-> flow signals.
  function createSupervisor(cfg, flow) {
    let flowing = false, silentFor = 0, liveFor = 0, mix = 0, lastReal = ZERO;

    function update(dt, real, streamAlive) {
      const f = flow.step(dt);
      const dead = !streamAlive || !real;
      if (real) lastReal = real;

      if (dead) {
        flowing = true; silentFor = 0; liveFor = 0;
      } else if (real.levelDb < cfg.silenceDb) {
        silentFor += dt; liveFor = 0;
        if (silentFor > cfg.silenceSec) flowing = true;
      } else {
        silentFor = 0;
        if (flowing) {
          liveFor += dt;
          if (liveFor >= cfg.resumeSec) flowing = false;
        } else liveFor = 0;
      }

      const step = dt / cfg.fadeSec;
      mix = flowing ? Math.min(1, mix + step) : Math.max(0, mix - step);

      const r = real || lastReal;
      let signals;
      if (mix === 0) signals = r;
      else if (mix === 1) signals = f;
      else {
        signals = {};
        for (const k of FIELDS) signals[k] = lerp(r[k], f[k], mix);
        signals.section = mix < 0.5 ? r.section : f.section;
      }
      return { signals, flowing, mix };
    }
    return { update };
  }

  DJV.flow = { createFlow, createSupervisor };
})(globalThis);
