import {
  el, fig, makeViewer, fitView, slider, segmented, toggle, button, readout,
  canvas2d, quiz, rng, gauss, mat, PAL, BASE_COLOR, THREE
} from '../kit.js';

/* ---------------------------------------------------------------- helpers */
const BASES = ['A', 'C', 'G', 'T'];
const BI = { A: 0, C: 1, G: 2, T: 3 };

/* run fn(dt) on animation frames, only while `node` is on screen */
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

function oneHot(seq) {
  return [...seq].map(b => {
    const v = [0, 0, 0, 0];
    if (BI[b] !== undefined) v[BI[b]] = 1;
    return v;
  });
}

/* ------------------------------------------------------------------ page */
export default {
  title: 'Learning from sequence',
  lede: 'Every model in the next three chapters — AlphaFold, AlphaGenome, variant scorers, basecallers — is the same small set of ideas applied to a string of four letters. Here is that set, computed live rather than described, including the part most papers rush: how easily you can fool yourself about whether it worked.',
  questions: ['How does a model see DNA?', 'Why is a convolution filter a motif?', 'How does attention reach a megabase?', 'Why do genomic benchmarks leak?'],

  async render(root, ctx) {

    /* ====================================================== 1. encoding */
    const s1 = el('section', { class: 'band' });
    const w1 = el('div', { class: 'wrap' });
    s1.append(w1);
    w1.append(el('div', { class: 'prose' },
      el('h2', { text: 'A model never sees letters' }),
      el('p', { html: 'A neural network consumes numbers, so the first design decision in genomics is how to turn <span class="m">ACGT</span> into a tensor. The obvious choice — A=0, C=1, G=2, T=3 — is the wrong one, because it invents an ordering that the chemistry does not have: it tells the model that G sits between C and T, and that the distance from A to T is three times the distance from A to C. Gradient descent will happily exploit that fiction.' }),
      el('p', { html: 'The standard encoding is <strong>one-hot</strong>: a 4×L matrix where column <em>i</em> has a single 1 in the row of the base at position <em>i</em>. All four bases are then equidistant and the model has to learn any relationships itself. Unknown bases become all-zero columns, which is honest — they contribute nothing to any dot product — and soft columns (0.5/0.5) can represent a heterozygous site or a population frequency, which is how variant-effect pipelines feed both alleles through the same network.' }),
      el('p', { html: 'Two alternatives matter in practice. <strong>k-mer tokens</strong> (every 3–6 base word gets an index and a learned embedding) shorten the sequence and give the model a vocabulary, at the cost of blurring single-base changes — a bad trade if your question is "what does this SNV do". <strong>Byte-pair or learned tokenisers</strong>, borrowed from language models, have the same drawback. Most current genomic models therefore stay at single-base resolution and pay for it with depth.' }),
      el('h3', { text: 'Reverse-complement equivariance' }),
      el('p', { html: 'DNA is double-stranded, so a motif on the forward strand is the same physical object as its reverse complement on the other. A naive network has to learn both copies of every pattern, wasting capacity and producing the embarrassing result that the same locus scores differently depending on which strand you fed in. The fixes are real architecture: scan every filter in both orientations and take the maximum, tie the weights of a filter and its reverse complement, or simply average predictions over the sequence and its reverse complement at inference time. If a genomics model does not mention this, check it.' })));

    /* ============================================ 2. convolution figure */
    const SEQLEN = 40;
    const MOTIF = 'GATAAG';
    const baseSeq = (() => {
      const r = rng(7);
      const a = [];
      for (let i = 0; i < SEQLEN; i++) a.push(BASES[Math.floor(r() * 4)]);
      [8, 27].forEach(p => [...MOTIF].forEach((b, k) => { a[p + k] = b; }));
      return a.join('');
    })();

    const FW = 6;                       // filter width
    const PRESETS = {
      motif: () => {                    // a PWM-like filter for GATAAG
        const W = Array.from({ length: FW }, () => [0, 0, 0, 0]);
        [...MOTIF].forEach((b, k) => { W[k] = [-0.5, -0.5, -0.5, -0.5]; W[k][BI[b]] = 1.5; });
        return W;
      },
      cpg: () => Array.from({ length: FW }, (_, k) => {
        const v = [-0.3, -0.3, -0.3, -0.3];
        v[k % 2 === 0 ? BI.C : BI.G] = 1.2;
        return v;
      }),
      flat: () => Array.from({ length: FW }, () => [0.25, 0.25, 0.25, 0.25]),
      random: () => { const r = rng(42); return Array.from({ length: FW }, () => [0, 1, 2, 3].map(() => +(gauss(r) * 0.7).toFixed(2))); }
    };
    let W = PRESETS.motif();
    let relu = true, pool = false, sliding = true, pos = 0;

    const s2 = el('section', { class: 'band', style: 'padding-top:0' });
    const w2 = el('div', { class: 'wrap' });
    s2.append(w2);
    w2.append(el('div', { class: 'prose' },
      el('h2', { text: 'A convolution filter is a position weight matrix' }),
      el('p', { html: 'This is the single most useful equivalence in the field. A 1D convolution over a one-hot sequence takes a small 4×w weight matrix, lines it up at every position, multiplies element-wise and sums. A <strong>position weight matrix</strong> — the thing a motif database stores for a transcription factor — does exactly the same arithmetic with log-odds scores. A convolutional layer is therefore a bank of motif scanners whose motifs are learned from data rather than curated, and the activation track it produces is a binding-score track along the sequence.' }),
      el('p', { html: 'Edit the filter below and watch where it fires. Set it to the GATAAG consensus and the activation spikes exactly at the two planted sites; flatten it and the track goes featureless, because a filter that likes every base discriminates nothing. That is also why the first convolutional layer of a trained genomics model can be read out as a motif set and compared against JASPAR — and why doing so is the standard first sanity check that the model learned biology rather than an artefact.' })));

    const f1 = fig({
      title: 'Convolution over a one-hot sequence',
      hint: 'click filter cells to change weights · drag to orbit',
      aspect: '16/8',
      legend: [[PAL.A, 'A'], [PAL.C, 'C'], [PAL.G, 'G'], [PAL.T, 'T'], [PAL.accent, 'activation'], [PAL.accent2, 'filter window']],
      note: 'A single filter of width 6 scanning a 40-base sequence with two planted <span class="m">GATAAG</span> sites (positions 9 and 28). Bars below the matrix are the raw dot product at each offset; with ReLU on, negatives are clipped to zero. Real models run hundreds of filters in parallel and stack layers on top of the result.'
    });
    w2.append(f1.root);

    let instMat = null, bars = null, windowBox = null, barGeo = null;
    const acts = [];
    const activation = p => {
      let s = 0;
      for (let k = 0; k < FW; k++) {
        const b = BI[baseSeq[p + k]];
        if (b !== undefined) s += W[k][b];
      }
      return s;
    };
    function recompute() {
      acts.length = 0;
      for (let p = 0; p + FW <= SEQLEN; p++) acts.push(activation(p));
      drawBars();
      filterGrid.refresh();
      const peak = Math.max(...acts);
      const at = acts.indexOf(peak);
      out1.set(`filter width ${FW} · ${acts.length} offsets scanned\npeak ${peak.toFixed(2)} at position ${at + 1}` +
        (pool ? `\nmax-pool(4) → ${Math.ceil(acts.length / 4)} values` : ''));
    }

    const CELL = 1.0, GAP = 0.12, STEP = CELL + GAP, BASE_Y = -6.2;
    function drawBars() {
      if (!bars) return;
      const vals = acts.map(v => relu ? Math.max(0, v) : v);
      const shown = pool
        ? vals.map((_, i) => i % 4 === 0 ? Math.max(...vals.slice(i, i + 4)) : null)
        : vals;
      const scale = 3.4 / Math.max(1, ...vals.map(Math.abs));
      bars.children.forEach((m, i) => {
        const v = shown[i];
        if (v == null) { m.visible = false; return; }
        m.visible = true;
        const hgt = Math.max(0.04, Math.abs(v) * scale);
        m.scale.set(pool ? 3.4 : 0.8, hgt, 0.8);
        m.position.y = BASE_Y - (v < 0 ? hgt / 2 : -hgt / 2);
        m.material.color.set(v >= 0 ? (v > 2 ? PAL.accent : PAL.accent3) : PAL.accent2);
        m.material.emissive.set(v > 2 ? PAL.accent : 0x000000);
        m.material.emissiveIntensity = v > 2 ? 0.5 : 0;
      });
    }

    const view1 = makeViewer(ctx, f1.stage, {
      camera: [0, 0, 40], noPan: false,
      build(api) {
        const g = new THREE.Group();
        const cellGeo = new THREE.BoxGeometry(CELL, CELL, 0.25);
        const onMat = BASES.map(b => mat(BASE_COLOR[b], { rough: 0.35 }));
        const offMat = mat(0x131b24, { rough: 0.9 });
        for (let i = 0; i < SEQLEN; i++) {
          for (let r = 0; r < 4; r++) {
            const on = BI[baseSeq[i]] === r;
            const m = new THREE.Mesh(cellGeo, on ? onMat[r] : offMat);
            m.position.set((i - SEQLEN / 2) * STEP, (1.5 - r) * STEP, 0);
            m.scale.z = on ? 1 : 0.35;
            g.add(m);
          }
        }
        // row labels
        BASES.forEach((b, r) => {
          const l = require_label(b, BASE_COLOR[b]);
          l.position.set((-SEQLEN / 2 - 1.1) * STEP, (1.5 - r) * STEP, 0);
          g.add(l);
        });
        // activation bars
        bars = new THREE.Group();
        barGeo = new THREE.BoxGeometry(1, 1, 1);
        for (let p = 0; p + FW <= SEQLEN; p++) {
          const m = new THREE.Mesh(barGeo, mat(PAL.accent3, { rough: 0.4 }));
          m.position.set((p - SEQLEN / 2 + (FW - 1) / 2) * STEP, BASE_Y, 0);
          bars.add(m);
        }
        g.add(bars);
        const axis = new THREE.Mesh(new THREE.BoxGeometry(SEQLEN * STEP, 0.05, 0.05), mat(0x2a3744, { flat: true }));
        axis.position.y = BASE_Y;
        g.add(axis);
        // filter window outline
        windowBox = new THREE.Mesh(
          new THREE.BoxGeometry(FW * STEP, 4 * STEP + 0.3, 1.6),
          new THREE.MeshBasicMaterial({ color: PAL.accent2, transparent: true, opacity: 0.16 })
        );
        g.add(windowBox);
        const edge = new THREE.LineSegments(
          new THREE.EdgesGeometry(windowBox.geometry),
          new THREE.LineBasicMaterial({ color: PAL.accent2 })
        );
        windowBox.add(edge);
        api.scene.add(g);
        instMat = g;
        recompute();
        movewindow();
        g.position.y = 2.2;
        fitView(api, 12.5, SEQLEN * STEP + 3);
      },
      tick(api, dt) {
        if (sliding) {
          pos += dt * 7;
          if (pos > SEQLEN - FW) pos = 0;
          posSlider.set(Math.round(pos));
          movewindow();
        }
      }
    });
    function movewindow() {
      if (!windowBox) return;
      windowBox.position.set((pos - SEQLEN / 2 + (FW - 1) / 2 + 0.5) * STEP - 0.5 * STEP, 0, 0);
    }
    function require_label(text, color) {
      // tiny local sprite label (kit.label is imported lazily to keep this file self-contained)
      const cv = document.createElement('canvas');
      cv.width = cv.height = 64;
      const c = cv.getContext('2d');
      c.font = '600 44px Inter, sans-serif'; c.fillStyle = color;
      c.textAlign = 'center'; c.textBaseline = 'middle';
      c.fillText(text, 32, 34);
      const tex = new THREE.CanvasTexture(cv);
      tex.colorSpace = THREE.SRGBColorSpace;
      const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false }));
      sp.scale.setScalar(1.2);
      return sp;
    }

    const out1 = readout();
    f1.stage.append(el('div', { class: 'overlay' }, out1));

    /* clickable filter editor */
    const filterGrid = (() => {
      const wrap = el('div', { class: 'ctl', style: 'min-width:230px' },
        el('span', { class: 'lab', text: 'Filter weights (click a cell)' }));
      const grid = el('div', { style: 'display:grid;grid-template-columns:auto repeat(6,1fr);gap:3px;max-width:260px' });
      wrap.append(grid);
      const cells = [];
      BASES.forEach((b, r) => {
        grid.append(el('span', { style: `font:600 11px var(--mono);color:${BASE_COLOR[b]};align-self:center`, text: b }));
        for (let k = 0; k < FW; k++) {
          const c = el('button', {
            type: 'button', class: 'wcell',
            style: 'height:26px;border-radius:5px;border:1px solid var(--line-2);cursor:pointer;font:500 10px var(--mono);color:var(--ink)'
          });
          c.addEventListener('click', () => {
            const steps = [-0.5, 0, 0.75, 1.5];
            const i = steps.findIndex(s => Math.abs(s - W[k][r]) < 0.01);
            W[k][r] = steps[(i + 1) % steps.length];
            recompute();
          });
          cells.push({ c, r, k });
          grid.append(c);
        }
      });
      wrap.refresh = () => cells.forEach(({ c, r, k }) => {
        const v = W[k][r];
        const t = Math.max(-1, Math.min(1, v / 1.5));
        c.style.background = t >= 0
          ? `color-mix(in srgb, ${PAL.accent} ${Math.round(t * 70)}%, var(--panel))`
          : `color-mix(in srgb, ${PAL.accent2} ${Math.round(-t * 55)}%, var(--panel))`;
        c.textContent = v.toFixed(1).replace('0.0', '0');
      });
      return wrap;
    })();

    const posSlider = slider({
      label: 'Window position', min: 0, max: SEQLEN - FW, step: 1, value: 0,
      format: v => 'bp ' + (v + 1),
      oninput: v => { pos = v; sliding = false; slideToggle.input.checked = false; movewindow(); }
    });
    const slideToggle = toggle({ label: 'Slide', value: true, onchange: v => { sliding = v; } });

    f1.controls.append(
      filterGrid,
      segmented({
        label: 'Preset filter', value: 'motif',
        options: [['motif', 'GATAAG'], ['cpg', 'CpG'], ['flat', 'Flat'], ['random', 'Random']],
        onchange: v => { W = PRESETS[v](); recompute(); }
      }),
      posSlider,
      el('div', { class: 'ctl' }, el('span', { class: 'lab', text: 'Layer ops' }),
        slideToggle,
        toggle({ label: 'ReLU', value: true, onchange: v => { relu = v; drawBars(); } }),
        toggle({ label: 'Max-pool (4)', value: false, onchange: v => { pool = v; recompute(); } })));

    w2.append(el('div', { class: 'prose' },
      el('h3', { text: 'Depth, dilation, and how a model sees 100 kb' }),
      el('p', { html: 'One convolution sees <em>w</em> bases. Stack them and the <strong>receptive field</strong> grows, but only linearly: L layers of width 3 see 2L+1 bases, so reaching an enhancer 50 kb away would need tens of thousands of layers. Two tricks fix this. <strong>Pooling</strong> (or strided convolution) halves the resolution at each step, so the receptive field doubles per layer — at the cost of giving up base resolution. <strong>Dilated convolutions</strong> skip positions inside the filter, with the dilation doubling layer by layer, which doubles the receptive field while keeping every base addressable.' }),
      el('p', { html: 'The arithmetic for a dilated stack of width-3 filters is receptive field = 1 + 2·Σd. It gets you to tens of kilobases in a dozen layers, which is exactly how Basenji and its successors reached regulatory range before attention took over the long-range job.' })));

    w2.append(el('div', { class: 'tablewrap' },
      el('table', { html: `
        <thead><tr><th>Layer</th><th>Dilation</th><th>Receptive field</th><th>What fits inside it</th></tr></thead>
        <tbody>
          <tr><td>1</td><td>1</td><td>3 bp</td><td>a codon</td></tr>
          <tr><td>3</td><td>4</td><td>15 bp</td><td>a transcription-factor motif</td></tr>
          <tr><td>6</td><td>32</td><td>127 bp</td><td>most of a nucleosome's 147 bp footprint</td></tr>
          <tr><td>9</td><td>256</td><td>1 kb</td><td>a core promoter and its proximal sites</td></tr>
          <tr><td>12</td><td>2048</td><td>8 kb</td><td>a small gene</td></tr>
          <tr><td>16</td><td>32768</td><td>131 kb</td><td>a TAD with its enhancers</td></tr>
        </tbody>` })));

    /* ================================================== 3. live training */
    const s3 = el('section', { class: 'band', style: 'padding-top:0' });
    const w3 = el('div', { class: 'wrap' });
    s3.append(w3);
    w3.append(el('div', { class: 'prose' },
      el('h2', { text: 'Watch a model learn a motif, then watch it memorise' }),
      el('p', { html: 'The figure below is not an animation of training — it is training. A one-layer convolutional classifier (filters → ReLU → global max-pool → logistic output) is fitted by stochastic gradient descent in your browser, on sequences where the positive class contains a planted <span class="m">GATAAG</span>. Gradients are analytic; the only shortcut is scale.' }),
      el('p', { html: 'Two behaviours are worth provoking. Turn the training set down to 30 sequences and the training loss keeps falling while validation loss turns upward: the model is memorising individual sequences, the canonical picture of <strong>overfitting</strong>. Add label noise and watch the achievable loss floor rise — no architecture can beat the noise in the labels, which is the single most common reason a genomics model "underperforms". The learned filter is drawn at the right: when the run succeeds, it converges on the planted motif.' })));

    const f2 = fig({
      title: 'Live training run — 1-layer CNN on planted-motif sequences',
      hint: 'adjust and watch the curves move',
      note: 'Real gradient descent on simulated data: sequences are random with a motif planted in half of them, labels flipped at the chosen noise rate. Loss is mean binary cross-entropy. Validation sequences come from the same generator but are never trained on, so this is an optimistic split — see the leakage figure below. The recovered filter is often a <em>shifted or partial</em> copy of the planted motif: with global max-pooling, many weight settings score identically, so the optimiser has no reason to prefer the tidy one.',
      aspect: '16/7'
    });
    w3.append(f2.root);

    const TRAIN = {
      lr: 0.25, nf: 4, n: 400, noise: 0.05, step: 0,
      Wf: null, bf: null, v: null, c: 0, data: null, val: null, hist: []
    };
    const SEQL = 50;
    function makeData(n, noise, seed) {
      const r = rng(seed);
      const out = [];
      for (let i = 0; i < n; i++) {
        const a = [];
        for (let j = 0; j < SEQL; j++) a.push(BASES[Math.floor(r() * 4)]);
        let y = r() < 0.5 ? 1 : 0;
        if (y) { const p = Math.floor(r() * (SEQL - MOTIF.length)); [...MOTIF].forEach((b, k) => { a[p + k] = b; }); }
        const label = r() < noise ? 1 - y : y;
        out.push({ x: oneHot(a.join('')), y: label });
      }
      return out;
    }
    function initModel() {
      const r = rng(3 + TRAIN.step);
      TRAIN.Wf = Array.from({ length: TRAIN.nf }, () => Array.from({ length: FW }, () => [0, 1, 2, 3].map(() => gauss(r) * 0.3)));
      TRAIN.bf = Array.from({ length: TRAIN.nf }, () => 0);
      TRAIN.v = Array.from({ length: TRAIN.nf }, () => gauss(r) * 0.3);
      TRAIN.c = 0;
      TRAIN.step = 0;
      TRAIN.hist = [];
      TRAIN.data = makeData(TRAIN.n, TRAIN.noise, 11);
      TRAIN.val = makeData(200, TRAIN.noise, 97);
    }
    function forward(x) {
      const { Wf, bf, v, c, nf } = TRAIN;
      const a = new Array(nf), arg = new Array(nf);
      for (let f = 0; f < nf; f++) {
        let best = -Infinity, bp = 0;
        for (let p = 0; p + FW <= x.length; p++) {
          let s = bf[f];
          for (let k = 0; k < FW; k++) { const col = x[p + k]; for (let b = 0; b < 4; b++) if (col[b]) s += Wf[f][k][b] * col[b]; }
          if (s > best) { best = s; bp = p; }
        }
        a[f] = best; arg[f] = bp;
      }
      let z = c;
      for (let f = 0; f < nf; f++) z += v[f] * Math.max(0, a[f]);
      return { p: 1 / (1 + Math.exp(-z)), a, arg };
    }
    function sgdStep(batch) {
      const { Wf, bf, v, nf, lr } = TRAIN;
      const gW = Wf.map(f => f.map(() => [0, 0, 0, 0]));
      const gb = new Array(nf).fill(0), gv = new Array(nf).fill(0);
      let gc = 0, loss = 0;
      for (const { x, y } of batch) {
        const { p, a, arg } = forward(x);
        loss += -(y * Math.log(p + 1e-9) + (1 - y) * Math.log(1 - p + 1e-9));
        const d = p - y;                       // dL/dz
        gc += d;
        for (let f = 0; f < nf; f++) {
          const ra = Math.max(0, a[f]);
          gv[f] += d * ra;
          if (a[f] > 0) {
            const da = d * v[f];
            gb[f] += da;
            for (let k = 0; k < FW; k++) {
              const col = x[arg[f] + k];
              for (let b = 0; b < 4; b++) if (col[b]) gW[f][k][b] += da * col[b];
            }
          }
        }
      }
      const m = 1 / batch.length;
      for (let f = 0; f < nf; f++) {
        v[f] -= lr * gv[f] * m; bf[f] -= lr * gb[f] * m;
        for (let k = 0; k < FW; k++) for (let b = 0; b < 4; b++) Wf[f][k][b] -= lr * gW[f][k][b] * m;
      }
      TRAIN.c -= lr * gc * m;
      return loss * m;
    }
    function evalLoss(set) {
      let loss = 0, acc = 0;
      for (const { x, y } of set) {
        const { p } = forward(x);
        loss += -(y * Math.log(p + 1e-9) + (1 - y) * Math.log(1 - p + 1e-9));
        acc += ((p > 0.5 ? 1 : 0) === y) ? 1 : 0;
      }
      return { loss: loss / set.length, acc: acc / set.length };
    }

    initModel();
    const c2 = canvas2d(ctx, f2.stage, (c, w, h) => {
      const padL = 46, padR = Math.min(190, w * 0.3), padT = 16, padB = 30;
      const W2 = Math.max(40, w - padL - padR), H2 = Math.max(30, h - padT - padB);
      const maxE = 120;
      const x = i => padL + (i / maxE) * W2;
      const y = l => padT + H2 * (1 - Math.min(1, l / 0.9));
      c.strokeStyle = '#1e2832'; c.lineWidth = 1;
      c.font = "500 11px 'IBM Plex Mono', monospace"; c.fillStyle = PAL.ink3;
      c.textAlign = 'right'; c.textBaseline = 'middle';
      for (let l = 0; l <= 0.9; l += 0.3) {
        c.beginPath(); c.moveTo(padL, y(l)); c.lineTo(padL + W2, y(l)); c.stroke();
        c.fillText(l.toFixed(1), padL - 7, y(l));
      }
      c.textAlign = 'center';
      c.fillText('epochs', padL + W2 / 2, h - 8);
      [['train', PAL.accent3, 'tr'], ['validation', PAL.accent2, 'va']].forEach(([name, col, key], i) => {
        c.strokeStyle = col; c.lineWidth = 2; c.beginPath();
        TRAIN.hist.forEach((p, j) => { const X = x(j), Y = y(p[key]); j ? c.lineTo(X, Y) : c.moveTo(X, Y); });
        c.stroke();
        c.fillStyle = col; c.textAlign = 'left';
        c.fillText(name, padL + 8, padT + 12 + i * 15);
      });
      // learned filter panel
      const fx = padL + W2 + 22, fw = Math.max(60, padR - 40);
      c.fillStyle = PAL.ink3; c.textAlign = 'left'; c.font = "500 10px 'IBM Plex Mono', monospace";
      c.fillText('strongest filter', fx, padT + 4);
      if (TRAIN.Wf) {
        const best = TRAIN.v.indexOf(Math.max(...TRAIN.v));
        const cw = fw / FW, ch = Math.min(18, H2 / 6);
        const mx = Math.max(0.2, ...TRAIN.Wf[best].flat().map(Math.abs));
        for (let k = 0; k < FW; k++) for (let b = 0; b < 4; b++) {
          const v = TRAIN.Wf[best][k][b] / mx;
          c.fillStyle = v >= 0 ? PAL.accent : PAL.accent2;
          c.globalAlpha = Math.abs(v) * 0.9 + 0.08;
          c.fillRect(fx + k * cw, padT + 14 + b * ch, cw - 2, ch - 2);
          c.globalAlpha = 1;
        }
        BASES.forEach((b, i) => {
          c.fillStyle = BASE_COLOR[b]; c.font = "500 9px 'IBM Plex Mono', monospace";
          c.fillText(b, fx - 9, padT + 14 + i * ch + ch / 2 + 3);
        });
        const consensus = Array.from({ length: FW }, (_, k) => {
          let bi = 0; for (let b = 1; b < 4; b++) if (TRAIN.Wf[best][k][b] > TRAIN.Wf[best][k][bi]) bi = b;
          return BASES[bi];
        }).join('');
        c.fillStyle = consensus === MOTIF ? PAL.accent : PAL.ink2;
        c.font = "600 12px 'IBM Plex Mono', monospace";
        c.fillText(consensus, fx, padT + 20 + 4 * ch + 12);
        c.fillStyle = PAL.ink3; c.font = "500 10px 'IBM Plex Mono', monospace";
        c.fillText('planted: ' + MOTIF, fx, padT + 20 + 4 * ch + 28);
      }
    });

    const out2 = readout('initialising…');
    f2.stage.append(el('div', { class: 'overlay' }, out2));

    let batchI = 0;
    const runner = loopWhileVisible(ctx, f2.stage, () => {
      if (TRAIN.hist.length > 120) return;
      // one epoch chunk per frame: 8 minibatches of 16
      for (let b = 0; b < 8; b++) {
        const batch = [];
        for (let i = 0; i < 16; i++) batch.push(TRAIN.data[(batchI++) % TRAIN.data.length]);
        sgdStep(batch);
      }
      TRAIN.step++;
      if (TRAIN.step % 2 === 0) {
        const tr = evalLoss(TRAIN.data.slice(0, 120));
        const va = evalLoss(TRAIN.val.slice(0, 120));
        TRAIN.hist.push({ tr: tr.loss, va: va.loss });
        out2.set(`epoch ${TRAIN.hist.length}  ·  n=${TRAIN.n}  filters=${TRAIN.nf}  lr=${TRAIN.lr}\n` +
          `train loss ${tr.loss.toFixed(3)} (acc ${(tr.acc * 100).toFixed(0)}%)\n` +
          `val   loss ${va.loss.toFixed(3)} (acc ${(va.acc * 100).toFixed(0)}%)` +
          (va.loss > tr.loss + 0.12 ? '\n→ validation diverging: overfitting' : ''));
        c2.render();
      }
    });

    const restart = () => { initModel(); batchI = 0; c2.render(); };
    f2.controls.append(
      slider({ label: 'Learning rate', min: 0.02, max: 1.2, step: 0.02, value: 0.25, format: v => v.toFixed(2), oninput: v => { TRAIN.lr = v; } }),
      slider({ label: 'Filters (capacity)', min: 1, max: 16, step: 1, value: 4, format: v => v + '', oninput: v => { TRAIN.nf = v; restart(); } }),
      slider({ label: 'Training sequences', min: 30, max: 800, step: 10, value: 400, format: v => v + '', oninput: v => { TRAIN.n = v; restart(); } }),
      slider({ label: 'Label noise', min: 0, max: 0.4, step: 0.01, value: 0.05, format: v => (v * 100).toFixed(0) + '%', oninput: v => { TRAIN.noise = v; restart(); } }),
      el('div', { class: 'btn-row' },
        button('Restart run', restart, { primary: true }),
        button('Pause', function () { runner.pause(!runner.paused); this.textContent = runner.paused ? 'Resume' : 'Pause'; })));

    /* ====================================================== 4. attention */
    const s4 = el('section', { class: 'band', style: 'padding-top:0' });
    const w4 = el('div', { class: 'wrap' });
    s4.append(w4);
    w4.append(el('div', { class: 'prose' },
      el('h2', { text: 'Attention buys distance' }),
      el('p', { html: 'A convolution is local by construction: to relate two positions it needs enough stacked layers for their receptive fields to overlap. <strong>Attention</strong> relates any two positions in one operation. Each position emits a <em>query</em> (what am I looking for), a <em>key</em> (what am I) and a <em>value</em> (what I will contribute). The score between positions i and j is the dot product of query i with key j, softmaxed across j, and position i\'s output is that weighted average of values.' }),
      el('p', { html: 'For regulatory genomics this is the right primitive, because the biology is explicitly non-local: an enhancer acts on a promoter 10 kb or 1 Mb away, and which promoter it reaches depends on CTCF boundaries, not on distance alone (see <em>3D genome</em>). An attention head can learn "promoters attend to active enhancers inside my TAD" directly.' }),
      el('p', { html: 'The price is quadratic. Attention over L positions costs L² scores: at single-base resolution over a 1 Mb window that is 10¹² entries per head, which no accelerator will hold. Every long-range genomic model therefore attends over <strong>pooled bins</strong> — convolutions first crush 1 Mb of bases into on the order of 10⁴ bins of 128 bp, attention runs there, and the output is upsampled back. The hybrid is not a compromise; it mirrors the biology, where local sequence sets what an element is and long-range contact sets what it talks to.' })));

    const f3 = fig({
      title: 'One attention head over a locus',
      hint: 'click a row to pick the query bin',
      aspect: '16/8',
      legend: [[PAL.accent, 'promoter'], [PAL.warn, 'enhancer'], [PAL.accent3, 'CTCF site'], [PAL.ink3, 'inert sequence']],
      note: 'An illustrative, hand-specified head — not weights from a trained model. Bin features are fixed; query/key projections are chosen so each preset head expresses one plausible rule. The height of each bar is the softmax attention weight from the selected query bin to that key bin.'
    });
    w4.append(f3.root);

    const NB = 24;
    const BINS = Array.from({ length: NB }, (_, i) => {
      if (i === 6 || i === 17) return 'promoter';
      if ([2, 9, 13, 20].includes(i)) return 'enhancer';
      if (i === 11 || i === 22) return 'ctcf';
      return 'inert';
    });
    const BIN_COL = { promoter: PAL.accent, enhancer: PAL.warn, ctcf: PAL.accent3, inert: PAL.ink3 };
    let head = 'enhancer', qsel = 6;
    function attnRow(q) {
      const scores = BINS.map((t, j) => {
        const d = Math.abs(q - j);
        if (head === 'enhancer') {
          // promoters look for enhancers; blocked by a CTCF bin in between
          let blocked = false;
          for (let k = Math.min(q, j) + 1; k < Math.max(q, j); k++) if (BINS[k] === 'ctcf') blocked = true;
          let s = (BINS[q] === 'promoter' && t === 'enhancer') ? 3.2 : 0;
          if (blocked) s -= 2.6;
          return s - d * 0.04;
        }
        if (head === 'local') return 2.6 - d * 0.9;
        return (t === 'ctcf' ? 2.8 : 0) - d * 0.05;   // boundary head
      });
      const m = Math.max(...scores);
      const ex = scores.map(s => Math.exp(s - m));
      const z = ex.reduce((a, b) => a + b, 0);
      return ex.map(e => e / z);
    }

    let attnBars = null, rowMark = null;
    const view3 = makeViewer(ctx, f3.stage, {
      camera: [0, 18, 26],
      build(api) {
        const g = new THREE.Group();
        const geo = new THREE.BoxGeometry(0.8, 1, 0.8);
        attnBars = [];
        for (let j = 0; j < NB; j++) {
          const m = new THREE.Mesh(geo, mat(PAL.ink3, { rough: 0.4 }));
          m.position.set((j - NB / 2) * 1.0, 0, 0);
          g.add(m); attnBars.push(m);
          const strip = new THREE.Mesh(new THREE.BoxGeometry(0.9, 0.25, 1.6), mat(BIN_COL[BINS[j]], { rough: 0.5 }));
          strip.position.set((j - NB / 2) * 1.0, -0.3, 2.4);
          strip.userData = { j };
          g.add(strip);
        }
        rowMark = new THREE.Mesh(new THREE.BoxGeometry(1.0, 0.1, 1.9), mat(PAL.accent2, { rough: 0.25 }));
        rowMark.position.set((qsel - NB / 2) * 1.0, -0.55, 2.4);
        g.add(rowMark);
        for (let j = 0; j < NB; j += 4) {
          const t = require_label(String(j + 1), PAL.ink3);
          t.position.set((j - NB / 2) * 1.0, -1.3, 2.4);
          t.scale.setScalar(0.9);
          g.add(t);
        }
        api.scene.add(g);
        api.hover(() => g.children, hit => {
          const j = hit.object.userData.j;
          if (j === undefined) return null;
          return `bin ${j + 1} · ${BINS[j]}\nattention ${(attnRow(qsel)[j] * 100).toFixed(1)}%`;
        });
        api.renderer.domElement.addEventListener('click', ev => {
          const r = api.renderer.domElement.getBoundingClientRect();
          const p = new THREE.Vector2(((ev.clientX - r.left) / r.width) * 2 - 1, -((ev.clientY - r.top) / r.height) * 2 + 1);
          const ray = new THREE.Raycaster(); ray.setFromCamera(p, api.camera);
          const hit = ray.intersectObjects(g.children, false).find(h => h.object.userData.j !== undefined);
          if (hit) { qsel = hit.object.userData.j; refreshAttn(); }
        });
        refreshAttn();
        fitView(api, 11, NB * 1.15, 1.05);
        api.camera.position.set(0, 5.5, api.camera.position.z * 0.92);
        api.controls.target.set(0, 2.4, 0.8);
        api.controls.update(); api.setHome();
      }
    });
    function refreshAttn() {
      if (!attnBars) return;
      const row = attnRow(qsel);
      row.forEach((v, j) => {
        const hgt = Math.max(0.05, v * 9);
        attnBars[j].scale.y = hgt;
        attnBars[j].position.y = hgt / 2;
        attnBars[j].material.color.set(j === qsel ? PAL.accent2 : BIN_COL[BINS[j]]);
        attnBars[j].material.emissive.set(v > 0.12 ? BIN_COL[BINS[j]] : 0x000000);
        attnBars[j].material.emissiveIntensity = v > 0.12 ? 0.45 : 0;
      });
      if (rowMark) rowMark.position.x = (qsel - NB / 2) * 1.0;
      const top = row.map((v, j) => [v, j]).sort((a, b) => b[0] - a[0]).slice(0, 3);
      out3.set(`query: bin ${qsel + 1} (${BINS[qsel]})\n` +
        top.map(([v, j]) => `→ bin ${j + 1} ${BINS[j]}: ${(v * 100).toFixed(0)}%`).join('\n'));
    }
    const out3 = readout();
    f3.stage.append(el('div', { class: 'overlay' }, out3));
    f3.controls.append(
      segmented({
        label: 'Head behaviour', value: 'enhancer',
        options: [['enhancer', 'Promoter→enhancer'], ['local', 'Local context'], ['ctcf', 'Boundary']],
        onchange: v => { head = v; refreshAttn(); }
      }),
      slider({
        label: 'Query bin', min: 1, max: NB, step: 1, value: 7, format: v => 'bin ' + v,
        oninput: v => { qsel = v - 1; refreshAttn(); }
      }));

    /* ================================================== 5. evaluation */
    const s5 = el('section', { class: 'band', style: 'padding-top:0' });
    const w5 = el('div', { class: 'wrap' });
    s5.append(w5);
    w5.append(el('div', { class: 'prose' },
      el('h2', { text: 'The part that goes wrong' }),
      el('p', { html: 'Genomic benchmarks leak more easily than almost any other kind. The genome is full of repeats, paralogues and segmental duplications, and nearby variants are in linkage disequilibrium with each other (see <em>Populations</em>). Shuffle your examples at random into train and test and you will routinely place near-identical sequences on both sides, then report a number that measures memorisation. The standard defence is a <strong>held-out chromosome</strong> split — train on chr1–chr8, validate on chr9, test on chr10 and chr11 — plus explicit homology filtering for protein tasks.' }),
      el('p', { html: 'The second trap is <strong>class imbalance</strong>. Functional elements are rare: a few per cent of positions at best. A classifier that is 95% accurate on a 2%-positive task may have learned nothing. AUROC is deceptively flattering here because the vast negative set makes the false-positive rate move slowly; the precision–recall curve, and AUPRC against the positive-class baseline, tell you what a user will actually experience.' }),
      el('p', { html: 'Third, ask what the easy signal is. Predicting whether a region is expressed is partly solvable from CpG density and GC content alone; a model can score impressively while having learned a proxy. Always compare against a deliberately dumb baseline — GC content, distance to the nearest TSS, the mean of the training set — and report the gap.' }),
      el('p', { html: 'Finally, prediction is not causation. A model that predicts expression from sequence is scoring correlations in a training distribution; an <em>in silico</em> mutagenesis that moves the prediction is a hypothesis about a causal effect, not a measurement of one. The field\'s answer is to validate against perturbation data — MPRAs, CRISPR screens, eQTLs — and that comparison is where current sequence models are weakest.' })));

    const f4 = fig({
      title: 'Same model, two scoreboards',
      hint: 'move the imbalance and leakage sliders',
      note: 'Simulated scores (deterministic): positives and negatives are drawn from two Gaussians whose separation you set. Leakage copies a fraction of training examples into the test set with a boosted score, imitating what homology does to a random split. Curves and areas are computed from those scores.',
      aspect: '16/7'
    });
    w5.append(f4.root);

    let sep = 1.6, posRate = 0.08, leak = 0;
    function simScores() {
      const r = rng(5);
      const n = 2000, pts = [];
      for (let i = 0; i < n; i++) {
        const y = r() < posRate ? 1 : 0;
        let s = gauss(r) + (y ? sep : 0);
        if (leak > 0 && r() < leak) s += y ? 2.4 : -2.4;   // memorised duplicates
        pts.push({ y, s });
      }
      return pts.sort((a, b) => b.s - a.s);
    }
    function curves(pts) {
      const P = pts.filter(p => p.y).length, N = pts.length - P;
      let tp = 0, fp = 0;
      const roc = [[0, 0]], pr = [];
      for (const p of pts) {
        p.y ? tp++ : fp++;
        roc.push([fp / N, tp / P]);
        pr.push([tp / P, tp / (tp + fp)]);
      }
      const area = xs => xs.slice(1).reduce((a, [x, y], i) => a + (x - xs[i][0]) * (y + xs[i][1]) / 2, 0);
      return { roc, pr, auroc: area(roc), auprc: area(pr), base: P / pts.length };
    }
    const c4 = canvas2d(ctx, f4.stage, (c, w, h) => {
      const pts = simScores(), cv = curves(pts);
      const pad = 46, gap = 30;
      const panelW = Math.max(60, (w - pad * 2 - gap) / 2), H = Math.max(50, h - 24 - 46);
      const panel = (ox, title, data, area, baseline) => {
        c.strokeStyle = '#1e2832'; c.lineWidth = 1;
        c.strokeRect(ox, 24, panelW, H);
        if (baseline != null) {
          c.strokeStyle = '#2a3744'; c.setLineDash([4, 4]);
          c.beginPath(); c.moveTo(ox, 24 + H * (1 - baseline)); c.lineTo(ox + panelW, 24 + H * (1 - baseline)); c.stroke();
          c.setLineDash([]);
        } else {
          c.strokeStyle = '#2a3744'; c.setLineDash([4, 4]);
          c.beginPath(); c.moveTo(ox, 24 + H); c.lineTo(ox + panelW, 24); c.stroke(); c.setLineDash([]);
        }
        c.strokeStyle = baseline != null ? PAL.accent2 : PAL.accent; c.lineWidth = 2.2;
        c.beginPath();
        data.forEach(([x, y], i) => { const X = ox + x * panelW, Y = 24 + H * (1 - y); i ? c.lineTo(X, Y) : c.moveTo(X, Y); });
        c.stroke();
        c.fillStyle = PAL.ink; c.font = "600 12px Inter, sans-serif"; c.textAlign = 'left';
        c.fillText(title, ox, 16);
        c.fillStyle = PAL.ink3; c.font = "500 10px 'IBM Plex Mono', monospace";
        c.fillText('0', ox - 4, 24 + H + 12);
        c.fillText('1', ox + panelW - 6, 24 + H + 12);
        c.save(); c.translate(ox - 12, 24 + H / 2); c.rotate(-Math.PI / 2);
        c.textAlign = 'center'; c.fillText(baseline != null ? 'precision' : 'TPR', 0, 0); c.restore();
        c.textAlign = 'center'; c.fillText(baseline != null ? 'recall' : 'FPR', ox + panelW / 2, 24 + H + 12);
        c.textAlign = 'left';
        c.fillStyle = baseline != null ? PAL.accent2 : PAL.accent;
        c.font = "600 15px 'IBM Plex Mono', monospace";
        c.fillText(area.toFixed(3), ox + 8, 24 + 24);
      };
      panel(pad, 'ROC — false positive vs true positive', cv.roc, cv.auroc, null);
      panel(pad + panelW + gap, 'Precision–recall', cv.pr, cv.auprc, cv.base);
      c.fillStyle = PAL.ink3; c.font = "500 11px 'IBM Plex Mono', monospace"; c.textAlign = 'left';
      c.fillText(`positives ${(cv.base * 100).toFixed(1)}%  ·  dashed line = random baseline`, pad, h - 10);
      out4.set(`AUROC ${cv.auroc.toFixed(3)}   AUPRC ${cv.auprc.toFixed(3)}\nrandom AUPRC would be ${cv.base.toFixed(3)}` +
        (leak > 0 ? `\nleakage inflating both by memorisation` : ''));
    });
    const out4 = readout();
    f4.stage.append(el('div', { class: 'overlay', style: 'inset:10px 10px auto auto;justify-content:flex-end' }, out4));
    f4.controls.append(
      slider({ label: 'Signal separation', min: 0, max: 3.5, step: 0.05, value: 1.6, format: v => v.toFixed(2) + ' σ', oninput: v => { sep = v; c4.render(); } }),
      slider({ label: 'Positive class rate', min: 0.005, max: 0.5, step: 0.005, value: 0.08, format: v => (v * 100).toFixed(1) + '%', oninput: v => { posRate = v; c4.render(); } }),
      slider({ label: 'Train/test leakage', min: 0, max: 0.6, step: 0.02, value: 0, format: v => (v * 100).toFixed(0) + '%', oninput: v => { leak = v; c4.render(); } }));

    w5.append(el('div', { class: 'grid', style: 'margin:24px 0 6px' },
      cardOf('chr-held-out', 'the only honest split', 'Random splits put paralogues and linked variants on both sides. Hold out whole chromosomes, and for protein tasks filter by sequence identity as well.'),
      cardOf('AUPRC', 'read this one', 'On a 2% positive task, random AUPRC is 0.02. An AUROC of 0.95 can coexist with a precision of 0.1 at useful recall.'),
      cardOf('GC%', 'the baseline that embarrasses', 'Before believing a sequence model, check how far a GC-content or distance-to-TSS baseline gets. Report the margin, not the raw number.'),
      cardOf('in silico', 'is a hypothesis', 'Mutating a base in a model and seeing the prediction move is a prediction about an experiment, not the experiment.')));

    w5.append(el('div', { class: 'callout' },
      el('h4', { text: 'Where this goes next' }),
      el('p', { html: 'Those three primitives — one-hot input, convolutional motif detection, attention for range — plus honest evaluation are the whole toolkit. <em>AlphaFold</em> applies them to a different input (an alignment of homologous sequences) and a geometric output. <em>AlphaGenome</em> applies them at the scale of a megabase of DNA and predicts dozens of functional tracks at once. Neither is conceptually exotic; both are these pieces, scaled, with a loss function chosen to match the physics or the assay.' })));

    /* =========================================================== quiz */
    const s6 = el('section', { class: 'band', style: 'padding-top:0' });
    s6.append(el('div', { class: 'wrap' }, quiz(ctx, [
      {
        q: 'Why is integer encoding (A=0, C=1, G=2, T=3) a poor way to feed DNA to a neural network?',
        options: [
          'It uses more memory than one-hot',
          'It imposes an ordering and a distance between bases that has no chemical meaning',
          'Networks cannot multiply integers',
          'It cannot represent unknown bases'
        ],
        answer: 1,
        why: 'The encoding is an inductive bias. Integers tell the model that G is "between" C and T and that A and T are far apart, which is false and which the optimiser will nonetheless exploit. One-hot makes all four equidistant. The same argument explains why soft columns are legitimate: a 0.5/0.5 column genuinely means "either allele".'
      },
      {
        q: 'A model reports AUROC 0.96 on a task where 1.5% of positions are positive. What should you ask for first?',
        options: [
          'A larger training set',
          'The AUPRC, and the precision at a recall you would actually use',
          'A deeper architecture',
          'The learning-rate schedule'
        ],
        answer: 1,
        why: 'With 98.5% negatives, the false-positive rate moves very slowly, so AUROC flatters. AUPRC against the 0.015 baseline tells you whether the top-ranked calls are usable. The second question is the split: if it was random rather than chromosome-held-out, even the AUPRC may be measuring memorised homology.'
      },
      {
        q: 'Why do long-range genomic models pool the sequence into bins before applying attention?',
        options: [
          'Because attention cannot process one-hot input',
          'Because attention costs O(L²) and a megabase at base resolution is ~10¹² pairwise scores',
          'Because binning removes sequencing errors',
          'Because convolutions require fixed-length input'
        ],
        answer: 1,
        why: 'The quadratic cost is the whole reason for the hybrid design: convolutions compress 1 Mb into roughly 10⁴ bins of ~128 bp, attention relates those bins, then the output is upsampled. It also happens to match the biology — local sequence determines what an element is, long-range contact determines what it regulates.'
      }
    ])));

    root.append(s1, s2, s3, s4, s5, s6);
  }
};

function cardOf(stat, title, body) {
  return el('article', { class: 'card' },
    el('span', { class: 'stat', style: 'font-size:clamp(20px,2.6vw,28px)', text: stat }),
    el('h4', { text: title }),
    el('p', { text: body }));
}
