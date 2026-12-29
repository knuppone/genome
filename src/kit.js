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

  let renderer, scene, camera, controls, ro, tipEl, clock;

  function build() {
    state.built = true;
    mount.querySelector('.ph')?.remove();
    renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
    renderer.setClearColor(opts.bg ?? PAL.bg, opts.alpha ? 0 : 1);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    mount.append(renderer.domElement);
    scene = new THREE.Scene();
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

    // default three-point lighting
    if (opts.lights !== false) {
      scene.add(new THREE.HemisphereLight(0xcfe6ff, 0x0a1118, 0.9));
      const key = new THREE.DirectionalLight(0xffffff, 2.1); key.position.set(4, 6, 8); scene.add(key);
      const fill = new THREE.DirectionalLight(0x8fc6ff, 0.75); fill.position.set(-7, -2, 4); scene.add(fill);
      const rim = new THREE.DirectionalLight(0xff9ad0, 0.6); rim.position.set(0, 3, -9); scene.add(rim);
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
    api.setHome();

    ro = new ResizeObserver(resize); ro.observe(mount);
    resize();
  }

  function resize() {
    if (!renderer) return;
    const r = mount.getBoundingClientRect();
    if (!r.width || !r.height) return;
    renderer.setSize(r.width, r.height, false);
    camera.aspect = r.width / r.height;
    camera.updateProjectionMatrix();
    renderer.render(scene, camera);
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
      renderer.render(scene, camera);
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

export function mat(color, { rough = 0.38, metal = 0.08, emissive = 0, emissiveIntensity = 0.35, transparent = false, opacity = 1, flat = false } = {}) {
  if (flat) return new THREE.MeshBasicMaterial({ color, transparent, opacity });
  return new THREE.MeshStandardMaterial({
    color, roughness: rough, metalness: metal,
    emissive: emissive || color, emissiveIntensity: emissive ? emissiveIntensity : 0.06,
    transparent, opacity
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
