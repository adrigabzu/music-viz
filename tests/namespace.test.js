'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { loadDJV } = require('./helpers/load');

const load = () => loadDJV(['js/core/namespace.js']);

test('bus.emit calls a subscribed function with the payload', () => {
  const DJV = load();
  const seen = [];
  DJV.bus.on('x', (p) => seen.push(p));
  DJV.bus.emit('x', 42);
  assert.deepStrictEqual(seen, [42]);
});

test('bus.off stops delivery', () => {
  const DJV = load();
  const seen = [];
  const fn = (p) => seen.push(p);
  DJV.bus.on('x', fn);
  DJV.bus.off('x', fn);
  DJV.bus.emit('x', 1);
  assert.deepStrictEqual(seen, []);
});

test('registerScene stores the scene and appends its id to sceneOrder', () => {
  const DJV = load();
  DJV.registerScene({ id: 'x', name: 'X' });
  assert.strictEqual(DJV.scenes.x.name, 'X');
  assert.deepStrictEqual(Array.from(DJV.sceneOrder), ['x']);
});

test('registering the same scene id twice throws', () => {
  const DJV = load();
  DJV.registerScene({ id: 'x', name: 'X' });
  assert.throws(() => DJV.registerScene({ id: 'x', name: 'Y' }));
});
