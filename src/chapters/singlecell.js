import {
  el, fig, makeViewer, fitView, slider, segmented, toggle, button, readout,
  canvas2d, quiz, mat, label, rng, gauss, PAL, THREE
} from '../kit.js';
import { fitObject } from '../lib/pdb.js';

/* fitObject frames from +Z; a three-dimensional scatter only reads as three
   dimensional from an angle, so swing the fitted camera round its target. */
function orbitView(api, elev = 0.38, azim = 0.62) {
  const t = api.controls.target;
  const d = api.camera.position.distanceTo(t);
  api.camera.position.set(
    t.x + d * Math.cos(elev) * Math.sin(azim),
    t.y + d * Math.sin(elev),
    t.z + d * Math.cos(elev) * Math.cos(azim));
  api.controls.update();
  api.setHome();
}

/* ---------------- simulated experiment ---------------- */
const NCELL = 520, NGENE = 120, NTYPE = 4;
const TYPE_NAME = ['T cell', 'B cell', 'Monocyte', 'NK cell'];
const TYPE_COL = ['#2ee6c2', '#7aa2ff', '#ffb02e', '#ff4fa3'];
const CLUSTER_COL = ['#2ee6c2', '#7aa2ff', '#ffb02e', '#ff4fa3', '#35c46a', '#c678ff', '#ff8a3d',
  '#4dd0e1', '#9ccc65', '#f06292', '#64b5f6', '#ffd54f', '#a1887f', '#80cbc4', '#e57373'];

function makeTruth() {
  const r = rng(424242);
  const base = Array.from({ length: NGENE }, () => Math.exp(gauss(r) * 1.7 + 0.2));
  const program = [];
  for (let t = 0; t < NTYPE; t++) {
    const p = new Array(NGENE).fill(1);
    for (let g = t * 8; g < t * 8 + 8; g++) p[g] = 8 + r() * 12;        // marker block
    for (let g = 40 + t * 6; g < 46 + t * 6; g++) p[g] = 0.2;           // repressed block
    program.push(p);
  }
  const cells = [];
  for (let i = 0; i < NCELL; i++) {
    const t = Math.floor(r() * NTYPE);
    cells.push({ type: t, batch: i % 2, jitter: Array.from({ length: NGENE }, () => Math.exp(gauss(r) * 0.25)) });
  }
  return { base, program, cells };
}
const TRUTH = makeTruth();

function simulate(depth, noise, batchOn) {
  const r = rng(99 + Math.round(depth) * 13 + Math.round(noise * 100) + (batchOn ? 7 : 0));
  const batchShift = Array.from({ length: NGENE }, () => Math.exp(gauss(r) * 0.55));
  const X = new Float64Array(NCELL * NGENE);
  let totalZero = 0, detected = 0;
  TRUTH.cells.forEach((c, i) => {
    const rate = new Float64Array(NGENE);
    let tot = 0;
    for (let g = 0; g < NGENE; g++) {
      let v = TRUTH.base[g] * TRUTH.program[c.type][g] * (1 + noise * (c.jitter[g] - 1) * 4);
      if (batchOn && c.batch === 1) v *= batchShift[g];
      rate[g] = Math.max(1e-6, v); tot += rate[g];
    }
    const libs = depth * (0.6 + r() * 0.8);                              // cells differ in depth
    for (let g = 0; g < NGENE; g++) {
      const lam = libs * rate[g] / tot;
      let k;
      if (lam < 25) { const L = Math.exp(-lam); let n = 0, p = 1; do { n++; p *= r(); } while (p > L); k = n - 1; }
      else k = Math.max(0, Math.round(lam + gauss(r) * Math.sqrt(lam)));
      X[i * NGENE + g] = k;
      if (k === 0) totalZero++; else detected++;
    }
  });
  return { X, zeroFrac: totalZero / (NCELL * NGENE), meanDetected: detected / NCELL };
}

/* CPM + log1p + gene z-score */
function preprocess(X) {
  const Y = new Float64Array(NCELL * NGENE);
  for (let i = 0; i < NCELL; i++) {
    let tot = 0;
    for (let g = 0; g < NGENE; g++) tot += X[i * NGENE + g];
    tot = tot || 1;
    for (let g = 0; g < NGENE; g++) Y[i * NGENE + g] = Math.log1p(X[i * NGENE + g] / tot * 1e4);
  }
  for (let g = 0; g < NGENE; g++) {
    let m = 0; for (let i = 0; i < NCELL; i++) m += Y[i * NGENE + g];
    m /= NCELL;
    let v = 0; for (let i = 0; i < NCELL; i++) v += (Y[i * NGENE + g] - m) ** 2;
    const sd = Math.sqrt(v / (NCELL - 1)) || 1;
    for (let i = 0; i < NCELL; i++) Y[i * NGENE + g] = (Y[i * NGENE + g] - m) / sd;
  }
  return Y;
}

/* PCA by power iteration with deflation — no libraries */
function pca(Y, nPC) {
  const C = new Float64Array(NGENE * NGENE);
  for (let a = 0; a < NGENE; a++) {
    for (let b = a; b < NGENE; b++) {
      let s = 0;
      for (let i = 0; i < NCELL; i++) s += Y[i * NGENE + a] * Y[i * NGENE + b];
      s /= (NCELL - 1);
      C[a * NGENE + b] = s; C[b * NGENE + a] = s;
    }
  }
  const r = rng(13), comps = [], evals = [];
  let trace = 0; for (let a = 0; a < NGENE; a++) trace += C[a * NGENE + a];
  for (let k = 0; k < nPC; k++) {
    let v = Array.from({ length: NGENE }, () => r() - 0.5);
    let lam = 0;
    for (let it = 0; it < 70; it++) {
      const w = new Float64Array(NGENE);
      for (let a = 0; a < NGENE; a++) { let s = 0; for (let b = 0; b < NGENE; b++) s += C[a * NGENE + b] * v[b]; w[a] = s; }
      let n = Math.hypot(...w) || 1;
      lam = n;
      v = Array.from(w, x => x / n);
    }
    comps.push(v); evals.push(lam);
    for (let a = 0; a < NGENE; a++) for (let b = 0; b < NGENE; b++) C[a * NGENE + b] -= lam * v[a] * v[b];
  }
  const scores = [];
  for (let i = 0; i < NCELL; i++) {
    const s = [];
    for (let k = 0; k < nPC; k++) {
      let acc = 0;
      for (let g = 0; g < NGENE; g++) acc += Y[i * NGENE + g] * comps[k][g];
      s.push(acc);
    }
    scores.push(s);
  }
  return { scores, evals, trace };
}

/* kNN graph + force layout: a cheap stand-in for UMAP */
function neighbourLayout(scores, nPC, k = 12) {
  const n = scores.length;
  const d2 = (a, b) => { let s = 0; for (let i = 0; i < nPC; i++) s += (scores[a][i] - scores[b][i]) ** 2; return s; };
  const nbr = [];
  for (let i = 0; i < n; i++) {
    const arr = [];
    for (let j = 0; j < n; j++) if (j !== i) arr.push([d2(i, j), j]);
    arr.sort((x, y) => x[0] - y[0]);
    nbr.push(arr.slice(0, k).map(x => x[1]));
  }
  const r = rng(808);
  const P = Array.from({ length: n }, () => [gauss(r) * 2, gauss(r) * 2]);
  for (let it = 0; it < 260; it++) {
    const a = 0.06 * (1 - it / 260) + 0.004;
    for (let i = 0; i < n; i++) {
      for (const j of nbr[i]) {
        const dx = P[j][0] - P[i][0], dy = P[j][1] - P[i][1];
        P[i][0] += a * dx; P[i][1] += a * dy;
        P[j][0] -= a * dx * 0.5; P[j][1] -= a * dy * 0.5;
      }
      for (let s = 0; s < 4; s++) {
        const j = Math.floor(r() * n);
        if (j === i) continue;
        const dx = P[i][0] - P[j][0], dy = P[i][1] - P[j][1];
        const dd = Math.max(0.05, dx * dx + dy * dy);
        P[i][0] += a * 3 * dx / dd; P[i][1] += a * 3 * dy / dd;
      }
    }
  }
  return P;
}

/* k-means++ on the first few PCs */
function kmeans(scores, k, dims) {
  const r = rng(5150), n = scores.length;
  const d2 = (a, b) => { let s = 0; for (let i = 0; i < dims; i++) s += (a[i] - b[i]) ** 2; return s; };
  const cent = [scores[Math.floor(r() * n)].slice(0, dims)];
  while (cent.length < k) {
    const d = scores.map(s => Math.min(...cent.map(c => d2(s, c))));
    const tot = d.reduce((a, b) => a + b, 0) || 1;
    let x = r() * tot, pick = 0;
    for (let i = 0; i < n; i++) { x -= d[i]; if (x <= 0) { pick = i; break; } }
    cent.push(scores[pick].slice(0, dims));
  }
  let assign = new Array(n).fill(0);
  for (let it = 0; it < 30; it++) {
    assign = scores.map(s => { let bi = 0, bd = Infinity; cent.forEach((c, i) => { const d = d2(s, c); if (d < bd) { bd = d; bi = i; } }); return bi; });
    const sums = cent.map(() => new Array(dims).fill(0)), cnt = cent.map(() => 0);
    scores.forEach((s, i) => { cnt[assign[i]]++; for (let d = 0; d < dims; d++) sums[assign[i]][d] += s[d]; });
    cent.forEach((c, i) => { if (cnt[i]) for (let d = 0; d < dims; d++) c[d] = sums[i][d] / cnt[i]; });
  }
  return assign;
}

export default {
  title: 'Single cells',
  lede: 'Bulk RNA-seq measures the average of a tissue, which is often the average of things that have nothing in common. Single-cell methods give you one count vector per cell — and a new set of artefacts, plus an embedding whose geometry is far less meaningful than it looks.',
  questions: ['How is one cell\'s RNA captured?', 'Are all those zeros real?', 'What does a UMAP preserve?', 'How many cell types are there, really?'],

  async render(root, ctx) {

    /* ============== 1 · capture ============== */
    const s1 = el('section', { class: 'band' });
    const w1 = el('div', { class: 'wrap' });
    s1.append(w1);
    w1.append(el('div', { class: 'prose' },
      el('h2', { text: 'One droplet, one barcode' }),
      el('p', { html: 'The dominant method puts a single cell and a single gel bead into the same oil droplet. Every oligonucleotide on that bead carries the same <strong>cell barcode</strong> and a different <strong>unique molecular identifier</strong>. The cell is lysed inside the droplet, its polyadenylated RNA is captured and reverse-transcribed onto those oligos, and then everything is pooled and sequenced together: the barcode says which cell a read came from, the UMI says which original molecule. Counting distinct UMIs rather than reads removes PCR duplication, which is why single-cell counts are usually small integers rather than the deep counts of <em>Measuring expression</em>.' }),
      el('p', { html: 'The numbers set expectations. Capture efficiency is roughly 10–30% of a cell\'s mRNA, so a typical experiment detects 1000–5000 genes and 5000–50 000 UMIs per cell, across 5000–20 000 cells. Most entries of the matrix are therefore zero — commonly 80–95%. The important question is whether those zeros mean "not expressed" or "not sampled".' })));

    const f1 = fig({
      title: 'A simulated experiment, from counts to a 3D embedding',
      hint: 'orbit · change depth, noise, batch · recolour',
      legend: TYPE_NAME.map((n, i) => [TYPE_COL[i], n]),
      note: 'The matrix is simulated (520 cells, 120 genes, four cell types with marker programmes, Poisson sampling at the depth you set) and then run through the real pipeline: CPM normalisation, log1p, gene z-scoring, and PCA computed here by power iteration. Nothing is pre-baked — drop the depth and the structure genuinely degrades.'
    });
    w1.append(f1.root);

    let depth = 2500, noise = 0.2, batchOn = false, colorBy = 'type', nPC = 5, kClust = 4;
    let sim = null, Y = null, pcaRes = null, layout2d = null;
    let pointsObj = null, geom = null;

    let pending = 0;
    ctx.onCleanup(() => clearTimeout(pending));
    function recomputeSoon(api, redoLayout) {
      clearTimeout(pending);
      pending = setTimeout(() => recompute(api, redoLayout), 70);
    }
    function recompute(api, redoLayout) {
      sim = simulate(depth, noise, batchOn);
      Y = preprocess(sim.X);
      pcaRes = pca(Y, Math.max(3, nPC));
      if (redoLayout) layout2d = null;
      paintPoints(api);
      if (c2) c2.render();
    }

    function cellColor(i) {
      const c = TRUTH.cells[i];
      if (colorBy === 'type') return new THREE.Color(TYPE_COL[c.type]);
      if (colorBy === 'batch') return new THREE.Color(c.batch ? PAL.accent2 : PAL.accent3);
      // colour by one marker gene (gene 2 — a T-cell marker)
      const v = Math.log1p(sim.X[i * NGENE + 2]);
      const t = Math.min(1, v / 4.5);
      return new THREE.Color().setHSL(0.52 - 0.52 * t, 0.85, 0.25 + 0.4 * t);
    }

    const _dum = new THREE.Object3D();
    function paintPoints(api) {
      if (!api || !pointsObj) return;
      let mx = 0;
      pcaRes.scores.forEach(s => { for (let k = 0; k < 3; k++) mx = Math.max(mx, Math.abs(s[k])); });
      const sc = 9 / (mx || 1);
      pcaRes.scores.forEach((s, i) => {
        _dum.position.set(s[0] * sc, s[1] * sc, s[2] * sc);
        _dum.updateMatrix();
        pointsObj.setMatrixAt(i, _dum.matrix);
        pointsObj.setColorAt(i, cellColor(i));
      });
      pointsObj.instanceMatrix.needsUpdate = true;
      if (pointsObj.instanceColor) pointsObj.instanceColor.needsUpdate = true;
      const varExp = pcaRes.evals.slice(0, 3).reduce((a, b) => a + b, 0) / pcaRes.trace;
      pcOut.set(
        `${NCELL} cells · ${NGENE} genes · ${Math.round(sim.meanDetected)} genes detected per cell on average\n` +
        `zeros in the matrix: ${(sim.zeroFrac * 100).toFixed(0)}%  (real matrices: 80–95%, with 20 000 genes)\n` +
        `PC1–3 explain ${(varExp * 100).toFixed(0)}% of the variance`);
    }

    const pcOut = readout();
    f1.stage.append(el('div', { class: 'overlay' }, pcOut));

    const v1 = makeViewer(ctx, f1.stage, {
      camera: [0, 0, 30], minDistance: 6, maxDistance: 90,
      build(api) {
        /* lit spheres rather than THREE.Points: a point sprite is a flat square that
           ignores the lighting entirely, and 520 instances cost nothing */
        geom = new THREE.SphereGeometry(0.26, 12, 9);
        pointsObj = new THREE.InstancedMesh(geom, new THREE.MeshPhysicalMaterial({
          roughness: 0.35, metalness: 0.04, clearcoat: 0.4, clearcoatRoughness: 0.3, envMapIntensity: 1.15
        }), NCELL);
        pointsObj.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
        api.scene.add(pointsObj);
        const axes = new THREE.Group();
        const axMat = mat(0x2b3947, { rough: 0.5, metal: 0.05 });
        [['PC1', [11, 0, 0]], ['PC2', [0, 11, 0]], ['PC3', [0, 0, 11]]].forEach(([t, p]) => {
          const l = label(t, { color: PAL.ink3, size: 1.5 });
          l.position.set(p[0] * 1.14, p[1] * 1.14, p[2] * 1.14); axes.add(l);
          const v = new THREE.Vector3(...p);
          const rod = new THREE.Mesh(new THREE.CapsuleGeometry(0.08, v.length(), 3, 10), axMat);
          rod.position.copy(v).multiplyScalar(0.5);
          rod.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), v.clone().normalize());
          axes.add(rod);
        });
        api.scene.add(axes);
        recompute(api, true);
        fitObject(api, api.scene, 1.12);
        orbitView(api, 0.38, 0.62);
      }
    });

    f1.controls.append(
      slider({ label: 'Sequencing depth', min: 300, max: 20000, step: 100, value: 2500, format: v => v.toLocaleString('en') + ' UMI', oninput: v => { depth = v; recomputeSoon(v1.api, true); } }),
      slider({ label: 'Biological noise', min: 0, max: 1, step: 0.05, value: 0.2, format: v => v.toFixed(2), oninput: v => { noise = v; recomputeSoon(v1.api, true); } }),
      segmented({
        label: 'Colour by', value: 'type', options: [['type', 'Cell type'], ['gene', 'Marker gene'], ['batch', 'Batch']],
        onchange: v => { colorBy = v; paintPoints(v1.api); if (c2) c2.render(); }
      }),
      el('div', { class: 'ctl' }, el('span', { class: 'lab', text: 'Confound it' }),
        toggle({ label: 'Batch effect between the two halves', onchange: v => { batchOn = v; recompute(v1.api, true); } })));

    w1.append(el('div', { class: 'prose' },
      el('p', { html: 'Drop the depth slider to 500 UMIs and watch the four clouds merge: at that point most marker genes are zero in most cells simply because nothing was sampled, and no clustering method can recover what was never measured. Raise it and the structure sharpens, with diminishing returns — the usual trade is more cells at lower depth, since cell number buys resolution of rare populations while depth buys per-cell precision.' }),
      el('p', { html: 'This is the honest account of <strong>dropout</strong>. For years zeros were modelled as a separate "zero-inflation" process, as if the assay actively lost molecules. Work on UMI-based protocols showed that the zeros are mostly ordinary <strong>sampling</strong>: a gene with 5 transcripts in a cell, at 15% capture, is simply absent most of the time. That is why UMI count models are Poisson or negative binomial without an extra inflation term, and why imputing zeros can invent structure that was not there.' }),
      el('p', { html: 'Turn on the batch toggle and the clouds split in two along a direction that has nothing to do with biology. The fix is design first — multiplex samples from different conditions into the same run so batch and condition are not confounded — then integration methods such as Harmony or mutual-nearest-neighbour correction, which align shared cell populations across batches. Integration cannot rescue a design where every treated sample was run on a different day; that failure mode is identical to the one in <em>Measuring expression</em>.' })));

    /* ============== 2 · embeddings ============== */
    const s2 = el('section', { class: 'band', style: 'padding-top:0' });
    const w2 = el('div', { class: 'wrap' });
    s2.append(w2);
    w2.append(el('div', { class: 'prose' },
      el('h2', { text: 'What a UMAP is, and what it is not' }),
      el('p', { html: 'PCA is a linear projection: the axes are real directions in gene space, distances are meaningful, and you can read off which genes load on which component. It is also usually too blunt to separate related cell states in two dimensions, which is why the standard pipeline keeps 20–50 PCs, builds a <strong>k-nearest-neighbour graph</strong> in that space, and then draws that graph in two dimensions with UMAP or t-SNE.' }),
      el('p', { html: 'Those algorithms optimise a neighbourhood-preservation objective: points that were near each other in PC space should end up near each other on the page. Nothing in the objective constrains the distance <em>between</em> clusters, their sizes, or their relative positions. Two clusters sitting far apart on a UMAP are not more different than two that sit close; a cluster that looks big is not more variable. The only defensible reading of a UMAP is "these cells were neighbours in the high-dimensional space". Everything else — the shape of the continents, the gaps, the arrangement — is an artefact of the layout.' })));

    const f2 = fig({
      title: 'The same cells, projected two ways',
      hint: 'rebuild the neighbour layout and compare',
      aspect: '16/8',
      note: 'The right-hand panel is a neighbour-graph force layout computed in the browser from the k-nearest-neighbour graph in PC space. It is a simplified stand-in for UMAP, not UMAP itself, and it is included precisely to show how much the picture can move while the underlying data do not.'
    });
    w2.append(f2.root);
    const lOut = readout();
    let autoLayout = false;
    function runLayout() {
      if (!pcaRes) return;
      layout2d = neighbourLayout(pcaRes.scores, Math.min(nPC, pcaRes.scores[0].length), 12);
      lOut.set(`k-NN graph: k = 12 in ${nPC} PCs\nneighbour layouts are stochastic — rerun and the\ncontinents move, while the neighbourhoods do not`);
      c2.render();
    }
    f2.stage.append(el('div', { class: 'overlay' }, lOut));
    const c2 = canvas2d(ctx, f2.stage, (c, w, h) => {
      if (!pcaRes) return;
      const half = w / 2;
      const draw = (pts, x0, title, colorFn) => {
        const xs = pts.map(p => p[0]), ys = pts.map(p => p[1]);
        const mnx = Math.min(...xs), mxx = Math.max(...xs), mny = Math.min(...ys), mxy = Math.max(...ys);
        const pad = 30, W = half - pad * 2, H = h - pad * 2 - 18;
        const sc = Math.min(W / Math.max(1e-6, mxx - mnx), H / Math.max(1e-6, mxy - mny));
        pts.forEach((p, i) => {
          const X = x0 + half / 2 + (p[0] - (mnx + mxx) / 2) * sc;
          const Yc = pad + 18 + H / 2 + (p[1] - (mny + mxy) / 2) * sc;
          c.fillStyle = colorFn(i);
          c.beginPath(); c.arc(X, Yc, 2.6, 0, 7); c.fill();
        });
        c.fillStyle = PAL.ink2; c.font = "600 12px Inter, sans-serif"; c.textAlign = 'center';
        c.fillText(title, x0 + half / 2, 18);
      };
      const colFn = i => {
        const cc = TRUTH.cells[i];
        if (colorBy === 'batch') return cc.batch ? PAL.accent2 : PAL.accent3;
        if (colorBy === 'gene') { const t = Math.min(1, Math.log1p(sim.X[i * NGENE + 2]) / 4.5); return `hsl(${(0.52 - 0.52 * t) * 360},80%,${25 + 40 * t}%)`; }
        return TYPE_COL[cc.type];
      };
      draw(pcaRes.scores.map(s => [s[0], s[1]]), 0, 'PCA — PC1 vs PC2 (distances mean something)', colFn);
      if (layout2d) draw(layout2d, half, `Neighbour-graph layout from ${nPC} PCs (distances do not)`, colFn);
      else {
        c.fillStyle = PAL.ink3; c.font = "500 12px 'IBM Plex Mono', monospace"; c.textAlign = 'center';
        c.fillText(autoLayout ? 'computing neighbour layout…' : 'press “Run neighbour layout”', half + half / 2, h / 2);
        // half a figure that says "press a button" is half a figure: run it once by
        // itself the first time the panel is drawn, and leave the button for reruns
        if (!autoLayout) {
          autoLayout = true;
          setTimeout(() => { runLayout(); }, 60);
        }
      }
      c.strokeStyle = '#1e2832'; c.beginPath(); c.moveTo(half, 8); c.lineTo(half, h - 8); c.stroke();
    });
    f2.controls.append(
      el('div', { class: 'ctl' }, el('span', { class: 'lab', text: 'Layout' }),
        el('div', { class: 'btn-row' },
          button('Rerun neighbour layout', () => {
            lOut.set('computing layout…');
            setTimeout(runLayout, 30);
          }, { primary: true }))),
      slider({
        label: 'PCs used for the graph', min: 2, max: 12, step: 1, value: 5, format: v => v + ' PCs',
        oninput: v => { nPC = v; recomputeSoon(v1.api, true); }
      }));

    /* ============== 3 · clustering ============== */
    const s3 = el('section', { class: 'band', style: 'padding-top:0' });
    const w3 = el('div', { class: 'wrap' });
    s3.append(w3);
    w3.append(el('div', { class: 'prose' },
      el('h2', { text: 'How many cell types are in your tissue?' }),
      el('p', { html: 'Clustering is where interpretation enters. Louvain and Leiden community detection, the standard choices, take a resolution parameter; raise it and clusters subdivide, lower it and they merge. There is no setting that is correct in general, because "cell type" is not a property the data carry — it is a decision about how much difference counts as a difference. Real tissue contains discrete types, continuous activation states and transitional cells all at once, and a clustering forces all three into boxes.' })));

    const f3 = fig({
      title: 'The same 520 cells, split as many ways as you like',
      hint: 'drag the resolution',
      aspect: '16/8',
      note: 'k-means++ run in the browser on the first five principal components of the simulated data. Louvain/Leiden behave differently in detail, but the lesson is the same: the number of clusters is set by a parameter, and every setting produces confident-looking marker genes.'
    });
    w3.append(f3.root);
    let assign = null;
    const kOut = readout();
    f3.stage.append(el('div', { class: 'overlay' }, kOut));
    const c3 = canvas2d(ctx, f3.stage, (c, w, h) => {
      if (!pcaRes) return;
      assign = kmeans(pcaRes.scores, kClust, 5);
      const pts = pcaRes.scores.map(s => [s[0], s[1]]);
      const xs = pts.map(p => p[0]), ys = pts.map(p => p[1]);
      const mnx = Math.min(...xs), mxx = Math.max(...xs), mny = Math.min(...ys), mxy = Math.max(...ys);
      const pad = 34, W = w - pad * 2, H = h - pad * 2;
      const sc = Math.min(W / (mxx - mnx), H / (mxy - mny));
      pts.forEach((p, i) => {
        const X = w / 2 + (p[0] - (mnx + mxx) / 2) * sc;
        const Yc = h / 2 + (p[1] - (mny + mxy) / 2) * sc;
        c.fillStyle = CLUSTER_COL[assign[i] % CLUSTER_COL.length];
        c.beginPath(); c.arc(X, Yc, 2.8, 0, 7); c.fill();
      });
      // how well does the clustering match the truth?
      const tab = {};
      assign.forEach((a, i) => { const t = TRUTH.cells[i].type; tab[a] = tab[a] || new Array(NTYPE).fill(0); tab[a][t]++; });
      let pure = 0;
      Object.values(tab).forEach(row => pure += Math.max(...row));
      kOut.set(`resolution → ${kClust} clusters (true types: ${NTYPE})\n` +
        `purity: ${(100 * pure / NCELL).toFixed(0)}% of cells sit in their cluster's majority type\n` +
        (kClust > NTYPE ? 'over-splitting keeps purity high — it just invents distinctions' :
          kClust < NTYPE ? 'under-splitting merges real types and purity falls' : 'matches the truth here'));
    });
    f3.controls.append(slider({
      label: 'Clustering resolution', min: 2, max: 15, step: 1, value: 4,
      format: v => v + ' clusters', oninput: v => { kClust = v; c3.render(); }
    }));

    w3.append(el('div', { class: 'prose' },
      el('p', { html: 'Push the slider to 15 and every cluster still yields marker genes that pass a test, because with 500 cells and a few thousand genes something always differs. The discipline is to ask whether a cluster is reproducible across samples, whether its markers are coherent, and whether it survives at other resolutions — not whether the algorithm returned it.' }),
      el('h3', { text: 'Beyond discrete types' }),
      el('p', { html: 'Where biology is continuous — differentiation, activation, the cell cycle — <strong>pseudotime</strong> methods order cells along a trajectory through the graph instead of boxing them. <strong>RNA velocity</strong> goes further and tries to infer direction, using the ratio of unspliced (intron-containing) to spliced reads as a sign of whether a gene is being switched on or off; it is a genuinely clever idea whose assumptions about constant kinetics are often violated, so velocity arrows should be read as hypotheses. Large <strong>cell atlases</strong> stitch millions of cells together, and are increasingly the training data for foundation models over cells — which inherit everything above: the capture efficiency, the batch structure, the clustering choices.' })));

    const s4 = el('section', { class: 'band', style: 'padding-top:0' });
    s4.append(el('div', { class: 'wrap' }, quiz(ctx, [
      {
        q: 'A gene shows zero counts in 70% of cells of a type that truly expresses it. The best explanation is usually:',
        options: [
          'The assay actively destroys those molecules (zero inflation)',
          'Sampling: with a handful of transcripts and ~10–30% capture, zero is the most likely observation',
          'The gene is silenced in those cells',
          'A barcode collision'
        ],
        answer: 1,
        why: 'For UMI-based protocols the zeros are consistent with ordinary Poisson sampling of a small number of molecules — the finding that moved the field away from zero-inflated models. The practical consequence: do not impute zeros to "fix" them, and compare groups with count models rather than treating zeros as missing data.'
      },
      {
        q: 'Two clusters sit at opposite ends of a UMAP. What can you conclude?',
        options: [
          'They are the most transcriptionally different pair in the dataset',
          'They are developmentally distant',
          'Almost nothing — inter-cluster distance in a UMAP is not interpretable',
          'They come from different batches'
        ],
        answer: 2,
        why: 'UMAP and t-SNE optimise local neighbourhoods; global arrangement is largely arbitrary and changes with the random seed, the number of PCs and the parameters. If you want to compare how different two populations are, measure it in PC space or on expression directly, and quote that number.'
      },
      {
        q: 'Your analysis finds 14 clusters; a reviewer\'s re-analysis of the same data finds 6. Who is right?',
        options: [
          'Whoever used more PCs',
          'Neither necessarily — cluster count is set by a resolution parameter, so the claim has to be defended by reproducibility and marker coherence',
          'The one with more clusters, since finer structure is always better',
          'The one with fewer clusters, since it is more parsimonious'
        ],
        answer: 1,
        why: 'Resolution is a knob, not a measurement. The useful questions are whether a cluster reappears in independent samples, whether its markers make biological sense together, and whether anything downstream depends on the split. This is the same modelling-choice problem that returns in Regulatory networks, where "cell type" becomes an attractor rather than a label.'
      }
    ])));

    root.append(s1, s2, s3, s4);
  }
};
