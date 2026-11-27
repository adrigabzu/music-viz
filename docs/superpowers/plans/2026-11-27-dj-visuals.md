# DJ Visuals Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build a no-build-step, audio-reactive warm-visuals web app (5 scenes, 3 brightness modes, autopilot, hidden-in-fullscreen panel) that runs by double-click and on github.io.

**Architecture:** Classic `<script>` files on one global namespace `DJV`. Pure-logic modules (settings, analysis, flow, palette, safety, governor, autopilot) are written so Node can load them and unit-test them with `node --test`. Rendering and browser I/O (engine, audio capture, UI, scenes) are verified with headless Chromium via Playwright (dev-only, installed under `tests/e2e/`, never loaded by the site). The engine owns the single three.js renderer and loop; scenes register themselves and never create their own.

**Tech Stack:** three.js r160 (`three.min.js`, vendored), plain JS/CSS/HTML, Web Audio, WebGL2, `node --test` (Node 24), Playwright + the cached Chromium.

**Spec:** `plan.md` (approved 2026-11-27). Section numbers below refer to it.

## Global Constraints

- All code is classic scripts under global `DJV`; **no ES-module files, no importmap, no `fetch` of local files, no local-image textures** (they break on `file://`). Shaders are JS template strings; textures are procedural.
- three.js is **r160** `build/three.min.js`, vendored in `vendor/`, with its MIT licence file alongside.
- No build step, no npm for the site itself, no runtime-fetched dependency. The repo is **local only**: never run `gh repo create`, `git remote add` or `git push` (owner will say when).
- Brightness modes exactly `lantern`, `dusk`, `ember`. Palettes exactly `ember`, `sunset`, `molten-gold`, `candle`, `hot-rose`. Scene ids exactly `liquid`, `kaleido`, `reaction`, `neural`, `murmuration`; hotkeys `1`-`5` select them in that order (the build order; my call, since `plan.md` only says `1`-`5`).
- Audio capture: echo cancellation, noise suppression, auto gain control all **off**. `fftSize` 2048. Analysis smoothing about 0.2.
- Signals handed to scenes (all 0-1): `bass, lowMid, mid, treble, energy, onset, swell`, plus `time`, `dt`.
- Flow trigger: silence below **-60 dBFS for > 4 s**, or no audio track / stream ended. Resume after 1 s of real audio, crossfade 2 s. Flow rhythm: bass swell every 8-16 s, soft pulse every 1.5-4 s, large swell every 45-90 s.
- Autopilot: scene dwell min **90 s**, max **240 s**, crossfade **6-8 s**; switches only on a section event (or at max dwell); never changes brightness mode; any control touch pauses it for **180 s**.
- Flash safety hard-coded, not a setting: at most **3** luminance flashes per second, no full-screen white flash, onset pulse amplitude and rise time capped, limiter on final exposure.
- Governor: target **50 fps**, render scale 0.5-1.0, **3 s** hysteresis. Low ~960x540 internal, Med up to 1080p, High up to native capped for 4K.
- Hotkeys: `1`-`5` scenes, `B` mode, `P` palette, `A` autopilot, `F` fullscreen, `H` panel, `O` oil, `ArrowUp`/`ArrowDown` master brightness. Cursor hides after **3 s** idle.
- Panel: low-luminance warm-tinted neutrals, never white panels. No on-screen text over the visuals.
- Reaction-diffusion requires float render targets; if missing the scene is greyed out in the panel with a short reason (no degraded fallback).
- `localStorage` access always in try/catch. URL params (`?scene=&mode=&palette=`) override saved settings.

## Review Focus

Inputs the spec implies but doesn't pin; each is tested in the task that owns it.

1. **Permission denied / no device / share without audio track** → a clear panel message and fallback to Flow, never an unhandled rejection (Task 5).
2. **Tab hidden then shown (huge `dt` after rAF throttling)** → `dt` clamped, no visual jump or simulation blow-up (Task 8).
3. **Corrupt `localStorage` JSON or invalid URL values** (`?mode=purple`) → defaults used, no throw (Task 2).
4. **Portrait, ultrawide and DPR-change resizes** → no stretch, no blank frame, render scale preserved (Task 8).
5. **WebGL context loss / missing float targets** → engine recovers or scene greyed out with reason, no black screen loop (Tasks 8, 12).

## File Structure

As `plan.md` section 4, plus `tests/` (see Task 1). Responsibilities:

| File | Responsibility |
|---|---|
| `js/core/namespace.js` | `DJV` global, event bus, `registerScene` registry |
| `js/core/settings.js` | defaults, URL param parsing, load/save with safe storage |
| `js/core/analysis.js` | pure DSP: bands, AGC, onset, section events |
| `js/core/flow.js` | synthetic signal + signal supervisor (loss detection, crossfade) |
| `js/core/audio.js` | browser capture (system/input/demo), analyser read loop, status events |
| `js/core/palette.js` | palettes, modes, accent, master brightness → `look` |
| `js/core/safety.js` | exposure limiter and pulse clamp |
| `js/core/governor.js` | quality tiers, render-scale controller |
| `js/core/engine.js` | renderer, loop, scene lifecycle, transitions, post chain |
| `js/core/autopilot.js` | scene/palette scheduling |
| `js/core/ui.js` | panel, start overlay, hotkeys, fullscreen, cursor, wake lock |
| `js/scenes/*.js`, `js/post/oil.js` | scenes and oil effect |

---

### Task 1: Foundation, loader helper and test harness

**Files:**
- Create: `index.html`, `css/panel.css` (empty shell), `js/core/namespace.js`, `vendor/three.min.js`, `vendor/LICENSE-three.txt`, `README.md` (run instructions stub), `tests/helpers/load.js`, `tests/namespace.test.js`, `.gitignore` additions (`node_modules/`, `tests/e2e/node_modules/`, `tests/e2e/output/`)
- Test: `tests/namespace.test.js`

**Interfaces:**
- Produces: `DJV.bus = { on(evt, fn), off(evt, fn), emit(evt, payload) }`; `DJV.registerScene(def)`; `DJV.scenes: Object<id, def>`; `DJV.sceneOrder: string[]`. Test helper `loadDJV(files: string[], globals?: object) -> DJV` evaluates the listed repo files in one `vm` context that has a fake `window`, `document`-less globals, and returns `context.DJV`.

- [ ] **Step 1:** Write `tests/namespace.test.js`: `bus.emit` calls a subscribed fn with payload; `off` stops it; `registerScene({id:'x',name:'X'})` makes `DJV.scenes.x` exist and appends `'x'` to `DJV.sceneOrder`; registering the same id twice throws.
- [ ] **Step 2:** Run `node --test tests/` — expect FAIL (files missing).
- [ ] **Step 3:** Implement `namespace.js` (IIFE assigning `window.DJV` or the context global) and `tests/helpers/load.js`.
- [ ] **Step 4:** Download three r160 classic build: `curl -L https://cdn.jsdelivr.net/npm/three@0.160.0/build/three.min.js -o vendor/three.min.js`, and its licence from `https://cdn.jsdelivr.net/npm/three@0.160.0/LICENSE`. Verify `grep -c "REVISION" vendor/three.min.js` is non-zero and the file is about 670 KB.
- [ ] **Step 5:** Create `index.html` with a full-viewport `<canvas id="stage">`, `<aside id="panel">` and `<div id="start">` placeholders, and `<script src>` tags (classic, `defer`-free, dependency order from the File Structure table; files not yet written are added by their own task).
- [ ] **Step 6:** Run `node --test tests/` — expect PASS. Commit: `feat: project foundation, vendored three r160, test harness`.

---

### Task 2: Settings

**Files:** Create `js/core/settings.js`; Test `tests/settings.test.js`

**Interfaces:**
- Produces: `DJV.settings.defaults` with keys `scene:'liquid', mode:'dusk', palette:'auto', sensitivity:1, speed:1, reactivity:0.3, accent:0.15, brightness:1, oil:false, oilIntensity:0.5, quality:'auto', autopilot:true, source:'none', sceneOptions:{}`; `parseParams(search: string) -> Partial<Settings>` (validates values against allowed sets/ranges, drops invalid); `load(storage, search) -> Settings` (defaults < saved < URL; tolerates null storage, throwing storage, corrupt JSON); `save(storage, settings) -> boolean` (false on failure, never throws).

- [ ] **Step 1:** Write tests: `parseParams('?mode=ember&palette=sunset&scene=neural')` returns those three; `parseParams('?mode=purple&speed=99')` returns `{}` (invalid mode dropped; speed clamped or dropped per range 0.25-3: assert dropped); `load` with storage returning `'{not json'` returns defaults; storage whose `getItem` throws returns defaults; URL overrides saved value; `save` with throwing `setItem` returns false.
- [ ] **Step 2:** Run `node --test tests/settings.test.js` — FAIL.
- [ ] **Step 3:** Implement per the interface. Allowed sets: modes from Global Constraints, palettes + `'auto'`, scene ids five, quality `auto|low|med|high`.
- [ ] **Step 4:** Run — PASS. Commit.

---

### Task 3: Audio analysis (pure DSP)

**Files:** Create `js/core/analysis.js`; Test `tests/analysis.test.js`

**Interfaces:**
- Produces: `DJV.analysis.createAnalyzer({ sampleRate: number, fftSize: number }) -> { process(freqDb: Float32Array, dt: number, opts?: {sensitivity:number}) -> Signals }` where `Signals = { bass, lowMid, mid, treble, energy, onset, swell, levelDb: number, section: 'build'|'breakdown'|'drop'|null }` (0-1 fields). `freqDb` is `getFloatFrequencyData` output (dB per bin, length `fftSize/2`). Bands per spec: bass 20-150 Hz, lowMid 150-500, mid 500-2k, treble 2k-10k. `onset` is a decaying pulse; `swell` is a slow release envelope raised on `drop`.

- [ ] **Step 1:** Write tests with synthetic spectra builders (fill bins with -100 dB, raise chosen bands): (a) bass-only spectrum → `bass` high, `treble` < 0.1 after 1 s of frames at dt=1/60; (b) silence → all fields near 0 and `levelDb` ≤ -90; (c) a loud spectrum after 3 s of quiet produces exactly one `onset` rise above 0.5 and none for the next 100 ms (refractory 120 ms); (d) steady loud for 10 s then silence 4 s then loud emits `section === 'drop'` on the first loud frames, and a rising energy ramp emits `'build'`; (e) doubling `sensitivity` raises `bass` for the same input; (f) AGC: the same pattern at -20 dB and -50 dB average level yields `bass` within 0.25 of each other after 10 s.
- [ ] **Step 2:** Run — FAIL.
- [ ] **Step 3:** Implement: bin index = `Math.round(f * fftSize / sampleRate)`; per-band mean of linear power → dB → normalised against slow AGC floor/ceiling; attack/release one-pole envelopes; spectral flux vs running mean + k·σ over ~1 s, refractory 0.12 s, pulse decay ~0.25 s, rise limited by the Task 7 clamp (applied by the engine, not here); section detector compares 2 s and 20 s energy means, with per-event 8 s cooldown.
- [ ] **Step 4:** Run — PASS. Commit.

---

### Task 4: Flow signal and signal supervisor

**Files:** Create `js/core/flow.js`; Test `tests/flow.test.js`

**Interfaces:**
- Produces: `DJV.flow.createFlow(rng: () => number) -> { step(dt) -> Signals }` (same `Signals` shape, `levelDb: -30`, `section` occasionally `'drop'` on the large swell); `DJV.flow.createSupervisor({ silenceDb:-60, silenceSec:4, resumeSec:1, fadeSec:2 }, flow) -> { update(dt, real: Signals|null, streamAlive: boolean) -> { signals: Signals, flowing: boolean, mix: number } }` where `mix` is 0 = fully real, 1 = fully flow, and `signals` is the per-field blend.

- [ ] **Step 1:** Write tests with a seeded rng: over 300 simulated seconds of `step(1/60)`, soft pulses occur at gaps within [1.5, 4] s (±1 frame), bass swells within [8, 16] s, large swells within [45, 90] s; supervisor: real signals at `levelDb -20` keep `flowing:false`, `mix:0`; `levelDb -70` for 3.9 s stays real, at 4.1 s `flowing:true` and `mix` rises to 1 within 2 s; `streamAlive:false` triggers flowing immediately; after flowing, real `-20 dB` for 0.9 s still flowing, at 1.1 s starts fading back, `mix` reaches 0 within 2 s; `real === null` is treated as dead.
- [ ] **Step 2:** Run — FAIL. **Step 3:** Implement. **Step 4:** Run — PASS. Commit.

---

### Task 5: Audio capture (system, input device, demo) and start overlay logic

**Files:** Create `js/core/audio.js`, `tests/e2e/package.json`, `tests/e2e/playwright.config.js`, `tests/e2e/audio.spec.js`; Modify `index.html` (script tag)

**Interfaces:**
- Consumes: `DJV.analysis.createAnalyzer`, `DJV.flow.createSupervisor/createFlow`, `DJV.bus`.
- Produces: `DJV.audio.start(kind: 'system'|'input'|'demo'|'flow', opts?: {deviceId?: string}) -> Promise<{ok:boolean, error?:string}>` (never rejects); `DJV.audio.listInputs() -> Promise<{id,label}[]>`; `DJV.audio.sample(dt, sensitivity) -> { signals: Signals, flowing: boolean, status: string }` called once per frame by the engine; bus events `audio:status` `{state:'idle'|'live'|'flowing'|'error', label:string, message?:string}` and `audio:level` (0-1, for the meter). Demo kind drives a synthetic 120 BPM kick/hat/pad via oscillators into the same analyser. Flow kind needs no `AudioContext`.

- [ ] **Step 1:** In `tests/e2e/`, `npm init`, add devDependency `@playwright/test`, set config to use the cached Chromium with args `--use-fake-device-for-media-stream --use-fake-ui-for-media-stream --autoplay-policy=no-user-gesture-required` and a static server serving the repo root (`python3 -m http.server`).
- [ ] **Step 2:** Write `audio.spec.js`: (a) `start('demo')` resolves `ok:true` and within 3 s `sample()` shows `energy > 0.05` and `onset` crosses 0.5 at least once; (b) `start('input')` with the fake device gives `status` `live`; (c) **permission denied**: override `navigator.mediaDevices.getUserMedia` to reject `NotAllowedError` → result `{ok:false}`, `audio:status` `error` with a non-empty message, and the supervisor ends up `flowing:true` (no unhandled rejection captured by `page.on('pageerror')`); (d) `getDisplayMedia` stub returning a stream with no audio track → `ok:false` message mentions "audio"; (e) a stub stream whose track fires `ended` → `flowing:true`; (f) `start('flow')` returns ok without creating an `AudioContext`.
- [ ] **Step 3:** Run `npx playwright test audio.spec.js` — FAIL.
- [ ] **Step 4:** Implement `audio.js`. System: `getDisplayMedia({audio:{echoCancellation:false,noiseSuppression:false,autoGainControl:false}, video:{width:1,height:1,frameRate:1}})`, stop the video track, verify an audio track exists. Input: `getUserMedia` for permission, enumerate, re-request with `deviceId` and the three flags off. Resume the `AudioContext` inside the click gesture and check `state`. Listen for track `ended` and `devicechange`.
- [ ] **Step 5:** Run — PASS. Commit.

---

### Task 6: Palette and look

**Files:** Create `js/core/palette.js`; Test `tests/palette.test.js`

**Interfaces:**
- Produces: `DJV.palette.IDS`; `DJV.palette.resolveLook({ mode, paletteId, nextPaletteId?, blend?: number, accent: number, accentPulse: number, brightness: number }) -> Look` with `Look = { mode, bg: [r,g,b], ramp: [[r,g,b] x5], accentColor: [r,g,b], accentAmount: number, additive: boolean, exposure: number }` (components 0-1). `additive` is `false` in `lantern`, `true` otherwise. `blend` interpolates between two palettes. `accentAmount = accent * accentPulse` clamped 0-1.

- [ ] **Step 1:** Tests: every palette id × mode returns 5 ramp entries within [0,1]; `ember` mode `bg` luminance < 0.02, `lantern` `bg` luminance > 0.55, `dusk` between 0.02 and 0.2; every palette ramp is warm (hue within 330°-65° for all ramp entries; assert with an HSL helper); accentColor hue within 180°-290°; `accent:0` → `accentAmount === 0` regardless of pulse; `blend:0.5` between two palettes lands between both on channel R.
- [ ] **Step 2-4:** FAIL → implement (hand-tuned ramps) → PASS. Commit.

---

### Task 7: Safety limiter and quality governor

**Files:** Create `js/core/safety.js`, `js/core/governor.js`; Test `tests/safety.test.js`, `tests/governor.test.js`

**Interfaces:**
- Produces: `DJV.safety.createLimiter() -> { exposure(target: number, dt: number) -> number, pulse(onset: number, dt: number) -> number }`; `DJV.governor.create({ targetFps: 50 }) -> { setTier(t: 'auto'|'low'|'med'|'high'), update(frameMs: number) -> { tier: 'low'|'med'|'high', renderScale: number }, params(tier) -> { maxPixels: number, particleScale: number, gridSize: number, oilAllowed: boolean, transitionMode: 'crossfade'|'glow' } }`.

- [ ] **Step 1:** Safety tests: feed `exposure` a 10 Hz square wave 0↔1 for 2 s at 1/240 s steps; output peak-to-peak amplitude < 0.15 and number of direction reversals with delta > 0.1 in any 1 s window ≤ 3; a step 0→1 takes ≥ 0.4 s to reach 0.9; `pulse(1, dt)` output ≤ 0.6 and rises no faster than 4/s. Governor tests: `update(30)` repeatedly for 4 s of frame time drops `renderScale` below 1 and never below 0.5; `update(10)` for 5 s raises it back; changes occur only after 3 s of consistent over/under budget (hysteresis); `setTier('low')` pins `maxPixels` ≈ 960*540, `oilAllowed:false`, `transitionMode:'glow'`; `med` ≤ 1920*1080; `high` ≤ 3840*2160.
- [ ] **Step 2-4:** FAIL → implement → PASS. Commit.

---

### Task 8: Engine (renderer, loop, scene lifecycle)

**Files:** Create `js/core/engine.js`, `tests/e2e/engine.spec.js`, `tests/e2e/fixtures/testscene.js` (registers scene `testscene` that fills the canvas with a uniform colour from `look.ramp[2]`); Modify `index.html`

**Interfaces:**
- Consumes: audio `sample`, palette `resolveLook`, safety, governor, settings, `DJV.scenes`.
- Produces: `DJV.engine.init(canvas, settings) -> { setScene(id), setSettings(patch), getState() -> {sceneId, renderScale, tier, fps, flowing, looks}, renderer }`; scene contract `def = { id, name, supports(renderer) -> {ok:boolean, reason?:string}, init(ctx), resize(w, h, ctx), update(dt, signals, look, ctx), render(ctx, target?) , dispose(), controls?: [{id,label,min,max,default}] }` where `ctx = { THREE, renderer, size:{w,h}, tier, params, options }`. Loop clamps `dt` to ≤ 0.1 s, applies `safety.exposure` to `look.exposure` and `safety.pulse` to `signals.onset`, feeds `governor.update`, and handles `webglcontextlost`/`restored` by pausing and re-initialising the active scene.

- [ ] **Step 1:** Write `engine.spec.js` using `testscene`: (a) no `pageerror`/console errors after 2 s; canvas pixel at centre matches the ramp colour within tolerance; (b) **hidden tab**: dispatch a 5 s gap (stub `performance.now`) → the next `update` receives `dt ≤ 0.1`; (c) resize viewport to 600x1000 (portrait), 2560x720 (ultrawide), and change `devicePixelRatio` → canvas CSS size equals viewport, backing-store size ≤ governor `maxPixels`, still not blank; (d) `loseContext()`/`restoreContext()` via `WEBGL_lose_context` → frames resume within 1 s with no uncaught error; (e) `setSettings({mode:'lantern'})` flips mean frame luminance above 0.55 and `'ember'` below 0.1 (testscene draws `look.bg`).
- [ ] **Step 2:** Run — FAIL. **Step 3:** Implement engine. Use `setPixelRatio(1)` and drive size explicitly from `renderScale * min(devicePixelRatio, 2)` capped by `maxPixels`. **Step 4:** PASS. Commit.

---

### Task 9: UI (panel, start overlay, hotkeys, display behaviour)

**Files:** Create `js/core/ui.js`, `css/panel.css` (full), `tests/e2e/ui.spec.js`; Modify `index.html`

**Interfaces:**
- Consumes: engine API, settings, audio start/list, `DJV.scenes`, bus.
- Produces: start overlay with buttons **Share system audio**, **Input device** (with picker), **Flow only**, small **Demo**; panel controls per spec section 6 (sliders: sensitivity, speed, reactivity, accent, brightness, oilIntensity; selects/segmented: mode, palette, quality; toggles: autopilot, oil; scene thumbnails; Fullscreen and Send-to-projector buttons; "Advanced" drawer per scene from `def.controls`; greyed scenes show `supports().reason`); `DJV.ui.init(engine)`; hotkeys exactly per Global Constraints.

- [ ] **Step 1:** Write `ui.spec.js`: (a) start overlay shows four buttons; clicking **Flow only** hides the overlay and shows panel text "No signal · flowing"; (b) pressing `B` three times cycles `dusk→ember→lantern→dusk` (state readable via `engine.getState`); `P` cycles palettes; `1`-`5` selects scenes in the order from Global Constraints (scenes registered by the test fixture); `A` toggles autopilot; `ArrowUp` raises brightness by ≤ 0.1 and clamps at 1.5; (c) `H` toggles panel visibility; with the panel hidden and no mouse movement for 3.1 s, `document.body` has class `cursor-hidden`; moving the mouse removes it and shows the panel; (d) fullscreen button calls `requestFullscreen` (stub and assert called); Send-to-projector button exists only when `window.getScreenDetails` is defined; (e) after changing sliders and reload, values persist; with `localStorage` throwing (stub), page still loads; (f) the panel background has luminance < 0.25 and no element has a white background; (g) Screen Wake Lock requested when the overlay closes (stub `navigator.wakeLock.request`).
- [ ] **Step 2-4:** FAIL → implement → PASS. Commit.

---

### Task 10: Liquid light show scene (pipeline proof) — owner review gate

**Files:** Create `js/scenes/liquid.js`, `tests/e2e/scenes.spec.js` (parameterised over registered scenes, reused by Tasks 11-14); Modify `index.html`

**Interfaces:**
- Produces: `DJV.registerScene({ id:'liquid', ... controls:[cellScale, viscosity, swirl] })`. Full-screen quad with a domain-warped cell/blob fragment shader, uniforms from `signals` and `look` (`bg`, `ramp`, `accentColor`, `accentAmount`, `exposure`, `additive`), aspect-agnostic via `uv` scaled by `min(w,h)`.

- [ ] **Step 1:** Write the shared `scenes.spec.js` assertions for a scene id: for each mode (`lantern`,`dusk`,`ember`) with Demo audio for 3 s: no console errors; mean frame luminance in lantern > 0.45, dusk 0.03-0.35, ember < 0.3; frame is not flat (luminance standard deviation > 0.02); with `audio:'flow'` the frame at t=2 s differs from t=4 s (visuals keep moving) by a mean abs pixel diff > 0.002; 900x1600 portrait also non-flat. Screenshots saved to `tests/e2e/output/<scene>-<mode>.png`.
- [ ] **Step 2:** Run for `liquid` — FAIL. **Step 3:** Implement. **Step 4:** PASS.
- [ ] **Step 5:** **Review gate:** open the three screenshots, check they match spec section 7 item 3, run one frame-time measurement at 1280x720 and 1920x1080 for each tier and record it in `tests/e2e/output/perf.json`. Commit, then **stop and ask the owner to open `index.html` and review the look** before Task 11.

---

### Task 11: Kaleidoscopic bloom

**Files:** Create `js/scenes/kaleido.js`; Modify `index.html`, `tests/e2e/scenes.spec.js` (add id)
**Interfaces:** `registerScene({id:'kaleido', controls:[segmentRange, petalDensity, drift]})`. Segment count (6-12) changes only when `signals.section` is non-null (never mid-phrase).

- [ ] **Step 1:** Add `kaleido` to the shared scene assertions, plus a test that over 20 s of Demo audio the segment count exposed on `ctx.debug.segments` only changes at frames where `section` fired.
- [ ] **Step 2-4:** FAIL → implement (polar mirror fold of noise/petal field) → PASS. Commit.

### Task 12: Reaction-diffusion

**Files:** Create `js/scenes/reaction.js`; Modify `index.html`, `scenes.spec.js`
**Interfaces:** `registerScene({id:'reaction', supports(renderer)})` returns `{ok:false, reason:'Float render targets not supported'}` when neither `EXT_color_buffer_float` nor `EXT_color_buffer_half_float` exists. Uses two `HalfFloatType` render targets, `NearestFilter`, no depth; grid 512 (low) to 1024 (high) via `params.gridSize`; Gray-Scott feed/kill drift through spots/stripes/coral; bass seeds at random positions.

- [ ] **Step 1:** Add `reaction` to shared assertions; add a test that stubs `renderer.extensions.has` to false → `supports` is not ok and the panel entry is disabled with the reason text; add a test that pattern coverage (fraction of pixels above mid luminance) after 20 s of Demo audio is between 0.03 and 0.7 (neither dead nor saturated).
- [ ] **Step 2-4:** FAIL → implement → PASS. Commit.

### Task 13: Neural web

**Files:** Create `js/scenes/neural.js`; Modify `index.html`, `scenes.spec.js`
**Interfaces:** `registerScene({id:'neural', controls:[nodeDensity, growthRate, cameraDrift]})`; 2-6k nodes by `params.particleScale`; edges as `LineSegments` between k-nearest neighbours rebuilt incrementally as branches grow; pulses travel along edges via a time-offset attribute; `swell` expands the bloom radius. Lantern: dark umber lines, normal blending; ember/dusk: additive.

- [ ] **Step 1:** Add `neural` to shared assertions; add a test that node count at tier `low` < node count at `high` and both within 2k-6k; and that frame time at `low` 1280x720 averages ≤ 20 ms (headless software GL is slow, so record rather than fail: assert only that it renders and write the number to `perf.json`).
- [ ] **Step 2-4:** FAIL → implement → PASS. Commit.

### Task 14: Murmuration graph

**Files:** Create `js/scenes/murmuration.js`, `js/core/spatialgrid.js`; Test `tests/spatialgrid.test.js`; Modify `index.html`, `scenes.spec.js`
**Interfaces:** `DJV.spatialGrid.create(cellSize) -> { rebuild(positions: Float32Array, n: number), neighbours(i: number, radius: number, out: number[]) -> number }`. Scene `registerScene({id:'murmuration', controls:[flockSize, linkRadius, cohesion]})`, 1.5-3k boids on the CPU grid, lines between neighbours within radius, opacity falling with distance, bass raises cohesion, treble scatters.

- [ ] **Step 1:** Unit test `spatialGrid`: for 500 random points, `neighbours` equals the brute-force result for radius 0.1 (same set); zero points returns 0; a point exactly on a cell edge is found from both sides. Add `murmuration` to shared scene assertions.
- [ ] **Step 2-4:** FAIL → implement grid and scene → PASS. Commit.

---

### Task 15: Transitions

**Files:** Modify `js/core/engine.js`; Test `tests/e2e/transition.spec.js`
**Interfaces:** `engine.setScene(id, {duration?: number})` runs a crossfade of 6-8 s (default 7 s) rendering both scenes to half-resolution targets; when `governor.params(tier).transitionMode === 'glow'`, fades through a palette-coloured glow instead. Scene `render(ctx, target)` must support rendering into a target. Old scene is `dispose()`d only after the fade completes; rapid repeated `setScene` calls queue the latest and never leak render targets.

- [ ] **Step 1:** Tests: after `setScene('kaleido')` from `liquid`, state `transitioning` is true for 6-8 s of simulated time, mid-transition frame differs from both endpoint frames, final state has only the new scene initialised; calling `setScene` 10 times in 1 s ends on the last id with `renderer.info.memory.textures` returning to within +2 of baseline after 10 s; at tier `low` the mode is `glow`.
- [ ] **Step 2-4:** FAIL → implement → PASS. Commit.

### Task 16: Autopilot

**Files:** Create `js/core/autopilot.js`; Modify `js/core/engine.js`, `js/core/ui.js`; Test `tests/autopilot.test.js`
**Interfaces:** `DJV.autopilot.create({ minDwell:90, maxDwell:240, pauseSec:180, rng }) -> { update(dt, section: string|null, sceneIds: string[], currentId: string, enabled: boolean, speed: number) -> { switchTo: string|null, paletteBlend: {from:string,to:string,t:number} }, touch() }`. `speed` scales all timers (speed 2 halves dwell times).

- [ ] **Step 1:** Tests: never switches before 90 s even with section events; switches on the first section event after 90 s; forces a switch at 240 s with no section event; `switchTo` never equals `currentId` and never a disabled/greyed id; `touch()` suppresses switching for 180 s then resumes; `enabled:false` never switches; at `speed:2` the minimum becomes 45 s; palette blend advances monotonically and never touches brightness mode (output has no `mode` field).
- [ ] **Step 2-4:** FAIL → implement → PASS → wire engine/UI (UI control change calls `touch()`). Commit.

### Task 17: Oil layer

**Files:** Create `js/post/oil.js`; Modify `js/core/engine.js`; Test `tests/e2e/oil.spec.js`
**Interfaces:** `DJV.oil.create(THREE, renderer) -> { render(inputTexture, target, look, intensity, time), dispose() }`; engine renders the scene to an offscreen target and runs oil only when `settings.oil && params.oilAllowed`. Palette stays warm plus accent.

- [ ] **Step 1:** Tests: toggling oil on at tier `high` changes the frame (mean abs diff > 0.01 vs off); at tier `low` toggling has no effect (diff < 0.001) and the panel shows it disabled; with intensity 0 the frame equals the off frame within 0.002; hue of the top 10% most-saturated pixels stays in warm range (330°-65°) or accent range when `accent:0`.
- [ ] **Step 2-4:** FAIL → implement → PASS. Commit.

---

### Task 18: Verification, README and manual checklist

**Files:** Create/modify `README.md`, `MANUAL_CHECKLIST.md`, `tests/e2e/flash.spec.js`, `tests/e2e/perf.spec.js`

- [ ] **Step 1:** `flash.spec.js`: for each scene, sample downscaled mean luminance every frame for 10 s under Demo audio including a synthetic drop; assert no 1 s window has more than 3 reversals of amplitude > 0.1 and no frame-to-frame mean luminance jump > 0.25.
- [ ] **Step 2:** `perf.spec.js`: record average frame time per scene per tier at 1080p into `tests/e2e/output/perf.json`; fail only if the page errors, not on speed (headless software GL).
- [ ] **Step 3:** Run the whole suite: `node --test tests/` and `cd tests/e2e && npx playwright test`. Expect all PASS.
- [ ] **Step 4:** Run `/home/adrigabzu/.claude/skills/impeccable/scripts/impeccable detect --json index.html css/panel.css js/core/ui.js` once; fix mechanical findings only.
- [ ] **Step 5:** Write `README.md` (double-click, github.io note marked "deferred", `python -m http.server` fallback, hotkeys table, how system audio works with the "Entire screen + Share system audio" instruction, Rekordbox/VB-Cable routing) and `MANUAL_CHECKLIST.md` containing the six manual items from plan section 9.
- [ ] **Step 6:** Commit. Report results to the owner honestly, including anything that could only be verified headlessly. Publishing (GitHub repo and Pages) stays deferred until the owner says go.

---

## Self-review

- **Spec coverage:** sections 1-3 (constraints, decisions) → Global Constraints; 4 architecture → Tasks 1, 8; 5 audio → Tasks 3, 4, 5; 6 shared systems → Tasks 6, 7, 15, 16, 17; 7 scenes → Tasks 10-14; 8 panel/display → Task 9; 9 verification → Task 18 and per-task specs; 10 build order → task order; 11 risks → Review Focus and Task 18. Deferred publish is stated, not a task.
- **Hotkey order:** scene hotkeys follow build order (`liquid`, `kaleido`, `reaction`, `neural`, `murmuration`). This is a call; `plan.md` only says `1`-`5`.
- **Type consistency:** `Signals` shape is identical in Tasks 3, 4, 5 and 8; `Look` in Tasks 6, 8, 10-17; scene contract defined once in Task 8.
- **Called-out limits:** headless Chromium uses software GL, so frame-time numbers are indicative only; audio capture on `file://`, Rekordbox, the projector and the owner's laptop remain on the manual checklist.
