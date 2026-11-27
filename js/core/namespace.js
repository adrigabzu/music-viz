(function (root) {
  'use strict';
  const listeners = Object.create(null);

  const bus = {
    on(evt, fn) { (listeners[evt] || (listeners[evt] = [])).push(fn); },
    off(evt, fn) {
      const list = listeners[evt];
      if (!list) return;
      const i = list.indexOf(fn);
      if (i >= 0) list.splice(i, 1);
    },
    emit(evt, payload) {
      const list = listeners[evt];
      if (!list) return;
      for (const fn of list.slice()) fn(payload);
    },
  };

  const DJV = root.DJV || {};
  DJV.bus = bus;
  DJV.scenes = {};
  DJV.sceneOrder = [];
  DJV.registerScene = function registerScene(def) {
    if (!def || !def.id) throw new Error('scene needs an id');
    if (DJV.scenes[def.id]) throw new Error('scene already registered: ' + def.id);
    DJV.scenes[def.id] = def;
    DJV.sceneOrder.push(def.id);
  };
  root.DJV = DJV;
})(globalThis);
