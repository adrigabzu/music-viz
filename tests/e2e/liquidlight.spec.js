// The liquid light scene's rig-inspired features: the projector lamp (hotspot and vignette), heat bubbles
// that boil up and pop, the "glass pressed" pulse on strong beats, and the backlit-transmission blend for the
// dark modes. Software GL is slow, so these run small and on the Low tier.
const { test, expect } = require('@playwright/test');

test.use({ viewport: { width: 640, height: 360 } });
test.beforeEach(() => { test.slow(); });

const PARTS = { lamp: 0, boil: 0, press: 0, backlight: 0 };   // everything off unless a test turns it on

async function open(page, mode, options) {
  page.errors = [];
  page.on('pageerror', (e) => page.errors.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error') page.errors.push(m.text()); });
  await page.goto(`/index.html?scene=liquidlight&mode=${mode}&autopilot=0&quality=low`);
  await page.waitForFunction(() => window.DJV && DJV.engineInstance);
  await page.evaluate((o) => {
    document.getElementById('start').hidden = true; document.getElementById('panel').hidden = true;
    DJV.engineInstance.setSettings({ sceneOptions: { liquidlight: o } });
  }, { ...PARTS, ...options });
  await page.waitForFunction(() => DJV.engineInstance.getState().sceneId === 'liquidlight' && DJV.engineInstance.getState().frames > 4, null, { timeout: 60000 });
}
const frames = (page) => page.evaluate(() => DJV.engineInstance.getState().frames);
const debug = (page) => page.evaluate(() => ({ ...DJV.engineInstance.getState().debug }));
async function framesLater(page, n) {
  const f = await frames(page);
  await page.waitForFunction(([f, n]) => DJV.engineInstance.getState().frames > f + n, [f, n], { timeout: 90000 });
}
const lumOf = ([r, g, b]) => (r + g + b) / (3 * 255);
async function avg(page, pts) {
  const s = (await page.evaluate((p) => DJV.engineInstance.probe({ points: p }), pts)).samples;
  return s.map(lumOf).reduce((a, b) => a + b, 0) / s.length;
}
const CORNERS = [[0.06, 0.08], [0.94, 0.08], [0.06, 0.92], [0.94, 0.92]];
const CENTRE = []; for (const dx of [-0.04, 0, 0.04]) for (const dy of [-0.05, 0, 0.05]) CENTRE.push([0.5 + dx, 0.5 + dy]);

test('liquidlight: exposes its rig controls after the old three', async ({ page }) => {
  await open(page, 'dusk');
  const ids = await page.evaluate(() => DJV.scenes.liquidlight.controls.map((c) => c.id));
  expect(ids).toEqual(['swirl', 'fade', 'flow', 'lamp', 'boil', 'press', 'backlight']);
});

test('lamp: the projector hotspot dims the corners relative to the centre, and 0 leaves the field flat', async ({ page }) => {
  await open(page, 'lantern', { flow: 0 });
  await framesLater(page, 6);
  const flat = (await avg(page, CORNERS)) / (await avg(page, CENTRE));
  await page.evaluate(() => DJV.engineInstance.setSettings({ sceneOptions: { liquidlight: { flow: 0, lamp: 1, boil: 0, press: 0, backlight: 0 } } }));
  await framesLater(page, 6);
  const lit = (await avg(page, CORNERS)) / (await avg(page, CENTRE));
  expect(lit, `corner/centre with the lamp (${lit.toFixed(2)}) vs without (${flat.toFixed(2)})`).toBeLessThan(flat - 0.15);
  expect(page.errors).toEqual([]);
});

test('boil: heat bubbles appear under Demo audio, stay within the cap, and boil 0 means none', async ({ page }) => {
  await open(page, 'dusk', { boil: 1, flow: 0.6 });
  await page.evaluate(() => DJV.audio.start('demo'));
  await page.waitForFunction(() => (DJV.engineInstance.getState().debug.bubblesBorn || 0) > 2, null, { timeout: 90000 });
  const d = await debug(page);
  expect(d.bubbles).toBeLessThanOrEqual(16);
  expect(d.bubblesBorn).toBeGreaterThan(2);
  await page.evaluate(() => DJV.engineInstance.setSettings({ sceneOptions: { liquidlight: { boil: 0 } } }));
  // A bubble lives up to 3 s of scene time, and the solver steps at most 1/30 s per frame: wait for them to pop.
  await page.waitForFunction(() => DJV.engineInstance.getState().debug.bubbles === 0, null, { timeout: 90000 });
  const born = (await debug(page)).bubblesBorn;
  await framesLater(page, 40);
  const z = await debug(page);
  expect(z.bubblesBorn, 'no births at boil 0').toBe(born);
  expect(z.bubbles).toBe(0);
  expect(page.errors).toEqual([]);
});

test('press: a strong held beat presses the glass (once per beat, off at press 0)', async ({ page }) => {
  await open(page, 'dusk', { press: 1 });
  await page.waitForFunction(() => 'presses' in DJV.engineInstance.getState().debug);
  const run = (page, ms) => page.evaluate(async (ms) => {
    const real = DJV.audio.sample; let n = 0;
    // onset is held ~15 frames: the flash limiter caps how fast a pulse can rise
    DJV.audio.sample = (dt, sens) => { const o = real(dt, sens); n++; o.signals.onset = n % 90 < 15 ? 1 : 0; return o; };
    const before = DJV.engineInstance.getState().debug.presses;
    await new Promise((res) => setTimeout(res, ms));
    DJV.audio.sample = real;
    return { before, after: DJV.engineInstance.getState().debug.presses };
  }, ms);
  const on = await run(page, 6000);
  expect(on.after).toBeGreaterThan(on.before);
  await page.evaluate(() => DJV.engineInstance.setSettings({ sceneOptions: { liquidlight: { press: 0 } } }));
  const off = await run(page, 4000);
  expect(off.after).toBe(off.before);
});

test('backlight: the transmission blend changes the dark-mode picture well beyond its own drift, and Ember stays dark', async ({ page }) => {
  await open(page, 'ember', { flow: 0 });
  await framesLater(page, 6);
  const grid = []; for (let y = 0; y < 12; y++) for (let x = 0; x < 20; x++) grid.push([(x + 0.5) / 20, (y + 0.5) / 12]);
  const shot = async () => (await page.evaluate((p) => DJV.engineInstance.probe({ points: p }), grid)).samples;
  const delta = (a, b) => a.reduce((s, c, i) => s + Math.abs(lumOf(c) - lumOf(b[i])), 0) / a.length;
  const a = await shot();
  await framesLater(page, 6);
  const b = await shot();                                   // the same settings: this is the picture's own drift
  await page.evaluate(() => DJV.engineInstance.setSettings({ sceneOptions: { liquidlight: { flow: 0, lamp: 0, boil: 0, press: 0, backlight: 1 } } }));
  await framesLater(page, 6);
  const c = await shot();
  const probe = await page.evaluate(() => DJV.engineInstance.probe({}));
  expect(delta(b, c), `backlight change ${delta(b, c).toFixed(3)} vs drift ${delta(a, b).toFixed(3)}`).toBeGreaterThan(delta(a, b) + 0.02);
  expect(probe.mean, 'Ember stays dark').toBeLessThanOrEqual(0.3);
  expect(page.errors).toEqual([]);
});
