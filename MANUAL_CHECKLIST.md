# Manual checklist

Things the headless test browser cannot check. Tick them off on the real laptop, projector and music rig. Anything that fails: note what you saw and tell me.

## 1. System audio (the important one)

- [ ] **Chrome, `file://` (double-click):** Share system audio → Entire screen → tick *Share system audio* → play music in Spotify/Rekordbox. The status shows "Live · System audio" and the level meter moves.
- [ ] Same in **Edge**.
- [ ] Same on **github.io** once it is published (deferred until you say so).
- [ ] With **Rekordbox** playing, not only Spotify.
- [ ] The share keeps working for a full set (an hour or more) without the audio dropping out. *(The app now keeps the share's video track alive instead of stopping it, because stopping it can end the audio in some Chrome builds; this is the point to confirm.)*
- [ ] Clicking the browser's *Stop sharing* button switches the visuals to Flow and shows "Audio stream ended".
- [ ] A *Window* share and a *Tab* share each give a clear message or a clear "connected but silent" hint, never a blank screen.

## 2. Microphone and input device

- [ ] Microphone permission: does Chrome remember it on `file://`, or ask on every start? (If it asks every time, use the local-server route in the README.)
- [ ] **Mic** (one click, no menu) listens to the computer's default input: your DJ interface, the virtual cable (e.g. VB-Cable) or the built-in microphone, whichever you set as the default in the system sound settings.
- [ ] Unplugging the device mid-set drops to Flow cleanly.

## 3. Display and projector

- [ ] **Send to projector** places the fullscreen page on the second display (it only appears where the browser supports it). The first click may only show a permission prompt; if so, does a second click work?
- [ ] Fullscreen on the projector, cursor and panel hide after 3 seconds, and `H` brings the panel back.
- [ ] The screen does not sleep during a long set.

## 4. Real speed

- [ ] Frame rate on your laptop and projector at Auto quality: smooth at about 50 fps or more? If not, which scene and which tier? (The numbers in `tests/e2e/output/perf*.json` come from software rendering and say nothing about your GPU.)
- [ ] Reaction-diffusion and Liquid light on the laptop's own GPU: smooth, or greyed out with a reason?
- [ ] Liquid light overlay (`L`) at Medium and High.
- [ ] **Liquid light** scene on the wall in each mode: does Lantern read as light through stained glass, and do the round projector pools in Dusk and Ember feel like a real show? Try the Projector lamp, Boiling bubbles, Glass press, Backlight and Colour contrast options (each 0 to 1) and note good defaults. Compare the lobes, seams, foam and round drops with the reference snapshots of real shows: what still looks wrong? Glass press is a quick local flash: judge it on the wall.
- [ ] **Mandelbrot zoom** at full size: smooth at Auto, with the filaments crisp as it dives. Watch a whole loop (about a minute) and the dissolve into the next one: does the endless zoom feel seamless, and is the colour change at the dissolve (a deep indigo field turning rust, or the reverse) acceptable? Tell me which of the four loops (valley, cleft, coast, garland) looks best, and whether the detail is as rich as the reference picture (dense spiral bands everywhere).
- [ ] Mandelbrot on a slow GPU: the render scale drops rather than the frame rate; check Detail 0.5 helps.

## 5. How it reads on the wall

- [ ] **Lantern** really lights the room without glare; **Ember** stays dark with bright light; **Dusk** is comfortable for a long set.
- [ ] **Neon club** and **Indigo & copper** on the real wall, in each brightness mode: does neon feel like a club, and do the indigo and periwinkle read as blue rather than going muddy on your projector? Lantern with Neon is the one to judge.
- [ ] Each of the five warm palettes reads warm on the real wall; the rare violet accent feels rare, not dominant (Accent slider).
- [ ] Nothing flashes uncomfortably on a drop or at a beat. Flash limits are built in and tested, but judge it on the wall.
- [ ] Neural web *Network spread* at 1.5 on the real screen (does it take the whole picture without nodes swelling into the lens?) and *Node size*; Murmuration *Node size*. Note the values you like.
- [ ] Liquid light *Bubbles* slider: do bubbles that slide in from the edges feel right, and at what amount?
- [ ] Neural web and Murmuration with the mouse: grab, repulse and parting the flock feel good (move the mouse over the page).

## 6. Real music

- [ ] Beats, drops and breakdowns drive the visuals sensibly for your genres; adjust **Sensitivity** and **Reactivity** and note good defaults.
- [ ] **Autopilot** switches scenes at musically sensible moments and never changes the brightness mode.
- [ ] Quiet breakdowns do **not** trigger Flow by mistake.
