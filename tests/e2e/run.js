// Starts the static server, runs Playwright with the given args, stops the server.
// (Playwright's own webServer option hangs under WSL on /mnt/c, so we manage it here.)
const { spawn } = require('node:child_process');
const http = require('node:http');
const path = require('node:path');

const server = spawn(process.execPath, [path.join(__dirname, 'serve.js')], { stdio: 'ignore' });

function ready(tries = 50) {
  return new Promise((resolve, reject) => {
    const attempt = (n) => {
      http.get('http://127.0.0.1:8765/index.html', (res) => { res.resume(); resolve(); })
        .on('error', () => (n > 0 ? setTimeout(() => attempt(n - 1), 100) : reject(new Error('server did not start'))));
    };
    attempt(tries);
  });
}

ready().then(() => {
  const bin = path.join(__dirname, 'node_modules', '.bin', 'playwright');
  const pw = spawn(bin, ['test', ...process.argv.slice(2)], { stdio: 'inherit', cwd: __dirname });
  pw.on('exit', (code) => { server.kill(); process.exit(code === null ? 1 : code); });
}).catch((e) => { console.error(e.message); server.kill(); process.exit(1); });
