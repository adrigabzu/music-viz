const { test, expect } = require('@playwright/test');

test.beforeEach(async ({ page }) => {
  page.errors = [];
  page.on('pageerror', (e) => page.errors.push(String(e)));
  await page.goto('/index.html?noboot');
  await page.waitForFunction(() => window.DJV && DJV.audio);
});

// Runs `fn` each animation frame for `ms`.
const frames = `async (ms, fn) => { const t0 = performance.now(); while (performance.now() - t0 < ms) { await new Promise(r => requestAnimationFrame(r)); fn(DJV.audio.sample(1/60, 1)); } }`;

test('demo source drives energy and onsets', async ({ page }) => {
  const r = await page.evaluate(async (frames) => {
    const run = eval(frames);
    const res = await DJV.audio.start('demo');
    let maxEnergy = 0, crossings = 0, prev = 0, flowing = null;
    await run(4000, (s) => {
      maxEnergy = Math.max(maxEnergy, s.signals.energy);
      if (s.signals.onset > 0.5 && prev <= 0.5) crossings++;
      prev = s.signals.onset; flowing = s.flowing;
    });
    return { res, maxEnergy, crossings, flowing };
  }, frames);
  expect(r.res.ok).toBe(true);
  expect(r.maxEnergy).toBeGreaterThan(0.05);
  expect(r.crossings).toBeGreaterThanOrEqual(1);
  expect(r.flowing).toBe(false);
  expect(page.errors).toEqual([]);
});

test('input source with the fake device reports live', async ({ page }) => {
  const r = await page.evaluate(async (frames) => {
    const run = eval(frames);
    const states = [];
    DJV.bus.on('audio:status', (s) => states.push(s.state));
    const res = await DJV.audio.start('input');
    let last = null;
    await run(1500, (s) => { last = s; });
    const inputs = await DJV.audio.listInputs();
    return { res, states, status: last.status, inputs: inputs.length };
  }, frames);
  expect(r.res.ok).toBe(true);
  expect(r.states).toContain('live');
  expect(r.status).toBe('live');
  expect(r.inputs).toBeGreaterThan(0);
});

test('permission denied: clear message and falls back to flow, no page errors', async ({ page }) => {
  const r = await page.evaluate(async () => {
    navigator.mediaDevices.getUserMedia = () => Promise.reject(Object.assign(new Error('denied'), { name: 'NotAllowedError' }));
    const statuses = [];
    DJV.bus.on('audio:status', (s) => statuses.push(s));
    const res = await DJV.audio.start('input');
    const s = DJV.audio.sample(1 / 60, 1);
    return { res, statuses, flowing: s.flowing };
  });
  expect(r.res.ok).toBe(false);
  expect(r.statuses.some((s) => s.state === 'error' && s.message && s.message.length > 0)).toBe(true);
  expect(r.flowing).toBe(true);
  expect(page.errors).toEqual([]);
});

test('system share without an audio track is reported and falls back to flow', async ({ page }) => {
  const r = await page.evaluate(async () => {
    navigator.mediaDevices.getDisplayMedia = async () => {
      const c = document.createElement('canvas'); c.width = c.height = 2;
      c.getContext('2d').fillRect(0, 0, 2, 2);
      return c.captureStream(1);
    };
    const res = await DJV.audio.start('system');
    return { res, flowing: DJV.audio.sample(1 / 60, 1).flowing };
  });
  expect(r.res.ok).toBe(false);
  expect(r.res.error).toMatch(/audio/i);
  expect(r.flowing).toBe(true);
});

test('system share whose audio track ends switches to flow', async ({ page }) => {
  const r = await page.evaluate(async (frames) => {
    const run = eval(frames);
    const ac = new AudioContext();
    const osc = ac.createOscillator(); const dest = ac.createMediaStreamDestination();
    osc.connect(dest); osc.start();
    const c = document.createElement('canvas'); c.width = c.height = 2; c.getContext('2d').fillRect(0, 0, 2, 2);
    const audioTrack = dest.stream.getAudioTracks()[0];
    navigator.mediaDevices.getDisplayMedia = async () => new MediaStream([...c.captureStream(1).getVideoTracks(), audioTrack]);
    const res = await DJV.audio.start('system');
    await run(300, () => {});
    const before = DJV.audio.sample(1 / 60, 1).flowing;
    audioTrack.dispatchEvent(new Event('ended'));
    const after = DJV.audio.sample(1 / 60, 1).flowing;
    return { res, before, after };
  }, frames);
  expect(r.res.ok).toBe(true);
  expect(r.before).toBe(false);
  expect(r.after).toBe(true);
});

test('system share keeps its video track alive (stopping it can end the audio)', async ({ page }) => {
  const r = await page.evaluate(async () => {
    const ac = new AudioContext();
    const osc = ac.createOscillator(); const dest = ac.createMediaStreamDestination();
    osc.connect(dest); osc.start();
    const c = document.createElement('canvas'); c.width = c.height = 2; c.getContext('2d').fillRect(0, 0, 2, 2);
    const video = c.captureStream(1).getVideoTracks()[0];
    navigator.mediaDevices.getDisplayMedia = async () => new MediaStream([video, dest.stream.getAudioTracks()[0]]);
    const res = await DJV.audio.start('system');
    return { ok: res.ok, videoState: video.readyState };
  });
  expect(r.ok).toBe(true);
  expect(r.videoState).toBe('live');
});

test('system share ends when the user clicks Stop sharing (video track ends)', async ({ page }) => {
  const r = await page.evaluate(async (frames) => {
    const run = eval(frames);
    const ac = new AudioContext();
    const osc = ac.createOscillator(); const dest = ac.createMediaStreamDestination();
    osc.connect(dest); osc.start();
    const c = document.createElement('canvas'); c.width = c.height = 2; c.getContext('2d').fillRect(0, 0, 2, 2);
    const video = c.captureStream(1).getVideoTracks()[0];
    navigator.mediaDevices.getDisplayMedia = async () => new MediaStream([video, dest.stream.getAudioTracks()[0]]);
    await DJV.audio.start('system');
    await run(300, () => {});
    const before = DJV.audio.sample(1 / 60, 1).flowing;
    video.dispatchEvent(new Event('ended'));
    return { before, after: DJV.audio.sample(1 / 60, 1).flowing };
  }, frames);
  expect(r.before).toBe(false);
  expect(r.after).toBe(true);
});

test('a silent system share explains what to check', async ({ page }) => {
  const r = await page.evaluate(async () => {
    const ac = new AudioContext();
    const dest = ac.createMediaStreamDestination(); // no source: pure silence
    const c = document.createElement('canvas'); c.width = c.height = 2; c.getContext('2d').fillRect(0, 0, 2, 2);
    navigator.mediaDevices.getDisplayMedia = async () => new MediaStream([...c.captureStream(1).getVideoTracks(), dest.stream.getAudioTracks()[0]]);
    const msgs = [];
    DJV.bus.on('audio:status', (s) => msgs.push(s));
    await DJV.audio.start('system');
    for (let i = 0; i < 100; i++) DJV.audio.sample(0.1, 1); // 10 s of simulated silence
    return msgs.filter((m) => m.state === 'flowing').map((m) => m.message).join(' | ');
  });
  expect(r).toMatch(/Entire screen/);
  expect(r).toMatch(/Share system audio/);
});

test('a start that is superseded while the permission prompt is open releases its stream and does not error', async ({ page }) => {
  const r = await page.evaluate(async () => {
    const statuses = [];
    DJV.bus.on('audio:status', (s) => statuses.push(s));
    navigator.mediaDevices.getUserMedia = () => new Promise((res) => setTimeout(() => {
      const ac = new AudioContext(); const d = ac.createMediaStreamDestination();
      window.__late = d.stream.getAudioTracks()[0]; res(d.stream);
    }, 300));
    const slow = DJV.audio.start('input');             // the permission prompt is open...
    const flow = await DJV.audio.start('flow');        // ...and the DJ clicks "Flow only"
    const res = await slow;                            // ...then grants permission
    return { flow, res, late: window.__late.readyState, errors: statuses.filter((s) => s.state === 'error').map((s) => s.message),
      last: statuses[statuses.length - 1], flowing: DJV.audio.sample(1 / 60, 1).flowing };
  });
  expect(r.late, 'the late microphone stream must be stopped').toBe('ended');
  expect(r.errors).toEqual([]);
  expect(r.last.state).toBe('flowing');
  expect(r.flowing).toBe(true);
  expect(page.errors).toEqual([]);
});

test('flow source needs no AudioContext', async ({ page }) => {
  const r = await page.evaluate(async () => {
    const Orig = window.AudioContext; window.__ac = 0;
    window.AudioContext = class extends Orig { constructor(...a) { super(...a); window.__ac++; } };
    const res = await DJV.audio.start('flow');
    const s = DJV.audio.sample(1 / 60, 1);
    return { res, count: window.__ac, flowing: s.flowing };
  });
  expect(r.res.ok).toBe(true);
  expect(r.count).toBe(0);
  expect(r.flowing).toBe(true);
});
