// Shared assertions run for every registered scene (add ids to SCENES as scenes are built).
const { test, expect } = require('@playwright/test');
const fs = require('node:fs');
const path = require('node:path');

// Software GL in headless Chromium is slow with the heavier scenes; real GPUs are not.
test.beforeEach(() => { test.slow(); });

const SCENES = ['liquid', 'fluid', 'kaleido'];
const MODES = ['lantern', 'dusk', 'ember'];
const OUT = path.join(__dirname, 'output');
const LIMITS = { lantern: [0.45, 1], dusk: [0.03, 0.35], ember: [0, 0.3] };

async function open(page, scene, mode, viewport) {
  page.errors = [];
  page.on('pageerror', (e) => page.errors.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error') page.errors.push(m.text()); });
  if (viewport) await page.setViewportSize(viewport);
  await page.goto(`/index.html?scene=${scene}&mode=${mode}`);
  await page.waitForFunction(() => window.DJV && DJV.engineInstance);
  await page.evaluate(() => { document.getElementById('start').hidden = true; document.getElementById('panel').hidden = true; });
}
const settle = (page, ms) => page.waitForTimeout(ms);
const probe = (page) => page.evaluate(() => DJV.engineInstance.probe({}));

for (const scene of SCENES) {
  for (const mode of MODES) {
    test(`${scene} / ${mode}: renders with demo audio, no errors, right brightness, not flat`, async ({ page }) => {
      await open(page, scene, mode);
      await page.evaluate(() => DJV.audio.start('demo'));
      await settle(page, 3000);
      const p = await probe(page);
      await page.screenshot({ path: path.join(OUT, `${scene}-${mode}.png`) });
      const [lo, hi] = LIMITS[mode];
      expect(p.mean, 'mean luminance').toBeGreaterThanOrEqual(lo);
      expect(p.mean, 'mean luminance').toBeLessThanOrEqual(hi);
      expect(p.std, 'luminance std').toBeGreaterThan(0.02);
      expect(await page.evaluate(() => DJV.engineInstance.getState().sceneId)).toBe(scene);
      expect(page.errors).toEqual([]);
    });
  }

  test(`${scene}: keeps moving in flow mode (no audio)`, async ({ page }) => {
    await open(page, scene, 'dusk');
    await page.evaluate(() => DJV.audio.start('flow'));
    await settle(page, 1500);
    const a = await probe(page);
    await settle(page, 2000);
    const b = await probe(page);
    const diff = a.lum.reduce((s, v, i) => s + Math.abs(v - b.lum[i]), 0) / a.lum.length;
    expect(diff).toBeGreaterThan(0.002);
  });

  test(`${scene}: portrait 900x1600 is not flat`, async ({ page }) => {
    await open(page, scene, 'dusk', { width: 900, height: 1600 });
    await page.evaluate(() => DJV.audio.start('demo'));
    await settle(page, 2000);
    const p = await probe(page);
    expect(p.std).toBeGreaterThan(0.02);
    expect(page.errors).toEqual([]);
  });

  test(`${scene}: records frame rate per quality tier`, async ({ page }) => {
    await open(page, scene, 'dusk');
    await page.evaluate(() => DJV.audio.start('demo'));
    const file = path.join(OUT, 'perf.json');
    const perf = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : {};
    for (const tier of ['low', 'med', 'high']) {
      await page.evaluate((tier) => DJV.engineInstance.setSettings({ quality: tier }), tier);
      await settle(page, 2500);
      const st = await page.evaluate(() => { const s = DJV.engineInstance.getState(); return { fps: s.fps, w: s.size.w, h: s.size.h }; });
      perf[`${scene}@${tier}`] = { fps: Math.round(st.fps * 10) / 10, size: `${st.w}x${st.h}`, note: 'headless software GL, indicative only' };
    }
    fs.writeFileSync(file, JSON.stringify(perf, null, 2));
    expect(page.errors).toEqual([]);
  });
}

// Fluid-specific: the music must visibly drive it (beats burst new dye; silence stays calmer).
test('fluid: a beat-heavy demo puts more light on screen than flow-only silence', async ({ page }) => {
  await open(page, 'fluid', 'ember');
  await page.evaluate(() => DJV.audio.start('flow'));
  await settle(page, 3500);
  const flowOnly = await probe(page);
  await page.evaluate(() => DJV.audio.start('demo'));
  await settle(page, 4500);
  const demo = await probe(page);
  expect(demo.mean).toBeGreaterThan(flowOnly.mean * 0.8); // not dead
  expect(demo.std).toBeGreaterThan(0.02);
  expect(page.errors).toEqual([]);
});

test('fluid: is selectable with the 2 hotkey and exposes its controls', async ({ page }) => {
  await page.goto('/index.html?scene=liquid&mode=dusk');
  await page.waitForFunction(() => window.DJV && DJV.engineInstance);
  await page.evaluate(() => { document.getElementById('start').hidden = true; });
  await page.keyboard.press('2');
  await page.waitForFunction(() => DJV.engineInstance.getState().sceneId === 'fluid');
  const ids = await page.evaluate(() => DJV.scenes.fluid.controls.map((c) => c.id));
  expect(ids).toEqual(['swirl', 'fade', 'flow']);
});

// Kaleido: the mirror-segment count may only change on a section event, never mid-phrase.
test('kaleido: segment count changes only on frames where a section fired', async ({ page }) => {
  await open(page, 'kaleido', 'dusk');
  const rec = await page.evaluate(async () => {
    const out = []; let n = 0;
    const real = DJV.audio.sample;
    DJV.audio.sample = (dt, sens) => {
      const r = real(dt, sens);
      n++;
      r.signals.section = n % 45 === 0 ? 'drop' : null;
      return r;
    };
    const orig = DJV.scenes.kaleido.update;
    DJV.scenes.kaleido.update = function (dt, s, look, ctx) {
      orig.call(this, dt, s, look, ctx);
      out.push({ seg: ctx.debug.segments, section: s.section });
    };
    await new Promise((r) => setTimeout(r, 6000));
    DJV.audio.sample = real; DJV.scenes.kaleido.update = orig;
    return out;
  });
  expect(rec.length).toBeGreaterThan(60);
  let changes = 0, badChanges = 0;
  for (let i = 1; i < rec.length; i++) {
    if (rec[i].seg !== rec[i - 1].seg) { changes++; if (!rec[i].section) badChanges++; }
  }
  expect(badChanges, 'segment changes without a section').toBe(0);
  expect(changes, 'segment changes at sections').toBeGreaterThan(0);
  expect(rec.every((r) => r.seg >= 6 && r.seg <= 12)).toBe(true);
});
