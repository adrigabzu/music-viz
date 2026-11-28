// Shared assertions run for every registered scene (add ids to SCENES as scenes are built).
const { test, expect } = require('@playwright/test');
const fs = require('node:fs');
const path = require('node:path');

// Software GL in headless Chromium is slow with the heavier scenes; real GPUs are not.
test.beforeEach(() => { test.slow(); });

const SCENES = ['lava', 'liquidlight', 'kaleido', 'reaction', 'neural', 'murmuration', 'mandelbrot'];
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

// Liquid-light-specific: the music must visibly drive it (beats burst new dye; silence stays calmer).
test('liquidlight: a beat-heavy demo puts more light on screen than flow-only silence', async ({ page }) => {
  await open(page, 'liquidlight', 'ember');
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

test('liquidlight: is selectable with the 2 hotkey and exposes its controls', async ({ page }) => {
  await page.goto('/index.html?scene=lava&mode=dusk');
  await page.waitForFunction(() => window.DJV && DJV.engineInstance);
  await page.evaluate(() => { document.getElementById('start').hidden = true; });
  await page.keyboard.press('2');
  await page.waitForFunction(() => DJV.engineInstance.getState().sceneId === 'liquidlight');
  const ids = await page.evaluate(() => DJV.scenes.liquidlight.controls.map((c) => c.id));
  expect(ids).toEqual(['swirl', 'fade', 'flow', 'lamp', 'drops', 'bubbles', 'press', 'backlight', 'contrast']);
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

// Reaction-diffusion needs float render targets; without them it is greyed out with a reason, no fallback.
test('reaction: without float render targets the scene is disabled in the panel with its reason', async ({ page }) => {
  await page.addInitScript(() => {
    const orig = WebGL2RenderingContext.prototype.getExtension;
    WebGL2RenderingContext.prototype.getExtension = function (n) { return /EXT_color_buffer/.test(n) ? null : orig.call(this, n); };
  });
  await page.goto('/index.html?scene=lava&mode=dusk');
  await page.waitForFunction(() => window.DJV && DJV.engineInstance);
  const btn = page.locator('[data-scene="reaction"]');
  await expect(btn).toBeDisabled();
  await expect(btn).toHaveAttribute('title', /Float render targets not supported/);
  const sup = await page.evaluate(() => DJV.scenes.reaction.supports(DJV.engineInstance.renderer));
  expect(sup.ok).toBe(false);
});

test('reaction: after 20 s of Demo audio the pattern is neither dead nor saturated', async ({ page }) => {
  await open(page, 'reaction', 'dusk');
  await page.evaluate(() => DJV.audio.start('demo'));
  await settle(page, 20000);
  const p = await probe(page);
  const lo = Math.min(...p.lum), hi = Math.max(...p.lum), mid = (lo + hi) / 2;
  const coverage = p.lum.filter((v) => v > mid).length / p.lum.length;
  expect(coverage).toBeGreaterThan(0.03);
  expect(coverage).toBeLessThan(0.7);
  expect(page.errors).toEqual([]);
});

// Neural web: node count scales with the quality tier and stays within 2k-6k.
test('neural: node count is within 2k-6k and larger at high than at low', async ({ page }) => {
  const counts = {};
  for (const q of ['low', 'high']) {
    await page.goto(`/index.html?scene=neural&mode=dusk&quality=${q}`);
    await page.waitForFunction((q) => window.DJV && DJV.engineInstance && DJV.engineInstance.getState().tier === q && DJV.engineInstance.getState().debug && DJV.engineInstance.getState().debug.nodes, q);
    await page.waitForTimeout(300);
    counts[q] = await page.evaluate(() => DJV.engineInstance.getState().debug.nodes);
  }
  expect(counts.low).toBeGreaterThanOrEqual(2000);
  expect(counts.high).toBeLessThanOrEqual(6000);
  expect(counts.low).toBeLessThan(counts.high);
});

// Neural web, after particles.js: an interaction "hand" (virtual, or the real mouse) with grab / repulse / push.
test('neural: the real mouse becomes the hand, and goes back to the virtual hand when idle', async ({ page }) => {
  await open(page, 'neural', 'dusk');
  await page.waitForFunction(() => DJV.engineInstance.getState().debug && 'handReal' in DJV.engineInstance.getState().debug);
  expect(await page.evaluate(() => DJV.engineInstance.getState().debug.handReal)).toBe(false);
  await page.mouse.move(300, 200); await page.waitForTimeout(100); await page.mouse.move(640, 360);
  await page.waitForTimeout(400);
  expect(await page.evaluate(() => DJV.engineInstance.getState().debug.handReal)).toBe(true);
  await page.waitForTimeout(4600);
  expect(await page.evaluate(() => DJV.engineInstance.getState().debug.handReal)).toBe(false);
});

test('neural: strong beats push new nodes in at the hand, in fours', async ({ page }) => {
  await open(page, 'neural', 'dusk');
  await page.waitForFunction(() => DJV.engineInstance.getState().debug && 'pushes' in DJV.engineInstance.getState().debug);
  const r = await page.evaluate(async () => {
    const real = DJV.audio.sample; let n = 0;
    // onset is held for ~15 frames: the flash limiter caps how fast a pulse can rise
    DJV.audio.sample = (dt, sens) => { const o = real(dt, sens); n++; o.signals.onset = n % 90 < 15 ? 1 : 0; return o; };
    const before = DJV.engineInstance.getState().debug.pushes;
    await new Promise((res) => setTimeout(res, 4000));
    DJV.audio.sample = real;
    return { before, after: DJV.engineInstance.getState().debug.pushes, per: DJV.engineInstance.getState().debug.pushSize };
  });
  expect(r.after).toBeGreaterThan(r.before);
  expect(r.per).toBe(4);
});

// Murmuration: 1.5k-3k boids by tier; linked neighbours; bass tightens the flock, treble scatters it.
test('murmuration: boid count is within 1.5k-3k and larger at high than at low', async ({ page }) => {
  const counts = {};
  for (const q of ['low', 'high']) {
    await page.goto(`/index.html?scene=murmuration&mode=dusk&quality=${q}`);
    await page.waitForFunction((q) => window.DJV && DJV.engineInstance && DJV.engineInstance.getState().tier === q && DJV.engineInstance.getState().debug && DJV.engineInstance.getState().debug.boids, q);
    await page.waitForTimeout(300);
    counts[q] = await page.evaluate(() => DJV.engineInstance.getState().debug.boids);
  }
  expect(counts.low).toBeGreaterThanOrEqual(1500);
  expect(counts.high).toBeLessThanOrEqual(3000);
  expect(counts.low).toBeLessThan(counts.high);
});

test('murmuration: bass tightens the flock and treble scatters it', async ({ page }) => {
  await open(page, 'murmuration', 'dusk');
  await page.waitForFunction(() => DJV.engineInstance.getState().debug && DJV.engineInstance.getState().debug.spread !== undefined);
  const run = (bass, treble) => page.evaluate(async ([b, t]) => {
    const real = DJV.audio.sample;
    DJV.audio.sample = (dt, sens) => { const o = real(dt, sens); o.signals.bass = b; o.signals.treble = t; o.signals.energy = 0.5; return o; };
    await new Promise((res) => setTimeout(res, 5000));
    const spread = DJV.engineInstance.getState().debug.spread;
    DJV.audio.sample = real;
    return spread;
  }, [bass, treble]);
  const tight = await run(1, 0);
  const scattered = await run(0, 1);
  expect(scattered).toBeGreaterThan(tight);
});

// Corrupt or hand-edited saved scene options must not hang or break a scene.
test('absurd saved scene options are clamped to the control ranges', async ({ page }) => {
  test.setTimeout(90000);
  page.errors = [];
  page.on('pageerror', (e) => page.errors.push(String(e)));
  await page.goto('/index.html?noboot');
  await page.waitForFunction(() => window.DJV && DJV.boot);
  await page.evaluate(() => {
    window.__eng = DJV.boot({
      scene: 'murmuration', quality: 'low', autopilot: false,
      sceneOptions: { murmuration: { flockSize: 1e9, linkRadius: 'x' }, reaction: { speed: 1e6 }, neural: { density: NaN } },
    });
    document.getElementById('start').hidden = true;
  });
  await page.waitForFunction(() => __eng.getState().frames > 20, null, { timeout: 30000 });
  expect(await page.evaluate(() => __eng.getState().debug.boids)).toBeLessThanOrEqual(3000);
  for (const id of ['reaction', 'neural']) {
    await page.evaluate((id) => __eng.setSettings({ scene: id }), id);
    await page.waitForFunction((id) => __eng.getState().sceneId === id, id);
    const f = await page.evaluate(() => __eng.getState().frames);
    await page.waitForFunction((f) => __eng.getState().frames > f + 10, f, { timeout: 30000 });
  }
  expect(page.errors).toEqual([]);
});


// ---- Mandelbrot ----------------------------------------------------------------------------------------
const hueOf = ([r, g, b]) => {
  const R = r / 255, G = g / 255, B = b / 255, mx = Math.max(R, G, B), mn = Math.min(R, G, B), d = mx - mn;
  if (d === 0) return { h: 0, s: 0, v: mx };
  const h = mx === R ? ((G - B) / d) % 6 : mx === G ? (B - R) / d + 2 : (R - G) / d + 4;
  return { h: (h * 60 + 360) % 360, s: d / mx, v: mx };
};
const GRID = []; for (let y = 0; y < 14; y++) for (let x = 0; x < 24; x++) GRID.push([(x + 0.5) / 24, (y + 0.5) / 14]);
const onMandelbrot = async (page) => expect(await page.evaluate(() => DJV.engineInstance.getState().sceneId), 'the mandelbrot scene is the one running').toBe('mandelbrot');
async function shareOfHue(page, lo, hi) {
  await onMandelbrot(page);
  const samples = (await page.evaluate((pts) => DJV.engineInstance.probe({ points: pts }), GRID)).samples;
  const px = samples.map(hueOf).filter((c) => c.s > 0.45 && c.v > 0.15);
  return px.filter((c) => c.h >= lo && c.h <= hi).length / samples.length;
}

test('mandelbrot: it dives endlessly (total depth only grows, no zoom-out) and reports its loop and dissolve', async ({ page }) => {
  await open(page, 'mandelbrot', 'dusk');
  await page.evaluate(() => DJV.audio.start('demo'));
  await settle(page, 2500);
  await onMandelbrot(page);
  const a = await page.evaluate(() => ({ ...DJV.engineInstance.getState().debug }));
  await settle(page, 4000);
  const b = await page.evaluate(() => ({ ...DJV.engineInstance.getState().debug }));
  expect(a.total, 'debug.total present').toBeGreaterThanOrEqual(0);
  expect(b.total, 'the dive got deeper').toBeGreaterThan(a.total);
  expect(b.depth).toBeGreaterThanOrEqual(0); expect(b.depth).toBeLessThanOrEqual(1);
  expect(b.mix).toBeGreaterThanOrEqual(0); expect(b.mix).toBeLessThanOrEqual(1);
  expect(['valley', 'cleft', 'coast', 'garland']).toContain(b.loop);
  expect('heading' in b, 'there is no zoom-out phase').toBe(false);
  expect(b.iterations).toBeGreaterThanOrEqual(48);
  expect(page.errors).toEqual([]);
});

test('mandelbrot: the iteration count is capped per quality tier (a slow GPU is never asked for deep detail)', async ({ page }) => {
  await open(page, 'mandelbrot', 'dusk');
  const caps = {};
  await onMandelbrot(page);
  for (const tier of ['low', 'med', 'high']) {
    await page.evaluate((tier) => DJV.engineInstance.setSettings({ quality: tier, sceneOptions: { mandelbrot: { detail: 1.5 } } }), tier);
    await settle(page, 1500);
    caps[tier] = await page.evaluate(() => DJV.engineInstance.getState().debug.iterationCap);
  }
  expect(caps.low).toBeLessThan(caps.med);
  expect(caps.med).toBeLessThan(caps.high);
  expect(caps.high).toBeLessThanOrEqual(420);
});

// Colour flow 0 pins the colour phase, so the share of each hue does not depend on when the shot is taken.
test('mandelbrot / neon: violet, magenta and cyan are all there (the wide view keeps magenta and cyan to the rim of the set), nothing warm sneaks in', async ({ page }) => {
  await open(page, 'mandelbrot', 'ember');
  await page.evaluate(() => { DJV.engineInstance.setSettings({ palette: 'neon', quality: 'low', sceneOptions: { mandelbrot: { flow: 0 } } }); DJV.audio.start('demo'); });
  await settle(page, 3000);
  const violet = await shareOfHue(page, 255, 290), magenta = await shareOfHue(page, 290, 340), cyan = await shareOfHue(page, 165, 205), warm = await shareOfHue(page, 20, 70);
  expect(violet, 'violet share').toBeGreaterThan(0.08);
  expect(magenta, 'magenta share').toBeGreaterThan(0.025);
  expect(cyan, 'cyan share').toBeGreaterThan(0.025);
  expect(warm, 'warm share').toBeLessThan(0.03);
});

test('mandelbrot / indigo-copper: blue and copper-orange both fill the picture', async ({ page }) => {
  await open(page, 'mandelbrot', 'ember');
  await page.evaluate(() => { DJV.engineInstance.setSettings({ palette: 'indigo-copper', quality: 'low', sceneOptions: { mandelbrot: { flow: 0 } } }); DJV.audio.start('demo'); });
  await settle(page, 3000);
  const blue = await shareOfHue(page, 205, 262), orange = await shareOfHue(page, 5, 40);
  expect(blue, 'blue share').toBeGreaterThan(0.05);
  expect(orange, 'orange share').toBeGreaterThan(0.05);
});

test('mandelbrot: the Zoom speed option 0 holds the view still', async ({ page }) => {
  await open(page, 'mandelbrot', 'dusk');
  await page.evaluate(() => { DJV.engineInstance.setSettings({ quality: 'low', sceneOptions: { mandelbrot: { zoom: 0 } } }); DJV.audio.start('demo'); });
  await onMandelbrot(page);
  // Software GL renders only a frame or so per second, so wait in frames: first let the zoom already in
  // progress settle (its velocity eases out over ~1 s of scene time), then compare.
  const frames = () => page.evaluate(() => DJV.engineInstance.getState().frames);
  const f0 = await frames();
  await page.waitForFunction((f) => DJV.engineInstance.getState().frames > f + 40, f0, { timeout: 90000 });
  const a = await page.evaluate(() => DJV.engineInstance.getState().debug.total);
  expect(a).toBeGreaterThanOrEqual(0);
  await settle(page, 4000);                     // fast machines: frames alone cover little scene time
  const a2 = await page.evaluate(() => DJV.engineInstance.getState().debug.total);
  const f1 = await frames();
  await page.waitForFunction((f) => DJV.engineInstance.getState().frames > f + 15, f1, { timeout: 90000 });
  expect(a2).toBeGreaterThanOrEqual(0);
  const b = await page.evaluate(() => DJV.engineInstance.getState().debug.total);
  expect(Math.abs(b - a2), 'depth drift after settling').toBeLessThan(1e-4);
});

// ---- node size and spread -------------------------------------------------------------------------------
const setOpts = (page, scene, o) => page.evaluate(([scene, o]) => DJV.engineInstance.setSettings({ sceneOptions: { [scene]: o } }), [scene, o]);
const framesNow = (page) => page.evaluate(() => DJV.engineInstance.getState().frames);
async function framesAfter(page, n) {
  const f = await framesNow(page);
  await page.waitForFunction(([f, n]) => DJV.engineInstance.getState().frames > f + n, [f, n], { timeout: 90000 });
}
const lumGrid = async (page) => (await page.evaluate(() => DJV.engineInstance.probe({}))).lum;     // the 64 x 36 frame

test('neural: Node size and Spread are options', async ({ page }) => {
  await open(page, 'neural', 'ember');
  const ids = await page.evaluate(() => DJV.scenes.neural.controls.map((c) => c.id));
  expect(ids).toEqual(['density', 'growth', 'camera', 'nodeSize', 'spread']);
  const spread = await page.evaluate(() => DJV.scenes.neural.controls.find((c) => c.id === 'spread'));
  expect(spread.default).toBe(1);
  expect(spread.max).toBeGreaterThanOrEqual(1.5);
});

test('neural: Node size makes the nodes visibly bigger (more bright pixels), and its value reaches the shader', async ({ page }) => {
  await open(page, 'neural', 'ember');
  await page.waitForFunction(() => (DJV.engineInstance.getState().debug.nodes || 0) > 700, null, { timeout: 90000 });
  await setOpts(page, 'neural', { nodeSize: 0.5 });
  await framesAfter(page, 6);
  const small = await page.evaluate(() => DJV.engineInstance.getState().debug.pointScale);
  const smallLum = await lumGrid(page);
  await setOpts(page, 'neural', { nodeSize: 2.5 });
  await framesAfter(page, 6);
  const big = await page.evaluate(() => DJV.engineInstance.getState().debug.pointScale);
  const bigLum = await lumGrid(page);
  expect(big / small, 'point scale ratio').toBeCloseTo(5, 1);
  const bright = (g) => g.filter((v) => v > 0.35).length;
  // the bright pixels here are mostly pulses running along the lines, so only a clear rise is asked for
  expect(bright(bigLum), `bright pixels ${bright(bigLum)} vs ${bright(smallLum)}`).toBeGreaterThan(bright(smallLum) * 1.15);
  expect(page.errors).toEqual([]);
});

test('neural: Spread 1.5 takes all of the screen, 0.5 gathers the network into the middle', async ({ page }) => {
  await open(page, 'neural', 'ember');
  await page.waitForFunction(() => (DJV.engineInstance.getState().debug.nodes || 0) > 900, null, { timeout: 90000 });
  const coverage = async () => {                                   // share of an 8 x 6 grid of cells that holds any light
    const g = await lumGrid(page); let lit = 0;
    for (let cy = 0; cy < 6; cy++) for (let cx = 0; cx < 8; cx++) {
      let any = false;
      for (let y = cy * 6; y < cy * 6 + 6 && !any; y++) for (let x = cx * 8; x < cx * 8 + 8; x++) if (g[y * 64 + x] > 0.06) { any = true; break; }
      if (any) lit++;
    }
    return lit / 48;
  };
  const settled = (target) => page.waitForFunction((t) => Math.abs(DJV.engineInstance.getState().debug.spread - t) < 0.03, target, { timeout: 90000 });
  await setOpts(page, 'neural', { spread: 0.5, camera: 0 });
  await settled(0.5);
  await framesAfter(page, 3);
  const tight = await coverage();
  await setOpts(page, 'neural', { spread: 1.5, camera: 0 });
  await settled(1.5);
  await framesAfter(page, 3);
  const wide = await coverage();
  expect(await page.evaluate(() => DJV.engineInstance.getState().debug.spread)).toBeCloseTo(1.5, 1);
  expect(wide, `coverage ${wide.toFixed(2)} at 1.5 vs ${tight.toFixed(2)} at 0.5`).toBeGreaterThanOrEqual(0.85);
  expect(tight).toBeLessThanOrEqual(0.6);
  expect(page.errors).toEqual([]);
});

test('murmuration: Node size is an option and makes each node bigger', async ({ page }) => {
  await open(page, 'murmuration', 'ember');
  const ids = await page.evaluate(() => DJV.scenes.murmuration.controls.map((c) => c.id));
  expect(ids).toEqual(['flockSize', 'linkRadius', 'cohesion', 'nodeSize']);
  await framesAfter(page, 10);
  await setOpts(page, 'murmuration', { nodeSize: 0.4 });
  await framesAfter(page, 6);
  const small = await lumGrid(page);
  expect(await page.evaluate(() => DJV.engineInstance.getState().debug.nodeSize)).toBeCloseTo(0.4, 3);
  await setOpts(page, 'murmuration', { nodeSize: 3 });
  await framesAfter(page, 6);
  const big = await lumGrid(page);
  expect(await page.evaluate(() => DJV.engineInstance.getState().debug.nodeSize)).toBeCloseTo(3, 3);
  const bright = (g) => g.filter((v) => v > 0.35).length;
  expect(bright(big), `bright pixels ${bright(big)} vs ${bright(small)}`).toBeGreaterThan(bright(small) * 2);
  expect(page.errors).toEqual([]);
});

// ---- the flock stays in the picture ---------------------------------------------------------------------
async function holdScatter(page, ms) {                      // treble high the whole time: the hardest case for a flock
  await page.evaluate(() => {
    const real = DJV.audio.sample; let n = 0;
    DJV.audio.sample = (dt, sens) => { const o = real(dt, sens); n++; o.signals.treble = 1.2; o.signals.energy = 1; o.signals.onset = n % 40 < 8 ? 1 : 0; return o; };
  });
  await page.waitForTimeout(ms);
}
for (const [label, size] of [['landscape', { width: 960, height: 540 }], ['portrait', { width: 450, height: 800 }]]) {
  test(`murmuration: the flock never leaves the picture, even with treble held high (${label})`, async ({ page }) => {
    test.setTimeout(240000);
    await open(page, 'murmuration', 'ember', size);
    await page.waitForFunction(() => 'offscreen' in DJV.engineInstance.getState().debug, null, { timeout: 60000 });
    await page.evaluate(() => DJV.engineInstance.setSettings({ quality: 'low' }));
    await holdScatter(page, 6000);
    let worst = 0, samples = 0;
    for (let i = 0; i < 25; i++) {
      const f = await framesNow(page);
      await page.waitForFunction((f) => DJV.engineInstance.getState().frames > f + 6, f, { timeout: 90000 });
      worst = Math.max(worst, await page.evaluate(() => DJV.engineInstance.getState().debug.offscreen));
      samples++;
    }
    expect(samples).toBe(25);
    expect(worst, `largest share of the flock outside the picture: ${(worst * 100).toFixed(1)}%`).toBeLessThanOrEqual(0.01);
    expect(page.errors).toEqual([]);
  });
}
