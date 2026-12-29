/* kit.js — shared plumbing: 3D viewers, 2D canvases, controls, quizzes.
   Every chapter is handed a ctx (see main.js) and builds DOM with these. */
import * as THREE from 'three';
import { OrbitControls } from '../vendor/three/controls/OrbitControls.js';

export { THREE };

/* ---------- palette (kept in sync with assets/app.css) ---------- */
export const PAL = {
  bg: 0x070a0e,
  ink: '#e8eef4', ink2: '#a9b7c4', ink3: '#73848f',
  accent: '#2ee6c2', accent2: '#ff4fa3', accent3: '#7aa2ff', warn: '#ffb02e',
  A: '#35c46a', T: '#ff4d5e', C: '#3d8bff', G: '#ffb02e', U: '#c678ff', N: '#73848f'
};
export const BASE_COLOR = { A: PAL.A, T: PAL.T, C: PAL.C, G: PAL.G, U: PAL.U, N: PAL.N };
export const COMPLEMENT = { A: 'T', T: 'A', C: 'G', G: 'C', N: 'N', U: 'A' };

/* ---------- tiny DOM helpers ---------- */
export function el(tag, props = {}, ...kids) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v == null) continue;
    if (k === 'class') n.className = v;
    else if (k === 'html') n.innerHTML = v;
    else if (k === 'text') n.textContent = v;
    else if (k === 'style') n.setAttribute('style', v);
    else if (k.startsWith('on') && typeof v === 'function') n.addEventListener(k.slice(2), v);
    else n.setAttribute(k, v === true ? '' : String(v));
  }
  for (const kid of kids.flat()) if (kid != null) n.append(kid.nodeType ? kid : document.createTextNode(kid));
  return n;
}
export const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
export const lerp = (a, b, t) => a + (b - a) * t;

/* ---------- figure frame ---------- */
/* fig({title, hint, note, legend:[[color,label],…]}) -> {root, stage, controls, note} */
export function fig({ title, hint, note, legend, aspect } = {}) {
  const root = el('figure', { class: 'figure' });
  if (title || hint) {
    root.append(el('div', { class: 'fig-head' },
      el('h4', { text: title || '' }),
      hint ? el('span', { class: 'hint', text: hint }) : null));
  }
  const stage = el('div', { class: 'viewer', style: aspect ? `aspect-ratio:${aspect}` : null });
  root.append(stage);
  const controls = el('div', { class: 'fig-controls' });
  root.append(controls);
  if (legend) {
    root.append(el('div', { class: 'legend' },
      legend.map(([c, l]) => el('span', {}, el('i', { style: `background:${c}` }), l))));
  }
  if (note) root.append(el('figcaption', { class: 'fig-note', html: note }));
  return { root, stage, controls };
}

/* ---------- controls ---------- */
export function slider({ label, min = 0, max = 1, step = 0.01, value = 0, format = v => v, oninput }) {
  const val = el('span', { class: 'val', text: format(value) });
  const input = el('input', { type: 'range', min, max, step, value });
  const wrap = el('div', { class: 'ctl' }, el('label', {}, label + ' ', val), input);
  input.addEventListener('input', () => { const v = parseFloat(input.value); val.textContent = format(v); oninput && oninput(v); });
  wrap.set = v => { input.value = v; val.textContent = format(parseFloat(v)); };
  wrap.input = input;
  return wrap;
}
export function segmented({ label, options, value, onchange }) {
  const seg = el('div', { class: 'seg', role: 'group' });
  const btns = options.map(o => {
    const [v, t] = Array.isArray(o) ? o : [o, o];
    const b = el('button', { type: 'button', 'aria-pressed': v === value ? 'true' : 'false', text: t });
    b.addEventListener('click', () => {
      btns.forEach(x => x.setAttribute('aria-pressed', 'false'));
      b.setAttribute('aria-pressed', 'true');
      onchange && onchange(v);
    });
    seg.append(b); return b;
  });
  const wrap = el('div', { class: 'ctl' }, label ? el('span', { class: 'lab', text: label }) : null, seg);
  wrap.select = v => { btns.forEach((b, i) => b.setAttribute('aria-pressed', String((Array.isArray(options[i]) ? options[i][0] : options[i]) === v))); };
  return wrap;
}
export function toggle({ label, value = false, onchange }) {
  const input = el('input', { type: 'checkbox' });
  input.checked = value;
  input.addEventListener('change', () => onchange && onchange(input.checked));
  const l = el('label', { class: 'switch' }, input, label);
  l.input = input;
  return l;
}
export function button(label, onclick, { primary } = {}) {
  return el('button', { class: 'btn' + (primary ? ' primary' : ''), type: 'button', onclick }, label);
}
export function readout(text = '') {
  const r = el('div', { class: 'readout', text });
  r.set = t => { r.textContent = t; };
  return r;
}

/* ---------- sequence strip ---------- */
export function sequenceStrip(seq, { onhover, onclick, highlight } = {}) {
  const wrap = el('div', { class: 'seq', style: 'display:flex;flex-wrap:wrap;gap:1px' });
  [...seq].forEach((b, i) => {
    const s = el('span', {
      text: b, 'data-i': i,
      style: `color:${BASE_COLOR[b] || PAL.ink3};padding:1px 2px;border-radius:3px;cursor:${onclick ? 'pointer' : 'default'};` +
        (highlight && highlight(i, b) ? 'background:#1e2832;' : '')
    });
    if (onhover) s.addEventListener('pointerenter', () => onhover(i, b));
    if (onclick) s.addEventListener('click', () => onclick(i, b));
    wrap.append(s);
  });
  return wrap;
}

/* ---------- quiz ---------- */
export function quiz(ctx, items, { title = 'Check yourself', sub = 'Answers explain the reasoning — guessing is allowed.' } = {}) {
  const root = el('section', { class: 'quiz' }, el('h3', { text: title }), el('p', { class: 'sub', text: sub }));
  items.forEach((it, qi) => {
    const q = el('div', { class: 'q' }, el('p', { class: 'stem', html: it.q }));
    const opts = el('div', { class: 'opts' });
    const why = el('p', { class: 'why', html: it.why, hidden: true });
    it.options.forEach((text, i) => {
      const b = el('button', { class: 'opt', type: 'button' }, el('span', { style: `color:var(--ink-3);font-family:var(--mono)`, text: 'ABCD'[i] }), el('span', { html: text }));
      b.addEventListener('click', () => {
        [...opts.children].forEach(c => c.classList.remove('right', 'wrong'));
        b.classList.add(i === it.answer ? 'right' : 'wrong');
        if (i !== it.answer) opts.children[it.answer].classList.add('right');
        why.hidden = false;
        if (i === it.answer) ctx.scored(qi);
      });
      opts.append(b);
    });
    q.append(opts, why);
    root.append(q);
  });
  return root;
}

/* ---------- 2D canvas figure ---------- */
export function canvas2d(ctx, mount, draw) {
  const cv = el('canvas', { style: 'display:block;width:100%;height:100%' });
  mount.append(cv);
  const c = cv.getContext('2d');
  let w = 0, h = 0;
  function resize() {
    const r = mount.getBoundingClientRect();
    if (!r.width) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    w = r.width; h = r.height;
    cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr);
    c.setTransform(dpr, 0, 0, dpr, 0, 0);
    render();
  }
  function render() { if (w) { c.clearRect(0, 0, w, h); draw(c, w, h); } }
  const ro = new ResizeObserver(resize); ro.observe(mount);
  ctx.onCleanup(() => ro.disconnect());
  resize();
  return { canvas: cv, render, get width() { return w; }, get height() { return h; } };
}

/* ---------- 3D viewer ---------- */
/* makeViewer(ctx, mount, {build, tick, camera, target, fov, autoRotate, near, far, ortho})
   build(api) runs once, the first time the figure is near the viewport. */
/* ---------- post-processing ----------
   Loaded on demand: only figures that ask for bloom or depth of field pay for the
   extra modules or the extra passes. */
let fxModules = null;
let fxAllowed = null;
/* A software rasteriser (headless CI, a VM, a machine with no GPU driver) will run the
   post-processing passes at a few frames a second. Detect that up front instead of
   letting the adaptive fallback spend five seconds discovering it.
   ?fx=force and ?fx=off override, which is how these figures get screenshotted. */
function fxPermitted(renderer) {
  const q = new URLSearchParams(location.search).get('fx');
  if (q === 'force') return true;
  if (q === 'off') return false;
  if (fxAllowed !== null) return fxAllowed;
  let name = '';
  try {
    const gl = renderer.getContext();
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    name = ext ? String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL)) : '';
  } catch { /* the extension is optional; fall through to allowing FX */ }
  fxAllowed = !/swiftshader|llvmpipe|softwar|basic render|microsoft basic/i.test(name);
  return fxAllowed;
}
async function loadFX() {
  if (!fxModules) {
    const [ec, rp, bp, ub, op] = await Promise.all([
      import('three/addons/postprocessing/EffectComposer.js'),
      import('three/addons/postprocessing/RenderPass.js'),
      import('three/addons/postprocessing/BokehPass.js'),
      import('three/addons/postprocessing/UnrealBloomPass.js'),
      import('three/addons/postprocessing/OutputPass.js')
    ]);
    fxModules = {
      EffectComposer: ec.EffectComposer, RenderPass: rp.RenderPass,
      BokehPass: bp.BokehPass, UnrealBloomPass: ub.UnrealBloomPass, OutputPass: op.OutputPass
    };
  }
  return fxModules;
}

/* ---------- studio environment ----------
   A PMREM probe baked from a small emissive room. This is what makes a
   MeshPhysicalMaterial read as a rendered object rather than a shaded diagram:
   it gives every surface a direction-dependent reflection to pick up, so edges
   catch light and cavities go quiet without any ambient-occlusion pass. */
function studioEnvironment(renderer, tint = 'cool') {
  const pmrem = new THREE.PMREMGenerator(renderer);
  pmrem.compileEquirectangularShader();
  const room = new THREE.Scene();
  const box = new THREE.BoxGeometry(1, 1, 1);
  const panels = [];
  const panel = (color, intensity, pos, scale, rot = [0, 0, 0]) => {
    const m = new THREE.Mesh(box, new THREE.MeshBasicMaterial({ color: new THREE.Color(color).multiplyScalar(intensity) }));
    m.position.set(...pos); m.scale.set(...scale); m.rotation.set(...rot);
    room.add(m); panels.push(m.material);
    return m;
  };
  // the room itself: a dark shell so reflections fall off to near-black, not grey
  const shell = new THREE.Mesh(box, new THREE.MeshBasicMaterial({
    color: tint === 'warm' ? 0x120e0c : 0x0b1016, side: THREE.BackSide
  }));
  shell.scale.set(28, 18, 28); room.add(shell); panels.push(shell.material);
  // key: a broad cool panel high on one side
  panel('#cfe4ff', 7.5, [-6, 7, 5], [11, 0.4, 11]);
  // fill: dimmer, opposite, slightly green so mid-tones do not go flat blue
  panel('#9fd9c8', 1.9, [8, -1, 4], [8, 6, 0.4]);
  // rim: a warm strip behind, which is what separates a dark object from a dark field
  panel('#ffb9d8', 3.0, [0, 2, -9], [12, 4, 0.4]);
  // a soft bounce from below so undersides are not dead
  panel('#5f7f9e', 1.1, [0, -8, 0], [14, 0.4, 14]);

  const target = pmrem.fromScene(room, 0.04);
  box.dispose();
  panels.forEach(m => m.dispose());
  pmrem.dispose();
  return target.texture;
}

/* The studio backdrop, drawn inside the scene rather than in CSS. It has to live in
   the scene because the post-processing composer renders opaque, so a page-level
   gradient behind a transparent canvas disappears the moment bloom is switched on. */
function backdropTexture(variant = 'cool') {
  const cv = document.createElement('canvas');
  cv.width = 512; cv.height = 512;
  const c = cv.getContext('2d');
  const warm = variant === 'warm';
  c.fillStyle = '#0a1017'; c.fillRect(0, 0, 512, 512);
  const blob = (x, y, r, color) => {
    const g = c.createRadialGradient(x, y, 0, x, y, r);
    g.addColorStop(0, color); g.addColorStop(1, 'rgba(0,0,0,0)');
    c.fillStyle = g; c.fillRect(0, 0, 512, 512);
  };
  blob(256, 236, 330, '#1b2d3d');
  blob(110, 40, 300, warm ? '#4a3a2e' : '#2d4f6b');
  blob(440, 480, 250, '#3b2f52');
  // a soft dark edge so the object never fights the corners of the frame
  const v = c.createRadialGradient(256, 236, 150, 256, 256, 380);
  v.addColorStop(0, 'rgba(0,0,0,0)'); v.addColorStop(1, 'rgba(0,0,0,0.55)');
  c.fillStyle = v; c.fillRect(0, 0, 512, 512);
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/* A soft elliptical shadow laid under an object. Cheaper and better behaved than a
   shadow map for objects that float, and it is what gives them somewhere to sit. */
export function contactShadow(radius = 10, { opacity = 0.55, squash = 1 } = {}) {
  const cv = document.createElement('canvas');
  cv.width = cv.height = 256;
  const c = cv.getContext('2d');
  const g = c.createRadialGradient(128, 128, 0, 128, 128, 128);
  g.addColorStop(0, 'rgba(0,0,0,0.85)');
  g.addColorStop(0.45, 'rgba(0,0,0,0.33)');
  g.addColorStop(1, 'rgba(0,0,0,0)');
  c.fillStyle = g; c.fillRect(0, 0, 256, 256);
  const tex = new THREE.CanvasTexture(cv);
  const m = new THREE.Mesh(
    new THREE.PlaneGeometry(radius * 2, radius * 2 * squash),
    new THREE.MeshBasicMaterial({ map: tex, transparent: true, opacity, depthWrite: false, blending: THREE.NormalBlending })
  );
  m.rotation.x = -Math.PI / 2;
  m.renderOrder = -1;
  return m;
}

export function makeViewer(ctx, mount, opts = {}) {
  const state = { built: false, visible: false, raf: 0, api: null, hoverFn: null, pickables: null };
  const io = new IntersectionObserver(entries => {
    const vis = entries[entries.length - 1].isIntersecting;
    state.visible = vis;
    if (vis && !state.built) build();
    loop();
  }, { rootMargin: '220px' });
  io.observe(mount);
  ctx.onCleanup(() => { io.disconnect(); teardown(); });

  let renderer, scene, camera, controls, ro, tipEl, clock, envTex, bgTex, api_key, composer, bokeh;

  function build() {
    state.built = true;
    mount.querySelector('.ph')?.remove();
    renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'high-performance' });
    renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
    // transparent by default: the stage's CSS gradient shows through, which gives every
    // figure a lit backdrop and a vignette for free, with nothing to render
    renderer.setClearColor(opts.bg ?? PAL.bg, opts.opaque ? 1 : 0);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = opts.exposure ?? 1.35;
    if (opts.shadows) {
      renderer.shadowMap.enabled = true;
      renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    }
    mount.append(renderer.domElement);
    // a handle for the verification harness to read renderer.info from; costs nothing
    renderer.domElement.__three = renderer;
    mount.classList.add('lit');
    scene = new THREE.Scene();
    if (opts.backdrop !== false) {
      bgTex = backdropTexture(opts.envTint);
      scene.background = bgTex;
      scene.backgroundIntensity = opts.backdropIntensity ?? 1;
    }
    const cam = opts.camera || [0, 0, 36];
    const r0 = mount.getBoundingClientRect();
    camera = new THREE.PerspectiveCamera(opts.fov || 45, (r0.width && r0.height) ? r0.width / r0.height : 1.6, opts.near || 0.1, opts.far || 4000);
    camera.position.set(...cam);
    controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.08;
    controls.rotateSpeed = 0.75;
    controls.zoomSpeed = 0.85;
    if (opts.target) controls.target.set(...opts.target);
    if (opts.noPan) controls.enablePan = false;
    if (opts.minDistance) controls.minDistance = opts.minDistance;
    if (opts.maxDistance) controls.maxDistance = opts.maxDistance;
    controls.autoRotate = !!opts.autoRotate;
    controls.autoRotateSpeed = opts.autoRotateSpeed ?? 0.6;
    controls.update();
    clock = new THREE.Clock();

    // image-based lighting does most of the work; the directionals only add shape
    if (opts.lights !== false) {
      envTex = studioEnvironment(renderer, opts.envTint);
      scene.environment = envTex;
      scene.environmentIntensity = opts.envIntensity ?? 1.45;
      const key = new THREE.DirectionalLight(0xffffff, opts.keyIntensity ?? 1.9);
      key.position.set(5, 8, 7);
      if (opts.shadows) {
        key.castShadow = true;
        key.shadow.mapSize.set(1024, 1024);
        key.shadow.bias = -0.0012;
        key.shadow.normalBias = 0.03;
      }
      scene.add(key);
      scene.add(new THREE.DirectionalLight(0x9ec9ff, 0.35).translateX(-8).translateY(-3).translateZ(5));
      const rim = new THREE.DirectionalLight(0xff9ad0, 0.75); rim.position.set(-2, 2, -9); scene.add(rim);
      api_key = key;
    }

    const api = {
      THREE, scene, camera, renderer, controls, mount,
      invalidate: () => { },
      label, hover, text3d: label,
      home: { pos: camera.position.clone(), target: controls.target.clone() },
      setHome() { this.home = { pos: camera.position.clone(), target: controls.target.clone() }; }
    };
    state.api = api;

    // reset button
    const reset = el('button', { class: 'reset', type: 'button', text: 'Reset view' });
    reset.addEventListener('click', () => {
      camera.position.copy(api.home.pos); controls.target.copy(api.home.target); controls.update();
    });
    mount.append(reset);

    tipEl = el('div', { class: 'tip', hidden: true });
    mount.append(tipEl);

    opts.build && opts.build(api);

    if (opts.shadows && api_key) {
      const bb = new THREE.Box3().setFromObject(scene);
      if (bb.isEmpty() === false && isFinite(bb.min.x)) {
        const sph = bb.getBoundingSphere(new THREE.Sphere());
        const r = Math.max(1, sph.radius) * 1.3;
        const cam2 = api_key.shadow.camera;
        cam2.left = -r; cam2.right = r; cam2.top = r; cam2.bottom = -r;
        cam2.near = 0.1; cam2.far = r * 6;
        api_key.position.copy(sph.center).add(new THREE.Vector3(0.5, 0.9, 0.7).normalize().multiplyScalar(r * 2.4));
        api_key.target.position.copy(sph.center);
        scene.add(api_key.target);
        cam2.updateProjectionMatrix();
        scene.traverse(o2 => {
          if (!o2.isMesh || o2.userData.noShadow) return;
          o2.castShadow = true;
          if (o2.material && o2.material.transparent !== true) o2.receiveShadow = true;
        });
      }
    }
    api.setHome();

    // bloom is on everywhere by default — it is subtle, and it is what stops emissive
    // highlights reading as flat colour. Depth of field is opt-in: it would blur the
    // text sprites that several diagram figures depend on.
    const wantFX = (opts.bloom ?? true) || opts.dof;
    if (wantFX && fxPermitted(renderer)) buildFX();

    ro = new ResizeObserver(resize); ro.observe(mount);
    resize();
  }

  async function buildFX() {
    const FX = await loadFX();
    if (!renderer) return;                     // torn down while the import was in flight
    // the composer runs several full-screen passes, so rendering it at devicePixelRatio 2
    // costs four times the fragments for no visible gain at these sizes
    renderer.setPixelRatio(Math.min(1.5, window.devicePixelRatio || 1));
    const r = mount.getBoundingClientRect();
    const c = new FX.EffectComposer(renderer);
    c.setSize(r.width || 800, r.height || 500);
    c.addPass(new FX.RenderPass(scene, camera));
    if (opts.bloom !== false) {
      const b = (opts.bloom && opts.bloom !== true) ? opts.bloom : {};
      c.addPass(new FX.UnrealBloomPass(
        new THREE.Vector2(r.width || 800, r.height || 500),
        // Low and high-threshold on purpose. The pass runs on the linear HDR buffer,
        // and the clearcoat materials the figures now use throw specular highlights
        // well above 1.0, so a threshold near 1.1 catches ordinary lit surfaces and
        // washes saturated accent colours out. Only genuine emissives should bloom.
        b.strength ?? 0.14, b.radius ?? 0.55, b.threshold ?? 1.85));
    }
    if (opts.dof) {
      const d = opts.dof === true ? {} : opts.dof;
      bokeh = new FX.BokehPass(scene, camera, {
        focus: d.focus ?? camera.position.length(),
        aperture: d.aperture ?? 0.0004,
        maxblur: d.maxblur ?? 0.006
      });
      c.addPass(bokeh);
    }
    c.addPass(new FX.OutputPass());
    composer = c;
    // the composer owns tone mapping from here, via OutputPass
    renderer.toneMapping = THREE.NoToneMapping;
    loop();
  }

  function resize() {
    if (!renderer) return;
    const r = mount.getBoundingClientRect();
    if (!r.width || !r.height) return;
    renderer.setSize(r.width, r.height, false);
    composer?.setSize(r.width, r.height);
    camera.aspect = r.width / r.height;
    camera.updateProjectionMatrix();
    draw();
  }

  function draw() {
    if (composer) composer.render();
    else renderer.render(scene, camera);
  }

  /* Bloom and depth of field are a finish, not a feature. On a machine that cannot
     afford them — software rendering, an old phone — a smooth 60 fps figure is worth
     more than a soft one, so drop the passes rather than ship a slideshow. */
  let costTime = 0, costFrames = 0, costWarm = 0;
  function watchCost(dt) {
    // ?fx=force is for inspecting the finished look on a machine that cannot run it
    // at speed, so it has to survive the fallback as well as the capability check
    if (new URLSearchParams(location.search).get('fx') === 'force') return;
    if (costWarm < 6) { costWarm++; return; }  // shaders still compiling
    costTime += dt; costFrames++;
    // judge on elapsed time, not a frame count: at 6 fps a 100-frame window is 16 seconds
    if (costTime < 0.7) return;
    const avg = costTime / costFrames;
    costTime = 0; costFrames = 0;
    if (avg > 0.042) {                         // below ~24 fps, sustained
      composer.dispose?.();
      composer = null; bokeh = null;
      renderer.toneMapping = THREE.ACESFilmicToneMapping;
      renderer.toneMappingExposure = opts.exposure ?? 1.35;
      renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
      resize();
    }
  }

  /* hover tooltips: hover(() => [objects], hit => text|null) */
  const ray = new THREE.Raycaster();
  const ptr = new THREE.Vector2();
  function hover(getTargets, describe) {
    const move = ev => {
      const r = mount.getBoundingClientRect();
      ptr.x = ((ev.clientX - r.left) / r.width) * 2 - 1;
      ptr.y = -((ev.clientY - r.top) / r.height) * 2 + 1;
      ray.setFromCamera(ptr, camera);
      const hits = ray.intersectObjects(getTargets() || [], true);
      const txt = hits.length ? describe(hits[0]) : null;
      if (txt) {
        tipEl.textContent = txt;
        tipEl.hidden = false;
        tipEl.style.left = (ev.clientX - r.left) + 'px';
        tipEl.style.top = (ev.clientY - r.top - 6) + 'px';
      } else tipEl.hidden = true;
    };
    const leave = () => { tipEl.hidden = true; };
    renderer.domElement.addEventListener('pointermove', move);
    renderer.domElement.addEventListener('pointerleave', leave);
    ctx.onCleanup(() => {
      renderer?.domElement.removeEventListener('pointermove', move);
      renderer?.domElement.removeEventListener('pointerleave', leave);
    });
  }

  function loop() {
    cancelAnimationFrame(state.raf);
    if (!state.visible || !state.built || document.hidden) return;
    const frame = () => {
      state.raf = requestAnimationFrame(frame);
      const dt = Math.min(0.05, clock.getDelta());
      controls.update();
      opts.tick && opts.tick(state.api, dt, clock.elapsedTime);
      // keep the focal plane on whatever the camera is orbiting, or nothing is ever sharp
      if (bokeh) bokeh.uniforms.focus.value = camera.position.distanceTo(controls.target);
      draw();
      if (composer) watchCost(dt);
    };
    state.raf = requestAnimationFrame(frame);
  }
  const onVis = () => loop();
  document.addEventListener('visibilitychange', onVis);
  ctx.onCleanup(() => document.removeEventListener('visibilitychange', onVis));

  function teardown() {
    cancelAnimationFrame(state.raf);
    ro?.disconnect();
    controls?.dispose();
    if (scene) scene.traverse(o => {
      o.geometry?.dispose?.();
      const m = o.material;
      if (Array.isArray(m)) m.forEach(x => { x.map?.dispose?.(); x.dispose?.(); });
      else if (m) { m.map?.dispose?.(); m.dispose?.(); }
    });
    composer?.dispose?.();
    composer = null; bokeh = null;
    envTex?.dispose?.();
    bgTex?.dispose?.();
    envTex = bgTex = null;
    renderer?.dispose();
    renderer?.forceContextLoss?.();
    renderer?.domElement?.remove();
    renderer = scene = camera = controls = null;
  }

  mount.append(el('div', { class: 'ph', style: 'position:absolute;inset:0;display:grid;place-items:center;color:var(--ink-3);font:12px var(--mono)' }, 'loading 3D…'));
  return { get api() { return state.api; }, rebuild: () => { teardown(); state.built = false; build(); loop(); } };
}

/* ---------- 3D helpers ---------- */
const labelCache = new Map();
export function label(text, { color = PAL.ink, size = 1, weight = 600, bg = null, font = 'Inter, sans-serif' } = {}) {
  const key = [text, color, weight, bg, font].join('|');
  let tex = labelCache.get(key);
  if (!tex) {
    const pad = 12, fs = 64;
    const cv = document.createElement('canvas');
    const c = cv.getContext('2d');
    c.font = `${weight} ${fs}px ${font}`;
    const w = Math.ceil(c.measureText(text).width) + pad * 2;
    cv.width = w; cv.height = fs + pad * 2;
    const c2 = cv.getContext('2d');
    c2.font = `${weight} ${fs}px ${font}`;
    if (bg) { c2.fillStyle = bg; c2.beginPath(); c2.roundRect(0, 0, cv.width, cv.height, 18); c2.fill(); }
    c2.fillStyle = color; c2.textBaseline = 'middle'; c2.textAlign = 'center';
    c2.fillText(text, cv.width / 2, cv.height / 2);
    tex = new THREE.CanvasTexture(cv);
    tex.anisotropy = 4;
    tex.colorSpace = THREE.SRGBColorSpace;
    labelCache.set(key, tex);
  }
  const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false, depthTest: false });
  const sp = new THREE.Sprite(mat);
  const ar = tex.image.width / tex.image.height;
  sp.scale.set(size * ar, size, 1);
  sp.renderOrder = 10;
  return sp;
}

export function tubeBetween(a, b, radius, material, radialSegments = 8) {
  const dir = new THREE.Vector3().subVectors(b, a);
  const len = dir.length();
  const geo = new THREE.CylinderGeometry(radius, radius, len, radialSegments, 1, true);
  const mesh = new THREE.Mesh(geo, material);
  mesh.position.copy(a).add(b).multiplyScalar(0.5);
  mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize());
  return mesh;
}

export function mat(color, {
  rough = 0.34, metal = 0.05, emissive = 0, emissiveIntensity = 0.35,
  transparent = false, opacity = 1, flat = false,
  physical = false, clearcoat = 0, sheen = 0, env = 1.15, bulk = false
} = {}) {
  // flat is the right choice for a large dark background plate. A lit material with a
  // near-black albedo still renders mid-grey, because the key light is bright and that
  // is what a dark grey object actually looks like when you light it; measured, turning
  // the environment probe off entirely does not change it. Don't chase it with `env`.
  if (flat) return new THREE.MeshBasicMaterial({ color, transparent, opacity });
  // the environment probe now supplies the ambient term, so the old emissive floor
  // (which was there to stop unlit sides going black) would only wash colours out
  const common = {
    color, roughness: rough, metalness: metal,
    emissive: emissive || color, emissiveIntensity: emissive ? emissiveIntensity : 0.015,
    envMapIntensity: env, transparent, opacity
  };
  // A figure with hundreds of separate objects is fragment-bound, and the standard
  // shader samples the environment probe per fragment. Phong costs a fraction of that
  // and is indistinguishable on small repeated shapes: measured 11 -> 21 fps on a
  // 160-bar matrix. Use it for crowds, never for a hero object.
  if (bulk) return new THREE.MeshPhongMaterial({
    color, emissive: emissive || 0x000000, emissiveIntensity: emissive ? emissiveIntensity : 0,
    shininess: Math.max(4, (1 - rough) * 90), specular: 0x3a4654, transparent, opacity
  });
  if (!physical && !clearcoat && !sheen) return new THREE.MeshStandardMaterial(common);
  return new THREE.MeshPhysicalMaterial({
    ...common,
    clearcoat, clearcoatRoughness: 0.28,
    sheen, sheenColor: new THREE.Color(color), sheenRoughness: 0.6
  });
}

export function glowSprite(color = PAL.accent, size = 3) {
  const cv = document.createElement('canvas'); cv.width = cv.height = 128;
  const c = cv.getContext('2d');
  const g = c.createRadialGradient(64, 64, 0, 64, 64, 64);
  g.addColorStop(0, color); g.addColorStop(0.35, color + '66'); g.addColorStop(1, '#00000000');
  c.fillStyle = g; c.fillRect(0, 0, 128, 128);
  const tex = new THREE.CanvasTexture(cv);
  const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false }));
  sp.scale.setScalar(size);
  return sp;
}

/* frame an object of given world-space height/width in the camera */
export function fitView(api, height, width = height, pad = 1.18) {
  const cam = api.camera;
  const aspect = Math.max(0.4, cam.aspect || 1);
  const vFov = THREE.MathUtils.degToRad(cam.fov);
  const dH = (height / 2) / Math.tan(vFov / 2);
  const dW = (width / 2) / (Math.tan(vFov / 2) * aspect);
  const d = Math.max(dH, dW) * pad;
  cam.position.set(0, 0, d);
  api.controls.target.set(0, 0, 0);
  api.controls.update();
  api.setHome();
}

/* axis/grid reference that reads well on the dark ground */
export function groundGrid(size = 60, divisions = 24, y = -8) {
  const g = new THREE.GridHelper(size, divisions, 0x1e2832, 0x141c24);
  g.position.y = y;
  g.material.transparent = true; g.material.opacity = 0.55;
  return g;
}

/* ---------- sequence utilities (used by several chapters) ---------- */
export const CODON_TABLE = {
  TTT: 'F', TTC: 'F', TTA: 'L', TTG: 'L', CTT: 'L', CTC: 'L', CTA: 'L', CTG: 'L',
  ATT: 'I', ATC: 'I', ATA: 'I', ATG: 'M', GTT: 'V', GTC: 'V', GTA: 'V', GTG: 'V',
  TCT: 'S', TCC: 'S', TCA: 'S', TCG: 'S', CCT: 'P', CCC: 'P', CCA: 'P', CCG: 'P',
  ACT: 'T', ACC: 'T', ACA: 'T', ACG: 'T', GCT: 'A', GCC: 'A', GCA: 'A', GCG: 'A',
  TAT: 'Y', TAC: 'Y', TAA: '*', TAG: '*', CAT: 'H', CAC: 'H', CAA: 'Q', CAG: 'Q',
  AAT: 'N', AAC: 'N', AAA: 'K', AAG: 'K', GAT: 'D', GAC: 'D', GAA: 'E', GAG: 'E',
  TGT: 'C', TGC: 'C', TGA: '*', TGG: 'W', CGT: 'R', CGC: 'R', CGA: 'R', CGG: 'R',
  AGT: 'S', AGC: 'S', AGA: 'R', AGG: 'R', GGT: 'G', GGC: 'G', GGA: 'G', GGG: 'G'
};
export const AA_NAME = {
  A: 'Alanine', R: 'Arginine', N: 'Asparagine', D: 'Aspartate', C: 'Cysteine', Q: 'Glutamine',
  E: 'Glutamate', G: 'Glycine', H: 'Histidine', I: 'Isoleucine', L: 'Leucine', K: 'Lysine',
  M: 'Methionine', F: 'Phenylalanine', P: 'Proline', S: 'Serine', T: 'Threonine',
  W: 'Tryptophan', Y: 'Tyrosine', V: 'Valine', '*': 'Stop'
};
/* Kyte–Doolittle hydropathy */
export const HYDRO = {
  I: 4.5, V: 4.2, L: 3.8, F: 2.8, C: 2.5, M: 1.9, A: 1.8, G: -0.4, T: -0.7, S: -0.8,
  W: -0.9, Y: -1.3, P: -1.6, H: -3.2, E: -3.5, Q: -3.5, D: -3.5, N: -3.5, K: -3.9, R: -4.5
};
export const AA_CLASS = {
  A: 'hydrophobic', V: 'hydrophobic', L: 'hydrophobic', I: 'hydrophobic', M: 'hydrophobic',
  F: 'aromatic', W: 'aromatic', Y: 'aromatic', G: 'special', P: 'special', C: 'special',
  S: 'polar', T: 'polar', N: 'polar', Q: 'polar',
  D: 'acidic', E: 'acidic', K: 'basic', R: 'basic', H: 'basic'
};
export const CLASS_COLOR = {
  hydrophobic: '#ffb02e', aromatic: '#ff8a3d', polar: '#3d8bff', acidic: '#ff4d5e',
  basic: '#2ee6c2', special: '#c678ff'
};
export const cleanSeq = s => (s || '').toUpperCase().replace(/[^ACGTUN]/g, '');
export const revComp = s => [...s].reverse().map(b => COMPLEMENT[b] || 'N').join('');
export function translate(seq, frame = 0) {
  let out = '';
  for (let i = frame; i + 2 < seq.length; i += 3) out += CODON_TABLE[seq.slice(i, i + 3).replace(/U/g, 'T')] || 'X';
  return out;
}
export function gcContent(s) { const g = (s.match(/[GC]/g) || []).length; return s.length ? g / s.length : 0; }

/* deterministic pseudo-random so every visitor sees the same "data" */
export function rng(seed = 1) {
  let s = seed >>> 0 || 1;
  return () => { s ^= s << 13; s >>>= 0; s ^= s >> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; };
}
export function gauss(r) { return Math.sqrt(-2 * Math.log(1 - r())) * Math.cos(2 * Math.PI * r()); }

/* ---------- showcase: a scene that leads, with the words arranged around it ----------
   The chapter figures put a picture inside an argument. A showcase does the opposite:
   one large scene stays on screen while short steps scroll past it, each step moving the
   camera and pinning its own labels to points on the model. Nothing here is decorative —
   a pin is anchored to a world-space position and tracks it every frame, so the label
   stays attached to the thing it names however the model is turned.

   showcase(ctx, {
     kicker, title, lede,
     viewer: { ...makeViewer options },        // build() receives the api as usual
     steps: [{
       title, body,                            // the words for this step
       camera: [x,y,z], target: [x,y,z],       // where the camera travels to
       pins: [{ at: Vector3 | () => Vector3, label, detail, side, tone }],
       onEnter(api), onExit(api)
     }]
   })
*/
export function showcase(ctx, { kicker, title, lede, viewer = {}, steps = [] } = {}) {
  const root = el('section', { class: 'showcase' });
  const stage = el('div', { class: 'showcase-stage' });
  const viewport = el('div', { class: 'viewer showcase-viewer' });
  const pinLayer = el('div', { class: 'pin-layer' });
  const leaders = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  leaders.setAttribute('class', 'leaders');
  stage.append(viewport, leaders, pinLayer);

  const stepCol = el('div', { class: 'showcase-steps' });
  if (kicker || title || lede) {
    stepCol.append(el('div', { class: 'showcase-intro' },
      kicker ? el('span', { class: 'kicker', text: kicker }) : null,
      title ? el('h2', { text: title }) : null,
      lede ? el('p', { class: 'lede', html: lede }) : null));
  }

  const stepEls = steps.map((s, i) => {
    const node = el('div', { class: 'step', 'data-i': String(i) },
      el('span', { class: 'step-n', text: String(i + 1).padStart(2, '0') }),
      s.title ? el('h3', { text: s.title }) : null,
      s.body ? el('p', { html: s.body }) : null);
    stepCol.append(node);
    return node;
  });
  root.append(stage, stepCol);

  /* ---- pins ---- */
  let pins = [];                     // live pin records for the current step
  function clearPins() {
    pinLayer.innerHTML = '';
    while (leaders.firstChild) leaders.removeChild(leaders.firstChild);
    pins = [];
  }
  function setPins(list) {
    clearPins();
    (list || []).forEach(p => {
      const node = el('div', { class: `pin${p.tone ? ' tone-' + p.tone : ''}${p.side === 'left' ? ' left' : ''}` },
        el('span', { class: 'pin-label', text: p.label || '' }),
        p.detail ? el('span', { class: 'pin-detail', html: p.detail }) : null);
      pinLayer.append(node);
      const line = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      line.setAttribute('class', 'leader' + (p.tone ? ' tone-' + p.tone : ''));
      leaders.append(line);
      const dot = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
      dot.setAttribute('class', 'leader-dot' + (p.tone ? ' tone-' + p.tone : ''));
      dot.setAttribute('r', '3.5');
      leaders.append(dot);
      pins.push({ spec: p, node, line, dot });
    });
    requestAnimationFrame(() => pinLayer.classList.add('in'));
  }

  const v3 = new THREE.Vector3();
  function layoutPins(api) {
    if (!pins.length || !api) return;
    const r = viewport.getBoundingClientRect();
    if (!r.width) return;
    leaders.setAttribute('viewBox', `0 0 ${r.width} ${r.height}`);
    leaders.setAttribute('width', r.width);
    leaders.setAttribute('height', r.height);

    // project every anchor, then stack the labels down each edge so they never overlap
    const rows = pins.map(p => {
      const at = typeof p.spec.at === 'function' ? p.spec.at() : p.spec.at;
      v3.copy(at).project(api.camera);
      const x = (v3.x * 0.5 + 0.5) * r.width;
      const y = (-v3.y * 0.5 + 0.5) * r.height;
      const behind = v3.z > 1;
      const w = p.node.offsetWidth || 150;
      // The near edge gives the shortest leader, but a card is pinned flush to that
      // edge: an anchor out in the outer band would end up underneath the card that
      // names it. Cross to the far edge whenever that would happen, and if the card
      // is wide enough to reach the anchor from either side, take the roomier one.
      let side = p.spec.side;
      if (!side) {
        const near = x > r.width * 0.5 ? 'right' : 'left';
        const covers = sd => sd === 'left' ? x < w + 26 : x > r.width - w - 26;
        const far = near === 'left' ? 'right' : 'left';
        side = !covers(near) ? near : (!covers(far) ? far : (x > r.width * 0.5 ? 'left' : 'right'));
      }
      return { p, x, y, behind, w, side };
    });
    for (const side of ['left', 'right']) {
      const col = rows.filter(q => q.side === side).sort((a, b) => a.y - b.y);
      let last = -1e9;
      col.forEach(q => {
        const h = q.p.node.offsetHeight || 44;
        const want = Math.max(10, Math.min(r.height - h - 10, q.y - h / 2));
        const yy = Math.max(want, last + 10);
        last = yy + h;
        q.ty = yy;
      });
    }
    rows.forEach(q => {
      const { p } = q;
      const w = q.w;
      const h = p.node.offsetHeight || 44;
      const px = q.side === 'left' ? 14 : r.width - w - 14;
      p.node.style.transform = `translate(${px}px, ${q.ty}px)`;
      p.node.classList.toggle('behind', q.behind);
      // the leader leaves the pin from whichever edge faces the point it names
      const sx = q.side === 'left' ? px + w : px;
      const sy = q.ty + h / 2;
      const mx = (sx + q.x) / 2;
      p.line.setAttribute('d', `M ${sx} ${sy} C ${mx} ${sy}, ${mx} ${q.y}, ${q.x} ${q.y}`);
      p.line.style.opacity = q.behind ? 0.22 : 0.85;
      p.dot.setAttribute('cx', q.x);
      p.dot.setAttribute('cy', q.y);
      p.dot.style.opacity = q.behind ? 0.25 : 1;
    });
  }

  /* ---- camera travel ---- */
  let travel = null;                 // {fromP, toP, fromT, toT, t, dur}
  let userTook = false;              // a drag hands control back to the reader
  const ease = t => t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;

  function goTo(api, camPos, camTarget, dur = 1.1) {
    if (!api || !camPos) return;
    travel = {
      fromP: api.camera.position.clone(), toP: new THREE.Vector3(...camPos),
      fromT: api.controls.target.clone(),
      toT: camTarget ? new THREE.Vector3(...camTarget) : api.controls.target.clone(),
      t: 0, dur
    };
  }

  /* ---- the viewer itself ---- */
  let active = -1;
  const view = makeViewer(ctx, viewport, {
    dof: true,
    ...viewer,
    build(api) {
      viewer.build && viewer.build(api);
      api.controls.addEventListener('start', () => { userTook = true; travel = null; });
      // show the first step as soon as there is something to show
      queueMicrotask(() => activate(0, true));
    },
    tick(api, dt, t) {
      viewer.tick && viewer.tick(api, dt, t);
      if (travel) {
        travel.t = Math.min(1, travel.t + dt / travel.dur);
        const k = ease(travel.t);
        api.camera.position.lerpVectors(travel.fromP, travel.toP, k);
        api.controls.target.lerpVectors(travel.fromT, travel.toT, k);
        api.controls.update();
        if (travel.t >= 1) travel = null;
      }
      layoutPins(api);
    }
  });

  function activate(i, immediate = false) {
    if (i === active || i < 0 || i >= steps.length) return;
    const prev = steps[active];
    active = i;
    const s = steps[i];
    stepEls.forEach((n, k) => n.classList.toggle('on', k === i));
    const api = view.api;
    prev?.onExit?.(api);
    s.onEnter?.(api);
    if (api) {
      userTook = false;
      if (immediate && s.camera) {
        api.camera.position.set(...s.camera);
        if (s.target) api.controls.target.set(...s.target);
        api.controls.update();
      } else if (s.camera) goTo(api, s.camera, s.target);
      pinLayer.classList.remove('in');
      setTimeout(() => { setPins(typeof s.pins === 'function' ? s.pins(api) : s.pins); layoutPins(api); },
        immediate ? 0 : 260);
    }
  }

  /* a step owns the stage while its text is in the middle band of the viewport */
  const so = new IntersectionObserver(entries => {
    let best = null;
    for (const e of entries) if (e.isIntersecting) {
      if (!best || e.intersectionRatio > best.intersectionRatio) best = e;
    }
    if (best) activate(+best.target.dataset.i);
  }, { rootMargin: '-45% 0px -45% 0px', threshold: [0, 0.5, 1] });
  stepEls.forEach(n => so.observe(n));
  ctx.onCleanup(() => so.disconnect());

  const onResize = () => layoutPins(view.api);
  window.addEventListener('resize', onResize);
  ctx.onCleanup(() => window.removeEventListener('resize', onResize));

  return { root, stage: viewport, view, get api() { return view.api; }, activate };
}
