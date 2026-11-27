const { test, expect } = require('@playwright/test');
const path = require('node:path');

// The real timings are minutes long, so the page's autopilot is created with 1-2 s dwell for these tests.
async function boot(page, withUi) {
  page.errors = [];
  page.on('pageerror', (e) => page.errors.push(String(e)));
  await page.goto('/index.html?noboot');
  await page.waitForFunction(() => window.DJV && DJV.engine && DJV.autopilot);
  await page.addScriptTag({ path: path.join(__dirname, 'fixtures/fakescenes.js') });
  await page.evaluate(async (withUi) => {
    const orig = DJV.autopilot.create;
    window.__aps = [];
    DJV.autopilot.create = (cfg) => {
      const ap = orig({ ...cfg, minDwell: 1, maxDwell: 2, pauseSec: 4 });
      window.__touches = 0;
      const t = ap.touch; ap.touch = () => { window.__touches++; t(); };
      window.__aps.push(ap);
      return ap;
    };
    await DJV.audio.start('flow');
    if (withUi) window.__eng = DJV.boot({ scene: 'fake1', autopilot: true, quality: 'high' });
    else window.__eng = DJV.engine.init(document.getElementById('stage'), { ...DJV.settings.defaults, scene: 'fake1', quality: 'high', autopilot: true });
  }, withUi);
  await page.waitForFunction(() => __eng.getState().frames > 3);
}
const sceneId = (page) => page.evaluate(() => __eng.getState().sceneId);

test('with autopilot on, the scene changes by itself and the change is a transition', async ({ page }) => {
  await boot(page);
  const first = await sceneId(page);
  await page.waitForFunction((first) => __eng.getState().sceneId !== first, first, { timeout: 12000 });
  expect(await page.evaluate(() => __eng.getState().transitioning)).toBe(true);
  expect(page.errors).toEqual([]);
});

test('with autopilot off, the scene never changes by itself', async ({ page }) => {
  await boot(page);
  await page.evaluate(() => __eng.setSettings({ autopilot: false }));
  const first = await sceneId(page);
  await page.waitForTimeout(6000);
  expect(await sceneId(page)).toBe(first);
});

test('touching a control pauses the autopilot', async ({ page }) => {
  await boot(page, true);
  await page.evaluate(() => { document.getElementById('start').hidden = true; });
  const before = await page.evaluate(() => window.__touches);
  await page.evaluate(() => { const el = document.getElementById('ctl-brightness'); el.value = 1.2; el.dispatchEvent(new Event('input', { bubbles: true })); });
  expect(await page.evaluate(() => window.__touches)).toBeGreaterThan(before);
  // toggling the autopilot itself is not a "touch"
  const mid = await page.evaluate(() => window.__touches);
  await page.keyboard.press('a'); await page.keyboard.press('a');
  expect(await page.evaluate(() => window.__touches)).toBe(mid);
});

test('the auto palette drifts without changing the brightness mode', async ({ page }) => {
  await boot(page);
  await page.evaluate(() => __eng.setSettings({ palette: 'auto', mode: 'dusk' }));
  const a = await page.evaluate(() => JSON.stringify(__eng.getState().look.ramp));
  await page.waitForTimeout(3000);
  const b = await page.evaluate(() => ({ ramp: JSON.stringify(__eng.getState().look.ramp), mode: __eng.getState().look.mode }));
  expect(b.mode).toBe('dusk');
  expect(b.ramp).not.toBe(a);
});
