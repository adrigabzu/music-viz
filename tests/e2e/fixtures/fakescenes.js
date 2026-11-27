// Test-only scenes: five trivially rendering scenes plus one that reports itself unsupported.
(function () {
  function make(id, idx, supported) {
    let scene, camera, mat, mesh;
    DJV.registerScene({
      id, name: 'Fake ' + id,
      controls: [{ id: 'amount', label: 'Amount', min: 0, max: 1, default: 0.5 }],
      supports: () => (supported ? { ok: true } : { ok: false, reason: 'Float render targets not supported' }),
      init(ctx) {
        const T = ctx.THREE;
        window.__live = window.__live || {}; window.__live[id] = (window.__live[id] || 0) + 1;
        scene = new T.Scene(); camera = new T.OrthographicCamera(-1, 1, 1, -1, 0, 1);
        mat = new T.ShaderMaterial({   // raw output like the real scenes, so it is identical on screen and in a render target
          uniforms: { c: { value: new T.Vector3() } }, vertexShader: 'void main() { gl_Position = vec4(position.xy, 0.0, 1.0); }',
          fragmentShader: 'uniform vec3 c; void main() { gl_FragColor = vec4(c, 1.0); }',
        });
        mesh = new T.Mesh(new T.PlaneGeometry(2, 2), mat); scene.add(mesh);
      },
      resize() {},
      update(dt, s, look) { mat.uniforms.c.value.set(look.ramp[idx % 5][0], look.ramp[idx % 5][1], look.ramp[idx % 5][2]); },
      render(ctx, target) { ctx.renderer.setRenderTarget(target || null); ctx.renderer.render(scene, camera); },
      dispose() { window.__live[id] = (window.__live[id] || 1) - 1; if (mesh) { mesh.geometry.dispose(); mat.dispose(); } },
    });
  }
  ['fake1', 'fake2', 'fake3', 'fake4', 'fake5'].forEach((id, i) => make(id, i, true));
  make('fakeNo', 0, false);
})();
