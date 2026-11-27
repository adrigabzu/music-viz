(function (root) {
  'use strict';
  const DJV = root.DJV;

  const BAND_DEF = [['bass', 20, 150], ['lowMid', 150, 500], ['mid', 500, 2000], ['treble', 2000, 10000]];
  const WEIGHTS = [0.4, 0.2, 0.25, 0.15];
  const DB_FLOOR = -140;   // clamp for -Infinity / NaN bins
  const RANGE_DB = 30;     // dynamic range below the tracked ceiling
  const CEIL_MIN = -60;    // absolute ceiling floor, so silence never normalises up
  const COOLDOWN = 8;      // seconds between section events of the same kind

  const clamp01 = (x) => (x < 0 ? 0 : x > 1 ? 1 : x);
  const lerpTo = (cur, target, dt, tau) => cur + (target - cur) * (1 - Math.exp(-dt / tau));

  function createAnalyzer(cfg) {
    const bins = cfg.fftSize / 2;
    const bands = BAND_DEF.map(([name, lo, hi]) => {
      const a = Math.max(1, Math.round(lo * cfg.fftSize / cfg.sampleRate));
      const b = Math.min(bins - 1, Math.max(a, Math.round(hi * cfg.fftSize / cfg.sampleRate)));
      return { name, a, b, ceil: null, env: 0, prev: 0 };
    });

    let t = 0, energyEnv = 0, pulse = 0, swell = 0, swellPeak = 0, lastOnset = -1;
    let fluxMean = 0, fluxVar = 0;
    let lvlF = null, lvlS = 0, lvlL = 0;
    let low = false, lowTimer = 0;
    const lastEmit = { build: -1e9, breakdown: -1e9, drop: -1e9 };
    const hist = []; // {t, s}

    function emit(kind) {
      if (t - lastEmit[kind] < COOLDOWN) return null;
      lastEmit[kind] = t;
      return kind;
    }

    function process(freqDb, dt, opts) {
      const sens = (opts && opts.sensitivity) || 1;
      t += dt;

      let maxDb = DB_FLOOR, energyRaw = 0, flux = 0;
      const out = {};
      bands.forEach((band, bi) => {
        let sum = 0;
        const n = band.b - band.a + 1;
        for (let i = band.a; i <= band.b; i++) {
          let db = freqDb[i];
          if (!(db > DB_FLOOR)) db = DB_FLOOR;
          sum += Math.pow(10, db / 10);
        }
        const meanDb = 10 * Math.log10(sum / n);
        if (meanDb > maxDb) maxDb = meanDb;

        if (band.ceil === null) band.ceil = Math.max(CEIL_MIN, meanDb);
        else if (meanDb > band.ceil) band.ceil = lerpTo(band.ceil, meanDb, dt, 6);
        else band.ceil = Math.max(CEIL_MIN, band.ceil - 2 * dt);

        const v = clamp01(((meanDb - (band.ceil - RANGE_DB)) / RANGE_DB) * sens);
        flux += WEIGHTS[bi] * Math.max(0, v - band.prev);
        band.prev = v;
        energyRaw += WEIGHTS[bi] * v;
        band.env = lerpTo(band.env, v, dt, v > band.env ? 0.04 : 0.25);
        out[band.name] = band.env;
      });

      energyEnv = lerpTo(energyEnv, energyRaw, dt, energyRaw > energyEnv ? 0.15 : 0.4);
      out.energy = clamp01(energyEnv);

      // Onset: spectral flux against a ~1 s running mean + 1.5 sigma.
      const thr = Math.max(0.2 / sens, fluxMean + 1.5 * Math.sqrt(fluxVar));
      if (flux > thr && t - lastOnset >= 0.12) {
        pulse = Math.max(pulse, clamp01(0.5 + flux));
        lastOnset = t;
      }
      const dev = flux - fluxMean;
      fluxMean = lerpTo(fluxMean, flux, dt, 1);
      fluxVar = lerpTo(fluxVar, dev * dev, dt, 1);
      pulse *= Math.exp(-dt / 0.25);
      out.onset = pulse;

      // Sections, from the broadband level in dB.
      if (lvlF === null) { lvlF = lvlS = lvlL = maxDb; }
      lvlF = lerpTo(lvlF, maxDb, dt, 0.25);
      lvlS = lerpTo(lvlS, maxDb, dt, 1.5);
      lvlL = lerpTo(lvlL, maxDb, dt, 15);
      hist.push({ t, s: lvlS });
      while (hist.length > 1 && t - hist[0].t > 4.2) hist.shift();
      const old = hist[0];

      let section = null;
      if (!low) {
        if (lvlS < lvlL - 6 && lvlL > -70) lowTimer += dt; else lowTimer = 0;
        if (lowTimer >= 1) { section = emit('breakdown'); low = true; lowTimer = 0; }
      }
      if (low && lvlF > lvlL - 2) { section = emit('drop') || section; low = false; }
      else if (!low && lvlF > lvlS + 10) section = emit('drop') || section;
      if (!section && !low && t - old.t >= 3 && lvlS - old.s > 4) section = emit('build');
      out.section = section;

      if (section === 'drop') swellPeak = 1;
      swell = lerpTo(swell, swellPeak, dt, 0.5);
      swellPeak *= Math.exp(-dt / 3);
      out.swell = clamp01(swell);

      out.levelDb = maxDb;
      return out;
    }

    return { process };
  }

  DJV.analysis = { createAnalyzer };
})(globalThis);
