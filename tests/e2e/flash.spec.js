// Flash safety (hard-coded in the app, verified here): for every scene and brightness mode, sample the
// whole-frame mean luminance every frame for 10 s under Demo audio including a synthetic drop, and check
// that no 1 s window has more than 3 reversals of amplitude > 0.1 and no frame-to-frame jump exceeds 0.25.
const { test, expect } = require('@playwright/test');

const SCENES = ['lava', 'liquidlight', 'kaleido', 'reaction', 'neural', 'murmuration', 'mandelbrot'];
const MODES = ['lantern', 'dusk', 'ember'];

// Software GL renders the heavy scenes at about 1 fps and every luminance read waits for the whole GPU queue, so
// this spec uses a small viewport and the Low tier to get enough samples. The limiter under test does not
// depend on the tier; how it feels at full size on the real wall is on MANUAL_CHECKLIST.md.
test.use({ viewport: { width: 640, height: 360 } });

// Swings larger than `amp` (a zig-zag filter), each stamped with its time.
function swings(series, amp) {
  const out = [];
  let dir = 0, ext = series[0], extT = series[0].t;
  for (const p of series) {
    if (dir >= 0 && p.v > ext.v) { ext = p; }
    if (dir <= 0 && p.v < ext.v) { ext = p; }
    if (dir === 0) { if (Math.abs(p.v - series[0].v) > amp) dir = p.v > series[0].v ? 1 : -1; if (dir !== 0) ext = p; continue; }
    if (dir === 1 && ext.v - p.v > amp) { out.push(p.t); dir = -1; ext = p; }
    else if (dir === -1 && p.v - ext.v > amp) { out.push(p.t); dir = 1; ext = p; }
  }
  return out;
}

for (const scene of SCENES) {
  for (const mode of MODES) {
    test(`${scene} / ${mode}: flash limits hold through a drop`, async ({ page }) => {
      test.slow();
      page.errors = [];
      page.on('pageerror', (e) => page.errors.push(String(e)));
      await page.goto(`/index.html?scene=${scene}&mode=${mode}&autopilot=0&quality=low`);
      await page.waitForFunction(() => window.DJV && DJV.engineInstance && DJV.engineInstance.getState().frames > 5);
      await page.evaluate(() => { document.getElementById('start').hidden = true; document.getElementById('panel').hidden = true; });
      const series = await page.evaluate(async () => {
        await DJV.audio.start('demo');
        await DJV.engineInstance.probe({});        // wait out first shader compilation (slow in software GL) before timing
        await new Promise((r) => setTimeout(r, 1500));
        const real = DJV.audio.sample; let n = 0;
        DJV.audio.sample = (dt, sens) => {           // a synthetic drop at ~3 s: a build-up of beats, then the section event
          const o = real(dt, sens); n++;
          const t = performance.now() - t0;
          if (t > 3000 && t < 3050) o.signals.section = 'drop';
          if (t > 3000 && t < 3800) { o.signals.onset = 1; o.signals.bass = 1; o.signals.energy = 1; o.signals.swell = 1; }
          return o;
        };
        const t0 = performance.now(), out = [];
        while (performance.now() - t0 < 10000) { const p = await DJV.engineInstance.probe({}); out.push({ t: (performance.now() - t0) / 1000, v: p.mean }); }
        DJV.audio.sample = real;
        return out;
      });
      expect(series.length, 'luminance samples taken in 10 s').toBeGreaterThan(8);
      let maxJump = 0;
      for (let i = 1; i < series.length; i++) maxJump = Math.max(maxJump, Math.abs(series[i].v - series[i - 1].v));
      expect(maxJump, 'largest frame-to-frame jump in mean luminance').toBeLessThanOrEqual(0.25);
      const sw = swings(series, 0.1);
      for (let i = 0; i < sw.length; i++) {
        const inWindow = sw.filter((t) => t >= sw[i] && t < sw[i] + 1).length;
        expect(inWindow, `reversals within 1 s from t=${sw[i].toFixed(2)}`).toBeLessThanOrEqual(3);
      }
      expect(page.errors).toEqual([]);
    });
  }
}
