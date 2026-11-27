'use strict';
// Loads classic-script source files into one vm context and returns its DJV global.
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..', '..');

function loadDJV(files, globals = {}) {
  const ctx = vm.createContext({ console, Math, Date, JSON, URLSearchParams, Float32Array, Uint8Array, Int32Array, Uint32Array, Array, Object, ...globals });
  ctx.window = ctx;
  for (const f of files) {
    const code = fs.readFileSync(path.join(ROOT, f), 'utf8');
    vm.runInContext(code, ctx, { filename: f });
  }
  return ctx.DJV;
}

module.exports = { loadDJV, ROOT };
