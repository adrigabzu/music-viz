(function (root) {
  'use strict';
  const DJV = root.DJV;

  function safeStorage() {
    try { return root.localStorage; } catch (e) { return null; }
  }

  // `overrides` lets tests pick the starting scene without building a heavy one first.
  DJV.boot = function boot(overrides) {
    const settings = Object.assign(DJV.settings.load(safeStorage(), root.location.search), overrides || {});
    const engine = DJV.engine.init(document.getElementById('stage'), settings);
    DJV.ui.init(engine);
    return engine;
  };

  if (!/[?&]noboot\b/.test(root.location.search)) {
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', () => DJV.boot());
    else DJV.boot();
  }
})(globalThis);
