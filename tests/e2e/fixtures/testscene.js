// Test-only scene: left half = look.bg, right half = look.ramp[2]. Records dt for tests.
(function () {
  let mesh, mat, scene, camera;
  DJV.registerScene({
    id: 'testscene', name: 'Test scene',
    supports: () => ({ ok: true }),
    init(ctx) {
      const T = ctx.THREE;
      scene = new T.Scene(); camera = new T.OrthographicCamera(-1, 1, 1, -1, 0, 1);
      mat = new T.ShaderMaterial({
        uniforms: { bg: { value: new T.Vector3() }, fg: { value: new T.Vector3() } },
        vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }',
        fragmentShader: 'varying vec2 vUv; uniform vec3 bg; uniform vec3 fg; void main(){ gl_FragColor = vec4(vUv.x < 0.5 ? bg : fg, 1.0); }',
      });
      mesh = new T.Mesh(new T.PlaneGeometry(2, 2), mat); mesh.frustumCulled = false;
      scene.add(mesh);
      window.__inits = (window.__inits || 0) + 1;
    },
    resize() {},
    update(dt, signals, look) {
      if (window.__dts) window.__dts.push(dt);
      mat.uniforms.bg.value.set(look.bg[0], look.bg[1], look.bg[2]);
      mat.uniforms.fg.value.set(look.ramp[2][0], look.ramp[2][1], look.ramp[2][2]);
    },
    render(ctx, target) { ctx.renderer.setRenderTarget(target || null); ctx.renderer.render(scene, camera); },
    dispose() { if (mesh) { mesh.geometry.dispose(); mat.dispose(); } mesh = null; },
  });
})();
