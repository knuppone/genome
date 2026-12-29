import {
  el, fig, makeViewer, slider, segmented, toggle, button, readout,
  canvas2d, quiz, rng, gauss, mat, label, showcase, contactShadow, PAL, BASE_COLOR, THREE
} from '../kit.js';

/* ---------------------------------------------------------------- helpers */
const BASES = ['A', 'C', 'G', 'T'];
const BI = { A: 0, C: 1, G: 2, T: 3 };

/* A cylinder between two points, used for every network edge in this file.
   Ends are capped (CylinderGeometry caps by default) and every edge terminates
   inside a node sphere, so no open primitive end is ever visible. */
function edgeMatrix(m4, a, b, radius) {
  const dir = new THREE.Vector3().subVectors(b, a);
  const len = Math.max(1e-4, dir.length());
  const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.clone().normalize());
  m4.compose(a.clone().add(b).multiplyScalar(0.5), q, new THREE.Vector3(radius, len, radius));
  return m4;
}

/* Exact front-on framing.

   `fitObject` from pdb.js samples every 11th vertex, which on a scene made of
   boxes means the same three corners of every box and never the others: the
   sampled centre drifts and the solved distance comes out ~30% too far. These
   figures are grids of boxes, so they use a Box3 instead — exact, and it counts
   sprite labels, which must not be clipped either. */
function fitBox(api, obj, pad = 1.03) {
  obj.updateWorldMatrix(true, true);
  obj.traverse(o => { if (o.isInstancedMesh) o.computeBoundingBox(); });
  const bb = new THREE.Box3().setFromObject(obj);
  if (!isFinite(bb.min.x)) return;
  const c = bb.getCenter(new THREE.Vector3());
  const s = bb.getSize(new THREE.Vector3());
  const cam = api.camera, cv = api.renderer.domElement;
  const w = cv.clientWidth || cv.width, h = cv.clientHeight || cv.height;
  if (w && h) { cam.aspect = w / h; cam.updateProjectionMatrix(); }
  const t = Math.tan(THREE.MathUtils.degToRad(cam.fov) / 2);
  const d = Math.max((s.y / 2) / t, (s.x / 2) / (t * Math.max(0.3, cam.aspect))) * pad + s.z / 2;
  cam.position.set(c.x, c.y, c.z + d);
  api.controls.target.copy(c);
  api.controls.update();
  api.setHome();
}

/* the stage is not always at its final size on the frame a viewer is built,
   so re-run the fit once, a few frames in */
function refitter(api, obj, pad) {
  fitBox(api, obj, pad);
  let t = 0, done = false;
  return dt => { if (done) return; t += dt || 0.016; if (t > 0.4) { done = true; fitBox(api, obj, pad); } };
}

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

    /* ================================================= 0. the showcase ==
       A whole sequence model, end to end, as one object: the one-hot input
       at the bottom, two convolutional layers, an attention layer over
       pooled bins, and the predicted tracks on top. Nothing here is a
       trained network — it is the wiring diagram, drawn to scale in depth.
    ==================================================================== */
    {
      const NS = 28, XS = 1.2;
      const px = i => (i - (NS - 1) / 2) * XS;
      const ROW_Y = [1.6, 0.55, -0.5, -1.55];        // A C G T
      const Y_C1 = 7.8, Y_C2 = 14.2, Y_AT = 20.8, Y_TR = 26.6, TR_GAP = 3.1;
      const NC2 = NS / 2, NAT = NS / 4;
      const TRACKS_SC = [
        ['accessibility', PAL.accent], ['H3K4me3', PAL.accent3],
        ['CAGE', '#c678ff'], ['RNA', PAL.warn]
      ];
      const showSeq = (() => {
        const r = rng(1234);
        const a = [];
        for (let i = 0; i < NS; i++) a.push(BASES[Math.floor(r() * 4)]);
        [...'GATAAG'].forEach((b, k) => { a[9 + k] = b; });
        return a;
      })();
      /* the two attention links the third step talks about */
      const ARCS = [[1, 5], [0, 6], [2, 4]];
      const atX = b => px(b * 4 + 1.5);

      const V = (x, y, z = 0) => new THREE.Vector3(x, y, z);
      let scanMesh = null, arcMeshes = [], pulse = 0;

      const sc = showcase(ctx, {
        kicker: 'The whole model in one object',
        title: 'What a sequence model is, from the bases up',
        lede: 'Every architecture in this chapter is this shape: four rows of ones and zeros at the bottom, filters that read a few bases at a time, attention across pooled bins, and measured-style tracks on top. It is a wiring diagram with no weights in it — nothing here was trained. Scroll to climb it.',
        viewer: {
          camera: [10, 17, 54], target: [0, 17, 0], envTint: 'cool',
          minDistance: 14, maxDistance: 140, noPan: false,
          build(api) {
            const g = new THREE.Group();
            api.scene.fog = new THREE.FogExp2(0x070a0e, 0.0055);

            /* ---- the one-hot input: 4 × 28 tiles ---- */
            const tileGeo = new THREE.BoxGeometry(XS * 0.86, 0.92, 0.34);
            const onhot = new THREE.InstancedMesh(tileGeo,
              mat(0xffffff, { rough: 0.3, metal: 0.04, physical: true, clearcoat: 0.55 }), NS * 4);
            const m4 = new THREE.Matrix4(), col = new THREE.Color();
            let n = 0;
            for (let i = 0; i < NS; i++) for (let r = 0; r < 4; r++) {
              const on = BI[showSeq[i]] === r;
              m4.compose(V(px(i), ROW_Y[r], 0), new THREE.Quaternion(),
                new THREE.Vector3(1, 1, on ? 1 : 0.3));
              onhot.setMatrixAt(n, m4);
              onhot.setColorAt(n, col.set(on ? BASE_COLOR[BASES[r]] : 0x16202b));
              n++;
            }
            g.add(onhot);
            BASES.forEach((b, r) => {
              const l = label(b, { color: BASE_COLOR[b], size: 1.5, weight: 800 });
              l.position.set(px(0) - 1.9, ROW_Y[r], 0);
              g.add(l);
            });

            /* ---- nodes ---- */
            const nodeGeo = new THREE.SphereGeometry(1, 20, 14);
            const mkNodes = (count, xf, y, r, color, clear) => {
              const m = new THREE.InstancedMesh(nodeGeo,
                mat(color, { rough: 0.3, metal: 0.05, physical: true, clearcoat: clear }), count);
              for (let i = 0; i < count; i++) {
                m4.compose(V(xf(i), y, 0), new THREE.Quaternion(), new THREE.Vector3(r, r, r));
                m.setMatrixAt(i, m4);
              }
              g.add(m);
              return m;
            };
            mkNodes(NS, px, Y_C1, 0.46, PAL.accent3, 0.5);
            mkNodes(NC2, i => px(i * 2 + 0.5), Y_C2, 0.62, PAL.accent, 0.5);
            mkNodes(NAT, atX, Y_AT, 0.95, PAL.warn, 0.65);

            /* ---- straight edges, one instanced capped cylinder ---- */
            const pairs = [];
            for (let i = 0; i < NS; i++) {
              for (let d = -1; d <= 1; d++) {
                const j = i + d;
                if (j < 0 || j >= NS) continue;
                pairs.push([V(px(j), ROW_Y[BI[showSeq[j]]], 0), V(px(i), Y_C1, 0)]);
              }
            }
            for (let k = 0; k < NC2; k++) for (let d = 0; d < 2; d++)
              pairs.push([V(px(k * 2 + d), Y_C1, 0), V(px(k * 2 + 0.5), Y_C2, 0)]);
            for (let b = 0; b < NAT; b++) for (let d = 0; d < 2; d++)
              pairs.push([V(px(b * 4 + d * 2 + 0.5), Y_C2, 0), V(atX(b), Y_AT, 0)]);
            for (let b = 0; b < NAT; b++)
              pairs.push([V(atX(b), Y_AT, 0), V(atX(b), Y_TR - 0.6, 0)]);

            const edgeGeo = new THREE.CylinderGeometry(1, 1, 1, 9);
            const edges = new THREE.InstancedMesh(edgeGeo,
              mat(0x4a5f72, { rough: 0.55, metal: 0.02 }), pairs.length);
            pairs.forEach(([a, b], i) => edges.setMatrixAt(i, edgeMatrix(m4, a, b, 0.085)));
            g.add(edges);

            /* ---- attention arcs: thick tubes bowing toward the reader ---- */
            arcMeshes = ARCS.map(([a, b], k) => {
              const pa = V(atX(a), Y_AT, 0), pb = V(atX(b), Y_AT, 0);
              const mid = pa.clone().add(pb).multiplyScalar(0.5);
              const lift = 1.6 + Math.abs(a - b) * 1.1;
              const curve = new THREE.CatmullRomCurve3([
                pa, mid.clone().add(V(0, lift * 0.55, lift)), pb]);
              const tube = new THREE.Mesh(new THREE.TubeGeometry(curve, 48, 0.2, 12, false),
                mat(PAL.accent2, {
                  rough: 0.26, metal: 0.04, physical: true, clearcoat: 0.7,
                  emissive: k === 0 ? PAL.accent2 : 0, emissiveIntensity: 0.5
                }));
              /* a tube has two open ends; a sphere on each closes them */
              const capGeo = new THREE.SphereGeometry(0.2, 12, 10);
              [pa, pb].forEach(p => {
                const c = new THREE.Mesh(capGeo, tube.material);
                c.position.copy(p);
                g.add(c);
              });
              g.add(tube);
              return tube;
            });

            /* ---- output tracks ---- */
            const barGeo = new THREE.BoxGeometry(XS * 0.78, 1, 1.0);
            TRACKS_SC.forEach(([name, color], t) => {
              const y0 = Y_TR + t * TR_GAP;
              const m = new THREE.InstancedMesh(barGeo,
                mat(color, { rough: 0.3, metal: 0.04, physical: true, clearcoat: 0.5 }), NS);
              for (let i = 0; i < NS; i++) {
                const u = i / (NS - 1);
                const h = 0.18 + 2.0 * Math.exp(-((u - [0.38, 0.33, 0.36, 0.55][t]) ** 2) / 0.012)
                  + 0.5 * Math.exp(-((u - 0.78) ** 2) / 0.02) + 0.12 * ((i * 37) % 7) / 7;
                m4.compose(V(px(i), y0 + h / 2, 0), new THREE.Quaternion(), new THREE.Vector3(1, h, 1));
                m.setMatrixAt(i, m4);
              }
              g.add(m);
              const plate = new THREE.Mesh(
                new THREE.BoxGeometry(NS * XS + 0.6, 0.16, 1.2), mat(0x16202b, { rough: 0.85 }));
              plate.position.set(0, y0 - 0.08, 0);
              g.add(plate);
              const l = label(name, { color, size: 1.3, weight: 700 });
              l.center.set(0, 0.5);
              l.position.set(px(0) + 0.1, y0 + 1.35, 0.9);
              g.add(l);
            });

            /* a filter window that slides along the conv layer */
            scanMesh = new THREE.Mesh(
              new THREE.BoxGeometry(XS * 3.2, 1.5, 1.5),
              new THREE.MeshBasicMaterial({ color: PAL.accent, transparent: true, opacity: 0.17 }));
            scanMesh.position.set(0, Y_C1, 0);
            g.add(scanMesh);

            api.scene.add(g);
            const sh = contactShadow(26, { opacity: 0.4, squash: 0.5 });
            sh.position.y = -2.6;
            api.scene.add(sh);
            fitBox(api, g, 1.03);
          },
          tick(api, dt, t) {
            pulse += dt;
            if (scanMesh) scanMesh.position.x = px(((pulse * 5) % NS));
            arcMeshes.forEach((m, k) => {
              m.material.emissiveIntensity = 0.25 + 0.5 * Math.max(0, Math.sin(t * 1.6 - k * 1.1));
            });
          }
        },
        steps: [
          {
            title: 'One object, four stages',
            body: 'Bottom to top: the sequence as a 4-row matrix, a convolutional layer that reads three bases at a time, a second layer over pooled pairs, attention across the bins that survive the pooling, and the predicted assay tracks on top. Every model in this chapter is some version of this stack.',
            camera: [12, 17, 60], target: [0, 17, 0],
            pins: () => [
              { at: V(px(0), 0, 0), label: 'Input', detail: '4 × L one-hot', tone: '1' },
              { at: V(px(NS - 1), Y_AT, 0), label: 'Attention', detail: 'over pooled bins', tone: '4' },
              { at: V(px(NS - 1), Y_TR + 3 * TR_GAP, 0), label: 'Output tracks', detail: 'one per assay', tone: '2' }
            ]
          },
          {
            title: 'A model never sees letters',
            body: 'Each column is one base, written as a single 1 in the row of A, C, G or T. The four bases are then equidistant — nothing tells the network that G sits "between" C and T, because nothing in the chemistry does. An unknown base is an all-zero column, which contributes nothing to any dot product; a heterozygous site can be a 0.5/0.5 column.',
            camera: [-9, 4, 23], target: [-9, 3.4, 0],
            pins: () => [
              { at: V(px(11), ROW_Y[BI[showSeq[11]]], 0.4), label: 'A planted GATAAG', detail: 'one 1 per column', tone: '1' },
              { at: V(px(0) - 1.9, 0.05, 0), label: 'Four rows', detail: 'A · C · G · T', tone: '3' }
            ]
          },
          {
            title: 'A filter is a motif scanner',
            body: 'Each unit in the first layer is wired to three neighbouring columns and nothing else — its weights are a 4×3 matrix, which is exactly what a position weight matrix is. Pooling pairs of units into the layer above halves the resolution and doubles how much sequence each unit above can see. Stack that and the reach grows geometrically.',
            camera: [-7, 11, 32], target: [0, 10.5, 0],
            pins: () => [
              { at: V(px(13), Y_C1, 0.7), label: 'One filter, three bases', detail: 'a learned PWM', tone: '3' },
              { at: V(px(14.5), Y_C2, 0.7), label: 'Pooled', detail: 'half the bins, twice the reach', tone: '1' }
            ]
          },
          {
            title: 'Attention is the only all-pairs step',
            body: 'The pink links relate bins directly, however far apart they are — the operation an enhancer–promoter pair needs and a convolution cannot cheaply supply. It costs one score per pair, so it is run <em>here</em>, on a few thousand pooled bins, and never on raw bases: a megabase at base resolution would be about 10¹² scores per head.',
            camera: [0, 20.5, 38], target: [0, 20.5, 2],
            pins: () => [
              { at: () => V(atX(1), Y_AT + 3.2, 5.2), label: 'Long-range link', detail: 'one dot product', tone: '2' },
              { at: V(atX(4), Y_AT, 0), label: 'An attention bin', detail: '~128 bp in real models', tone: '4' }
            ]
          },
          {
            title: 'The answer is a stack of signals',
            body: 'Not a label, not a score: one aligned track per assay per cell type, upsampled back to base resolution by a decoder with skip connections. Scoring a variant then means running the stack twice and subtracting — the subject of <em>AlphaGenome</em>.',
            camera: [0, 32, 42], target: [0, 32, 0],
            pins: () => [
              { at: V(px(10), Y_TR + 2.2, 0.8), label: 'A predicted peak', detail: 'accessibility', tone: '1' },
              { at: V(px(21), Y_TR + 3 * TR_GAP + 3.4, 0.8), label: 'Same coordinates', detail: 'every track aligned', tone: '4' }
            ]
          }
        ]
      });
      root.append(el('section', { class: 'band', style: 'padding-bottom:0' },
        el('div', { class: 'wrap' }, sc.root)));
    }

    /* ====================================================== 1. encoding */
    const s1 = el('section', { class: 'band' });
    const w1 = el('div', { class: 'wrap' });
    s1.append(w1);
    w1.append(el('div', { class: 'prose' },
      el('h2', { text: 'A model never sees letters' }),
      el('p', { html: 'The obvious encoding — A=0, C=1, G=2, T=3 — is the wrong one, because it invents an ordering the chemistry does not have: it tells the model that G sits between C and T, and that the distance from A to T is three times the distance from A to C. Gradient descent will happily exploit that fiction. Hence the <strong>one-hot</strong> matrix at the bottom of the stack above, and the two things it buys that the diagram does not show: soft columns (0.5/0.5) can represent a heterozygous site or a population frequency, which is how variant-effect pipelines feed both alleles through the same network.' }),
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
      aspect: '16/7',
      legend: [[PAL.A, 'A'], [PAL.C, 'C'], [PAL.G, 'G'], [PAL.T, 'T'], [PAL.accent, 'activation'], [PAL.accent2, 'filter window']],
      note: 'A single filter of width 6 scanning a 40-base sequence with two planted <span class="m">GATAAG</span> sites (positions 9 and 28). Bars below the matrix are the raw dot product at each offset; with ReLU on, negatives are clipped to zero. Real models run hundreds of filters in parallel and stack layers on top of the result.'
    });
    w2.append(f1.root);

    let instMat = null, bars = null, windowBox = null, barGeo = null, refit1 = null;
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

    const CELL = 1.0, GAP = 0.12, STEP = CELL + GAP, ROWSTEP = 1.9, BASE_Y = -11;
    function drawBars() {
      if (!bars) return;
      const vals = acts.map(v => relu ? Math.max(0, v) : v);
      const shown = pool
        ? vals.map((_, i) => i % 4 === 0 ? Math.max(...vals.slice(i, i + 4)) : null)
        : vals;
      const scale = 7.0 / Math.max(1, ...vals.map(Math.abs));
      bars.children.forEach((m, i) => {
        const v = shown[i];
        if (v == null) { m.visible = false; return; }
        m.visible = true;
        const hgt = Math.max(0.06, Math.abs(v) * scale);
        const rad = pool ? 1.7 : 0.42;
        m.scale.set(rad, hgt, rad);
        m.position.y = BASE_Y - (v < 0 ? hgt / 2 : -hgt / 2);
        m.material.color.set(v >= 0 ? (v > 2 ? PAL.accent : PAL.accent3) : PAL.accent2);
        m.material.emissive.set(v > 2 ? PAL.accent : 0x000000);
        m.material.emissiveIntensity = v > 2 ? 0.55 : 0;
      });
    }

    const view1 = makeViewer(ctx, f1.stage, {
      camera: [0, 0, 40], noPan: false,
      build(api) {
        const g = new THREE.Group();
        const cellGeo = new THREE.BoxGeometry(CELL, CELL, 0.42);
        const onMat = BASES.map(b => mat(BASE_COLOR[b],
          { rough: 0.28, metal: 0.04, physical: true, clearcoat: 0.6 }));
        const offMat = mat(0x16202b, { rough: 0.85 });
        for (let i = 0; i < SEQLEN; i++) {
          for (let r = 0; r < 4; r++) {
            const on = BI[baseSeq[i]] === r;
            const m = new THREE.Mesh(cellGeo, on ? onMat[r] : offMat);
            m.position.set((i - SEQLEN / 2) * STEP, (1.5 - r) * ROWSTEP, 0);
            m.scale.z = on ? 1 : 0.3;
            g.add(m);
          }
        }
        // row labels
        BASES.forEach((b, r) => {
          const l = require_label(b, BASE_COLOR[b]);
          l.position.set((-SEQLEN / 2 - 1.1) * STEP, (1.5 - r) * ROWSTEP, 0);
          g.add(l);
        });
        // activation bars — round columns, capped at both ends
        bars = new THREE.Group();
        barGeo = new THREE.CylinderGeometry(1, 1, 1, 16);
        for (let p = 0; p + FW <= SEQLEN; p++) {
          const m = new THREE.Mesh(barGeo,
            mat(PAL.accent3, { rough: 0.28, metal: 0.04, physical: true, clearcoat: 0.5 }));
          m.position.set((p - SEQLEN / 2 + (FW - 1) / 2) * STEP, BASE_Y, 0);
          bars.add(m);
        }
        g.add(bars);
        const axis = new THREE.Mesh(
          new THREE.CapsuleGeometry(0.055, SEQLEN * STEP, 4, 10), mat(0x33424f, { rough: 0.6 }));
        axis.rotation.z = Math.PI / 2;
        axis.position.y = BASE_Y;
        g.add(axis);
        // position ticks under the activation axis
        [1, 10, 20, 30, 40].forEach(p => {
          const t = require_label(String(p), PAL.ink3);
          t.position.set((p - 1 - SEQLEN / 2) * STEP, BASE_Y - 1.25, 0);
          t.scale.setScalar(0.95);
          g.add(t);
        });
        const axLab = label('position along the sequence', { color: PAL.ink3, size: 0.95 });
        axLab.position.set(0, BASE_Y - 2.6, 0);
        g.add(axLab);
        // filter window outline
        windowBox = new THREE.Mesh(
          new THREE.BoxGeometry(FW * STEP, 4 * ROWSTEP + 0.5, 1.9),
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
        refit1 = refitter(api, g, 1.03);
      },
      tick(api, dt) {
        if (refit1) refit1(dt);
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
    out1.setAttribute('style', 'flex:1 1 100%');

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
      out1,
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
      const padL = 60, padR = Math.min(200, w * 0.3), padT = 20, padB = 48;
      const W2 = Math.max(40, w - padL - padR), H2 = Math.max(30, h - padT - padB);
      const maxE = 120;
      const x = i => padL + (i / maxE) * W2;
      const y = l => padT + H2 * (1 - Math.min(1, l / 0.9));
      c.font = "500 11px 'IBM Plex Mono', monospace";
      c.textBaseline = 'middle';
      /* horizontal gridlines + loss ticks */
      c.strokeStyle = '#1e2832'; c.lineWidth = 1;
      c.textAlign = 'right'; c.fillStyle = PAL.ink3;
      for (let l = 0; l <= 0.901; l += 0.15) {
        c.beginPath(); c.moveTo(padL, y(l)); c.lineTo(padL + W2, y(l)); c.stroke();
        if (Math.round(l * 100) % 30 === 0) c.fillText(l.toFixed(2), padL - 8, y(l));
      }
      /* epoch ticks */
      c.textAlign = 'center';
      for (let e = 0; e <= maxE; e += 20) {
        c.strokeStyle = '#1a232c';
        c.beginPath(); c.moveTo(x(e), padT); c.lineTo(x(e), padT + H2); c.stroke();
        c.fillStyle = PAL.ink3; c.fillText(String(e), x(e), padT + H2 + 15);
      }
      c.fillStyle = PAL.ink2; c.font = "600 11.5px Inter, sans-serif";
      c.fillText('epochs', padL + W2 / 2, padT + H2 + 34);
      c.save();
      c.translate(16, padT + H2 / 2); c.rotate(-Math.PI / 2);
      c.textAlign = 'center';
      c.fillText('binary cross-entropy loss', 0, 0);
      c.restore();
      /* curves */
      const series = [['train', PAL.accent3, 'tr'], ['validation', PAL.accent2, 'va']];
      series.forEach(([, col, key]) => {
        c.strokeStyle = col; c.lineWidth = 2.2; c.lineJoin = 'round'; c.beginPath();
        TRAIN.hist.forEach((p, j) => { const X = x(j), Y = y(p[key]); j ? c.lineTo(X, Y) : c.moveTo(X, Y); });
        c.stroke();
      });
      /* legend, swatches in the curve colours */
      let lx = padL + 10;
      c.font = "500 11.5px Inter, sans-serif"; c.textAlign = 'left';
      series.forEach(([name, col]) => {
        c.fillStyle = col; c.fillRect(lx, padT + 8, 13, 3);
        c.fillStyle = PAL.ink2; c.fillText(name, lx + 19, padT + 10);
        lx += 24 + c.measureText(name).width + 14;
      });
      /* learned filter panel */
      const fx = padL + W2 + 30, fw = Math.max(60, padR - 48);
      c.fillStyle = PAL.ink2; c.textAlign = 'left'; c.font = "600 11px Inter, sans-serif";
      c.fillText('strongest filter', fx, padT + 8);
      if (TRAIN.Wf) {
        const best = TRAIN.v.indexOf(Math.max(...TRAIN.v));
        const cw = fw / FW, ch = Math.min(18, H2 / 6), top = padT + 20;
        const mx = Math.max(0.2, ...TRAIN.Wf[best].flat().map(Math.abs));
        for (let k = 0; k < FW; k++) for (let b = 0; b < 4; b++) {
          const v = TRAIN.Wf[best][k][b] / mx;
          c.fillStyle = v >= 0 ? PAL.accent : PAL.accent2;
          c.globalAlpha = Math.abs(v) * 0.9 + 0.08;
          c.fillRect(fx + k * cw, top + b * ch, cw - 2, ch - 2);
          c.globalAlpha = 1;
        }
        c.textAlign = 'right'; c.font = "500 10px 'IBM Plex Mono', monospace";
        BASES.forEach((b, i) => {
          c.fillStyle = BASE_COLOR[b];
          c.fillText(b, fx - 5, top + i * ch + ch / 2);
        });
        c.textAlign = 'left';
        const consensus = Array.from({ length: FW }, (_, k) => {
          let bi = 0; for (let b = 1; b < 4; b++) if (TRAIN.Wf[best][k][b] > TRAIN.Wf[best][k][bi]) bi = b;
          return BASES[bi];
        }).join('');
        let ty = top + 4 * ch + 16;
        c.fillStyle = consensus === MOTIF ? PAL.accent : PAL.ink2;
        c.font = "600 13px 'IBM Plex Mono', monospace";
        c.fillText(consensus, fx, ty);
        c.fillStyle = PAL.ink3; c.font = "500 10.5px 'IBM Plex Mono', monospace";
        c.fillText('planted: ' + MOTIF, fx, ty + 17);
        /* weight-sign key, in the same two colours as the cells */
        c.fillStyle = PAL.accent; c.fillRect(fx, ty + 28, 11, 11);
        c.fillStyle = PAL.ink3; c.fillText('positive', fx + 16, ty + 34);
        c.fillStyle = PAL.accent2; c.fillRect(fx, ty + 44, 11, 11);
        c.fillStyle = PAL.ink3; c.fillText('negative', fx + 16, ty + 50);
      }
    });

    const out2 = readout('initialising…');
    out2.setAttribute('style', 'flex:1 1 100%');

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
      out2,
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
      el('p', { html: 'The mechanics behind the pink links in the showcase: each position emits a <em>query</em> (what am I looking for), a <em>key</em> (what am I) and a <em>value</em> (what I will contribute). The score between positions i and j is the dot product of query i with key j, softmaxed across j, and position i\'s output is that weighted average of values. For regulatory genomics this is the right primitive, because the biology is explicitly non-local: an enhancer acts on a promoter 10 kb or 1 Mb away, and which promoter it reaches depends on CTCF boundaries, not on distance alone (see <em>3D genome</em>). An attention head can learn "promoters attend to active enhancers inside my TAD" directly.' }),
      el('p', { html: 'The price is quadratic. Attention over L positions costs L² scores: at single-base resolution over a 1 Mb window that is 10¹² entries per head, which no accelerator will hold. Every long-range genomic model therefore attends over <strong>pooled bins</strong> — convolutions first crush 1 Mb of bases into on the order of 10⁴ bins of 128 bp, attention runs there, and the output is upsampled back. The hybrid is not a compromise; it mirrors the biology, where local sequence sets what an element is and long-range contact sets what it talks to.' })));

    const f3 = fig({
      title: 'One attention head over a locus',
      hint: 'click a row to pick the query bin',
      aspect: '16/6',
      legend: [[PAL.accent, 'promoter'], [PAL.warn, 'enhancer'], [PAL.accent3, 'CTCF site'], ['#2f3d4b', 'inert sequence'], [PAL.ink, 'the query bin']],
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
    const BIN_COL = { promoter: PAL.accent, enhancer: PAL.warn, ctcf: PAL.accent3, inert: '#2f3d4b' };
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

    let attnBars = null, rowMark = null, refit3 = null;
    const BIN_DARK = { promoter: 0x15584c, enhancer: 0x6b4608, ctcf: 0x2a3f6e, inert: 0x253039 };
    const view3 = makeViewer(ctx, f3.stage, {
      camera: [0, 18, 26],
      build(api) {
        const g = new THREE.Group();
        const geo = new THREE.CylinderGeometry(1, 1, 1, 16);
        const stripGeo = new THREE.BoxGeometry(0.86, 0.34, 1.7);
        attnBars = [];
        for (let j = 0; j < NB; j++) {
          const m = new THREE.Mesh(geo, mat(PAL.ink3,
            { rough: 0.3, metal: 0.03, env: 0.5, physical: true, clearcoat: 0.5 }));
          m.position.set((j - NB / 2) * 1.0, 0, 0);
          g.add(m); attnBars.push(m);
          const inert = BINS[j] === 'inert';
          /* Unlit, not the standard shader: the environment probe lifts these
             small flat plates until teal, blue and grey all read as pale
             blue-white. Unlit, each strip is exactly the colour of its legend
             swatch, which is the whole job of a categorical annotation track. */
          const strip = new THREE.Mesh(stripGeo, mat(BIN_COL[BINS[j]], { flat: true }));
          strip.position.set((j - NB / 2) * 1.0, -0.4, 2.6);
          strip.userData = { j };
          g.add(strip);
        }
        /* a dark rail under the feature strip, so the inert bins read as a row
           rather than as four disconnected plates */
        const rail = new THREE.Mesh(new THREE.BoxGeometry(NB + 0.6, 0.14, 2.1), mat(0x101820, { flat: true }));
        rail.position.set(0, -0.62, 2.6);
        g.add(rail);
        rowMark = new THREE.Mesh(new THREE.BoxGeometry(1.0, 0.18, 2.2),
          mat(PAL.ink, { rough: 0.3, emissive: PAL.ink, emissiveIntensity: 0.25 }));
        rowMark.position.set((qsel - NB / 2) * 1.0, -0.78, 2.6);
        g.add(rowMark);
        for (let j = 0; j < NB; j += 4) {
          const t = require_label(String(j + 1), PAL.ink3);
          t.position.set((j - NB / 2) * 1.0, -1.7, 2.6);
          t.scale.setScalar(0.95);
          g.add(t);
        }
        const ax = label('bin along the locus  ·  query bin marked in white', { color: PAL.ink3, size: 0.8 });
        ax.position.set(0, -2.7, 2.6);
        g.add(ax);
        const yl = label('attention weight from the query bin', { color: PAL.ink3, size: 0.8 });
        yl.position.set(0, 5.1, 0);
        g.add(yl);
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
          if (hit) { qsel = hit.object.userData.j; attnSlider.set(qsel + 1); refreshAttn(); }
        });
        refreshAttn();
        const tilt = () => {
          fitBox(api, g, 1.04);
          const d = api.camera.position.z - api.controls.target.z;
          api.camera.position.y += d * 0.2;
          api.controls.update(); api.setHome();
        };
        tilt();
        let t0 = 0, done = false;
        refit3 = dt => { if (done) return; t0 += dt || 0.016; if (t0 > 0.4) { done = true; tilt(); } };
      },
      tick(api, dt) { if (refit3) refit3(dt); }
    });
    function refreshAttn() {
      if (!attnBars) return;
      const row = attnRow(qsel);
      row.forEach((v, j) => {
        const hgt = Math.max(0.06, v * 9);
        attnBars[j].scale.set(0.4, hgt, 0.4);
        attnBars[j].position.y = hgt / 2;
        /* bins that receive almost nothing drop to a dark version of their own
           colour, so the few that do receive attention are the only lit objects */
        attnBars[j].material.color.set(j === qsel ? PAL.ink
          : v > 0.04 ? BIN_COL[BINS[j]] : BIN_DARK[BINS[j]]);
        attnBars[j].material.emissive.set(v > 0.12 ? BIN_COL[BINS[j]] : 0x000000);
        attnBars[j].material.emissiveIntensity = v > 0.12 ? 0.5 : 0;
      });
      if (rowMark) rowMark.position.x = (qsel - NB / 2) * 1.0;
      const top = row.map((v, j) => [v, j]).sort((a, b) => b[0] - a[0]).slice(0, 3);
      out3.set(`query: bin ${qsel + 1} (${BINS[qsel]})\n` +
        top.map(([v, j]) => `→ bin ${j + 1} ${BINS[j]}: ${(v * 100).toFixed(0)}%`).join('\n'));
    }
    const out3 = readout();
    out3.setAttribute('style', 'flex:1 1 100%');
    const attnSlider = slider({
      label: 'Query bin', min: 1, max: NB, step: 1, value: 7, format: v => 'bin ' + v,
      oninput: v => { qsel = v - 1; refreshAttn(); }
    });
    f3.controls.append(
      out3,
      segmented({
        label: 'Head behaviour', value: 'enhancer',
        options: [['enhancer', 'Promoter→enhancer'], ['local', 'Local context'], ['ctcf', 'Boundary']],
        onchange: v => { head = v; refreshAttn(); }
      }),
      attnSlider);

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
      legend: [[PAL.accent, 'ROC curve'], [PAL.accent2, 'precision–recall curve'], ['#46566a', 'random baseline (dashed)']],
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
      const padL = 56, padR = 18, padT = 34, padB = 52, gap = 54;
      const panelW = Math.max(60, (w - padL - padR - gap) / 2), H = Math.max(50, h - padT - padB);
      c.textBaseline = 'middle';
      const panel = (ox, title, data, area, baseline, col, xlab, ylab, corner) => {
        const X = v => ox + v * panelW, Y = v => padT + H * (1 - v);
        /* grid + ticks on both axes, so a point on the curve can be read off */
        c.strokeStyle = '#1a232c'; c.lineWidth = 1;
        c.font = "500 10.5px 'IBM Plex Mono', monospace"; c.fillStyle = PAL.ink3;
        for (let v = 0; v <= 1.001; v += 0.25) {
          c.beginPath(); c.moveTo(ox, Y(v)); c.lineTo(ox + panelW, Y(v)); c.stroke();
          c.beginPath(); c.moveTo(X(v), padT); c.lineTo(X(v), padT + H); c.stroke();
          c.textAlign = 'right'; c.fillText(v.toFixed(2), ox - 7, Y(v));
          c.textAlign = 'center'; c.fillText(v.toFixed(2), X(v), padT + H + 15);
        }
        c.strokeStyle = '#2e3a46'; c.lineWidth = 1;
        c.strokeRect(ox, padT, panelW, H);
        /* random baseline */
        c.strokeStyle = '#46566a'; c.setLineDash([4, 4]); c.lineWidth = 1.4;
        c.beginPath();
        if (baseline != null) { c.moveTo(ox, Y(baseline)); c.lineTo(ox + panelW, Y(baseline)); }
        else { c.moveTo(ox, Y(0)); c.lineTo(ox + panelW, Y(1)); }
        c.stroke(); c.setLineDash([]);
        /* the curve, clipped to the panel so it never draws over the frame */
        c.save();
        c.beginPath(); c.rect(ox, padT, panelW, H); c.clip();
        c.strokeStyle = col; c.lineWidth = 2.4; c.lineJoin = 'round';
        c.beginPath();
        data.forEach(([vx, vy], i) => { const px = X(vx), py = Y(vy); i ? c.lineTo(px, py) : c.moveTo(px, py); });
        c.stroke();
        c.restore();
        /* titles and area */
        c.fillStyle = PAL.ink; c.font = "600 12.5px Inter, sans-serif"; c.textAlign = 'left';
        c.fillText(title, ox, padT - 16);
        c.fillStyle = col; c.font = "700 17px 'IBM Plex Mono', monospace";
        c.textAlign = 'right';
        c.fillText(area.toFixed(3), ox + panelW - 12, corner === 'tr' ? padT + 20 : padT + H - 18);
        c.textAlign = 'left';
        c.fillStyle = PAL.ink2; c.font = "600 11.5px Inter, sans-serif";
        c.textAlign = 'center'; c.fillText(xlab, ox + panelW / 2, padT + H + 34);
        c.save(); c.translate(ox - 40, padT + H / 2); c.rotate(-Math.PI / 2);
        c.fillText(ylab, 0, 0); c.restore();
      };
      panel(padL, 'ROC', cv.roc, cv.auroc, null, PAL.accent,
        'false positive rate', 'true positive rate', 'br');
      panel(padL + panelW + gap, 'Precision–recall', cv.pr, cv.auprc, cv.base, PAL.accent2,
        'recall', 'precision', 'tr');
      out4.set(`AUROC ${cv.auroc.toFixed(3)}   AUPRC ${cv.auprc.toFixed(3)}\n` +
        `positives ${(cv.base * 100).toFixed(1)}% of the test set — random AUPRC would be ${cv.base.toFixed(3)}` +
        (leak > 0 ? `\nleakage inflating both by memorisation` : ''));
    });
    const out4 = readout();
    out4.setAttribute('style', 'flex:1 1 100%');
    f4.controls.append(
      out4,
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
