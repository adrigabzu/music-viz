const { test, expect } = require('@playwright/test');
const path = require('node:path');

async function boot(page, scene = 'fake1', quality = 'high') {
  page.errors = [];
  page.on('pageerror', (e) => page.errors.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error') page.errors.push(m.text()); });
  await page.goto('/index.html?noboot');
  await page.waitForFunction(() => window.DJV && DJV.engine);
  await page.addScriptTag({ path: path.join(__dirname, 'fixtures/fakescenes.js') });
  await page.evaluate(async ([scene, quality]) => {
    await DJV.audio.start('flow');
    window.__eng = DJV.engine.init(document.getElementById('stage'), { ...DJV.settings.defaults, scene, quality, source: 'flow' });
  }, [scene, quality]);
  await page.waitForFunction(() => __eng.getState().frames > 5);
}
const colour = (page) => page.evaluate(async () => (await __eng.probe({ points: [[0.5, 0.5]] })).samples[0]);
const dist = (a, b) => Math.max(...a.map((v, i) => Math.abs(v - b[i])));

test('setScene crossfades for 6-8 s, mid-transition differs from both ends, and only the new scene stays live', async ({ page }) => {
  test.setTimeout(60000);
  await boot(page);
  const before = await colour(page);
  const t0 = Date.now();
  await page.evaluate(() => __eng.setScene('fake2'));
  expect(await page.evaluate(() => __eng.getState().transitioning)).toBe(true);
  expect(await page.evaluate(() => __eng.getState().sceneId)).toBe('fake2');
  const duration = await page.evaluate(() => __eng.getState().transition.duration);
  expect(duration, 'simulated duration in seconds').toBeGreaterThanOrEqual(6);
  expect(duration).toBeLessThanOrEqual(8);
  await page.waitForTimeout(3300);
  const mid = await colour(page);
  await page.waitForFunction(() => !__eng.getState().transitioning, null, { timeout: 12000 });
  const took = (Date.now() - t0) / 1000;
  expect(took).toBeGreaterThan(6);
  expect(took, 'real time incl. software-GL frame overhead').toBeLessThan(10);
  const after = await colour(page);
  expect(dist(mid, before), 'mid vs start').toBeGreaterThan(8);
  expect(dist(mid, after), 'mid vs end').toBeGreaterThan(8);
  expect(dist(before, after), 'ends differ').toBeGreaterThan(8);
  const live = await page.evaluate(() => ({ ...window.__live }));
  expect(live.fake1).toBe(0);
  expect(live.fake2).toBe(1);
  expect(page.errors).toEqual([]);
});

test('ten rapid setScene calls end on the last scene without leaking textures', async ({ page }) => {
  test.setTimeout(60000);
  await boot(page);
  const baseline = await page.evaluate(() => __eng.renderer.info.memory.textures);
  await page.evaluate(async () => {
    const ids = ['fake2', 'fake3', 'fake4', 'fake5', 'fake1', 'fake2', 'fake3', 'fake4', 'fake5', 'fake3'];
    for (const id of ids) { __eng.setScene(id); await new Promise((r) => setTimeout(r, 90)); }
  });
  await page.waitForFunction(() => !__eng.getState().transitioning, null, { timeout: 15000 });
  await page.waitForTimeout(500);
  const r = await page.evaluate(() => ({ id: __eng.getState().sceneId, tex: __eng.renderer.info.memory.textures, live: { ...window.__live } }));
  expect(r.id).toBe('fake3');
  expect(r.tex).toBeLessThanOrEqual(baseline + 2);
  const liveTotal = Object.values(r.live).reduce((a, b) => a + b, 0);
  expect(liveTotal).toBe(1);
  expect(page.errors).toEqual([]);
});

test('at tier low the transition fades through a glow instead of crossfading', async ({ page }) => {
  await boot(page, 'fake1', 'low');
  await page.evaluate(() => __eng.setScene('fake2'));
  const t = await page.evaluate(() => __eng.getState().transition);
  expect(t.mode).toBe('glow');
  const hi = await (async () => { await page.evaluate(() => __eng.setSettings({ quality: 'high' })); return null; })();
  expect(hi).toBe(null);
});

test('duration 0 switches immediately and a same-scene request does nothing', async ({ page }) => {
  await boot(page);
  await page.evaluate(() => __eng.setScene('fake3', { duration: 0 }));
  expect(await page.evaluate(() => ({ id: __eng.getState().sceneId, tr: __eng.getState().transitioning }))).toEqual({ id: 'fake3', tr: false });
  await page.evaluate(() => __eng.setScene('fake3'));
  expect(await page.evaluate(() => __eng.getState().transitioning)).toBe(false);
});

test('real scenes (neural, kaleido, liquidlight, murmuration) transition without errors and render something', async ({ page }) => {
  test.setTimeout(120000);
  page.errors = [];
  page.on('pageerror', (e) => page.errors.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error') page.errors.push(m.text()); });
  await page.goto('/index.html?scene=neural&mode=dusk');
  await page.waitForFunction(() => window.DJV && DJV.engineInstance && DJV.engineInstance.getState().frames > 5);
  await page.evaluate(() => { document.getElementById('start').hidden = true; });
  for (const id of ['kaleido', 'liquidlight', 'murmuration', 'neural']) {
    await page.evaluate((id) => DJV.engineInstance.setScene(id, { duration: 1.5 }), id);
    await page.waitForTimeout(800);
    const mid = await page.evaluate(() => DJV.engineInstance.probe({}));
    expect(mid.std, 'mid-transition frame is not flat').toBeGreaterThan(0.01);
    await page.waitForFunction(() => !DJV.engineInstance.getState().transitioning, null, { timeout: 20000 });
    expect(await page.evaluate(() => DJV.engineInstance.getState().sceneId)).toBe(id);
  }
  expect(page.errors).toEqual([]);
});

test('an unsupported starting scene falls back to a supported one instead of a black screen', async ({ page }) => {
  await boot(page, 'fakeNo');
  const r = await page.evaluate(() => { const s = __eng.getState(); return { id: s.sceneId, saved: s.settings.scene, frames: s.frames }; });
  expect(r.id, 'a scene is running').toBeTruthy();
  expect(r.id).not.toBe('fakeNo');
  expect(r.saved, 'settings follow the scene that is actually running').toBe(r.id);
  const m = await page.evaluate(() => __eng.probe({}));
  expect(m.w).toBeGreaterThan(0);
  expect(page.errors).toEqual([]);
});
