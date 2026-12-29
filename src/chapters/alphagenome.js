import {
  el, fig, makeViewer, slider, segmented, toggle, button, readout, canvas2d, quiz,
  label, mat, PAL, THREE, rng, cleanSeq
} from '../kit.js';

/* Exact front-on framing. fitObject() in pdb.js samples every 11th vertex, which
   on scenes built from boxes means the same few corners of every box and a
   centre that drifts; a Box3 is exact here and counts the sprite labels, which
   must not be clipped either. */
function fitBox(api, obj, pad = 1.03) {
  obj.updateWorldMatrix(true, true);
  obj.traverse(o => { if (o.isInstancedMesh) o.computeBoundingBox(); });
  const bb = new THREE.Box3().setFromObject(obj);
  if (!isFinite(bb.min.x)) return;
  const c = bb.getCenter(new THREE.Vector3());
  const sz = bb.getSize(new THREE.Vector3());
  const cam = api.camera, cv = api.renderer.domElement;
  const w = cv.clientWidth || cv.width, h = cv.clientHeight || cv.height;
  if (w && h) { cam.aspect = w / h; cam.updateProjectionMatrix(); }
  const t = Math.tan(THREE.MathUtils.degToRad(cam.fov) / 2);
  const d = Math.max((sz.y / 2) / t, (sz.x / 2) / (t * Math.max(0.3, cam.aspect))) * pad + sz.z / 2;
  cam.position.set(c.x, c.y, c.z + d);
  api.controls.target.copy(c);
  api.controls.update();
  api.setHome();
}

/* ------------------------------------------------------------------ *
 * A deliberately small, hand-written sequence→track model.            *
 * It is NOT AlphaGenome and makes no claim to accuracy: it exists so  *
 * the chapter can show the SHAPE of the problem — one sequence in,    *
 * many aligned tracks out, and a difference when you change a base.   *
 * ------------------------------------------------------------------ */
const MOTIFS = {
  TATA: { seq: 'TATAAA', w: 1.5, label: 'TATA box' },
  SP1: { seq: 'GGGCGG', w: 1.1, label: 'SP1 / GC box' },
  CAAT: { seq: 'CCAAT', w: 0.8, label: 'CCAAT box' },
  EBOX: { seq: 'CACGTG', w: 1.0, label: 'E-box' },
  CTCF: { seq: 'CCCTC', w: 1.2, label: 'CTCF-like' },
  DONOR: { seq: 'GGTAAG', w: 1.4, label: "5′ splice site" },
  ACCEPTOR: { seq: 'TTTTAG', w: 1.2, label: "3′ splice site" }
};

function smooth(arr, radius) {
  const out = new Float32Array(arr.length);
  let sum = 0;
  const w = radius * 2 + 1;
  for (let i = 0; i < arr.length + radius; i++) {
    if (i < arr.length) sum += arr[i];
    if (i - w >= 0) sum -= arr[i - w];
    if (i - radius >= 0) out[i - radius] = sum / w;
  }
  return out;
}
function findAll(seq, motif) {
  const hits = [];
  let i = seq.indexOf(motif);
  while (i !== -1) { hits.push(i); i = seq.indexOf(motif, i + 1); }
  return hits;
}
function predictTracks(seq) {
  const L = seq.length;
  const gc = new Float32Array(L);
  for (let i = 0; i < L; i++) gc[i] = (seq[i] === 'G' || seq[i] === 'C') ? 1 : 0;
  const gcS = smooth(gc, 24);
  const motifHit = new Float32Array(L);
  const found = [];
  for (const [k, m] of Object.entries(MOTIFS)) {
    for (const pos of findAll(seq, m.seq)) {
      found.push({ k, pos, label: m.label });
      for (let d = -6; d <= 6; d++) {
        const i = pos + d;
        if (i >= 0 && i < L) motifHit[i] += m.w * (1 - Math.abs(d) / 9);
      }
    }
  }
  const access = smooth(motifHit, 14);
  const atac = new Float32Array(L);
  for (let i = 0; i < L; i++) atac[i] = Math.max(0, access[i] * 2.2 + (gcS[i] - 0.45) * 1.3);
  // TSS = strongest accessible point in the first half (a stand-in for promoter calling)
  let tss = 0;
  for (let i = 0; i < L; i++) if (atac[i] > atac[tss]) tss = i;
  const cage = new Float32Array(L);
  for (let i = 0; i < L; i++) cage[i] = atac[tss] * Math.exp(-((i - tss) ** 2) / (2 * 14 ** 2));
  const k4 = new Float32Array(L), k27 = new Float32Array(L);
  for (let i = 0; i < L; i++) {
    k4[i] = atac[tss] * Math.exp(-((Math.abs(i - tss) - 30) ** 2) / (2 * 26 ** 2)) * 0.9;
    k27[i] = Math.max(0, atac[i] * 0.8 - 0.1);
  }
  // RNA coverage: from the TSS, decaying, interrupted by introns between donor and acceptor
  const rna = new Float32Array(L);
  const donors = findAll(seq, MOTIFS.DONOR.seq), acceptors = findAll(seq, MOTIFS.ACCEPTOR.seq);
  const intron = new Uint8Array(L);
  for (const d of donors) {
    const a = acceptors.find(x => x > d + 20);
    if (a != null) for (let i = d; i < a; i++) intron[i] = 1;
  }
  for (let i = tss; i < L; i++) rna[i] = (intron[i] ? 0.12 : 1) * atac[tss] * Math.exp(-(i - tss) / (L * 0.9));
  const splice = new Float32Array(L);
  donors.forEach(d => { if (d < L) splice[d] = 1; });
  acceptors.forEach(a => { if (a < L) splice[a] = 0.8; });
  return { atac, cage, k4, k27, rna, splice, gc: gcS, tss, found, L };
}

const TRACKS = [
  ['atac', 'Chromatin accessibility', '#2ee6c2', 'accessibility'],
  ['cage', 'Transcription start (CAGE)', '#ff4fa3', 'TSS / CAGE'],
  ['k4', 'H3K4me3', '#7aa2ff', 'H3K4me3'],
  ['k27', 'H3K27ac', '#ffb02e', 'H3K27ac'],
  ['rna', 'RNA coverage', '#c678ff', 'RNA'],
  ['splice', 'Splice-site usage', '#ff4d5e', 'splice sites']
];

/* a synthetic locus: promoter region, an exon-intron-exon body, a distal element */
function makeLocus() {
  const r = rng(42);
  const bg = n => Array.from({ length: n }, () => 'ACGT'[Math.floor(r() * 4)]).join('');
  return (
    bg(60) + MOTIFS.CTCF.seq + bg(40) +
    MOTIFS.CAAT.seq + bg(22) + MOTIFS.SP1.seq + bg(10) + MOTIFS.TATA.seq + bg(26) +
    'GCGCGCGGCGGCGCGGGCGGCGCGC' + bg(30) +
    MOTIFS.DONOR.seq + bg(70) + MOTIFS.ACCEPTOR.seq + bg(60) +
    MOTIFS.EBOX.seq + bg(50) + MOTIFS.CTCF.seq + bg(60)
  );
}

export default {
  title: 'AlphaGenome',
  lede: 'Structure prediction worked because evolution left a readable record in sequence alignments. The regulatory genome has no such clean signal — and most disease-associated variants sit there. Sequence-to-function models attack it directly: a million bases in, thousands of measured-style tracks out, and a variant scored by the difference between two predictions.',
  questions: ['What problem is left after AlphaFold?', 'What does a track model predict?', 'Why does context length matter?', 'How good are these models really?'],

  async render(root, ctx) {
    /* ===================== 1. the problem ============================== */
    const s1 = el('section', { class: 'band' });
    const w1 = el('div', { class: 'wrap' });
    s1.append(w1);
    w1.append(el('div', { class: 'prose' },
      el('h2', { text: 'The 98% that does not code for protein' }),
      el('p', { html: 'Around 90% of the variants that genome-wide association studies link to human traits fall outside protein-coding exons (you met this in <a href="#/population">Populations</a>). For those, no amount of protein structure prediction helps. The question is not "what shape does this make" but "what does this stretch of DNA <em>do</em> — in which cell type, at what strength, and what changes if I alter one base?"' }),
      el('p', { html: 'The experimental answer is a stack of assays, each producing a signal along the genome: accessibility (ATAC/DNase), histone marks (ChIP-seq), TF binding, transcription start sites (CAGE), RNA coverage, splice junctions, polyadenylation, and contact frequency (Hi-C). ENCODE, Roadmap, GTEx and FANTOM have been measuring these across hundreds of cell types and tissues for twenty years. A sequence-to-function model is trained to reproduce <em>those tracks</em> from DNA alone. Once it can, you have something the lab cannot easily give you: the ability to type in a sequence that does not exist yet — a variant, a deletion, a designed enhancer — and read off what the assays would have shown.' }),
      el('h3', { text: 'A short lineage' })),
      el('div', { class: 'tablewrap' },
        el('table', { class: 'stack' },
          el('thead', {}, el('tr', {}, ['Model', 'Year', 'Context', 'What it predicts'].map(t => el('th', { text: t })))),
          el('tbody', {}, [
            ['DeepSEA / Basset', '2015–16', '~1 kb', 'Binary chromatin features from short windows — the proof that convolutions read regulatory DNA.'],
            ['SpliceAI', '2019', '10 kb', 'Splice donor/acceptor probability per base. Still a standard clinical tool for splice variants.'],
            ['Basenji / Enformer', '2018–21', '131 kb → 196 kb', 'Quantitative coverage tracks in 128 bp bins; Enformer added transformer layers to reach distal enhancers.'],
            ['Borzoi', '2024', '~524 kb', 'RNA-seq coverage directly, so splicing and polyadenylation fall out of the same model.'],
            ['AlphaGenome', '2025', '1 Mb', 'Thousands of tracks across many modalities at base resolution, human and mouse, plus a variant-effect mode.']
          ].map(r => el('tr', {}, r.map(c => el('td', { text: c }))))))),
      el('div', { class: 'prose' },
        el('p', { html: 'AlphaGenome\'s reported design point is a 1 Mb input window with base-resolution outputs across about a dozen modalities, built as a convolutional encoder–decoder (U-Net-like) with transformer layers operating on the compressed middle, trained on human and mouse functional-genomics data. Its authors report matching or exceeding the previous state of the art on most of the sequence-prediction and variant-effect benchmarks they evaluated. Treat those headline numbers the way you should treat any benchmark table — read what the held-out set actually was.' })));

    /* ===================== 2. context length =========================== */
    const f1 = fig({
      title: 'Why the input window keeps growing',
      hint: 'drag the window',
      aspect: '16/5',
      legend: [['#2ee6c2', 'reachable from the promoter'], ['#2a3744', 'outside the window'], ['#ff4fa3', 'promoter']],
      note: 'The regulatory elements shown are placed at distances drawn from the broad, long-tailed distribution reported for enhancer–promoter links (median in the tens of kilobases, a long tail past a megabase), generated here with a fixed seed. Positions are illustrative, the distribution\'s shape is the point.'
    });
    w1.append(f1.root);

    let ctxKb = 196;
    const ctxOut = readout();
    ctxOut.setAttribute('style', 'flex:1 1 100%');
    const elements = (() => {
      const r = rng(5);
      return Array.from({ length: 60 }, () => {
        const d = Math.exp(r() * Math.log(2000 / 2)) * 2 * (r() < 0.5 ? -1 : 1); // kb, log-uniform 2–2000
        return { d, strength: 0.35 + r() * 0.65, y: (r() - 0.5) * 21 };
      });
    })();
    let ctxGroup = null;
    const ctxView = makeViewer(ctx, f1.stage, {
      camera: [0, 0, 70], minDistance: 20, maxDistance: 300,
      build(api) { drawCtx(api); }
    });
    const SPAN = 46; // world units for the full ±2 Mb axis (log scale)
    const xOf = d => Math.sign(d) * Math.log10(1 + Math.abs(d)) / Math.log10(2001) * SPAN;
    function drawCtx(api) {
      if (!api) return;
      if (ctxGroup) { api.scene.remove(ctxGroup); ctxGroup.traverse(o => { o.geometry?.dispose?.(); o.material?.dispose?.(); }); }
      const g = new THREE.Group();

      /* genome axis: a capsule, so both ends are round rather than open */
      const BASE = -13.5;
      const axis = new THREE.Mesh(
        new THREE.CapsuleGeometry(0.2, SPAN * 2, 6, 14), mat(0x44566a, { rough: 0.5 }));
      axis.rotation.z = Math.PI / 2;
      axis.position.y = BASE;
      g.add(axis);

      /* decade ticks — a log axis with no ticks on it is just a line */
      const tickGeo = new THREE.CapsuleGeometry(0.1, 1.5, 4, 10);
      const tickMat = mat(0x5a6d80, { rough: 0.6 });
      [1, 10, 100, 1000].forEach(kb => {
        [-1, 1].forEach(sgn => {
          const t = new THREE.Mesh(tickGeo, tickMat);
          t.position.set(xOf(sgn * kb), BASE - 1.2, 0);
          g.add(t);
          const txt = kb >= 1000 ? `${sgn < 0 ? '−' : '+'}1 Mb` : `${sgn < 0 ? '−' : '+'}${kb} kb`;
          const l = label(txt, { color: PAL.ink3, size: 1.55 });
          l.position.set(xOf(sgn * kb), BASE - 3.2, 0);
          g.add(l);
        });
      });
      const axLab = label('distance from the promoter  ·  log scale', { color: PAL.ink3, size: 1.7 });
      axLab.position.set(0, BASE - 5.6, 0);
      g.add(axLab);

      /* window slab, with an outline so its edges are legible against the elements */
      const wx = xOf(ctxKb / 2) * 2;
      const slabGeo = new THREE.BoxGeometry(Math.max(0.6, wx), 27, 11);
      const slab = new THREE.Mesh(slabGeo,
        new THREE.MeshBasicMaterial({ color: 0x2ee6c2, transparent: true, opacity: 0.08, depthWrite: false }));
      g.add(slab);
      slab.add(new THREE.LineSegments(new THREE.EdgesGeometry(slabGeo),
        new THREE.LineBasicMaterial({ color: 0x2ee6c2, transparent: true, opacity: 0.5 })));

      const sphere = new THREE.SphereGeometry(1, 22, 16);
      const inMat = mat(0x2ee6c2, { rough: 0.26, metal: 0.05, physical: true, clearcoat: 0.65 });
      const outMat = mat(0x33424f, { rough: 0.8, metal: 0, env: 0.35 });
      let inside = 0;
      elements.forEach(e => {
        const on = Math.abs(e.d) <= ctxKb / 2;
        if (on) inside++;
        const m = new THREE.Mesh(sphere, on ? inMat : outMat);
        m.position.set(xOf(e.d), e.y + 0.8, 0);
        m.scale.setScalar(0.55 + e.strength * 0.75);
        g.add(m);
      });

      /* the promoter: a capped column with its own label */
      const promoter = new THREE.Mesh(new THREE.CapsuleGeometry(0.62, 24, 6, 18),
        mat(0xff4fa3, { rough: 0.24, metal: 0.04, physical: true, clearcoat: 0.7, emissive: 0xff4fa3, emissiveIntensity: 0.3 }));
      promoter.position.y = -1.3;
      g.add(promoter);
      const pl = label('promoter', { color: '#ff4fa3', size: 1.8, weight: 700 });
      pl.position.set(0, 12.6, 0);
      g.add(pl);

      api.scene.add(g);
      ctxGroup = g;
      fitBox(api, g, 1.03);
      const pct = (100 * inside / elements.length).toFixed(0);
      ctxOut.set(`window: ${ctxKb >= 1000 ? (ctxKb / 1000) + ' Mb' : ctxKb + ' kb'}\nelements inside: ${inside} / ${elements.length}  (${pct}%)\n` +
        (ctxKb <= 10 ? 'SpliceAI-scale' : ctxKb <= 131 ? 'Basenji-scale' : ctxKb <= 196 ? 'Enformer-scale' : ctxKb <= 524 ? 'Borzoi-scale' : 'AlphaGenome-scale'));
    }
    f1.controls.append(ctxOut, slider({
      label: 'Input window', min: 1, max: 2000, step: 1, value: 196,
      format: v => v >= 1000 ? (v / 1000).toFixed(1) + ' Mb' : v + ' kb',
      oninput: v => { ctxKb = v; drawCtx(ctxView.api); }
    }), segmented({
      label: 'Jump to', value: '196',
      options: [['10', '10 kb'], ['131', '131 kb'], ['196', '196 kb'], ['524', '524 kb'], ['1000', '1 Mb']],
      onchange: v => { ctxKb = +v; ctxSlider.set(v); drawCtx(ctxView.api); }
    }));
    const ctxSlider = f1.controls.children[1];

    w1.append(el('div', { class: 'prose' },
      el('p', { html: 'Doubling the window is not free. Attention costs O(L²), so a million-base input cannot simply be fed to a transformer over bases. The standard answer, and AlphaGenome\'s, is a convolutional tower that downsamples the sequence to a coarse representation, transformer layers that mix information globally at that coarse scale, and an upsampling path with skip connections that restores base resolution — a U-Net with a transformer waist. Downsampling is what makes the long range affordable; the skip connections are what keep single-base precision for things like splice sites.' })));

    /* ===================== 3. the output stack ========================= */
    const s2 = el('section', { class: 'band', style: 'padding-top:0' });
    const w2 = el('div', { class: 'wrap' });
    s2.append(w2);
    w2.append(el('div', { class: 'prose' },
      el('h2', { text: 'One sequence in, a stack of tracks out' }),
      el('p', { html: 'This is the part worth getting a feel for. The model\'s output is not a label or a score; it is a set of aligned signals along the input, one per assay per cell type. Below, a short synthetic locus is run through a toy predictor so you can see the structure of that output and watch it respond when you edit the DNA.' })));

    const f2 = fig({
      title: 'A track landscape you can edit',
      hint: 'orbit · click a motif button · edit the sequence',
      aspect: '16/9',
      note: '<strong>These tracks are not AlphaGenome output.</strong> They come from a 40-line heuristic written for this page — motif matches, GC content and a few smoothing kernels — running in your browser on a synthetic locus. A real model learns these relationships from millions of measured examples and is far subtler. What is faithful here is the shape of the problem: aligned base-resolution signals that all shift together when the sequence changes.'
    });
    w2.append(f2.root);

    let locus = makeLocus();
    let pred = predictTracks(locus);
    let trackGroup = null;
    const landOut = readout();
    landOut.setAttribute('style', 'flex:1 1 100%');

    let landRefit = null;
    const landView = makeViewer(ctx, f2.stage, {
      camera: [0, 26, 52], minDistance: 20, maxDistance: 240, target: [0, 0, 0],
      build(api) {
        drawLand(api);
        let t0 = 0, done = false;
        landRefit = dt => { if (done) return; t0 += dt || 0.016; if (t0 > 0.4) { done = true; drawLand(api); } };
      },
      tick(api, dt) { if (landRefit) landRefit(dt); }
    });

    function drawLand(api) {
      if (!api) return;
      if (trackGroup) { api.scene.remove(trackGroup); trackGroup.traverse(o => { o.geometry?.dispose?.(); const m = o.material; if (Array.isArray(m)) m.forEach(x => x.dispose?.()); else m?.dispose?.(); }); }
      const g = new THREE.Group();
      const L = pred.L;
      const W = 56, step = W / L;
      const maxOf = a => Math.max(1e-6, ...a);
      TRACKS.forEach(([key, trackLabel, color, shortName], ti) => {
        const arr = pred[key];
        const mx = maxOf(arr);
        const z = (ti - (TRACKS.length - 1) / 2) * 6;
        // ribbon of bars, drawn as one merged geometry via InstancedMesh
        const geo = new THREE.BoxGeometry(step * 0.92, 1, 3.2);
        const mesh = new THREE.InstancedMesh(geo, mat(color, {
          rough: 0.3, metal: 0.04, physical: true, clearcoat: 0.5
        }), L);
        const m4 = new THREE.Matrix4();
        for (let i = 0; i < L; i++) {
          const hgt = Math.max(0.04, (arr[i] / mx) * 7);
          m4.makeScale(1, hgt, 1).setPosition(-W / 2 + i * step, hgt / 2, z);
          mesh.setMatrixAt(i, m4);
        }
        mesh.instanceMatrix.needsUpdate = true;
        g.add(mesh);
        // baseline plate
        const plate = new THREE.Mesh(new THREE.BoxGeometry(W + 1, 0.3, 3.6),
          mat(0x121a22, { rough: 0.95, env: 0.15 }));
        plate.position.set(0, -0.15, z);
        g.add(plate);
        const tag = label(shortName, { color, size: 2.1, weight: 700 });
        tag.position.set(-W / 2 - 1.6, 0.9, z);
        tag.center.set(1, 0.5);
        g.add(tag);
      });

      /* a coordinate rail in front of the stack: a track stack with no axis is
         a picture, not a browser view */
      const zFront = ((TRACKS.length - 1) / 2) * 6 + 5.2;
      const rail = new THREE.Mesh(new THREE.CapsuleGeometry(0.14, W, 4, 10), mat(0x44566a, { rough: 0.55 }));
      rail.rotation.z = Math.PI / 2;
      rail.position.set(0, 0, zFront);
      g.add(rail);
      const tickGeo = new THREE.CapsuleGeometry(0.1, 1.0, 4, 8);
      const tickMat = mat(0x5a6d80, { rough: 0.6 });
      const tickStep = L > 400 ? 100 : 50;
      for (let bp = 0; bp <= L; bp += tickStep) {
        const x = -W / 2 + bp * step;
        const t = new THREE.Mesh(tickGeo, tickMat);
        t.position.set(x, -0.9, zFront);
        g.add(t);
        const l = label(String(bp), { color: PAL.ink3, size: 1.7 });
        l.position.set(x, -2.6, zFront);
        g.add(l);
      }
      const axl = label('position in the locus (bp)', { color: PAL.ink3, size: 1.9 });
      axl.position.set(0, -4.6, zFront);
      g.add(axl);

      /* the inferred TSS, marked once across the whole stack */
      const tssX = -W / 2 + pred.tss * step;
      const tssZ0 = -((TRACKS.length - 1) / 2) * 6 - 2;
      const tss = new THREE.Mesh(
        new THREE.BoxGeometry(0.22, 0.1, zFront - tssZ0),
        new THREE.MeshBasicMaterial({ color: '#ff4fa3', transparent: true, opacity: 0.55 }));
      tss.position.set(tssX, 8.6, (zFront + tssZ0) / 2);
      g.add(tss);
      const tl = label('inferred TSS', { color: '#ff4fa3', size: 1.8, weight: 700 });
      tl.position.set(tssX, 10.4, tssZ0 - 1.5);
      g.add(tl);

      api.scene.add(g);
      trackGroup = g;
      /* front-on first, then lift the camera so the six tracks separate in depth */
      fitBox(api, g, 1.0);
      const d = api.camera.position.z - api.controls.target.z;
      api.camera.position.set(api.controls.target.x, api.controls.target.y + d * 0.52,
        api.controls.target.z + d * 0.86);
      api.controls.update(); api.setHome();
      const motifList = pred.found.slice(0, 10).map(f => `${f.label}@${f.pos}`).join(', ');
      landOut.set(`${L} bp synthetic locus · inferred TSS at ${pred.tss}\nmotifs found: ${pred.found.length}\n${motifList}`);
      seqBox.value = locus;
    }

    const seqBox = el('textarea', { rows: 3, spellcheck: 'false', 'aria-label': 'Locus sequence' });
    seqBox.value = locus;
    seqBox.addEventListener('input', () => {
      const v = cleanSeq(seqBox.value).slice(0, 600);
      if (v.length < 60) return;
      locus = v; pred = predictTracks(locus); drawLand(landView.api);
    });
    const insert = (motifKey, where) => {
      const m = MOTIFS[motifKey];
      const at = Math.max(0, Math.min(locus.length, where));
      locus = locus.slice(0, at) + m.seq + locus.slice(at + m.seq.length);
      pred = predictTracks(locus);
      drawLand(landView.api);
    };
    f2.controls.append(
      landOut,
      el('div', { class: 'ctl', style: 'flex:1 1 320px' },
        el('span', { class: 'lab', text: 'Locus sequence' }), seqBox),
      el('div', { class: 'ctl' }, el('span', { class: 'lab', text: 'Edit the DNA' }),
        el('div', { class: 'btn-row' },
          button('Add TATA box', () => insert('TATA', 150)),
          button('Add E-box', () => insert('EBOX', 240)),
          button('Add splice donor', () => insert('DONOR', 300)),
          button('Fresh locus', () => { locus = makeLocus(); pred = predictTracks(locus); drawLand(landView.api); }))));
    f2.root.append(el('div', { class: 'legend' }, TRACKS.map(([k, name, c]) =>
      el('span', {}, el('i', { style: `background:${c}` }), name))));

    /* ===================== 4. variant effect =========================== */
    const s3 = el('section', { class: 'band', style: 'padding-top:0' });
    const w3 = el('div', { class: 'wrap' });
    s3.append(w3);
    w3.append(el('div', { class: 'prose' },
      el('h2', { text: 'Scoring a variant is a subtraction' }),
      el('p', { html: 'The mechanism is almost embarrassingly simple, and that is the point. Run the reference sequence, run the alternative sequence with one base changed, subtract the two track stacks, and summarise the difference — the maximum change, the change in a window around the TSS, the change in a particular assay in a particular cell type. A variant that breaks a TATA box or creates a splice donor will light up; a variant in a neutral stretch will not.' }),
      el('p', { html: 'What makes this powerful is that it needs no observations of that variant: it is an <em>in silico</em> assay you can run across every possible substitution in a locus — a saturation mutagenesis screen in a few seconds. What makes it fragile is that the model has only ever been trained to reproduce average signals across cell populations, so the delta it reports is a prediction about an average, not about a person.' })));

    const f3 = fig({
      title: 'In silico saturation mutagenesis',
      hint: 'hover any column to read its three scores',
      legend: [['#ff4d5e', 'signal falls'], ['#131b24', 'reference base · no change'], ['#2ee6c2', 'signal rises']],
      note: 'Again, the toy predictor, not AlphaGenome. Each cell is the predicted change in accessibility signal when that position is changed to that base — computed here by actually re-running the toy model for all 3 alternatives at every position (so roughly 1500 forward passes, which tells you something about why real saturation screens are compute-bound).',
      aspect: '16/7'
    });
    w3.append(f3.root);

    let satMode = 'atac';
    let satData = null, satHover = null;
    const satOut = readout();
    satOut.setAttribute('style', 'flex:1 1 100%');

    function computeSat() {
      const base = predictTracks(locus);
      const L = locus.length;
      const bases = 'ACGT';
      const grid = [];
      const agg = (p) => {
        const a = p[satMode];
        let s = 0;
        for (let i = 0; i < a.length; i++) s += a[i];
        return s;
      };
      const ref = agg(base);
      for (let i = 0; i < L; i++) {
        const col = [];
        for (const b of bases) {
          if (b === locus[i]) { col.push(0); continue; }
          const mut = locus.slice(0, i) + b + locus.slice(i + 1);
          col.push((agg(predictTracks(mut)) - ref) / Math.max(1e-6, ref));
        }
        grid.push(col);
      }
      satData = { grid, ref, L };
    }

    const TRACK_NAME = { atac: 'accessibility', rna: 'RNA coverage', cage: 'TSS / CAGE', splice: 'splice-site usage' };
    const satGeom = { padL: 42, padT: 30, padB: 56, cw: 1, ch: 1 };
    const satCanvas = canvas2d(ctx, f3.stage, (c, w, h) => {
      c.clearRect(0, 0, w, h);
      if (!satData) { c.fillStyle = PAL.ink3; c.font = "12px 'IBM Plex Mono', monospace"; c.fillText('computing…', 16, 24); return; }
      const padL = 42, padR = 16, padT = 30, padB = 56;
      const L = satData.L;
      const cw = (w - padL - padR) / L, ch = (h - padT - padB) / 4;
      Object.assign(satGeom, { padL, padT, padB, cw, ch });
      let mx = 1e-6;
      satData.grid.forEach(col => col.forEach(v => { mx = Math.max(mx, Math.abs(v)); }));
      for (let i = 0; i < L; i++) {
        for (let k = 0; k < 4; k++) {
          const v = satData.grid[i][k] / mx;
          c.fillStyle = v === 0 ? '#131b24' : v > 0
            ? `rgba(46,230,194,${Math.min(1, Math.abs(v)) * 0.95})`
            : `rgba(255,77,94,${Math.min(1, Math.abs(v)) * 0.95})`;
          c.fillRect(padL + i * cw, padT + k * ch, Math.max(1, cw - 0.4), ch - 0.6);
        }
      }
      /* row labels */
      c.fillStyle = PAL.ink3; c.font = "600 11px 'IBM Plex Mono', monospace";
      c.textAlign = 'right'; c.textBaseline = 'middle';
      'ACGT'.split('').forEach((b, k) => c.fillText(b, padL - 7, padT + k * ch + ch / 2));
      c.save();
      c.translate(13, padT + ch * 2); c.rotate(-Math.PI / 2);
      c.textAlign = 'center'; c.font = "600 11px Inter, sans-serif"; c.fillStyle = PAL.ink2;
      c.fillText('substituted base', 0, 0);
      c.restore();
      /* position ticks */
      c.textAlign = 'center'; c.textBaseline = 'middle';
      c.font = "500 10.5px 'IBM Plex Mono', monospace";
      const tickStep = L > 400 ? 100 : 50;
      for (let bp = 0; bp <= L; bp += tickStep) {
        const x = padL + bp * cw;
        c.strokeStyle = '#2a3744'; c.lineWidth = 1;
        c.beginPath(); c.moveTo(x, padT + 4 * ch); c.lineTo(x, padT + 4 * ch + 5); c.stroke();
        c.fillStyle = PAL.ink3; c.fillText(String(bp), x, padT + 4 * ch + 16);
      }
      c.fillStyle = PAL.ink2; c.font = "600 11px Inter, sans-serif";
      c.fillText('position in the locus (bp)', padL + (w - padL - padR) / 2, padT + 4 * ch + 34);
      /* title and colour key, the key drawn in the same ramp as the cells */
      c.textAlign = 'left'; c.font = "600 12px Inter, sans-serif"; c.fillStyle = PAL.ink;
      c.fillText(`predicted change in ${TRACK_NAME[satMode]} when one base is swapped`, padL, 14);
      const kx = w - padR - 190, ky = 11, kw = 150, kh = 9;
      for (let i = 0; i < kw; i++) {
        const t = (i / (kw - 1)) * 2 - 1;
        c.fillStyle = t < 0
          ? `rgba(255,77,94,${Math.abs(t) * 0.95})`
          : `rgba(46,230,194,${Math.abs(t) * 0.95})`;
        c.fillRect(kx + i, ky - kh / 2, 1.2, kh);
      }
      c.font = "500 9.5px 'IBM Plex Mono', monospace"; c.fillStyle = PAL.ink3;
      c.textAlign = 'right'; c.fillText(`−${(mx * 100).toFixed(0)}%`, kx - 6, ky);
      c.textAlign = 'left'; c.fillText(`+${(mx * 100).toFixed(0)}%`, kx + kw + 6, ky);
      if (satHover != null) {
        c.strokeStyle = PAL.ink; c.lineWidth = 1.5;
        c.strokeRect(padL + satHover * cw - 1, padT - 2, Math.max(2, cw) + 2, ch * 4 + 4);
      }
    });
    /* compute once up front: an empty panel waiting for a button press is a
       worse first impression than the two hundred milliseconds this costs */
    computeSat();
    satOut.set(`${locus.length} positions × 3 alternatives · readout: ${TRACK_NAME[satMode]}\nhover a column for its three scores`);

    f3.stage.addEventListener('pointermove', ev => {
      if (!satData) return;
      const r = f3.stage.getBoundingClientRect();
      const i = Math.floor((ev.clientX - r.left - satGeom.padL) / satGeom.cw);
      if (i < 0 || i >= satData.L) { satHover = null; satOut.set(''); satCanvas.render(); return; }
      satHover = i;
      const col = satData.grid[i];
      const txt = 'ACGT'.split('').map((b, k) => `${b}: ${(col[k] * 100).toFixed(1)}%`).join('   ');
      satOut.set(`position ${i} · reference base ${locus[i]}\n${txt}`);
      satCanvas.render();
    });
    f3.controls.append(
      satOut,
      el('div', { class: 'btn-row' }, button('Recompute for the current sequence', () => { computeSat(); satCanvas.render(); }, { primary: true })),
      segmented({
        label: 'Read out which track', value: 'atac',
        options: [['atac', 'Accessibility'], ['rna', 'RNA'], ['cage', 'TSS'], ['splice', 'Splicing']],
        onchange: v => { satMode = v; computeSat(); satCanvas.render(); }
      }));

    /* ===================== 5. honesty ================================== */
    const s4 = el('section', { class: 'band', style: 'padding-top:0' });
    const w4 = el('div', { class: 'wrap' });
    s4.append(w4);
    w4.append(el('div', { class: 'prose' },
      el('h2', { text: 'How good are these models, actually' }),
      el('p', { html: 'Two numbers get quoted and they measure very different things. <strong>Across loci</strong> — predict the expression of held-out genes — correlations are high, often above 0.8. That is genuinely useful and also partly easy: promoters look like promoters, CpG islands are obvious, and a model can do well by learning gene-level features that have nothing to do with regulation. <strong>Across individuals</strong> — predict how expression differs between people who differ by a few variants — correlations have been far lower, and independent evaluations of Enformer-class models on personal-genome and eQTL data found them weak at exactly the task people most want them for. AlphaGenome reports improvements on variant-effect benchmarks; the gap between the two regimes is still the thing to watch.' })),
      el('div', { class: 'grid', style: 'margin:18px 0' },
        cardel('Cell type is a free parameter', 'These models are trained on specific assayed cell types. Asking for a tissue that was never in the training set, or a developmental stage nobody assayed, is extrapolation dressed up as prediction.'),
        cardel('Distal still beats them', 'Prediction quality decays with distance from the TSS. The elements that matter most for complex traits are often the ones furthest away, and loop structure — which the model must infer from sequence — is what links them.'),
        cardel('Benchmarks leak', 'Linkage disequilibrium and sequence homology mean random train/test splits share information. Chromosome-held-out splits are the minimum; even then, paralogues cross chromosomes.'),
        cardel('A prediction is not a mechanism', 'A high delta score tells you the model thinks something changes. It does not tell you which TF, in which cell, at what developmental time — and it is not evidence of causation for a disease association.')),
      el('div', { class: 'callout' },
        el('h4', { text: 'How these models are actually used well' }),
        el('p', { html: 'Prioritisation, not proof. Given 5000 variants in a GWAS locus, a track model can rank the dozen worth testing in a reporter assay or a CRISPR perturbation. Given a clinical variant of uncertain significance near a splice site, SpliceAI-style predictions are already considered alongside other evidence. Given a designed enhancer, the model is a cheap filter before synthesis. In each case the model narrows the experiment; it does not replace it.' })),
      el('div', { class: 'prose' },
        el('h3', { text: 'The honest summary' }),
        el('p', { html: 'Protein structure prediction had an unusually favourable setup: a clean objective, a large, uniform, experimentally-validated training set, a blind benchmark, and a physical signal in evolutionary covariation. Regulatory function has none of those to the same degree — the ground truth is noisy assay data, the labels are cell-type-specific, there is no CASP, and the causal chain from a base change to a phenotype runs through development. Progress is real and fast, and it is reasonable to expect the next generation to keep closing the gap. It is not reasonable to read a track prediction the way you read a crystal structure.' })));

    const s5 = el('section', { class: 'band', style: 'padding-top:0' });
    s5.append(el('div', { class: 'wrap' }, quiz(ctx, [
      {
        q: 'A model predicts gene expression from sequence with r = 0.85 across held-out genes. A colleague concludes it will predict the effect of a promoter variant well. What is wrong with that?',
        options: [
          'Nothing — the two tasks are equivalent',
          'Across-gene accuracy mostly reflects learning what promoters look like; across-individual variant effects are a much harder, much lower-variance task that the metric does not test',
          'r = 0.85 is too low to be useful',
          'Expression cannot be predicted from sequence at all'
        ],
        answer: 1,
        why: 'This is the single most important evaluation trap in the field. The variance between genes is enormous and partly trivial to explain; the variance between individuals at one gene is small and is the quantity of interest. Always ask which variance a correlation was computed over.'
      },
      {
        q: 'Why do these architectures downsample the sequence before applying attention, then upsample again?',
        options: [
          'To remove noise from the DNA',
          'Because attention costs O(L²), so a megabase cannot be attended over at base resolution; skip connections restore the fine detail afterwards',
          'Because DNA is read in codons',
          'To make the model reverse-complement equivariant'
        ],
        answer: 1,
        why: 'It is a compute argument with a precision fix attached. The convolutional tower compresses, the transformer does the long-range mixing cheaply, and skip connections carry base-resolution information past the bottleneck so that outputs like splice-site usage stay sharp.'
      },
      {
        q: 'You run in silico saturation mutagenesis across an enhancer and find one base with a large predicted effect. What is the right next step?',
        options: [
          'Report it as the causal variant',
          'Treat it as a hypothesis and test it — reporter assay, base editing, or CRISPRi of the element — in the relevant cell type',
          'Discard it, since models cannot be trusted',
          'Check whether it changes the protein sequence'
        ],
        answer: 1,
        why: 'Prioritise, then test. The model has given you a ranked shortlist from thousands of candidates, which is genuinely valuable; what it has not given you is evidence about this cell type, this individual, or this phenotype. The `design` chapter covers the perturbation tools that close the loop.'
      }
    ])));

    root.append(s1, s2, s3, s4, s5);
  }
};

function cardel(title, body) {
  return el('article', { class: 'card' }, el('h4', { text: title }), el('p', { text: body }));
}
