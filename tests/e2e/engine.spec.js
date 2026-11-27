const { test, expect } = require('@playwright/test');
const path = require('node:path');

async function boot(page) {
  page.errors = [];
  page.on('pageerror', (e) => page.errors.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error') page.errors.push(m.text()); });
  await page.goto('/index.html?noboot');
  await page.waitForFunction(() => window.DJV && DJV.engine);
  await page.addScriptTag({ path: path.join(__dirname, 'fixtures/testscene.js') });
  await page.evaluate(async () => {
    await DJV.audio.start('flow');
    const s = { ...DJV.settings.defaults, scene: 'testscene', source: 'flow' };
    window.__eng = DJV.engine.init(document.getElementById('stage'), s);
  });
  await frames(page, 5);
}
const frames = (page, n) => page.evaluate((n) => new Promise((res) => {
  const start = __eng.getState().frames;
  (function wait() { if (__eng.getState().frames >= start + n) res(); else requestAnimationFrame(wait); })();
}), n);

test('renders the look: right half is ramp[2], with no console errors', async ({ page }) => {
  await boot(page);
  const r = await page.evaluate(async () => ({ p: await __eng.probe({ points: [[0.75, 0.5]] }), want: __eng.getState().look.ramp[2] }));
  r.want.forEach((v, i) => expect(Math.abs(r.p.samples[0][i] - v * 255)).toBeLessThan(6));
  expect(page.errors).toEqual([]);
});

test('a long gap between frames (hidden tab) is clamped to dt <= 0.1', async ({ page }) => {
  await boot(page);
  await page.evaluate(() => {
    window.__dts = [];
    const orig = performance.now.bind(performance); let off = 0;
    performance.now = () => orig() + off; window.__jump = () => { off += 5000; };
  });
  await frames(page, 3);
  await page.evaluate(() => __jump());
  await frames(page, 3);
  const dts = await page.evaluate(() => __dts);
  expect(Math.max(...dts)).toBeLessThanOrEqual(0.1 + 1e-9);
  expect(Math.max(...dts)).toBeGreaterThan(0.09);
  expect(page.errors).toEqual([]);
});

for (const [w, h] of [[600, 1000], [2560, 720], [1280, 720]]) {
  test(`resize to ${w}x${h}: canvas fills the viewport, within the pixel budget, not blank`, async ({ page }) => {
    await boot(page);
    await page.setViewportSize({ width: w, height: h });
    await frames(page, 4);
    const r = await page.evaluate(async () => {
      const c = document.getElementById('stage');
      return { cw: c.clientWidth, ch: c.clientHeight, w: c.width, h: c.height, iw: innerWidth, ih: innerHeight,
        max: __eng.getState().params.maxPixels, p: await __eng.probe({}) };
    });
    expect(r.cw).toBe(r.iw); expect(r.ch).toBe(r.ih);
    expect(r.w * r.h).toBeLessThanOrEqual(r.max);
    expect(Math.abs(r.w / r.h - r.iw / r.ih) / (r.iw / r.ih)).toBeLessThan(0.03);
    expect(r.p.std).toBeGreaterThan(0.02);
    expect(page.errors).toEqual([]);
  });
}

test('high device pixel ratio stays within the pixel budget', async ({ browser }) => {
  const context = await browser.newContext({ deviceScaleFactor: 2, viewport: { width: 1280, height: 720 }, baseURL: 'http://127.0.0.1:8765' });
  const page = await context.newPage();
  await boot(page);
  const r = await page.evaluate(() => { const c = document.getElementById('stage'); return { n: c.width * c.height, max: __eng.getState().params.maxPixels }; });
  expect(r.n).toBeLessThanOrEqual(r.max);
  await context.close();
});

test('WebGL context loss and restore resumes rendering without errors', async ({ page }) => {
  await boot(page);
  await page.evaluate(() => {
    const gl = document.getElementById('stage').getContext('webgl2');
    window.__lose = gl.getExtension('WEBGL_lose_context'); __lose.loseContext();
  });
  await page.waitForTimeout(150);
  await page.evaluate(() => __lose.restoreContext());
  await page.waitForTimeout(300);
  await frames(page, 5);
  const p = await page.evaluate(() => __eng.probe({}));
  expect(p.std).toBeGreaterThan(0.02);
  expect(page.errors).toEqual([]);
});

test('switching brightness mode changes the background luminance', async ({ page }) => {
  await boot(page);
  const lumOf = (mode) => page.evaluate(async (mode) => {
    __eng.setSettings({ mode }); 
    await new Promise((r) => setTimeout(r, 200));
    const p = await __eng.probe({ points: [[0.25, 0.5]] });
    const [r, g, b] = p.samples[0].map((v) => v / 255);
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  }, mode);
  expect(await lumOf('lantern')).toBeGreaterThan(0.55);
  expect(await lumOf('ember')).toBeLessThan(0.1);
});
