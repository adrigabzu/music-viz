(function (root) {
  'use strict';
  const DJV = root.DJV;

  const MODES = ['lantern', 'dusk', 'ember'];
  const MODE_LABEL = { lantern: 'Lantern', dusk: 'Dusk', ember: 'Ember' };
  const PALETTES = ['auto'].concat(DJV.palette.IDS);
  const PALETTE_LABEL = { auto: 'Auto drift', ember: 'Ember', sunset: 'Sunset', 'molten-gold': 'Molten gold', candle: 'Candle', 'hot-rose': 'Hot rose', neon: 'Neon club', 'indigo-copper': 'Indigo & copper' };
  const SLIDERS = [
    { id: 'sensitivity', label: 'Sensitivity', min: 0.25, max: 4, step: 0.05, group: 'audio' },
    { id: 'accent', label: 'Cool accent', min: 0, max: 1, step: 0.05, group: 'look' },
    { id: 'brightness', label: 'Master brightness', min: 0.2, max: 1.5, step: 0.05, group: 'look' },
    { id: 'liquidLightIntensity', label: 'Liquid light intensity', min: 0, max: 1, step: 0.05, group: 'look' },
    { id: 'speed', label: 'Speed', min: 0.25, max: 3, step: 0.05, group: 'motion' },
    { id: 'reactivity', label: 'Reactivity', min: 0, max: 1, step: 0.05, group: 'motion' },
  ];
  const MARKS = {
    neural: '<circle cx="5" cy="6" r="2"/><circle cx="19" cy="8" r="2"/><circle cx="11" cy="18" r="2"/><path d="M7 6.6 17 7.6M6.2 7.8 10 16M17.6 9.6 12.4 16.6"/>',
    murmuration: '<circle cx="4" cy="14" r="1.2"/><circle cx="9" cy="9" r="1.2"/><circle cx="14" cy="13" r="1.2"/><circle cx="19" cy="7" r="1.2"/><circle cx="12" cy="19" r="1.2"/><path d="M4 14 9 9 14 13 19 7M14 13 12 19"/>',
    lava: '<circle cx="9" cy="10" r="5.5"/><circle cx="16" cy="14" r="4"/>',
    liquidlight: '<path d="M4 14c3-6 7-6 8-1s5 4 8-3"/><path d="M4 19c3-5 7-5 8-1s5 3 8-2"/>',
    reaction: '<circle cx="6" cy="6" r="2.2"/><circle cx="15" cy="5" r="1.4"/><circle cx="10" cy="13" r="2.6"/><circle cx="19" cy="14" r="2"/><circle cx="6" cy="19" r="1.4"/>',
    mandelbrot: '<path d="M14 12c0-3.6-2-6-5-6S4 9 4 12s2 6 5 6 5-2.4 5-6z"/><circle cx="17.4" cy="12" r="2.4"/><circle cx="21" cy="12" r="1"/>',
    kaleido: '<path d="M12 12 12 3M12 12l7.8-4.5M12 12l7.8 4.5M12 12v9M12 12l-7.8 4.5M12 12 4.2 7.5"/><circle cx="12" cy="12" r="2"/>',
  };
  const FALLBACK_MARK = '<circle cx="12" cy="12" r="7"/>';
  const KEYS = [
    ['1 – 9', 'Select scene'], ['B', 'Brightness mode'], ['P', 'Palette'], ['A', 'Autopilot'],
    ['L', 'Liquid light overlay'], ['↑ ↓', 'Master brightness'], ['F', 'Fullscreen'], ['H', 'Show or hide panel'],
  ];

  const $ = (sel, el) => (el || document).querySelector(sel);
  const $$ = (sel, el) => Array.from((el || document).querySelectorAll(sel));
  const clamp = (x, lo, hi) => (x < lo ? lo : x > hi ? hi : x);
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

  function safeStorage() { try { return root.localStorage; } catch (e) { return null; } }

  function sliderHtml(s, attr) {
    return `<label class="slider"><span>${esc(s.label)}</span><input type="range" ${attr} min="${s.min}" max="${s.max}" step="${s.step}"><output></output></label>`;
  }

  function init(engine) {
    const panel = $('#panel'), start = $('#start'), body = document.body;
    const storage = safeStorage();
    const settings = () => engine.getState().settings;
    let saveTimer = null, idleTimer = null, wakeLock = null;

    // ---------- markup ----------
    panel.innerHTML = `
      <header><h1>DJ Visuals</h1><button type="button" id="btn-hide">Hide</button></header>
      <section aria-labelledby="h-audio"><h2 id="h-audio">Audio</h2>
        <p id="audio-status" role="status">Not started</p>
        <div class="meter" aria-hidden="true"><div id="meter-fill"></div></div>
        <div class="seg" id="source-seg">
          <button type="button" data-source="system">System</button>
          <button type="button" data-source="input">Input</button>
          <button type="button" data-source="flow">Flow only</button>
          <button type="button" data-source="demo">Demo</button>
        </div>
        <select id="input-select" aria-label="Input device" hidden></select>
        ${sliderHtml(SLIDERS[0], 'id="ctl-sensitivity"')}
      </section>
      <section aria-labelledby="h-scene"><h2 id="h-scene">Scene</h2>
        <ul class="scenes" id="scene-list"></ul>
        <details id="advanced"><summary>Scene options</summary><div id="advanced-body"></div></details>
      </section>
      <section aria-labelledby="h-look"><h2 id="h-look">Look</h2>
        <div class="seg" id="mode-seg">${MODES.map((m) => `<button type="button" data-mode="${m}">${MODE_LABEL[m]}</button>`).join('')}</div>
        <label class="field"><span>Palette</span><select id="ctl-palette">${PALETTES.map((p) => `<option value="${p}">${PALETTE_LABEL[p]}</option>`).join('')}</select></label>
        ${sliderHtml(SLIDERS[1], 'id="ctl-accent"')}
        ${sliderHtml(SLIDERS[2], 'id="ctl-brightness"')}
        <label class="check"><input type="checkbox" id="ctl-liquidLight"><span>Liquid light overlay</span></label>
        ${sliderHtml(SLIDERS[3], 'id="ctl-liquidLightIntensity"')}
      </section>
      <section aria-labelledby="h-motion"><h2 id="h-motion">Motion</h2>
        ${sliderHtml(SLIDERS[4], 'id="ctl-speed"')}
        ${sliderHtml(SLIDERS[5], 'id="ctl-reactivity"')}
        <label class="check"><input type="checkbox" id="ctl-autopilot"><span>Autopilot</span></label>
        <label class="field"><span>Quality</span><select id="ctl-quality">
          <option value="auto">Auto</option><option value="low">Low</option><option value="med">Medium</option><option value="high">High</option></select></label>
      </section>
      <section aria-labelledby="h-display"><h2 id="h-display">Display</h2>
        <div class="row"><button type="button" id="btn-fullscreen">Fullscreen</button>
        <button type="button" id="btn-projector" hidden>Send to projector</button></div>
      </section>
      <section aria-labelledby="h-keys"><h2 id="h-keys">Shortcuts</h2>
        <dl class="keys">${KEYS.map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join('')}</dl>
      </section>`;

    start.innerHTML = `
      <div class="start-inner">
        <h1 id="start-title">DJ Visuals</h1>
        <p class="lede">Choose how the music reaches the visuals.</p>
        <button type="button" id="start-system" class="primary">Share system audio</button>
        <p class="hint" id="start-hint">Choose Entire screen (or a tab) and tick Share system audio.</p>
        <button type="button" id="start-input">Input device</button>
        <div id="start-input-row" class="row" hidden>
          <select id="start-input-select" aria-label="Input device"></select>
          <button type="button" id="start-input-go">Start listening</button>
        </div>
        <button type="button" id="start-flow">Flow only, no audio</button>
        <button type="button" id="start-demo" class="quiet">Demo audio</button>
        <p id="start-msg" role="alert"></p>
      </div>`;

    if (/firefox|safari/i.test(navigator.userAgent) && !/chrome|chromium|edg/i.test(navigator.userAgent)) {
      $('#start-hint').textContent = 'This browser cannot share system audio. Use Input device, or Flow only.';
    }

    // ---------- settings plumbing ----------
    function apply(patch) {
      if (Object.keys(patch).some((k) => k !== 'autopilot')) DJV.bus.emit('ui:touch');   // toggling the autopilot is not a touch
      engine.setSettings(patch);
    }

    function scheduleSave() {
      clearTimeout(saveTimer);
      saveTimer = setTimeout(() => { DJV.settings.save(storage, settings()); }, 200);
    }

    function fmt(v) { return Number(v).toFixed(2).replace(/0$/, '').replace(/\.0$/, ''); }

    function sync() {
      const s = settings();
      SLIDERS.forEach((sl) => {
        const el = $('#ctl-' + sl.id); if (!el) return;
        el.value = s[sl.id];
        el.nextElementSibling.textContent = fmt(s[sl.id]);
      });
      $$('[data-mode]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.mode === s.mode)));
      $('#ctl-palette').value = s.palette;
      $('#ctl-liquidLight').checked = !!s.liquidLight;
      const overlayOk = !!engine.getState().params.liquidLightAllowed;           // needs Medium or High quality
      ['#ctl-liquidLight', '#ctl-liquidLightIntensity'].forEach((sel) => { const el = $(sel); el.disabled = !overlayOk; el.title = overlayOk ? '' : 'The liquid light overlay needs Medium or High quality'; });
      $('#ctl-autopilot').checked = !!s.autopilot;
      $('#ctl-quality').value = s.quality;
      $$('[data-scene]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.scene === s.scene)));
      $$('[data-source]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.source === s.source)));
    }

    // ---------- scenes ----------
    const sceneList = $('#scene-list');
    DJV.sceneOrder.forEach((id, i) => {
      const def = DJV.scenes[id];
      const sup = def.supports ? def.supports(engine.renderer) : { ok: true };
      const li = document.createElement('li');
      const b = document.createElement('button');
      b.type = 'button'; b.className = 'scene'; b.dataset.scene = id;
      b.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true">${MARKS[id] || FALLBACK_MARK}</svg><span>${esc(def.name || id)}</span><kbd>${i < 9 ? i + 1 : ''}</kbd>`;
      if (!sup.ok) { b.disabled = true; b.title = sup.reason || 'Not supported on this device'; }
      b.addEventListener('click', () => apply({ scene: id }));
      li.appendChild(b); sceneList.appendChild(li);
    });

    function buildAdvanced() {
      const id = settings().scene, def = DJV.scenes[id];
      const body = $('#advanced-body');
      body.innerHTML = '';
      const controls = (def && def.controls) || [];
      $('#advanced').hidden = controls.length === 0;
      controls.forEach((c) => {
        const cur = ((settings().sceneOptions || {})[id] || {})[c.id];
        const label = document.createElement('label'); label.className = 'slider';
        label.innerHTML = `<span>${esc(c.label)}</span><input type="range" data-option="${esc(c.id)}" min="${c.min}" max="${c.max}" step="${(c.max - c.min) / 100}"><output></output>`;
        const input = $('input', label), out = $('output', label);
        input.value = cur === undefined ? c.default : cur; out.textContent = fmt(input.value);
        input.addEventListener('input', () => {
          const all = Object.assign({}, settings().sceneOptions);
          all[id] = Object.assign({}, all[id], { [c.id]: Number(input.value) });
          out.textContent = fmt(input.value);
          apply({ sceneOptions: all });
        });
        body.appendChild(label);
      });
    }

    // ---------- controls ----------
    SLIDERS.forEach((sl) => {
      const el = $('#ctl-' + sl.id);
      el.addEventListener('input', () => apply({ [sl.id]: Number(el.value) }));
      el.addEventListener('change', () => el.blur());
    });
    $$('[data-mode]').forEach((b) => b.addEventListener('click', () => apply({ mode: b.dataset.mode })));
    $('#ctl-palette').addEventListener('change', (e) => apply({ palette: e.target.value }));
    $('#ctl-liquidLight').addEventListener('change', (e) => apply({ liquidLight: e.target.checked }));
    $('#ctl-autopilot').addEventListener('change', (e) => apply({ autopilot: e.target.checked }));
    $('#ctl-quality').addEventListener('change', (e) => apply({ quality: e.target.value }));

    // ---------- audio source ----------
    async function fillInputs(select) {
      const inputs = await DJV.audio.listInputs();
      select.innerHTML = inputs.map((d) => `<option value="${esc(d.id)}">${esc(d.label)}</option>`).join('');
      return inputs.length;
    }
    async function startSource(kind, opts) {
      const r = await DJV.audio.start(kind, opts);
      if (r.ok) { engine.setSettings({ source: kind }); return true; }
      return false;
    }

    $('#start-system').addEventListener('click', async () => { if (await startSource('system')) closeStart(); });
    $('#start-flow').addEventListener('click', async () => { if (await startSource('flow')) closeStart(); });
    $('#start-demo').addEventListener('click', async () => { if (await startSource('demo')) closeStart(); });
    $('#start-input').addEventListener('click', async () => {
      const n = await fillInputs($('#start-input-select'));
      if (!n) { $('#start-msg').textContent = 'No audio input was found. Plug in a device or choose Flow only.'; return; }
      $('#start-input-row').hidden = false; $('#start-input-select').focus();
    });
    $('#start-input-go').addEventListener('click', async () => {
      if (await startSource('input', { deviceId: $('#start-input-select').value })) closeStart();
    });
    $$('#source-seg [data-source]').forEach((b) => b.addEventListener('click', async () => {
      const kind = b.dataset.source;
      if (kind === 'input') {
        const sel = $('#input-select');
        if (sel.hidden) { const n = await fillInputs(sel); if (!n) return; sel.hidden = false; return; }
        await startSource('input', { deviceId: sel.value });
      } else await startSource(kind);
    }));
    $('#input-select').addEventListener('change', (e) => startSource('input', { deviceId: e.target.value }));

    DJV.bus.on('audio:status', (s) => {
      const el = $('#audio-status');
      if (s.state === 'live') el.textContent = 'Live · ' + s.label;
      else if (s.state === 'flowing') el.textContent = 'No signal · flowing' + (s.message ? ' — ' + s.message : '');
      else if (s.state === 'error') { el.textContent = s.message; $('#start-msg').textContent = s.message; }
    });
    DJV.bus.on('audio:level', (v) => { $('#meter-fill').style.width = Math.round(v * 100) + '%'; });
    DJV.bus.on('settings:changed', () => { sync(); scheduleSave(); });
    DJV.bus.on('engine:scene', () => { sync(); buildAdvanced(); });
    DJV.bus.on('engine:tier', () => sync());

    // ---------- display ----------
    function toggleFullscreen() {
      try {
        if (document.fullscreenElement) { document.exitFullscreen(); return; }
        const p = document.documentElement.requestFullscreen();
        if (p && p.catch) p.catch(() => {});
      } catch (e) { /* fullscreen unavailable */ }
    }
    $('#btn-fullscreen').addEventListener('click', toggleFullscreen);
    $('#btn-hide').addEventListener('click', () => setPanel(false));

    const projector = $('#btn-projector');
    if (typeof root.getScreenDetails === 'function') {
      projector.hidden = false;
      projector.addEventListener('click', async () => {
        try {
          const details = await root.getScreenDetails();
          const other = details.screens.find((s) => !s.isPrimary);
          if (other) { await document.documentElement.requestFullscreen({ screen: other }); return; }
        } catch (e) { /* permission denied or unsupported */ }
        toggleFullscreen();
      });
    }

    async function requestWakeLock() {
      try {
        if (navigator.wakeLock && navigator.wakeLock.request) wakeLock = await navigator.wakeLock.request('screen');
      } catch (e) { wakeLock = null; }
    }
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible' && start.hidden) requestWakeLock();
    });

    function closeStart() {
      start.hidden = true;
      setPanel(true);
      requestWakeLock();
      bumpIdle();
    }

    // ---------- panel, cursor, hotkeys ----------
    function setPanel(show) { panel.hidden = !show; }
    function bumpIdle() {
      body.classList.remove('cursor-hidden');
      clearTimeout(idleTimer);
      idleTimer = setTimeout(() => {
        body.classList.add('cursor-hidden');
        if (document.fullscreenElement && start.hidden) setPanel(false);
      }, 3000);
    }
    // Browsers fire synthetic mousemove events at unchanged coordinates (after layout changes);
    // only a real change of position counts as activity.
    let lastX = null, lastY = null;
    document.addEventListener('mousemove', (e) => {
      if (e.clientX === lastX && e.clientY === lastY) return;
      lastX = e.clientX; lastY = e.clientY;
      bumpIdle();
      if (start.hidden && panel.hidden) setPanel(true);
    });

    function cycle(list, cur) { return list[(list.indexOf(cur) + 1) % list.length]; }
    document.addEventListener('keydown', (e) => {
      bumpIdle();
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      // Sliders and text fields keep their own keys. A focused dropdown or checkbox must not swallow the hotkeys
      // (or let arrows and letters change it behind the DJ's back), so there the hotkeys win.
      const t = e.target, tag = t && t.tagName;
      if (tag === 'TEXTAREA' || (tag === 'INPUT' && t.type !== 'checkbox' && t.type !== 'radio')) return;
      if (!start.hidden) return;
      const s = settings();
      const k = e.key;
      if ((tag === 'SELECT' || tag === 'INPUT') && /^([1-9]|[bpaofh]|ArrowUp|ArrowDown)$/i.test(k)) e.preventDefault();
      if (/^[1-9]$/.test(k)) {
        const id = DJV.sceneOrder[Number(k) - 1];
        const def = id && DJV.scenes[id];
        if (def && (!def.supports || def.supports(engine.renderer).ok)) apply({ scene: id });
      } else if (k === 'b' || k === 'B') apply({ mode: cycle(MODES, s.mode) });
      else if (k === 'p' || k === 'P') apply({ palette: cycle(PALETTES, s.palette) });
      else if (k === 'a' || k === 'A') apply({ autopilot: !s.autopilot });
      else if (k === 'l' || k === 'L') apply({ liquidLight: !s.liquidLight });
      else if (k === 'f' || k === 'F') toggleFullscreen();
      else if (k === 'h' || k === 'H') setPanel(panel.hidden);
      else if (k === 'ArrowUp') { e.preventDefault(); apply({ brightness: clamp(Math.round((s.brightness + 0.1) * 100) / 100, 0.2, 1.5) }); }
      else if (k === 'ArrowDown') { e.preventDefault(); apply({ brightness: clamp(Math.round((s.brightness - 0.1) * 100) / 100, 0.2, 1.5) }); }
    });

    sync();
    buildAdvanced();
    setPanel(false);
    bumpIdle();
    return { setPanel, sync };
  }

  DJV.ui = { init };
})(globalThis);
