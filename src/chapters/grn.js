import {
  el, fig, makeViewer, fitView, slider, segmented, toggle, button, readout,
  canvas2d, quiz, rng, gauss, mat, label, PAL, THREE
} from '../kit.js';

/* ------------------------------------------------------------- helpers */
function loopWhileVisible(ctx, node, fn) {
  let raf = 0, last = 0, on = false, paused = false;
  const frame = t => {
    raf = requestAnimationFrame(frame);
    const dt = last ? Math.min(0.05, (t - last) / 1000) : 0;
    last = t;
    if (!paused) fn(dt);
  };
  const io = new IntersectionObserver(es => {
    const vis = es[es.length - 1].isIntersecting;
    if (vis && !on) { on = true; last = 0; raf = requestAnimationFrame(frame); }
    else if (!vis && on) { on = false; cancelAnimationFrame(raf); }
  }, { rootMargin: '150px' });
  io.observe(node);
  ctx.onCleanup(() => { io.disconnect(); cancelAnimationFrame(raf); });
  return { pause: v => { paused = v; }, get paused() { return paused; } };
}

const GENE_COL = [PAL.accent, PAL.accent2, PAL.warn, PAL.accent3, '#c678ff'];
/* the ridge colour: a saturated pink plateau swamped the valleys, which are the
   part of the surface the reader is meant to look at */
const RIDGE_COL = '#7d6ba8';
const GENE_NAME = ['A', 'B', 'C', 'D', 'E'];

/* Hill functions: shared by every simulation on the page */
const heroMat = c => mat(c, { rough: 0.3, metal: 0.04, physical: true, clearcoat: 0.55 });

const act = (x, K, n) => Math.pow(x, n) / (Math.pow(K, n) + Math.pow(x, n));
const rep = (x, K, n) => Math.pow(K, n) / (Math.pow(K, n) + Math.pow(x, n));

export default {
  title: 'Regulatory networks',
  lede: 'Transcription factors are themselves encoded by genes, so the genome wires itself into a feedback system. That circuit — not the gene list — is what makes a liver cell a liver cell, keeps it one after the signal that made it has gone, and makes reprogramming possible at all.',
  questions: ['Why do the same motifs recur?', 'How does a cell remember without changing DNA?', 'What is a cell type, dynamically?', 'Why is network inference so hard?'],

  async render(root, ctx) {

    /* ============================================== 1. motifs + editor */
    const s1 = el('section', { class: 'band' });
    const w1 = el('div', { class: 'wrap' });
    s1.append(w1);
    w1.append(el('div', { class: 'prose' },
      el('h2', { text: 'A handful of circuits, used everywhere' }),
      el('p', { html: 'Map which transcription factor regulates which gene and you get a directed graph. Counting small subgraphs in that graph — against the null of randomly rewired networks with the same degrees — shows that a few patterns appear far more often than chance. Uri Alon\'s group called these <strong>network motifs</strong>, and the reason they recur is that each one performs a function that organisms repeatedly need.' }),
      el('p', { html: '<strong>Negative autoregulation</strong> — a repressor that represses its own gene — is the commonest motif in <em>E. coli</em>. It does two useful things: it speeds up the approach to steady state (the gene is driven hard until it accumulates, then throttles itself) and it buffers variation in production rate, lowering expression noise. <strong>Positive autoregulation</strong> does the opposite: it slows the response and, if cooperative, makes the gene bistable, which is the basis of memory.' }),
      el('p', { html: 'The <strong>feed-forward loop</strong>, where X regulates Y and both regulate Z, comes in eight sign combinations, of which two dominate. The coherent FFL with AND logic is a <em>persistence detector</em>: because Z needs both X and Y, and Y takes time to accumulate, a brief pulse of X produces nothing while a sustained signal produces a response. The incoherent FFL, where X activates Z and also activates a repressor of Z, is a <em>pulse generator</em> and accelerator: Z rises, then gets shut down by its own upstream activator\'s second arm.' })));

    const f1 = fig({
      title: 'Build a circuit and watch it run',
      hint: 'click matrix cells to wire genes · presets below',
      legend: [[PAL.accent, 'activation'], [PAL.accent2, 'repression'], [PAL.ink3, 'no edge']],
      aspect: '16/8',
      note: 'Ordinary differential equations integrated live: dxᵢ/dt = basal + α·Πⱼ Hill(xⱼ) − xᵢ, with inputs combined multiplicatively (AND-like) and Hill coefficient n set by the slider. Concentrations are in arbitrary units; one time unit is one protein lifetime, which in a bacterium is a cell generation and in a mammalian cell a few hours.'
    });
    w1.append(f1.root);

    const NG = 4;
    /* M[reg][target] ∈ {0:none, 1:activate, -1:repress} */
    let M = Array.from({ length: NG }, () => new Array(NG).fill(0));
    const X0 = () => [0.85, 0.2, 0.05, 0.05];
    let X = X0();
    let Kd = 0.5, hillN = 2, alpha = 1.6, input = 0, inputTarget = 0, simRunning = true, tNow = 0;
    const HIST = Array.from({ length: NG }, () => []);
    const HMAX = 420;

    let nSlider, aSlider;
    const PRESETS = {
      toggle: { n: 2.4, a: 2.4, m: [[0, -1, 0, 0], [-1, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0]], label: 'A and B repress each other: two stable states, and the cell stays in whichever one it was pushed into.' },
      repressilator: { n: 3, a: 6, m: [[0, -1, 0, 0], [0, 0, -1, 0], [-1, 0, 0, 0], [0, 0, 0, 0]], label: 'A ⊣ B ⊣ C ⊣ A — the synthetic oscillator Elowitz and Leibler built in 2000. An odd repression loop has only one steady state, and when cooperativity and repression are strong enough that state is unstable — so the system cannot settle. But a loop alone is not sufficient: drag the Hill coefficient below about 2.4 and the steady state becomes stable again and the oscillation dies. Strong cooperativity and strong repression are what keep the ring turning.' },
      cffl: { n: 2.4, a: 2.2, m: [[0, 1, 1, 0], [0, 0, 1, 0], [0, 0, 0, 0], [0, 0, 0, 0]], label: 'Coherent feed-forward loop with AND logic: pulse the input and C stays silent; hold the input and C switches on. A persistence detector that filters noise.' },
      iffl: { n: 2.4, a: 2.2, m: [[0, 1, 1, 0], [0, 0, -1, 0], [0, 0, 0, 0], [0, 0, 0, 0]], label: 'Incoherent feed-forward loop: A turns C on directly and turns on B, which turns C off. The result is a pulse — the circuit responds to change rather than level.' },
      cascade: { n: 2, a: 1.8, m: [[0, 1, 0, 0], [0, 0, 1, 0], [0, 0, 0, 1], [0, 0, 0, 0]], label: 'A plain cascade. Each step adds delay and sharpens the response; four Hill steps in series behave much more switch-like than one.' },
      autorep: { n: 2, a: 2.4, m: [[-1, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0]], label: 'Negative autoregulation: A represses itself. Compare its rise time against a gene with no feedback — it reaches steady state faster and varies less.' }
    };
    function setPreset(k) {
      const P = PRESETS[k];
      M = P.m.map(r => r.slice());
      if (P.n) { hillN = P.n; nSlider && nSlider.set(P.n); }
      if (P.a) { alpha = P.a; aSlider && aSlider.set(P.a); }
      X = X0();
      HIST.forEach(h => h.length = 0);
      tNow = 0;
      presetNote.textContent = PRESETS[k].label;
      matrixUI.refresh();
      rebuildEdges();
    }

    function derivative(x) {
      const d = new Array(NG);
      for (let i = 0; i < NG; i++) {
        let prod = 1, has = false;
        for (let j = 0; j < NG; j++) {
          if (M[j][i] === 1) { prod *= act(x[j], Kd, hillN); has = true; }
          else if (M[j][i] === -1) { prod *= rep(x[j], Kd, hillN); has = true; }
        }
        const basal = has ? 0.02 : 0.05;
        d[i] = basal + alpha * (has ? prod : 0) + (i === inputTarget ? input : 0) - x[i];
      }
      return d;
    }
    function stepSim(dt) {
      const sub = 6, h = dt / sub;
      for (let s = 0; s < sub; s++) {
        const d = derivative(X);
        for (let i = 0; i < NG; i++) X[i] = Math.max(0, X[i] + h * d[i]);
      }
      tNow += dt;
      for (let i = 0; i < NG; i++) {
        HIST[i].push(X[i]);
        if (HIST[i].length > HMAX) HIST[i].shift();
      }
    }

    /* --- 3D graph --- */
    let nodeMeshes = [], edgeGroup = null, graphRoot = null;
    const nodePos = i => {
      const a = -Math.PI / 2 + i * 2 * Math.PI / NG;
      return new THREE.Vector3(Math.cos(a) * 5.2, Math.sin(a) * 5.2, 0);
    };
    function rebuildEdges() {
      if (!edgeGroup) return;
      [...edgeGroup.children].forEach(c => {
        c.geometry?.dispose?.(); c.material?.dispose?.();
        edgeGroup.remove(c);
      });
      for (let a = 0; a < NG; a++) for (let b = 0; b < NG; b++) {
        const s = M[a][b];
        if (!s) continue;
        const col = s > 0 ? PAL.accent : PAL.accent2;
        if (a === b) {
          const p = nodePos(a);
          const torus = new THREE.Mesh(new THREE.TorusGeometry(1.25, 0.16, 14, 40), heroMat(col));
          torus.position.copy(p).multiplyScalar(1.28);
          torus.lookAt(0, 0, 0);
          edgeGroup.add(torus);
          const tip = new THREE.Mesh(
            s > 0 ? new THREE.ConeGeometry(0.36, 0.72, 20) : new THREE.CapsuleGeometry(0.13, 0.78, 5, 14).rotateZ(Math.PI / 2),
            heroMat(col));
          tip.position.copy(p).multiplyScalar(1.1);
          edgeGroup.add(tip);
          continue;
        }
        const pa = nodePos(a), pb = nodePos(b);
        const dir = new THREE.Vector3().subVectors(pb, pa);
        const len = dir.length() - 2.3;
        const start = pa.clone().add(dir.clone().normalize().multiplyScalar(1.15));
        const shaft = new THREE.Mesh(new THREE.CapsuleGeometry(0.13, Math.max(0.05, len - 0.26), 5, 16), heroMat(col));
        shaft.position.copy(start).add(dir.clone().normalize().multiplyScalar(len / 2));
        shaft.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.clone().normalize());
        edgeGroup.add(shaft);
        const head = s > 0
          ? new THREE.Mesh(new THREE.ConeGeometry(0.36, 0.74, 20), heroMat(col))
          : new THREE.Mesh(new THREE.CapsuleGeometry(0.15, 0.85, 5, 14).rotateZ(Math.PI / 2), heroMat(col));
        head.position.copy(start).add(dir.clone().normalize().multiplyScalar(len - 0.2));
        head.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.clone().normalize());
        edgeGroup.add(head);
      }
    }

    const view1 = makeViewer(ctx, f1.stage, {
      camera: [0, 0, 20], fov: 40,
      build(api) {
        graphRoot = new THREE.Group();
        edgeGroup = new THREE.Group();
        graphRoot.add(edgeGroup);
        const geo = new THREE.SphereGeometry(1.15, 40, 28);
        for (let i = 0; i < NG; i++) {
          const m = new THREE.Mesh(geo, mat(GENE_COL[i], { rough: 0.28, metal: 0.04, physical: true, clearcoat: 0.6 }));
          m.position.copy(nodePos(i));
          graphRoot.add(m);
          nodeMeshes.push(m);
          const l = label(GENE_NAME[i], { color: '#06100e', size: 1.1, weight: 800 });
          l.position.copy(nodePos(i)).add(new THREE.Vector3(0, 0, 1.3));
          graphRoot.add(l);
        }
        api.scene.add(graphRoot);
        setPreset('repressilator');
        fitView(api, 14.6, 14.6, 1.02);
      },
      tick(api, dt) {
        if (simRunning) stepSim(Math.min(0.05, dt) * 1.6);
        for (let i = 0; i < NG; i++) {
          const v = Math.min(1.4, X[i]);
          nodeMeshes[i].material.emissiveIntensity = 0.05 + v * 0.34;
          nodeMeshes[i].scale.setScalar(0.72 + v * 0.42);
        }
        traces.render();
      }
    });

    /* traces canvas, inserted between the viewer and the controls */
    const traceBox = el('div', { style: 'height:150px;border-top:1px solid var(--line);background:var(--bg)' });
    f1.root.insertBefore(traceBox, f1.controls);
    const traces = canvas2d(ctx, traceBox, (c, w, h) => {
      c.fillStyle = '#070a0e'; c.fillRect(0, 0, w, h);
      const pad = 30;
      const maxV = Math.max(1.2, ...HIST.flat().slice(-800));
      c.strokeStyle = '#1e2832'; c.lineWidth = 1;
      c.beginPath(); c.moveTo(pad, h - 18); c.lineTo(w - 8, h - 18); c.stroke();
      HIST.forEach((hs, i) => {
        if (!hs.length) return;
        c.strokeStyle = GENE_COL[i]; c.lineWidth = 1.8;
        c.beginPath();
        hs.forEach((v, k) => {
          const Xp = pad + (k / HMAX) * (w - pad - 8);
          const Yp = (h - 18) - (v / maxV) * (h - 30);
          k ? c.lineTo(Xp, Yp) : c.moveTo(Xp, Yp);
        });
        c.stroke();
        c.fillStyle = GENE_COL[i];
        c.font = "600 11px 'IBM Plex Mono', monospace";
        c.fillText(GENE_NAME[i], 8, 16 + i * 13);
      });
      c.fillStyle = PAL.ink3; c.font = "500 10px 'IBM Plex Mono', monospace";
      c.fillText('time →', w - 50, h - 5);
    });

    const presetNote = el('p', { class: 'fig-note', style: 'border-top:1px solid var(--line);margin:0' });
    f1.root.append(presetNote);

    /* matrix editor */
    const matrixUI = (() => {
      const wrap = el('div', { class: 'ctl', style: 'min-width:220px' },
        el('span', { class: 'lab', text: 'Regulator (row) → target (column)' }));
      const grid = el('div', { style: `display:grid;grid-template-columns:auto repeat(${NG},1fr);gap:3px;max-width:230px` });
      wrap.append(grid);
      grid.append(el('span'));
      for (let b = 0; b < NG; b++) grid.append(el('span', { style: `font:700 11px var(--mono);color:${GENE_COL[b]};text-align:center`, text: GENE_NAME[b] }));
      const cells = [];
      for (let a = 0; a < NG; a++) {
        grid.append(el('span', { style: `font:700 11px var(--mono);color:${GENE_COL[a]};align-self:center`, text: GENE_NAME[a] }));
        for (let b = 0; b < NG; b++) {
          const btn = el('button', {
            type: 'button',
            style: 'height:28px;border-radius:6px;border:1px solid var(--line-2);background:var(--panel);cursor:pointer;font:600 13px var(--mono);color:var(--ink-3)'
          });
          btn.addEventListener('click', () => {
            M[a][b] = M[a][b] === 0 ? 1 : M[a][b] === 1 ? -1 : 0;
            matrixUI.refresh(); rebuildEdges();
          });
          cells.push({ btn, a, b });
          grid.append(btn);
        }
      }
      wrap.refresh = () => cells.forEach(({ btn, a, b }) => {
        const v = M[a][b];
        btn.textContent = v === 1 ? '→' : v === -1 ? '⊣' : '·';
        btn.style.color = v === 1 ? PAL.accent : v === -1 ? PAL.accent2 : PAL.ink3;
        btn.style.borderColor = v ? (v === 1 ? PAL.accent : PAL.accent2) : 'var(--line-2)';
      });
      return wrap;
    })();

    nSlider = slider({ label: 'Hill coefficient n', min: 1, max: 4, step: 0.1, value: 3, format: v => v.toFixed(1), oninput: v => { hillN = v; } });
    aSlider = slider({ label: 'Max production α', min: 0.4, max: 10, step: 0.1, value: 6, format: v => v.toFixed(1), oninput: v => { alpha = v; } });

    f1.controls.append(
      matrixUI,
      el('div', { class: 'ctl' }, el('span', { class: 'lab', text: 'Preset circuits' }),
        el('div', { class: 'btn-row' },
          [['toggle', 'Toggle switch'], ['repressilator', 'Repressilator'], ['cffl', 'Coherent FFL'],
          ['iffl', 'Incoherent FFL'], ['cascade', 'Cascade'], ['autorep', 'Autorepression']]
            .map(([k, t]) => button(t, () => setPreset(k))))),
      nSlider, aSlider,
      el('div', { class: 'ctl' }, el('span', { class: 'lab', text: 'External input' }),
        el('div', { class: 'btn-row' },
          button('Pulse A', () => { inputTarget = 0; input = 2.6; setTimeout(() => { input = 0; }, 700); }, { primary: true }),
          button('Pulse B', () => { inputTarget = 1; input = 2.6; setTimeout(() => { input = 0; }, 700); }),
          button('Hold A', function () {
            inputTarget = 0;
            input = input ? 0 : 2.6;
            this.textContent = input ? 'Release' : 'Hold A';
          }),
          button('Reset state', () => { X = X0(); HIST.forEach(h => h.length = 0); }))));

    /* ============================================== 2. bistability */
    const s2 = el('section', { class: 'band', style: 'padding-top:0' });
    const w2 = el('div', { class: 'wrap' });
    s2.append(w2);
    w2.append(el('div', { class: 'prose' },
      el('h2', { text: 'Memory without changing the DNA' }),
      el('p', { html: 'Load the toggle switch above, pulse the input, and A wins. Release the input and A stays won. Nothing in the genome changed; the circuit simply has two stable fixed points and the pulse moved the state from one basin to the other. This is the cleanest answer to a question that confuses people for years: how can a liver cell and a neuron share a genome and stay different through decades of divisions?' }),
      el('p', { html: 'The condition is <strong>cooperativity</strong>. With Hill coefficient n = 1 the mutual-repression system has a single stable state and no memory — set the slider in the circuit figure to 1 and the switch stops switching. With n ≥ 2 (dimeric repressors, multiple binding sites, nucleosome-mediated cooperativity) the system becomes bistable over a range of input, and that range is the <strong>hysteresis loop</strong> below. Ramp the input up and the system flips late; ramp back down and it flips late again, at a lower value. The gap between the two flips is the memory.' })));

    const f2 = fig({
      title: 'Hysteresis in a mutual-repression switch',
      hint: 'raise the cooperativity until the loop opens',
      aspect: '16/7',
      note: 'The input is ramped slowly up and then down while the two-gene system is integrated to quasi-steady state at each step; the plotted value is gene A. Gene B is given 1.8× the repressor strength of A, so that with no input the circuit has a single OFF state — otherwise the switch would simply stay wherever it started and there would be no loop to see. A gap between the two curves means the state depends on history. At n = 1 the loop closes and the circuit forgets.'
    });
    w2.append(f2.root);

    let hN = 2.4, hAlpha = 1.8;
    const B_BIAS = 1.8;   // B is the stronger repressor, so OFF is the only state at zero input
    const c2 = canvas2d(ctx, f2.stage, (c, w, h) => {
      const pad = { l: 48, r: 18, t: 18, b: 34 };
      const W2 = Math.max(40, w - pad.l - pad.r), H2 = Math.max(40, h - pad.t - pad.b);
      const sMax = 2.4, vMax = 2.6;
      const px = s => pad.l + (s / sMax) * W2;
      const py = v => pad.t + H2 * (1 - v / vMax);
      c.fillStyle = '#070a0e'; c.fillRect(0, 0, w, h);
      c.strokeStyle = '#1e2832';
      for (let v = 0; v <= vMax; v += 0.5) {
        c.beginPath(); c.moveTo(pad.l, py(v)); c.lineTo(pad.l + W2, py(v)); c.stroke();
      }
      c.fillStyle = PAL.ink3; c.font = "500 10.5px 'IBM Plex Mono', monospace";
      c.textAlign = 'right';
      for (let v = 0; v <= vMax; v += 1) c.fillText(v.toFixed(0), pad.l - 6, py(v) + 3);
      c.textAlign = 'center';
      for (let s = 0; s <= sMax; s += 0.5) c.fillText(s.toFixed(1), px(s), h - 14);
      c.fillText('input (induction of A)', pad.l + W2 / 2, h - 2);
      c.save(); c.translate(14, pad.t + H2 / 2); c.rotate(-Math.PI / 2);
      c.fillText('gene A level', 0, 0); c.restore();

      // ramp up then down, integrating to quasi-steady state
      const run = dirUp => {
        let a = dirUp ? 0.05 : 2.4, b = dirUp ? 2.4 : 0.05;
        const pts = [];
        const steps = 120;
        for (let k = 0; k <= steps; k++) {
          const s = dirUp ? (k / steps) * sMax : sMax - (k / steps) * sMax;
          for (let it = 0; it < 400; it++) {
            const da = 0.05 + hAlpha * rep(b, 0.6, hN) + s - a;
            const db = 0.05 + hAlpha * B_BIAS * rep(a, 0.6, hN) - b;
            a = Math.max(0, a + 0.05 * da);
            b = Math.max(0, b + 0.05 * db);
          }
          pts.push([s, a]);
        }
        return pts;
      };
      [[run(true), PAL.accent, 'input rising'], [run(false), PAL.accent2, 'input falling']].forEach(([pts, col, lab], i) => {
        c.strokeStyle = col; c.lineWidth = 2.4;
        c.beginPath();
        pts.forEach(([s, a], k) => { const Xp = px(s), Yp = py(Math.min(vMax, a)); k ? c.lineTo(Xp, Yp) : c.moveTo(Xp, Yp); });
        c.stroke();
        c.fillStyle = col; c.textAlign = 'left'; c.font = "600 11px 'IBM Plex Mono', monospace";
        c.fillText(lab, pad.l + 10, pad.t + 14 + i * 15);
      });
      const up = run(true), down = run(false);
      const flipUp = up.find(([, a]) => a > 1.2);
      const flipDown = down.find(([, a]) => a < 1.2);
      out2.set(hN <= 1.05
        ? 'n = 1 → single stable state, no memory'
        : `switches ON at input ≈ ${flipUp ? flipUp[0].toFixed(2) : '—'}\nswitches OFF at input ≈ ${flipDown ? flipDown[0].toFixed(2) : '—'}`);
    });
    const out2 = readout();
    f2.stage.append(el('div', { class: 'overlay', style: 'inset:10px 10px auto auto' }, out2));
    f2.controls.append(
      slider({ label: 'Cooperativity n', min: 1, max: 4, step: 0.1, value: 2.4, format: v => v.toFixed(1), oninput: v => { hN = v; c2.render(); } }),
      slider({ label: 'Repressor strength α (gene A)', min: 0.8, max: 3, step: 0.05, value: 1.8, format: v => v.toFixed(2), oninput: v => { hAlpha = v; c2.render(); } }));

    /* ========================================= 3. Waddington landscape */
    const s3 = el('section', { class: 'band', style: 'padding-top:0' });
    const w3 = el('div', { class: 'wrap' });
    s3.append(w3);
    w3.append(el('div', { class: 'prose' },
      el('h2', { text: 'Cell types are attractors' }),
      el('p', { html: 'Conrad Waddington drew development in 1957 as a ball rolling down a landscape of branching valleys. The picture survived because the dynamical version of it is correct: a regulatory network with many genes has a state space, that space contains <strong>attractors</strong>, and a cell type is a basin of attraction rather than a point. Perturb a cell a little and it returns; perturb it past a ridge and it falls somewhere else and stays.' }),
      el('p', { html: 'The surface below is not drawn by hand. The two-gene switch is simulated with noise many thousands of times, the time the system spends in each region of state space is histogrammed, and the height is −log of that occupancy. That is a <em>quasi-potential</em>: valleys are states the system occupies often, ridges are states it passes through rarely. Tilt the landscape with the induction slider and watch one valley deepen and the other disappear — that is differentiation, and running it backwards is reprogramming.' }),
      el('p', { html: 'Yamanaka\'s four factors work exactly this way. Forcing expression of OCT4, SOX2, KLF4 and MYC does not rewrite the genome; it deforms the landscape until the differentiated attractor is no longer stable and the cell rolls back up into the pluripotent basin. The low efficiency of reprogramming reflects how improbable the uphill path is. The same geometry explains why the clusters you will see in <em>Single cells</em> are discrete: cells pile up in valleys and are rarely caught on the ridges between them.' })));

    const f3 = fig({
      title: 'A landscape computed from the dynamics',
      hint: 'floor axes are gene A and gene B · height is −log occupancy · drop a cell, tilt the landscape',
      legend: [[PAL.accent, 'valley (occupied often)'], ['#5f8fd6', 'slope'], [RIDGE_COL, 'ridge (rarely occupied)'], [PAL.warn, 'a cell']],
      aspect: '16/9',
      note: 'Quasi-potential of the two-gene mutual-repression switch, computed in your browser: 320 Langevin trajectories of 700 steps each are histogrammed on a 48×48 grid of (A,B) and the surface is −log(occupancy + ε) after smoothing, so the slopes show the paths the dynamics actually take. It is a visualisation of where the dynamics dwell, not a thermodynamic free energy — real regulatory networks are not gradient systems, which is the standard caveat on every Waddington picture.'
    });
    w3.append(f3.root);

    const LN = 48, LMAX = 2.6;
    let tilt = 0, lnoise = 0.09, Ufield = new Float32Array(LN * LN);
    function computeLandscape() {
      const occ = new Float32Array(LN * LN);
      const r = rng(17);
      const nA = 2.6;
      for (let p = 0; p < 320; p++) {
        let a = r() * LMAX, b = r() * LMAX;
        for (let s = 0; s < 700; s++) {
          const da = 0.05 + 2.2 * rep(b, 0.6, nA) + tilt - a;
          const db = 0.05 + 2.2 * rep(a, 0.6, nA) - b;
          a = Math.max(0, Math.min(LMAX, a + 0.06 * da + lnoise * gauss(r) * 0.25));
          b = Math.max(0, Math.min(LMAX, b + 0.06 * db + lnoise * gauss(r) * 0.25));
          const i = Math.min(LN - 1, Math.floor(a / LMAX * LN));
          const j = Math.min(LN - 1, Math.floor(b / LMAX * LN));
          occ[j * LN + i] += 1;
        }
      }
      // blur the occupancy before taking the log: smoother, and less dominated
      // by the two or three cells the trajectories sit in longest
      let O = occ;
      for (let pass = 0; pass < 3; pass++) {
        const B = new Float32Array(LN * LN);
        for (let j = 0; j < LN; j++) for (let i = 0; i < LN; i++) {
          let sum = 0, n = 0;
          for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) {
            const I = i + di, J = j + dj;
            if (I < 0 || I >= LN || J < 0 || J >= LN) continue;
            sum += O[J * LN + I]; n++;
          }
          B[j * LN + i] = sum / n;
        }
        O = B;
      }
      let total = 0;
      for (const v of O) total += v;
      const U = new Float32Array(LN * LN);
      let mn = Infinity;
      for (let i = 0; i < LN * LN; i++) {
        U[i] = -Math.log(O[i] / Math.max(1e-9, total) + 2e-4);
        if (U[i] < mn) mn = U[i];
      }
      const span = 5.6;
      for (let i = 0; i < LN * LN; i++) U[i] = Math.min(1, (U[i] - mn) / span);
      Ufield = U;
    }
    const Uat = (a, b) => {
      const i = Math.max(0, Math.min(LN - 1, Math.floor(a / LMAX * LN)));
      const j = Math.max(0, Math.min(LN - 1, Math.floor(b / LMAX * LN)));
      return Ufield[j * LN + i];
    };

    let surface = null, ball = null, ballState = { a: 0.2, b: 2.2 };
    const SCALE = 10 / LMAX, HEIGHT = 5.5;
    function refreshSurface() {
      if (!surface) return;
      const pos = surface.geometry.attributes.position;
      const col = surface.geometry.attributes.color;
      const cA = new THREE.Color(PAL.accent), cM = new THREE.Color('#5f8fd6'),
        cB = new THREE.Color(RIDGE_COL), c = new THREE.Color();
      for (let j = 0; j < LN; j++) for (let i = 0; i < LN; i++) {
        const k = j * LN + i;
        const u = Ufield[k];
        pos.setXYZ(k, (i / (LN - 1) - 0.5) * 10, u * HEIGHT, (j / (LN - 1) - 0.5) * 10);
        /* three stops: a two-stop ramp spent almost all of its range on the
           plateau and left the valleys indistinguishable from the slopes */
        if (u < 0.5) c.copy(cA).lerp(cM, u / 0.5);
        else c.copy(cM).lerp(cB, (u - 0.5) / 0.5);
        col.setXYZ(k, c.r, c.g, c.b);
      }
      pos.needsUpdate = true; col.needsUpdate = true;
      surface.geometry.computeVertexNormals();
    }
    const view3 = makeViewer(ctx, f3.stage, {
      camera: [0, 9, 15], fov: 38,
      build(api) {
        const geo = new THREE.BufferGeometry();
        const verts = new Float32Array(LN * LN * 3), cols = new Float32Array(LN * LN * 3);
        const idx = [];
        for (let j = 0; j < LN - 1; j++) for (let i = 0; i < LN - 1; i++) {
          const a = j * LN + i, b = a + 1, c2 = a + LN, d = c2 + 1;
          idx.push(a, c2, b, b, c2, d);
        }
        geo.setAttribute('position', new THREE.BufferAttribute(verts, 3));
        geo.setAttribute('color', new THREE.BufferAttribute(cols, 3));
        geo.setIndex(idx);
        surface = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({
          vertexColors: true, roughness: 0.55, metalness: 0.05, side: THREE.DoubleSide,
          flatShading: false
        }));
        api.scene.add(surface);
        const wire = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color: 0x0b1016, wireframe: true, transparent: true, opacity: 0.18 }));
        api.scene.add(wire);
        ball = new THREE.Mesh(new THREE.SphereGeometry(0.46, 28, 20),
          mat(PAL.warn, { rough: 0.22, metal: 0.04, physical: true, clearcoat: 0.6, emissive: PAL.warn, emissiveIntensity: 0.6 }));
        api.scene.add(ball);
        computeLandscape(); refreshSurface();
        fitView(api, 10.6, 11.4, 1.0);
        const d0 = api.camera.position.z;
        api.camera.position.set(d0 * 0.60, d0 * 0.62, d0 * 0.60);
        api.controls.target.set(0, 2.2, 0);
        api.controls.update(); api.setHome();
      },
      tick(api, dt) {
        // the ball follows the real ODE, with its height read off the landscape
        const r2 = Math.random;
        for (let s = 0; s < 4; s++) {
          const { a, b } = ballState;
          const da = 0.05 + 2.2 * rep(b, 0.6, 2.6) + tilt - a;
          const db = 0.05 + 2.2 * rep(a, 0.6, 2.6) - b;
          ballState.a = Math.max(0, Math.min(LMAX, a + 0.05 * da + (r2() - 0.5) * lnoise * 0.12));
          ballState.b = Math.max(0, Math.min(LMAX, b + 0.05 * db + (r2() - 0.5) * lnoise * 0.12));
        }
        if (ball) {
          ball.position.set(
            (ballState.a / LMAX - 0.5) * 10,
            Uat(ballState.a, ballState.b) * HEIGHT + 0.34,
            (ballState.b / LMAX - 0.5) * 10);
        }
        out3.set(`A ${ballState.a.toFixed(2)}   B ${ballState.b.toFixed(2)}\n` +
          (ballState.a > ballState.b + 0.4 ? 'state: A-high' : ballState.b > ballState.a + 0.4 ? 'state: B-high' : 'state: on the ridge'));
      }
    });
    const out3 = readout();
    f3.stage.append(el('div', { class: 'overlay', style: 'inset:auto auto 10px 10px' }, out3));
    f3.controls.append(
      slider({
        label: 'Induction of A (landscape tilt)', min: 0, max: 1.6, step: 0.02, value: 0,
        format: v => v.toFixed(2),
        oninput: v => { tilt = v; computeLandscape(); refreshSurface(); }
      }),
      slider({
        label: 'Noise', min: 0.02, max: 0.3, step: 0.01, value: 0.09, format: v => v.toFixed(2),
        oninput: v => { lnoise = v; computeLandscape(); refreshSurface(); }
      }),
      el('div', { class: 'ctl' }, el('span', { class: 'lab', text: 'Place a cell' }),
        el('div', { class: 'btn-row' },
          button('Drop at A-high', () => { ballState = { a: 2.2, b: 0.1 }; }),
          button('Drop at B-high', () => { ballState = { a: 0.1, b: 2.2 }; }),
          button('Drop on the ridge', () => { ballState = { a: 1.1, b: 1.1 }; }, { primary: true }))));

    /* ================================================== 4. inference */
    const s4 = el('section', { class: 'band', style: 'padding-top:0' });
    const w4 = el('div', { class: 'wrap' });
    s4.append(w4);
    w4.append(el('div', { class: 'prose' },
      el('h2', { text: 'Why reading the network off the data is so hard' }),
      el('p', { html: 'Given thousands of expression profiles, can you recover the wiring? Mostly not, and the reasons are structural rather than statistical. Two genes driven by the same unmeasured regulator correlate perfectly while having no edge between them. Feedback makes cause and effect circular in a snapshot. Transcript level is a poor proxy for transcription-factor activity, which depends on localisation, phosphorylation and partners that no RNA measurement sees. And the number of candidate edges grows as the square of the number of genes while the number of informative samples does not.' }),
      el('p', { html: 'The figure makes the first of these concrete. Switch the hidden regulator on and A and B become strongly correlated with no edge between them; knock A down and B does not move, which is the signature observation that correlation alone cannot give you.' }),
      el('p', { html: 'This is why the field moved to <strong>perturbation</strong>. Pooled CRISPR screens with single-cell readout — Perturb-seq and its relatives — knock down thousands of genes, each in its own cells, and read the whole transcriptome of the result, turning the problem from correlation into a large set of small interventions. It remains hard: knocking down a hub perturbs everything, compensation hides effects, and the perturbation is chronic while real regulation is dynamic. But it is the only route that distinguishes a wire from a shared cause.' })));

    const f4 = fig({
      title: 'Correlation, confounding, and what a knockdown reveals',
      hint: 'toggle the hidden regulator, then knock A down',
      aspect: '16/7',
      note: 'Simulated expression for 200 cells (deterministic): a hidden regulator H drives both A and B when switched on; there is never a direct A→B edge. The knockdown holds A near zero and resamples. Correlation is Pearson r on the simulated values.'
    });
    w4.append(f4.root);
    let hidden = true, knockdown = false;
    const c4 = canvas2d(ctx, f4.stage, (c, w, h) => {
      const r = rng(23);
      const pts = [];
      for (let i = 0; i < 200; i++) {
        const H = hidden ? (r() < 0.5 ? 0.3 : 1.7) : 1.0;
        let A = H + gauss(r) * 0.22;
        const B = H + gauss(r) * 0.22;
        if (knockdown) A = 0.08 + Math.abs(gauss(r)) * 0.05;
        pts.push([Math.max(0, A), Math.max(0, B)]);
      }
      const mean = k => pts.reduce((s, p) => s + p[k], 0) / pts.length;
      const mA = mean(0), mB = mean(1);
      const cov = pts.reduce((s, p) => s + (p[0] - mA) * (p[1] - mB), 0);
      const vA = Math.sqrt(pts.reduce((s, p) => s + (p[0] - mA) ** 2, 0));
      const vB = Math.sqrt(pts.reduce((s, p) => s + (p[1] - mB) ** 2, 0));
      const rho = cov / Math.max(1e-9, vA * vB);
      const pad = 46, W2 = Math.max(40, w - pad - 20), H2 = Math.max(40, h - pad - 20);
      c.fillStyle = '#070a0e'; c.fillRect(0, 0, w, h);
      c.strokeStyle = '#1e2832'; c.strokeRect(pad, 14, W2, H2);
      /* an inset keeps the cloud of zeros off the axis line when A is knocked down */
      const VMAX = 2.6, IN = 0.04;
      const px = v => pad + (IN + (1 - 2 * IN) * Math.min(1, v / VMAX)) * W2;
      const py = v => 14 + H2 * (1 - IN - (1 - 2 * IN) * Math.min(1, v / VMAX));
      c.font = "500 11px 'IBM Plex Mono', monospace"; c.fillStyle = PAL.ink3;
      for (let v = 0; v <= VMAX; v += 0.5) {
        c.strokeStyle = '#131c25';
        c.beginPath(); c.moveTo(px(v), 14); c.lineTo(px(v), 14 + H2); c.stroke();
        c.beginPath(); c.moveTo(pad, py(v)); c.lineTo(pad + W2, py(v)); c.stroke();
        if (v % 1 === 0) {
          c.textAlign = 'center'; c.fillText(v.toFixed(0), px(v), 14 + H2 + 16);
          c.textAlign = 'right'; c.fillText(v.toFixed(0), pad - 6, py(v) + 4);
        }
      }
      pts.forEach(([a, b]) => {
        c.fillStyle = knockdown ? PAL.warn : PAL.accent3;
        c.globalAlpha = 0.65;
        c.beginPath();
        c.arc(px(a), py(b), 3.6, 0, 7);
        c.fill();
      });
      c.globalAlpha = 1;
      c.fillStyle = PAL.ink3; c.font = "500 11px 'IBM Plex Mono', monospace";
      c.textAlign = 'center'; c.fillText('gene A (expression, arbitrary units)', pad + W2 / 2, h - 6);
      c.save(); c.translate(14, 14 + H2 / 2); c.rotate(-Math.PI / 2); c.fillText('gene B', 0, 0); c.restore();
      out4.set(`Pearson r = ${rho.toFixed(2)}\n` +
        (knockdown ? 'A knocked down → B unchanged: no edge A→B'
          : hidden ? 'strong correlation, no edge between A and B' : 'no shared driver, no correlation'));
    });
    const out4 = readout();
    f4.stage.append(el('div', { class: 'overlay', style: 'inset:10px 10px auto auto' }, out4));
    f4.controls.append(
      el('div', { class: 'ctl' }, el('span', { class: 'lab', text: 'Experiment' }),
        toggle({ label: 'Hidden regulator H active', value: true, onchange: v => { hidden = v; c4.render(); } }),
        toggle({ label: 'Knock down gene A', value: false, onchange: v => { knockdown = v; c4.render(); } })));

    w4.append(el('div', { class: 'callout' },
      el('h4', { text: 'The through-line' }),
      el('p', { html: 'A genome is a set of rules; the rules form a dynamical system; the stable states of that system are cell types; development is the ordered traversal of those states; and disease is often a circuit sitting in the wrong basin rather than a broken gene. That framing is what lets <em>Cellular automata</em>, <em>Single cells</em> and <em>AlphaGenome</em> be chapters about the same object.' })));

    /* =========================================================== quiz */
    const s5 = el('section', { class: 'band', style: 'padding-top:0' });
    s5.append(el('div', { class: 'wrap' }, quiz(ctx, [
      {
        q: 'A toggle switch built with non-cooperative repressors (Hill n = 1) fails to hold its state. Why?',
        options: [
          'The repressors degrade too quickly',
          'Without cooperativity the mutual-repression system has a single stable fixed point, so there is no second state to stay in',
          'n = 1 makes the genes transcribe too slowly',
          'Noise always destroys bistability'
        ],
        answer: 1,
        why: 'Bistability needs the response curve to be steep enough for the two nullclines to cross three times. Cooperativity supplies that steepness — dimerising repressors, multiple operator sites, or nucleosome-mediated cooperation. It is also why synthetic-biology switches are built from cooperative repressors rather than any convenient one.'
      },
      {
        q: 'A coherent feed-forward loop with AND logic is best described as…',
        options: [
          'An oscillator',
          'A persistence detector that ignores brief input pulses but responds to sustained ones',
          'An amplifier',
          'A memory element'
        ],
        answer: 1,
        why: 'Z needs both X and the slowly accumulating Y, so short pulses of X die before Y arrives. The mirror-image circuit, the incoherent FFL, generates a pulse instead and speeds up the response. Both are over-represented in real networks because filtering noise and responding to change are things cells need constantly.'
      },
      {
        q: 'Genes A and B are tightly correlated across thousands of samples. Knocking down A leaves B unchanged. The most likely explanation is…',
        options: [
          'The knockdown failed',
          'A and B are both downstream of a shared regulator that was not measured',
          'B regulates A',
          'The correlation was a statistical artefact'
        ],
        answer: 1,
        why: 'Confounding by an unmeasured driver is the default explanation for correlation without an intervention effect, and it is endemic in expression data because transcription-factor activity is often invisible to RNA measurement. Note that B→A is not ruled out by this experiment alone — knocking down B is the test for that, which is exactly why perturbation screens perturb everything.'
      }
    ])));

    root.append(s1, s2, s3, s4, s5);
  }
};
