(function (root) {
  'use strict';
  const DJV = root.DJV;
  const FFT_SIZE = 2048;
  const NO_PROCESSING = { echoCancellation: false, noiseSuppression: false, autoGainControl: false };

  let ctx = null, analyser = null, freq = null, analyzer = null;
  let stream = null, sourceNode = null, demo = null;
  let alive = false, shown = 'idle', time = 0, sourceKind = 'flow', startGen = 0;
  let supervisor = newSupervisor();

  function newSupervisor() {
    return DJV.flow.createSupervisor(
      { silenceDb: -60, silenceSec: 4, resumeSec: 1, fadeSec: 2 },
      DJV.flow.createFlow(Math.random));
  }

  function setStatus(state, label, message) {
    shown = state;
    DJV.bus.emit('audio:status', { state, label: label || '', message: message || '' });
  }

  function teardown() {
    alive = false;
    if (demo) { clearInterval(demo.timer); demo = null; }
    if (stream) { stream.getTracks().forEach((t) => t.stop()); stream = null; }
    if (sourceNode) { try { sourceNode.disconnect(); } catch (e) { /* already disconnected */ } sourceNode = null; }
    if (ctx) { try { ctx.close(); } catch (e) { /* ignore */ } ctx = null; }
    analyser = null; analyzer = null;
    supervisor = newSupervisor();
  }

  function makeContext() {
    const AC = root.AudioContext || root.webkitAudioContext;
    ctx = new AC();
    if (ctx.state === 'suspended') ctx.resume();
    analyser = ctx.createAnalyser();
    analyser.fftSize = FFT_SIZE;
    analyser.smoothingTimeConstant = 0.2;
    freq = new Float32Array(analyser.frequencyBinCount);
    analyzer = DJV.analysis.createAnalyzer({ sampleRate: ctx.sampleRate, fftSize: FFT_SIZE });
  }

  function fail(message) {
    teardown();
    setStatus('error', '', message);
    setStatus('flowing', 'Flow', message);
    return { ok: false, error: message };
  }

  function describeError(e, kind) {
    const name = e && e.name;
    if (name === 'NotAllowedError' || name === 'SecurityError') {
      return kind === 'system' ? 'Screen share was cancelled or blocked.' : 'Microphone/input permission was denied.';
    }
    if (name === 'NotFoundError') return 'No audio input device was found.';
    if (name === 'NotReadableError') return 'The audio device is busy or unavailable.';
    return (e && e.message) || 'Audio could not be started.';
  }

  function attachStream(s, label) {
    stream = s;
    sourceNode = ctx.createMediaStreamSource(s);
    sourceNode.connect(analyser); // analysed only; never routed to the speakers
    const track = s.getAudioTracks()[0];
    // Any track ending (including the video track, when the user clicks "Stop sharing") ends the stream.
    s.getTracks().forEach((t) => t.addEventListener('ended', () => {
      alive = false;
      setStatus('flowing', 'Flow', 'Audio stream ended');
    }));
    if (ctx.state === 'suspended') ctx.resume();
    alive = true;
    setStatus('live', label || track.label || 'Audio input');
  }

  // Shown when a connected source stays silent, so the fix is obvious.
  function silenceHint() {
    if (sourceKind === 'system') {
      return 'Connected but silent. In the share dialog choose Entire screen and tick Share system audio (a Window share has no audio, a Tab share only hears that tab), and make sure music is playing.';
    }
    return 'Nothing playing';
  }

  // Silent synthetic set: kick, hats and a pad, with a breakdown every 20 bars.
  function startDemo() {
    makeContext();
    const bpm = 120, beat = 60 / bpm;
    const bus = ctx.createGain(); bus.gain.value = 0.8; bus.connect(analyser);

    const pad = ctx.createOscillator(); pad.type = 'sawtooth'; pad.frequency.value = 220;
    const padLp = ctx.createBiquadFilter(); padLp.type = 'lowpass'; padLp.frequency.value = 900;
    const padGain = ctx.createGain(); padGain.gain.value = 0.05;
    pad.connect(padLp); padLp.connect(padGain); padGain.connect(bus); pad.start();

    const noise = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
    const nd = noise.getChannelData(0);
    for (let i = 0; i < nd.length; i++) nd[i] = Math.random() * 2 - 1;

    let nextBeat = ctx.currentTime + 0.1, beatNo = 0;
    function schedule() {
      while (nextBeat < ctx.currentTime + 0.4) {
        const bar = Math.floor(beatNo / 4);
        const full = bar % 20 < 16;
        if (full) {
          const o = ctx.createOscillator(); const g = ctx.createGain();
          o.frequency.setValueAtTime(140, nextBeat);
          o.frequency.exponentialRampToValueAtTime(50, nextBeat + 0.12);
          g.gain.setValueAtTime(0.9, nextBeat);
          g.gain.exponentialRampToValueAtTime(0.001, nextBeat + 0.3);
          o.connect(g); g.connect(bus); o.start(nextBeat); o.stop(nextBeat + 0.35);
        }
        if (full || bar % 20 >= 18) {
          for (const off of [beat / 2]) {
            const n = ctx.createBufferSource(); n.buffer = noise;
            const hp = ctx.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 6000;
            const g = ctx.createGain();
            g.gain.setValueAtTime(0.25, nextBeat + off);
            g.gain.exponentialRampToValueAtTime(0.001, nextBeat + off + 0.08);
            n.connect(hp); hp.connect(g); g.connect(bus); n.start(nextBeat + off); n.stop(nextBeat + off + 0.1);
          }
        }
        nextBeat += beat; beatNo++;
      }
    }
    schedule();
    demo = { timer: setInterval(schedule, 100) };
    alive = true;
    setStatus('live', 'Demo');
  }

  // A start that was overtaken while a permission prompt was open (the DJ clicked something else) must not
  // attach: its stream is released and nothing is reported.
  function superseded(gen, s) {
    if (gen === startGen) return false;
    if (s) s.getTracks().forEach((t) => t.stop());
    return true;
  }

  async function start(kind, opts) {
    const gen = ++startGen;
    teardown();
    sourceKind = kind;
    try {
      if (kind === 'flow') {
        setStatus('flowing', 'Flow only');
        return { ok: true };
      }
      if (kind === 'demo') {
        startDemo();
        return { ok: true };
      }
      if (kind === 'input') {
        makeContext();
        const audio = Object.assign({}, NO_PROCESSING);
        if (opts && opts.deviceId) audio.deviceId = { exact: opts.deviceId };
        const s = await navigator.mediaDevices.getUserMedia({ audio });
        if (superseded(gen, s)) return { ok: false, superseded: true };
        attachStream(s);
        return { ok: true };
      }
      if (kind === 'system') {
        makeContext();
        const s = await navigator.mediaDevices.getDisplayMedia({
          audio: Object.assign({}, NO_PROCESSING),
          video: { frameRate: 1 },
          systemAudio: 'include',
        });
        if (superseded(gen, s)) return { ok: false, superseded: true };
        // Keep the video track running (stopping it can end the shared audio); just stop it costing anything.
        s.getVideoTracks().forEach((t) => { t.enabled = false; });
        if (s.getAudioTracks().length === 0) {
          s.getTracks().forEach((t) => t.stop());
          return fail('The share has no audio. Choose Entire screen (or a tab) and tick "Share system audio".');
        }
        attachStream(s, 'System audio');
        return { ok: true };
      }
      return fail('Unknown audio source: ' + kind);
    } catch (e) {
      if (gen !== startGen) return { ok: false, superseded: true };   // an overtaken start must not tear down the newer one
      return fail(describeError(e, kind));
    }
  }

  async function listInputs() {
    const md = navigator.mediaDevices;
    if (!md || !md.enumerateDevices) return [];
    let devices = await md.enumerateDevices();
    if (devices.some((d) => d.kind === 'audioinput' && !d.label)) {
      try {
        const s = await md.getUserMedia({ audio: true }); // labels need permission first
        s.getTracks().forEach((t) => t.stop());
        devices = await md.enumerateDevices();
      } catch (e) { /* keep unlabeled list */ }
    }
    return devices.filter((d) => d.kind === 'audioinput')
      .map((d, i) => ({ id: d.deviceId, label: d.label || 'Input ' + (i + 1) }));
  }

  function sample(dt, sensitivity) {
    time += dt;
    let real = null;
    if (alive && analyser) {
      analyser.getFloatFrequencyData(freq);
      real = analyzer.process(freq, dt, { sensitivity: sensitivity || 1 });
    }
    const r = supervisor.update(dt, real, alive);
    const signals = r.signals;
    signals.time = time; signals.dt = dt;

    if (alive && r.flowing && shown === 'live') setStatus('flowing', 'Flow', silenceHint());
    else if (alive && !r.flowing && shown === 'flowing') setStatus('live', 'Audio');
    if (real) DJV.bus.emit('audio:level', Math.max(0, Math.min(1, (real.levelDb + 80) / 80)));
    return { signals, flowing: r.flowing, status: shown };
  }

  DJV.audio = { start, listInputs, sample };
})(globalThis);
