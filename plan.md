# DJ Visuals: Plan

Status: **draft for approval.** Nothing has been built. The repo is local only; no GitHub remote or push until the owner says so.

Method: written with the `impeccable` shape flow and the `grilling` interview. Every decision below was either answered by the owner or is marked **[call]**, meaning it is my default for the owner to check.

---

## 1. Intent

A single-page web app that fills a wall with warm, organic, audio-reactive animation while the owner DJs from Rekordbox (or any audio source). It runs by double-click from disk or from github.io, in a browser, fullscreen on a projector.

**Why it exists:** to turn a DJ set into a living room-sized light piece. It should light the room when wanted (bright mode) and also work as a darker, glowing backdrop. Themes: networks and complexity, and psychedelic oil-projection light shows. Everything should feel organic and evolving, not twitchy.

**Visitor mode (Impeccable):** *Experience.* The artwork leads, and the interface recedes. The only UI is a control panel that is hidden in fullscreen.

## 2. Goals, non-goals, anti-goals

**Goals**
- Five polished scenes on one shared engine, each correct in all three brightness modes.
- Reliable audio capture from three sources: system audio, input device (line-in / virtual cable / mic), and a no-audio Flow mode.
- Autopilot that evolves the visuals on its own, plus a panel and hotkeys for manual control.
- Runs acceptably on an unknown laptop: quality tiers plus automatic resolution scaling.
- Works offline by double-click; the same files work on github.io.

**Non-goals (v1)**
- MIDI control, BPM display or tempo lock, a separate pop-out output window.
- On-screen text, logos or track titles.
- A build step, npm, or any dependency fetched at runtime.
- Recording or streaming the output.

**Anti-goals (a failure even if it technically works)**
- Strobing or flashing. Hard cap in section 6.
- Twitchy, mechanical beat-punching. It must feel slow and organic by default.
- Cool or neon "default AI" palettes. Warm first.
- Visuals that freeze when audio drops.
- A control panel that casts light onto the wall.

## 3. Settled decisions

| Area | Decision | Source |
|---|---|---|
| Audio sources | System audio share, input device picker (line-in / virtual cable / mic), Flow-only (no audio), plus a small Demo entry | owner + [call] for Demo (owner approved) |
| Operation | Autopilot on by default; hidden-in-fullscreen control panel; keyboard hotkeys | owner |
| Hardware | Unknown venue hardware: Low/Med/High/Auto tiers and adaptive resolution | owner |
| Scenes | 5: Neural web, Murmuration graph, Liquid light show, Reaction-diffusion, Kaleidoscopic bloom; Oil slick is an optional layer | owner |
| Colour | Warm palettes, rare cool accent (deep violet/teal) at swells and drops, with an Accent slider | owner |
| Reactivity | Slow evolution plus beat accents; separate **Sensitivity**, **Speed** and **Reactivity** sliders | owner |
| Build | No build step; classic scripts; three.js r160 vendored | owner (r160 recommended and accepted) |
| Hosting | Local only for now; github.io deferred until the owner says go | owner |
| Browsers | Chrome and Edge primary; Firefox and Safari best effort (input device and Flow only) | owner |
| Persistence | Settings saved in the browser; shareable URL parameters | owner |
| Backup | Local commits when asked, plus OneDrive; no GitHub backup yet | owner |

## 4. Architecture

**Constraint driving everything:** browsers block ES-module files on `file://`. So all code is classic `<script>` files under one global namespace (`DJV`). No `fetch` of local files, no local-image textures (CORS-tainted on `file://`). Shaders are JS template strings; textures are generated procedurally.

```
index.html              # shell, panel markup, script tags in dependency order
css/panel.css
vendor/three.min.js     # three r160 (classic UMD build, MIT licence file alongside)
js/core/
  namespace.js          # DJV global, tiny event bus
  audio.js              # capture + analysis -> normalised signals
  flow.js               # synthetic signal for no-audio / signal-loss
  palette.js            # palettes, brightness modes, accent
  engine.js             # renderer, scene registry, loop, transitions, post chain
  governor.js           # quality tiers + adaptive render scale
  autopilot.js          # section-driven scene/palette switching
  safety.js             # luminance limiter
  settings.js           # localStorage + URL params
  ui.js                 # panel, hotkeys, fullscreen, cursor hiding, wake lock
js/scenes/
  neural.js  murmuration.js  liquid.js  reaction.js  kaleido.js
js/post/
  oil.js                # iridescent post-effect
README.md               # how to run (double-click, github.io, local-server one-liner)
```

Each scene file registers itself: `DJV.registerScene({ id, name, init, resize, update(dt, signals, look), render, dispose, controls, supports })`. The engine owns the renderer and loop; scenes never create their own.

### Run modes
1. **github.io (main):** https, so permissions and capture are most reliable. *Deferred until the owner approves a push.*
2. **Double-click `file://` (offline backup):** same files.
3. **Local server (fallback):** `python -m http.server` documented in the README, in case `file://` misbehaves with audio permissions.

## 5. Audio engine

**Start:** a full-screen overlay is required (browsers need a click before audio). Large buttons: **Share system audio**, **Input device** (picker), **Flow only**, plus a small **Demo**. One click creates the `AudioContext`, requests capture and wires the analyser.

**System audio:** `getDisplayMedia({audio, video})` with processing flags off. A video track is mandatory, so request a 1×1 stream and stop the video track while keeping the audio. Instruction text: *"Choose Entire screen (or a tab) and tick Share system audio."* If the stream has no audio track, say so plainly. Windows Chrome/Edge only gives full system audio for "Entire screen". Firefox and Safari cannot do this at all, so the panel explains and points to Input device.

**Input device:** `getUserMedia` first (labels need permission), then enumerate `audioinput`, then re-request with the chosen `deviceId`. Echo cancellation, noise suppression and auto gain control are all **off**. Show the device label and a level meter. Virtual cables (e.g. VB-Cable) and DJ interfaces appear as named inputs. Re-enumerate on `devicechange`.

**Analysis** (read once per frame, preallocated arrays):
- `fftSize` 2048, `smoothingTimeConstant` about 0.2 for analysis (heavier only for the meter). Bin frequency = `i * sampleRate / fftSize`.
- Bands: bass 20-150 Hz, low-mid 150-500, mid 500-2k, treble 2k-10k, each with attack/release envelopes.
- Slow AGC so the **Sensitivity** slider is relative to the signal level.
- Onset detection: spectral flux against a running mean plus k·σ over about 1 s, with a 120 ms refractory period. Output is a decaying pulse.
- Section detector: short (2 s) vs long (20 s) energy ratio, giving *build*, *breakdown* and *drop* events. This drives autopilot and swells.
- Outputs to scenes, all 0-1: `bass, lowMid, mid, treble, energy, onset, swell`, plus `time` and `dt`.

**Signal loss and Flow mode** (owner's backup requirement). Triggers: no audio track, the share ended, the stream stopped, or true silence (below about −60 dBFS for more than 4 s; low enough that a quiet breakdown never triggers it). Flow mode feeds a synthetic signal through the same pipeline: bass swells every 8-16 s, soft random pulses every 1.5-4 s, a larger swell every 45-90 s. Autopilot keeps running. The panel shows "No signal · flowing". When real audio returns for 1 s it crossfades back over about 2 s. "Flow only" is also selectable manually.

## 6. Shared systems

**Brightness modes** (global; autopilot never changes them; the owner does):
- **Lantern:** luminous warm field (amber/cream), dark ink and glow on top. Lights the room.
- **Dusk:** deep warm-dark background, moderate glow.
- **Ember:** true black, bright light only where the visuals are.
- Master brightness slider on top of the mode. Every scene is designed for all three, not inverted.

**Palettes** (warm; each defined as a small ramp and tuned per mode):
- **Ember** (red-orange-amber), **Sunset** (orange-magenta-rose), **Molten gold** (gold-amber-cream), **Candle** (low-saturation amber and brown, calmest), **Hot rose** (magenta-pink-coral).
- **Accent**: deep violet/teal, shown only at swells and drops, 0 = fully warm, default low.
- Autopilot drifts slowly between palettes unless one is pinned.

**Controls** (all in the panel, mirrored where noted in hotkeys):
- Sensitivity (input gain and onset threshold)
- Speed (evolution time-scale, 0.25x-3x, also scales autopilot timing)
- Reactivity (dreamy to punchy; default dreamy)
- Accent
- Master brightness
- Brightness mode, palette (auto or pinned)
- Oil layer on/off and intensity
- Quality tier (Auto/Low/Med/High)
- Autopilot on/off, audio source
- Fullscreen, Send to projector

**Autopilot:** on by default. Slowly drifts scene parameters and palette. Switches scene only on a detected section change, minimum about 90 s and maximum about 4 min per scene, with a 6-8 s crossfade. Touching any control pauses it for a few minutes or until re-enabled.

**Transitions:** 6-8 s crossfade, rendering both scenes into half-resolution targets while it runs. On the Low tier, a simpler fade through a palette-coloured glow.

**Oil layer:** post-effect, off by default. Thin-film iridescent colour banding and a slow flow warp over any scene, intensity slider. Auto-disabled on Low tier. Stays inside the warm palette plus the optional accent.

**Flash safety (hard-coded, not a setting):** no more than 3 luminance flashes per second, no full-screen white flashes, onset pulse amplitude and rise time capped, and a limiter on the final master exposure. Drops are a slow swell of light, never a flash.

**Quality governor:** Low renders at about 960x540 internally, Med up to 1080p, High up to native (capped for 4K). Auto targets about 50 fps, scaling render resolution between 0.5x and 1.0x on a moving average of frame time, with about 3 s hysteresis. Particle counts, grid sizes and the oil layer follow the tier.

## 7. Scenes

All scenes are aspect-agnostic (16:9, 16:10, ultrawide, portrait), fill the screen with no letterboxing, and expose 2-3 scene-specific controls in an "Advanced" drawer (remembered per scene, never needed during a set).

1. **Neural web.** 3D network of 2-6k nodes (by tier) with edges to nearby nodes; branches slowly grow outward from hubs; camera drifts through. Bass sends bright pulses along edges, mids drift the nodes, treble adds shimmer, a drop blooms the network outward. *Lantern:* dark umber filaments and hot orange nodes on pale gold. *Ember:* additive glow on black. Advanced: node density, growth rate, camera drift.
2. **Murmuration graph.** About 1.5-3k flocking points on a CPU spatial grid. Neighbours within a radius are joined by thin lines that fade with distance, so the network forms and dissolves as the flock turns. Energy sets speed, bass pulls the flock tight, treble scatters it. Same Lantern/Ember treatment as scene 1. Advanced: flock size, link radius, cohesion.
3. **Liquid light show.** Full-screen 2D shader: oil-like cells and blobs in palette colours separated by clear fluid, with slow convection and domain-warped flow. Bass swells blobs, mids add turbulence, treble adds thin iridescent edge ripples. *Lantern:* translucent coloured glass on a bright warm backlight, like an overhead projector. *Ember:* glowing oil on black. Advanced: cell scale, viscosity, swirl.
4. **Reaction-diffusion.** Gray-Scott on a half-float GPU grid (512² Low, up to 1024² High). Parameters wander slowly through spots, stripes and coral regimes. Bass drops seed new growth at random positions, treble perturbs. Concentration is coloured through the palette with thin-film shading. *Lantern:* dark pattern lines on a bright field. *Ember:* glowing pattern on black. Requires float render targets; if absent, the scene is greyed out in the panel with a short reason (no degraded fallback). Advanced: regime bias, grid size, seed rate.
5. **Kaleidoscopic bloom.** Shader mirror-folds an evolving organic noise-and-petal field into 6-12 segments. Segment count changes only at section changes, never mid-phrase. Bass scales the bloom, mids drive rotation, treble adds fine detail. *Lantern:* light mandala on cream. *Ember:* glow on black. Advanced: segment range, petal density, drift.

## 8. Control panel and display behaviour

- Narrow side panel, low-luminance warm-tinted neutrals, large readable controls, subtle motion. It must read in a dark room and over Lantern's bright field, and never use white panels. Scene thumbnails are live or static previews.
- Hidden in fullscreen. Reappears on mouse movement or `H`. Cursor hides after 3 s idle.
- Hotkeys: `1`-`5` scenes, `B` cycle brightness mode, `P` cycle palette, `A` autopilot, `F` fullscreen, `H` panel, `O` oil layer, `↑`/`↓` master brightness. All listed in the panel.
- **Fullscreen** button, plus **Send to projector**: shown only where the Window Management API exists (Chromium); picks the first non-primary display and falls back to ordinary fullscreen. `F` always works.
- Screen Wake Lock keeps the display awake while visuals run.
- No on-screen text over the visuals. Only the panel has text.
- Settings (last source, mode, palette, sliders, quality, per-scene options) saved in `localStorage`, wrapped in try/catch. URL parameters (`?scene=neural&mode=ember&palette=sunset`) override.

## 9. Verification

Done by me, before I call anything working:
- Headless browser run (Playwright if available, install it if not available) using Demo audio: screenshots of all 5 scenes x 3 brightness modes x palettes sampled, console-error check, and frame time at 1080p for each tier.
- Flow-mode and signal-loss behaviour exercised by simulating the stream ending and silence.
- Impeccable's detector run once on the finished UI files; fixes for mechanical findings.
- Flash-safety check: sample output luminance over time and confirm the cap holds.

**Not testable here, so on the owner's manual checklist:**
- `getDisplayMedia` system audio on `file://` and on github.io, in Chrome and Edge, with Rekordbox.
- Whether microphone/input permission persists on `file://`.
- Whether stopping the video track keeps audio running.
- Send-to-projector on the real second display.
- Real frame rate on the owner's laptop and projector, and how the colours read on the actual wall.
- Input from the real DJ interface or virtual cable.

## 10. Build order

1. **Foundation:** repo layout, vendored three r160, engine loop, panel shell, settings, start overlay.
2. **Audio:** capture (all three sources), analysis, Flow mode and signal loss, Demo signal, level meter.
3. **Shared look:** palettes, brightness modes, accent, master brightness, safety limiter, governor.
4. **First scene end to end:** Liquid light show (simplest shader path), in all three modes. Use it to prove the whole pipeline and the owner's look.
5. **Remaining scenes:** Kaleidoscopic bloom, Reaction-diffusion, Neural web, Murmuration graph.
6. **Transitions, autopilot, oil layer.**
7. **Polish and verification:** README, manual checklist, headless screenshots, detector pass.
8. **Publish (deferred):** only when the owner says go: create the GitHub repo, enable Pages from the `main` root.

Each step ends with something the owner can open and see. The owner reviews after step 4 before the remaining scenes are built.

## 11. Risks

- **Unverified browser behaviour on `file://`** (capture, permission persistence). Mitigation: github.io as main, local server as fallback, manual checklist.
- **Weak GPUs.** Mitigation: tiers, governor, procedural scenes sized by tier, CPU-only murmuration.
- **Beat detection on a noisy mic.** Mitigation: slow-evolution default, sensitivity and reactivity sliders, Flow mode.
- **Lantern mode** is the hardest look to get right: bright backgrounds hide additive glow. Mitigation: it is designed per scene, not an inversion, and reviewed first on scene 3.
- **OneDrive syncing `.git`.** Mitigation: avoid editing from two machines at once; GitHub backup once pushing is approved.

## 12. Calls I made (please check)

- Dusk as the middle brightness mode, and the three-mode names.
- Five palette names and their tone.
- Min 90 s / max 4 min scene dwell and 6-8 s crossfade.
- Silence threshold (about −60 dBFS for 4 s) and the Flow-mode rhythm numbers.
- Quality-tier resolutions and the 50 fps governor target.
- Oil layer off by default.
- Reaction-diffusion greyed out rather than degraded when float targets are missing.
- Liquid light show built first as the pipeline proof.
- No `PRODUCT.md`/`DESIGN.md` yet; Impeccable's finish step will write `DESIGN.md` from the built result.
