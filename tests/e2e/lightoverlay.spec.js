const { test, expect } = require('@playwright/test');
const path = require('node:path');

// A flat fake scene makes the frame deterministic, so any difference comes from the liquid light overlay alone.
async function boot(page, quality, extra = {}) {
  page.errors = [];
  page.on('pageerror', (e) => page.errors.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error') page.errors.push(m.text()); });
  await page.goto('/index.html?noboot');
  await page.waitForFunction(() => window.DJV && DJV.boot);
  await page.addScriptTag({ path: path.join(__dirname, 'fixtures/fakescenes.js') });
  await page.evaluate(([quality, extra]) => { window.__eng = DJV.boot({ scene: 'fake3', mode: 'dusk', quality, autopilot: false, palette: 'ember', ...extra }); document.getElementById('start').hidden = true; }, [quality, extra]);
  await page.waitForFunction(() => __eng.getState().frames > 5);
}
const settle = (page, ms = 700) => page.waitForTimeout(ms);
const lum = async (page) => (await page.evaluate(() => __eng.probe({}))).lum;
const meanAbs = (a, b) => a.reduce((s, v, i) => s + Math.abs(v - b[i]), 0) / a.length;

test('at tier high, turning the liquid light overlay on changes the frame', async ({ page }) => {
  await boot(page, 'high');
  await page.evaluate(() => __eng.setSettings({ liquidLight: false })); await settle(page);
  const off = await lum(page);
  await page.evaluate(() => __eng.setSettings({ liquidLight: true, liquidLightIntensity: 0.8 })); await settle(page);
  const on = await lum(page);
  expect(meanAbs(off, on)).toBeGreaterThan(0.01);
  expect(page.errors).toEqual([]);
});

test('at tier low, the overlay has no effect and the panel shows it disabled', async ({ page }) => {
  await boot(page, 'low');
  await page.evaluate(() => __eng.setSettings({ liquidLight: false })); await settle(page);
  const off = await lum(page);
  await page.evaluate(() => __eng.setSettings({ liquidLight: true, liquidLightIntensity: 1 })); await settle(page);
  const on = await lum(page);
  expect(meanAbs(off, on)).toBeLessThan(0.001);
  await expect(page.locator('#ctl-liquidLight')).toBeDisabled();
  await expect(page.locator('#ctl-liquidLightIntensity')).toBeDisabled();
});

test('with intensity 0 the frame equals the overlay-off frame', async ({ page }) => {
  await boot(page, 'high');
  await page.evaluate(() => __eng.setSettings({ liquidLight: false })); await settle(page);
  const off = await lum(page);
  await page.evaluate(() => __eng.setSettings({ liquidLight: true, liquidLightIntensity: 0 })); await settle(page);
  const zero = await lum(page);
  expect(meanAbs(off, zero)).toBeLessThan(0.002);
});

test('the overlay keeps the palette warm: the most saturated pixels stay in the warm hue range when accent is 0', async ({ page }) => {
  for (const mode of ['dusk', 'lantern', 'ember']) {
    await boot(page, 'high', { accent: 0, mode });
    await page.evaluate(() => __eng.setSettings({ liquidLight: true, liquidLightIntensity: 1 })); await settle(page, 900);
    const pts = []; for (let y = 0; y < 12; y++) for (let x = 0; x < 20; x++) pts.push([(x + 0.5) / 20, (y + 0.5) / 12]);
    const samples = (await page.evaluate((pts) => __eng.probe({ points: pts }), pts)).samples;
    const hsv = samples.map(([r, g, b]) => {
      const mx = Math.max(r, g, b) / 255, mn = Math.min(r, g, b) / 255, d = mx - mn;
      let h = 0;
      if (d > 0) { const R = r / 255, G = g / 255, B = b / 255; h = mx === R ? ((G - B) / d) % 6 : mx === G ? (B - R) / d + 2 : (R - G) / d + 4; h = (h * 60 + 360) % 360; }
      return { h, s: mx === 0 ? 0 : d / mx };
    }).sort((a, b) => b.s - a.s).slice(0, Math.ceil(samples.length * 0.1));
    for (const p of hsv) expect(p.h >= 330 || p.h <= 65, `${mode}: hue ${Math.round(p.h)} sat ${p.s.toFixed(2)}`).toBe(true);
  }
});
