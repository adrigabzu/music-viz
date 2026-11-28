# Music-viz

**Music-viz generates visuals that are synced with music**, for example to project onto a wall during a DJ set. It listens to the sound your computer is playing (Rekordbox, Spotify, a browser tab...) or to a microphone, and draws one of seven scenes that move with the music: liquid light shows, a Mandelbrot dive, networks and flocks, and more. Warm palettes by default, with bright and dark modes, a fullscreen mode for projectors, and built-in flash safety.

Try it live: <https://adrigabzu.github.io/music-viz/>

No installation and no build step: it is plain HTML and JavaScript with three.js included in `vendor/`.

## Run it

1. **Double-click `index.html`** (Chrome or Edge). This works offline.
2. If the browser misbehaves with audio permissions on a `file://` page, serve the folder instead and open <http://localhost:8000>:

       python3 -m http.server 8000

3. **Or use the hosted copy** at <https://adrigabzu.github.io/music-viz/>. It is served over https, which is what the browser wants before it shares system audio.

Chrome and Edge are the supported browsers. Firefox and Safari cannot capture system audio (use *Mic* there).

## Start screen: pick where the sound comes from

| Button | What it does |
|---|---|
| **Share system audio** | Captures what the computer is playing (Rekordbox, Spotify, a browser tab...). |
| **Mic** | Listens to the computer's default microphone or input (an audio interface or a virtual cable such as VB-Cable counts if it is the default input). One click, no menu. |
| **Flow only** | No audio at all: the visuals drift on their own rhythm. |
| **Demo** | A silent synthetic set (kick, hats, pad, a breakdown), to try the scenes without any music. |

If the sound stops, the stream ends, or there is silence for more than 4 seconds, the visuals switch to **Flow** by themselves and the panel shows "No signal · flowing". They crossfade back when audio returns.

### System audio: how to share it properly

In the browser's share dialog choose **Entire screen** and tick **Share system audio**.

- A *Window* share has no audio at all.
- A *Tab* share only hears that one browser tab, not a desktop app such as Spotify or Rekordbox.
- If the share is connected but silent, the panel says so and repeats this.

### Rekordbox and virtual cables

Two routes work:

- **Share system audio** with Rekordbox playing through your normal output. Simplest.
- **Mic** when you want the visuals to follow a specific feed: send Rekordbox's output (or your mixer's) to a virtual cable such as VB-Cable and make that cable the computer's default input (Mic takes the default input; there is no menu). A DJ audio interface or a real microphone works the same way.

The visuals only *analyse* the audio; they never play it back, so there is no echo or double sound.

## Controls

The control panel is hidden in fullscreen and wakes when you move the mouse. Cursor and panel hide after 3 seconds of no movement.

| Key | Action |
|---|---|
| `1`-`7` | Select scene (`8`-`9` are free for future scenes) |
| `B` | Brightness mode: **Lantern** (bright, lights the room), **Dusk**, **Ember** (dark with bright light) |
| `P` | Palette: Auto, Ember, Sunset, Molten gold, Candle, Hot rose, **Neon club** (electric violet, hot magenta, cyan), **Indigo & copper** (indigo, copper, peach, lilac, periwinkle) |
| `A` | Autopilot on/off |
| `L` | Liquid light overlay on/off |
| `↑` / `↓` | Master brightness |
| `F` | Fullscreen |
| `H` | Show or hide the panel |

The **Auto** palette drifts only between the five warm palettes; Neon club and Indigo & copper are chosen by hand (they work in every scene, and best in the Mandelbrot one). Sliders: **Sensitivity** (how strongly it hears the music), **Speed** (how fast things change), **Reactivity**, **Accent** (how often the rare deep-violet accent appears), **Master brightness**, **Liquid light intensity**. **Scene options** holds a few controls per scene. **Quality** is Auto, Low, Medium or High; Auto keeps about 50 fps by lowering the render scale and switching tier.

**Autopilot** (on by default) changes scene only at a drop, breakdown or build, never sooner than 90 seconds after the last change and never later than 240, with a 6-8 second crossfade. It never changes the brightness mode, and touching any control pauses it for 3 minutes. Picking a scene yourself cuts straight to it.

**Send to projector** appears where the browser supports multi-screen placement.

## Flash safety

Built in, not a setting: at most 3 luminance flashes a second, no full-screen white flash, a cap on how hard and how fast beat pulses can rise, and a limiter on the final exposure. `tests/e2e/flash.spec.js` samples every scene in every mode through a synthetic drop to check it.

## URL parameters

Settings are remembered in the browser; URL parameters override them for that visit, e.g. `index.html?scene=liquidlight&mode=ember&palette=sunset&quality=high`.

`scene` (`lava`, `liquidlight`, `kaleido`, `reaction`, `neural`, `murmuration`, `mandelbrot`), `mode`, `palette` (`auto`, `ember`, `sunset`, `molten-gold`, `candle`, `hot-rose`, `neon`, `indigo-copper`), `quality`, `liquidLight` (`0`/`1`), `autopilot` (`0`/`1`), `sensitivity`, `speed`, `reactivity`, `accent`, `brightness`, `liquidLightIntensity`. Invalid values are ignored. Links and saved settings from before the rename still work (`scene=fluid`, `scene=liquid`, `oil=1`, `oilIntensity`).

## Tests (development only)

The site itself has no build and no dependencies. For development:

    node --test "tests/*.test.js"          # unit tests (Node 20+)
    cd tests/e2e && npm install && npx playwright install chromium    # once
    cd tests/e2e && node run.js                                       # headless-browser tests (Playwright)

Headless runs use software rendering, so they check behaviour and look, not real speed. Frame-rate numbers they write (`tests/e2e/output/`) are indicative only. What cannot be checked there is in `MANUAL_CHECKLIST.md`.

## Layout

    index.html        the page
    css/panel.css     the control panel and start overlay
    js/core/          settings, audio capture and analysis, flow mode, palette, safety limiter, quality governor,
                      engine (renderer, transitions, liquid light overlay), autopilot, spatial grid, fractal camera path, UI
    js/scenes/        the six scenes
    js/post/lightoverlay.js    the liquid light overlay
    vendor/           three.js r160 (MIT) and its licence
    plan.md           the approved design

## Credits

three.js r160 (MIT). The *Liquid light* flow solver follows the structure of Pavel Dobryakov's WebGL-Fluid-Simulation (MIT), written from scratch for this project. The network and flock scenes borrow ideas (distance-faded links, grab/repulse/bubble/push, random size and opacity, mixed shapes) from Vincent Garreau's particles.js; no code was copied.

## Licence

GNU General Public License v3.0 (see `LICENSE`). three.js r160 in `vendor/` is MIT (see `vendor/LICENSE-three.txt`).
