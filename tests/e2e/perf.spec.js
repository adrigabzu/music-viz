// Records average frame rate per scene per tier at 1080p into output/perf.json. Fails only if the page
// errors: headless software GL says nothing about a real GPU, so speed is recorded, not asserted.
const { test, expect } = require('@playwright/test');
const fs = require('node:fs');
const path = require('node:path');

const SCENES = ['lava', 'liquidlight', 'kaleido', 'reaction', 'neural', 'murmuration', 'mandelbrot'];
const FILE = path.join(__dirname, 'output', 'perf1080.json');

test.use({ viewport: { width: 1920, height: 1080 } });

for (const scene of SCENES) {
  test(`${scene}: frame time per tier at 1080p`, async ({ page }) => {
    test.slow();
    page.errors = [];
    page.on('pageerror', (e) => page.errors.push(String(e)));
    page.on('console', (m) => { if (m.type() === 'error') page.errors.push(m.text()); });
    await page.goto(`/index.html?scene=${scene}&mode=dusk&autopilot=0`);
    await page.waitForFunction(() => window.DJV && DJV.engineInstance && DJV.engineInstance.getState().frames > 3);
    await page.evaluate(() => { document.getElementById('start').hidden = true; DJV.audio.start('demo'); });
    const perf = fs.existsSync(FILE) ? JSON.parse(fs.readFileSync(FILE, 'utf8')) : {};
    for (const tier of ['low', 'med', 'high']) {
      await page.evaluate((tier) => DJV.engineInstance.setSettings({ quality: tier }), tier);
      await page.waitForTimeout(2500);
      const r = await page.evaluate(() => { const s = DJV.engineInstance.getState(); return { fps: s.fps, w: s.size.w, h: s.size.h, tier: s.tier }; });
      perf[`${scene}@${tier}`] = { avgFrameMs: r.fps > 0 ? Math.round(10000 / r.fps) / 10 : null, fps: Math.round(r.fps * 10) / 10, internal: `${r.w}x${r.h}`, note: 'headless software GL, indicative only' };
    }
    fs.mkdirSync(path.dirname(FILE), { recursive: true });
    fs.writeFileSync(FILE, JSON.stringify(perf, null, 2));
    expect(page.errors).toEqual([]);
  });
}
