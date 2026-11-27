// Dev-only browser tests. Uses the cached Chromium headless shell and a static server on the repo root.
const { defineConfig } = require('@playwright/test');
const os = require('node:os');
const path = require('node:path');

const exe = process.env.DJV_CHROMIUM ||
  path.join(os.homedir(), '.cache/ms-playwright/chromium_headless_shell-1243/chrome-headless-shell-linux64/chrome-headless-shell');

// If system libs (NSS/NSPR) were unpacked locally instead of installed, point the browser at them.
const fs = require('node:fs');
const localLibs = path.join(os.homedir(), '.cache/djv-libs/root/usr/lib/x86_64-linux-gnu');
const env = fs.existsSync(localLibs)
  ? { ...process.env, LD_LIBRARY_PATH: localLibs + (process.env.LD_LIBRARY_PATH ? ':' + process.env.LD_LIBRARY_PATH : '') }
  : undefined;

module.exports = defineConfig({
  testDir: '.',
  testMatch: '*.spec.js',
  timeout: 60000,
  workers: 1,
  reporter: 'list',
  outputDir: './output/results',
  use: {
    baseURL: 'http://127.0.0.1:8765',
    viewport: { width: 1280, height: 720 },
    launchOptions: {
      executablePath: exe,
      env,
      args: [
        '--use-fake-device-for-media-stream',
        '--use-fake-ui-for-media-stream',
        '--autoplay-policy=no-user-gesture-required',
        '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist',
      ],
    },
  },
});
