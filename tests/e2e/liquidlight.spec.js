// The liquid light scene's rig-inspired features: the projector lamp (hotspot and vignette), drops that slide
// in from the edges, the "glass pressed" pulse on strong beats, and the backlit-transmission blend for the
// dark modes. Software GL is slow, so these run small and on the Low tier.
const { test, expect } = require('@playwright/test');

test.use({ viewport: { width: 640, height: 360 } });
test.beforeEach(() => { test.slow(); });

const PARTS = { lamp: 0, press: 0, backlight: 0 };   // everything off unless a test turns it on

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

test('liquidlight: exposes its rig, shape and colour controls', async ({ page }) => {
  await open(page, 'dusk');
  const ids = await page.evaluate(() => DJV.scenes.liquidlight.controls.map((c) => c.id));
  expect(ids).toEqual(['swirl', 'fade', 'flow', 'lamp', 'drops', 'bubbles', 'press', 'backlight', 'contrast']);
});

test('lamp: the projector hotspot dims the corners relative to the centre, and 0 leaves the field flat', async ({ page }) => {
  await open(page, 'lantern', { flow: 0 });
  await framesLater(page, 6);
  const flat = (await avg(page, CORNERS)) / (await avg(page, CENTRE));
  await page.evaluate(() => DJV.engineInstance.setSettings({ sceneOptions: { liquidlight: { flow: 0, lamp: 1, press: 0, backlight: 0 } } }));
  await framesLater(page, 6);
  const lit = (await avg(page, CORNERS)) / (await avg(page, CENTRE));
  expect(lit, `corner/centre with the lamp (${lit.toFixed(2)}) vs without (${flat.toFixed(2)})`).toBeLessThan(flat - 0.15);
  expect(page.errors).toEqual([]);
});

test('bubbles: none by default, they slide in from off screen when the slider is raised, and stop when it is back at 0', async ({ page }) => {
  await open(page, 'dusk', {});
  await page.evaluate(() => DJV.audio.start('demo'));
  await framesLater(page, 30);
  const idle = await debug(page);
  expect(idle.bubblesBorn, 'none by default').toBe(0);
  expect(idle.bubbles).toBe(0);
  expect(await page.evaluate(() => DJV.scenes.liquidlight.controls.find((c) => c.id === 'bubbles').default)).toBe(0);
  expect(await page.evaluate(() => DJV.scenes.liquidlight.controls.some((c) => c.id === 'boil'))).toBe(false);

  await page.evaluate(() => DJV.engineInstance.setSettings({ sceneOptions: { liquidlight: { bubbles: 1 } } }));
  await page.waitForFunction(() => (DJV.engineInstance.getState().debug.bubblesBorn || 0) > 2, null, { timeout: 120000 });
  const d = await debug(page);
  expect(d.bubbles).toBeLessThanOrEqual(16);
  expect(d.bubbleBirthsOnScreen, 'bubbles that were born inside the picture').toBe(0);

  await page.evaluate(() => DJV.engineInstance.setSettings({ sceneOptions: { liquidlight: { bubbles: 0 } } }));
  await framesLater(page, 5);
  const born = (await debug(page)).bubblesBorn;
  await framesLater(page, 40);
  expect((await debug(page)).bubblesBorn, 'no births at 0').toBe(born);
  expect(page.errors).toEqual([]);
});

// The beads' look is judged by eye (no pixel measure separates them from the seams and ridges); what is
// checked here is that none are switched on by default and that the slider reaches the shader.
test('bubbles: the bubble-like foam beads belong to the Bubbles slider (off by default, value reaches the shader)', async ({ page }) => {
  await open(page, 'dusk', { flow: 0 });
  await framesLater(page, 8);
  expect(await page.evaluate(() => DJV.engineInstance.getState().debug.beads), 'no beads by default').toBe(0);
  await page.evaluate(() => DJV.engineInstance.setSettings({ sceneOptions: { liquidlight: { flow: 0, lamp: 0, press: 0, backlight: 0, bubbles: 0.6 } } }));
  await framesLater(page, 6);
  expect(await page.evaluate(() => DJV.engineInstance.getState().debug.beads)).toBeCloseTo(0.6, 3);
  expect(page.errors).toEqual([]);
});

test('drops: none by default (just the lobed sheets), and the fluid solver stops once the old dye has faded', async ({ page }) => {
  await open(page, 'dusk', { fade: 1 });                       // fade 1 clears the dye quickly
  await page.evaluate(() => DJV.audio.start('demo'));
  expect(await page.evaluate(() => DJV.scenes.liquidlight.controls.find((c) => c.id === 'drops').default)).toBe(0);
  await framesLater(page, 40);
  expect((await debug(page)).spawns, 'no drops are ever born by default').toBe(0);
  let last = -1, stopped = false;
  for (let i = 0; i < 90 && !stopped; i++) {
    await page.waitForTimeout(1500);
    const steps = (await debug(page)).solverSteps;
    stopped = steps === last; last = steps;
  }
  expect(stopped, 'the solver kept running with no drops').toBe(true);
  await page.evaluate(() => DJV.engineInstance.setSettings({ sceneOptions: { liquidlight: { fade: 1, drops: 1 } } }));
  await framesLater(page, 10);
  expect((await debug(page)).solverSteps, 'the solver resumes when drops are raised').toBeGreaterThan(last);
  expect(page.errors).toEqual([]);
});

test('slide-in: with Drops raised, every new drop is born on the edge its layer drifts in from', async ({ page }) => {
  await open(page, 'dusk', { flow: 1, drops: 1 });
  await page.evaluate(() => DJV.audio.start('demo'));
  await page.waitForFunction(() => (DJV.engineInstance.getState().debug.spawns || 0) > 12, null, { timeout: 90000 });
  const d = await debug(page);
  expect(d.spawns).toBeGreaterThan(12);
  expect(d.spawnEdgeMax, 'furthest any new drop was born from a screen edge').toBeLessThanOrEqual(0.03);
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
  await page.evaluate(() => DJV.engineInstance.setSettings({ sceneOptions: { liquidlight: { flow: 0, lamp: 0, press: 0, backlight: 1 } } }));
  await framesLater(page, 6);
  const c = await shot();
  const probe = await page.evaluate(() => DJV.engineInstance.probe({}));
  expect(delta(b, c), `backlight change ${delta(b, c).toFixed(3)} vs drift ${delta(a, b).toFixed(3)}`).toBeGreaterThan(delta(a, b) + 0.02);
  expect(probe.mean, 'Ember stays dark').toBeLessThanOrEqual(0.3);
  expect(page.errors).toEqual([]);
});


// ---- looks like the real thing: shapes, textures and colour contrast (reference: snapshots of real shows) ----
const hueOf = ([r, g, b]) => {
  const R = r / 255, G = g / 255, B = b / 255, mx = Math.max(R, G, B), mn = Math.min(R, G, B), d = mx - mn;
  if (d === 0) return { h: 0, s: 0, v: mx };
  const h = mx === R ? ((G - B) / d) % 6 : mx === G ? (B - R) / d + 2 : (R - G) / d + 4;
  return { h: (h * 60 + 360) % 360, s: d / mx, v: mx };
};
const GRID = []; for (let y = 0; y < 14; y++) for (let x = 0; x < 24; x++) GRID.push([(x + 0.5) / 24, (y + 0.5) / 14]);
async function colourStats(page) {
  const s = (await page.evaluate((p) => DJV.engineInstance.probe({ points: p }), GRID)).samples;
  const bins = {};
  for (const c of s.map(hueOf).filter((c) => c.s > 0.4 && c.v > 0.15)) { const k = Math.floor(c.h / 40); bins[k] = (bins[k] || 0) + 1; }
  const families = Object.values(bins).filter((n) => n / s.length >= 0.04).length;
  const lum = s.map(lumOf), mean = lum.reduce((a, b) => a + b) / lum.length;
  return { families, std: Math.sqrt(lum.reduce((a, b) => a + (b - mean) ** 2, 0) / lum.length) };
}

test('texture: the sheets carry seams, ridges and fine foam (busy at pixel scale), not smooth patches', async ({ page }) => {
  await open(page, 'dusk', { flow: 0 });
  await framesLater(page, 8);
  const line = []; for (let i = 0; i < 320; i++) line.push([0.1 + (0.8 * i) / 319, 0.5]);
  const s = (await page.evaluate((p) => DJV.engineInstance.probe({ points: p }), line)).samples.map(lumOf);
  let d = 0; for (let i = 1; i < s.length; i++) d += Math.abs(s[i] - s[i - 1]);
  expect(d / (s.length - 1), 'mean luminance change per pixel step').toBeGreaterThan(0.012);
});

test('contrast: at 1 the scene splits into several clearly different hues and a wide light-dark range; at 0 it does not', async ({ page }) => {
  await page.goto('/index.html?scene=liquidlight&mode=dusk&autopilot=0&quality=low&palette=sunset');
  await page.waitForFunction(() => window.DJV && DJV.engineInstance);
  await page.evaluate(() => { document.getElementById('start').hidden = true; document.getElementById('panel').hidden = true; });
  const set = (c) => page.evaluate((c) => DJV.engineInstance.setSettings({ sceneOptions: { liquidlight: { flow: 0, lamp: 0, press: 0, backlight: 0, contrast: c } } }), c);
  await set(0);
  await page.waitForFunction(() => DJV.engineInstance.getState().sceneId === 'liquidlight' && DJV.engineInstance.getState().frames > 10, null, { timeout: 60000 });
  const flat = await colourStats(page);
  await set(1);
  await framesLater(page, 8);
  const hi = await colourStats(page);
  expect(hi.families, `hue families ${hi.families} vs ${flat.families} at contrast 0`).toBeGreaterThanOrEqual(3);
  expect(hi.families).toBeGreaterThan(flat.families);
  expect(hi.std, `luminance spread ${hi.std.toFixed(3)} vs ${flat.std.toFixed(3)}`).toBeGreaterThan(Math.max(0.1, flat.std + 0.01));
});
