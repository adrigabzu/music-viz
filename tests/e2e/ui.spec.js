const { test, expect } = require('@playwright/test');
const path = require('node:path');

async function boot(page, init) {
  page.errors = [];
  page.on('pageerror', (e) => page.errors.push(String(e)));
  if (init) await page.addInitScript(init);
  await page.goto('/index.html?noboot');
  await page.waitForFunction(() => window.DJV && DJV.boot);
  await page.addScriptTag({ path: path.join(__dirname, 'fixtures/fakescenes.js') });
  await page.evaluate(() => { DJV.boot({ scene: 'fake1' }); });
}
const settings = (page) => page.evaluate(() => DJV.engineInstance.getState().settings);

test('start overlay offers four sources; Flow only closes it and shows the flowing status', async ({ page }) => {
  await boot(page);
  for (const id of ['start-system', 'start-input', 'start-flow', 'start-demo']) await expect(page.locator('#' + id)).toBeVisible();
  await page.click('#start-flow');
  await expect(page.locator('#start')).toBeHidden();
  await expect(page.locator('#audio-status')).toContainText('No signal · flowing');
  expect(page.errors).toEqual([]);
});

test('the input option is called Mic and has no drop-down: one click starts listening to the default microphone', async ({ page }) => {
  await boot(page);
  await expect(page.locator('#start-input')).toHaveText('Mic');
  await expect(page.locator('[data-source="input"]')).toHaveText('Mic');
  for (const id of ['start-input-select', 'start-input-go', 'start-input-row', 'input-select']) await expect(page.locator('#' + id), id + ' should be gone').toHaveCount(0);
  await page.evaluate(() => { window.__states = []; DJV.bus.on('audio:status', (s) => window.__states.push(s.state + ':' + s.label)); });
  await page.click('#start-input');                       // the fake device stands in for the microphone
  await expect(page.locator('#start')).toBeHidden();
  // the fake microphone is silent, so the app soon falls back to Flow; what matters is that it connected
  expect(await page.evaluate(() => window.__states.some((s) => s.startsWith('live:Fake')))).toBe(true);
  expect((await settings(page)).source).toBe('input');
  expect(page.errors).toEqual([]);
});

test('the Mic button in the panel switches to the microphone in one click too', async ({ page }) => {
  await boot(page); await page.click('#start-flow');
  await page.evaluate(() => { window.__states = []; DJV.bus.on('audio:status', (s) => window.__states.push(s.state + ':' + s.label)); });
  await page.click('[data-source="input"]');
  await page.waitForFunction(() => window.__states.some((s) => s.startsWith('live:Fake')));
  expect((await settings(page)).source).toBe('input');
  await expect(page.locator('select[aria-label="Input device"]')).toHaveCount(0);
});

test('B cycles brightness modes dusk -> ember -> lantern -> dusk', async ({ page }) => {
  await boot(page); await page.click('#start-flow');
  const seen = [];
  for (let i = 0; i < 3; i++) { await page.keyboard.press('b'); seen.push((await settings(page)).mode); }
  expect(seen).toEqual(['ember', 'lantern', 'dusk']);
});

test('P cycles palettes through auto, the five warm palettes, neon and indigo-copper', async ({ page }) => {
  await boot(page); await page.click('#start-flow');
  const seen = [];
  for (let i = 0; i < 8; i++) { await page.keyboard.press('p'); seen.push((await settings(page)).palette); }
  expect(seen).toEqual(['ember', 'sunset', 'molten-gold', 'candle', 'hot-rose', 'neon', 'indigo-copper', 'auto']);
});

test('1-5 select scenes in registration order', async ({ page }) => {
  await boot(page); await page.click('#start-flow');
  for (let i = 1; i <= 5; i++) {
    await page.keyboard.press(String(i));
    const r = await page.evaluate(() => ({ id: DJV.engineInstance.getState().sceneId, order: DJV.sceneOrder.slice() }));
    expect(r.id).toBe(r.order[i - 1]);
  }
});

test('A toggles autopilot; arrow keys adjust brightness within 0.2..1.5', async ({ page }) => {
  await boot(page); await page.click('#start-flow');
  expect((await settings(page)).autopilot).toBe(true);
  await page.keyboard.press('a'); expect((await settings(page)).autopilot).toBe(false);
  await page.keyboard.press('a'); expect((await settings(page)).autopilot).toBe(true);
  const b0 = (await settings(page)).brightness;
  await page.keyboard.press('ArrowUp');
  const b1 = (await settings(page)).brightness;
  expect(b1 - b0).toBeGreaterThan(0); expect(b1 - b0).toBeLessThanOrEqual(0.1 + 1e-9);
  await page.evaluate(() => DJV.engineInstance.setSettings({ brightness: 1.45 }));
  await page.keyboard.press('ArrowUp');
  expect((await settings(page)).brightness).toBe(1.5);
  await page.evaluate(() => DJV.engineInstance.setSettings({ brightness: 0.25 }));
  await page.keyboard.press('ArrowDown'); await page.keyboard.press('ArrowDown');
  expect((await settings(page)).brightness).toBe(0.2);
});

test('H toggles the panel; idle hides the cursor; mouse movement brings the panel back', async ({ page }) => {
  await boot(page); await page.click('#start-flow');
  await expect(page.locator('#panel')).toBeVisible();
  await page.keyboard.press('h');
  await expect(page.locator('#panel')).toBeHidden();
  await page.waitForTimeout(3300);
  await expect(page.locator('body')).toHaveClass(/cursor-hidden/);
  await page.mouse.move(200, 200); await page.mouse.move(260, 240);
  await expect(page.locator('body')).not.toHaveClass(/cursor-hidden/);
  await expect(page.locator('#panel')).toBeVisible();
});

test('Fullscreen button and F both request fullscreen', async ({ page }) => {
  await boot(page, () => { Element.prototype.requestFullscreen = function () { window.__fs = (window.__fs || 0) + 1; return Promise.resolve(); }; });
  await page.click('#start-flow');
  await page.click('#btn-fullscreen');
  expect(await page.evaluate(() => window.__fs)).toBe(1);
  await page.keyboard.press('f');
  expect(await page.evaluate(() => window.__fs)).toBe(2);
});

test('Send to projector appears only where getScreenDetails exists', async ({ page }) => {
  await boot(page, () => { Object.defineProperty(window, 'getScreenDetails', { value: undefined, configurable: true }); });
  await page.click('#start-flow');
  await expect(page.locator('#btn-projector')).toBeHidden();
});
test('Send to projector is shown when getScreenDetails is available', async ({ page }) => {
  await boot(page, () => { window.getScreenDetails = async () => ({ screens: [] }); });
  await page.click('#start-flow');
  await expect(page.locator('#btn-projector')).toBeVisible();
});

test('slider changes persist across reloads', async ({ page }) => {
  await boot(page);
  await page.click('#start-flow');
  await page.evaluate(() => { const el = document.getElementById('ctl-speed'); el.value = '2'; el.dispatchEvent(new Event('input', { bubbles: true })); });
  await page.waitForTimeout(500);
  await page.reload(); await page.waitForFunction(() => window.DJV && DJV.boot);
  await page.addScriptTag({ path: path.join(__dirname, 'fixtures/fakescenes.js') });
  await page.evaluate(() => { DJV.boot({ scene: 'fake1' }); });
  expect(await page.evaluate(() => document.getElementById('ctl-speed').value)).toBe('2');
});

test('a throwing localStorage does not stop the app', async ({ page }) => {
  await boot(page, () => {
    Storage.prototype.getItem = () => { throw new Error('blocked'); };
    Storage.prototype.setItem = () => { throw new Error('blocked'); };
  });
  await page.click('#start-flow');
  await page.keyboard.press('b');
  await page.waitForTimeout(400);
  expect(page.errors).toEqual([]);
  expect((await settings(page)).mode).toBe('ember');
});

test('the panel is dark and has no white backgrounds', async ({ page }) => {
  await boot(page); await page.click('#start-flow');
  const r = await page.evaluate(() => {
    const lin = (v) => { v /= 255; return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); };
    const lum = (c) => 0.2126 * lin(c[0]) + 0.7152 * lin(c[1]) + 0.0722 * lin(c[2]);
    const parse = (s) => (s.match(/[\d.]+/g) || []).map(Number);
    const panel = document.getElementById('panel');
    const own = parse(getComputedStyle(panel).backgroundColor);
    const bad = [];
    for (const el of panel.querySelectorAll('*')) {
      const c = parse(getComputedStyle(el).backgroundColor);
      const a = c.length > 3 ? c[3] : 1;
      if (a > 0.5 && lum(c) > 0.6) bad.push(el.tagName + '#' + el.id);
    }
    return { panelLum: lum(own), bad };
  });
  expect(r.panelLum).toBeLessThan(0.25);
  expect(r.bad).toEqual([]);
});

test('unsupported scenes are greyed out with their reason', async ({ page }) => {
  await boot(page); await page.click('#start-flow');
  const btn = page.locator('[data-scene="fakeNo"]');
  await expect(btn).toBeDisabled();
  await expect(btn).toHaveAttribute('title', /Float render targets/);
});

test('wake lock is requested when the start overlay closes', async ({ page }) => {
  await boot(page, () => { window.__wl = 0; Object.defineProperty(navigator, 'wakeLock', { value: { request: () => { window.__wl++; return Promise.resolve({ release() {} }); } }, configurable: true }); });
  await page.click('#start-flow');
  await page.waitForTimeout(200);
  expect(await page.evaluate(() => window.__wl)).toBeGreaterThanOrEqual(1);
});

test('scene Advanced controls are saved per scene', async ({ page }) => {
  await boot(page); await page.click('#start-flow');
  const r = await page.evaluate(() => {
    const el = document.querySelector('[data-option]');
    const id = el.dataset.option;
    el.value = String(Number(el.max) * 0.9); el.dispatchEvent(new Event('input', { bubbles: true }));
    const s = DJV.engineInstance.getState().settings;
    return { id, scene: s.scene, saved: s.sceneOptions[s.scene][id], want: Number(el.value) };
  });
  expect(r.saved).toBeCloseTo(r.want, 5);
});

test('a mousemove event at unchanged coordinates does not wake the cursor or panel', async ({ page }) => {
  await boot(page); await page.click('#start-flow');
  const fire = (x, y) => page.evaluate(([x, y]) => document.dispatchEvent(new MouseEvent('mousemove', { clientX: x, clientY: y })), [x, y]);
  await fire(50, 50);
  await page.keyboard.press('h');
  await page.waitForTimeout(3300);
  await expect(page.locator('body')).toHaveClass(/cursor-hidden/);
  await fire(50, 50);                       // synthetic: same position
  await expect(page.locator('body')).toHaveClass(/cursor-hidden/);
  await expect(page.locator('#panel')).toBeHidden();
  await fire(120, 90);                      // real movement
  await expect(page.locator('body')).not.toHaveClass(/cursor-hidden/);
  await expect(page.locator('#panel')).toBeVisible();
});

test('hotkeys keep working after a dropdown or checkbox was used, and never change the focused control', async ({ page }) => {
  await boot(page);
  await page.click('#start-flow');
  await page.selectOption('#ctl-palette', 'sunset');
  await page.focus('#ctl-palette');               // a real click on the dropdown leaves it focused
  const mode0 = (await settings(page)).mode, bright0 = (await settings(page)).brightness;
  await page.keyboard.press('b');
  expect((await settings(page)).mode).not.toBe(mode0);
  await page.keyboard.press('ArrowDown');
  expect((await settings(page)).brightness).toBeLessThan(bright0);
  expect((await settings(page)).palette, 'ArrowDown/letters must not change the focused dropdown').toBe('sunset');
  await page.keyboard.press('h');                 // letters must not type-ahead into the dropdown either
  expect((await settings(page)).palette).toBe('sunset');
  // and after a checkbox
  await page.focus('#ctl-liquidLight'); await page.keyboard.press('Space');
  const m = (await settings(page)).mode;
  await page.keyboard.press('b');
  expect((await settings(page)).mode).not.toBe(m);
});
