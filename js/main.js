(function (root) {
  'use strict';
  const DJV = root.DJV;

  function safeStorage() {
    try { return root.localStorage; } catch (e) { return null; }
  }

  DJV.boot = function boot() {
    const settings = DJV.settings.load(safeStorage(), root.location.search);
    const engine = DJV.engine.init(document.getElementById('stage'), settings);
    DJV.ui.init(engine);
    return engine;
  };

  if (!/[?&]noboot\b/.test(root.location.search)) {
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', () => DJV.boot());
    else DJV.boot();
  }
})(globalThis);
