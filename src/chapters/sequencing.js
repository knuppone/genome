import {
  el, fig, makeViewer, fitView, slider, segmented, toggle, button, readout,
  canvas2d, quiz, mat, rng, gauss, PAL, BASE_COLOR, THREE
} from '../kit.js';
import { fitObject } from '../lib/pdb.js';

const BASES = ['A', 'C', 'G', 'T'];

/* A disc with a true bevelled rim, built as a lathe. A cylinder's rim is a hard
   90-degree edge, and under the environment probe that edge is the thing that makes
   a shape read as a primitive rather than an object. */
function bevelDisc(r = 6.4, h = 0.35, bevel = 0.18, seg = 64) {
  const pts = [new THREE.Vector2(0.0001, -h)];
  const n = 6;
  for (let i = 0; i <= n; i++) {
    const a = (i / n) * Math.PI / 2;
    pts.push(new THREE.Vector2(r - bevel + Math.sin(a) * bevel, -h + bevel - Math.cos(a) * bevel));
  }
  for (let i = 0; i <= n; i++) {
    const a = (i / n) * Math.PI / 2;
    pts.push(new THREE.Vector2(r - bevel + Math.cos(a) * bevel, h - bevel + Math.sin(a) * bevel));
  }
  pts.push(new THREE.Vector2(0.0001, h));
  return new THREE.LatheGeometry(pts, seg);
}

/* A pore as a solid of revolution with a real wall thickness: up the bore, over the
   lip, down the outside. An open cylinder shows its own inside face. */
function poreGeometry(seg = 56) {
  // A closed solid of revolution: up the outside, over the lip, down the bore and
  // across the base. Nothing open, nothing single-sided, no visible inside face.
  const V = (x, y) => new THREE.Vector2(x, y);
  const pts = [
    V(1.25, -1.6), V(1.22, -0.6), V(1.30, 0.15), V(1.72, 0.75), V(2.00, 1.30), V(1.98, 1.55),
    V(1.72, 1.64),
    V(1.46, 1.46), V(1.16, 0.80), V(0.99, 0.10), V(0.96, -0.70), V(0.98, -1.58),
    V(1.25, -1.6)
  ];
  return new THREE.LatheGeometry(pts, seg);
}

export default {
  title: 'Reading DNA',
  lede: 'Every genome dataset — every variant call, every expression matrix, every training example for AlphaGenome — began as a physical measurement on an instrument with its own chemistry, its own failure modes and its own biases. Knowing how the letters are produced tells you which parts of a result to trust.',
  questions: ['How does a machine turn molecules into letters?', 'Why does read quality fall off the end?', 'Why are long reads worth lower accuracy?', 'What does 30× coverage actually buy?'],

  async render(root, ctx) {

    /* ===================== 1 · chain termination ======================= */
    const s1 = el('section', { class: 'band' });
    const w1 = el('div', { class: 'wrap' });
    s1.append(w1);
    w1.append(el('div', { class: 'prose' },
      el('h2', { text: 'Sequencing is copying, interrupted' }),
      el('p', { html: 'Every mainstream sequencing method is a variation on one idea: let a polymerase copy the molecule, and watch it work. Sanger\'s 1977 method does it by sabotage — the reaction contains a small fraction of <strong>dideoxynucleotides</strong>, which lack the 3′ hydroxyl that the next bond needs (see <em>The double helix</em>). Whenever one is incorporated the chain stops dead. You end up with a ladder of fragments of every possible length, each labelled by the base it stopped on, and reading the ladder by size gives the sequence.' }),
      el('p', { html: 'Sanger still wins where it matters: one amplicon, 500–1000 bases, accuracy better than 99.9%, an answer in hours, and a trace a human can inspect. It is the standard for confirming a clinical variant. What it cannot do is scale — one reaction reads one molecule population. The entire Human Genome Project was Sanger reads, cost about $3 billion, and took thirteen years. The step change came from doing the same chemistry on a billion molecules at once, in parallel, on a glass slide.' })));

    /* --- flow cell cluster --- */
    const f1 = fig({
      title: 'Sequencing by synthesis: one cluster, cycle by cycle',
      hint: 'orbit · play · push phasing up and watch the signal rot',
      legend: [[PAL.A, 'A'], [PAL.C, 'C'], [PAL.G, 'G'], [PAL.T, 'T'], ['#73848f', 'cleaved (dye removed)']],
      note: 'A real cluster holds roughly a thousand identical strands; 61 are drawn here. Strands that fail to extend (phasing) or run one base ahead (pre-phasing) are simulated per cycle at the rates you set; the four channel intensities are the summed signal with optical noise added. Real instruments also add cluster crowding, dye crosstalk and chemistry decay, all of which push quality down further.'
    });
    w1.append(f1.root);

    const tplRng = rng(20220331);
    const TEMPLATE = Array.from({ length: 400 }, () => BASES[Math.floor(tplRng() * 4)]);
    const N_STRANDS = 61;
    const SPACING = 0.95, RISE = 0.52, KEEP = 18;

    let phasing = 0.004, prephasing = 0.002, speed = 1, running = true;
    let pos = new Int16Array(N_STRANDS);     // next base index each strand will add
    let cycle = 0, phaseName = 'inc', phaseT = 0;
    let signal = [0, 0, 0, 0], called = '—', purity = 1;

    const bright = {}, dim = {};
    BASES.forEach(b => {
      bright[b] = mat(BASE_COLOR[b], {
        emissive: BASE_COLOR[b], emissiveIntensity: 0.8,
        rough: 0.24, metal: 0.04, physical: true, clearcoat: 0.6
      });
      dim[b] = mat(BASE_COLOR[b], { rough: 0.7, metal: 0.03 });
    });
    const greyMat = mat(0x6a7a88, { rough: 0.45, metal: 0.04, physical: true, clearcoat: 0.3 });

    let group, strands = [], pool = [], sphereGeo, noiseRng = rng(99);

    function strandXZ(i) {
      // hexagonal packing, ring by ring
      if (i === 0) return [0, 0];
      let ring = 1, first = 1;
      while (first + 6 * ring <= i) { first += 6 * ring; ring++; }
      const idx = i - first, side = Math.floor(idx / ring), step = idx % ring;
      const a0 = (Math.PI / 3) * side, a1 = (Math.PI / 3) * (side + 1);
      const x = Math.cos(a0) * ring + (Math.cos(a1) - Math.cos(a0)) * (step / ring);
      const z = Math.sin(a0) * ring + (Math.sin(a1) - Math.sin(a0)) * (step / ring);
      return [x * SPACING, z * SPACING];
    }

    function resetRun(api) {
      pos = new Int16Array(N_STRANDS);
      cycle = 0; phaseName = 'inc'; phaseT = 0;
      strands.forEach(s => { s.beads.forEach(m => { group.remove(m); pool.push(m); }); s.beads = []; });
      paintSignal();
    }

    const v1 = makeViewer(ctx, f1.stage, {
      camera: [0, 6, 18], minDistance: 6, maxDistance: 60,
      build(api) {
        group = new THREE.Group();
        api.scene.add(group);
        sphereGeo = new THREE.SphereGeometry(0.33, 14, 10);  // ~900 of these: keep the budget honest

        // flow-cell floor
        /* the lane floor: an unlit plate. Under the studio probe a lit material of any
           darkness turns into a bright dome that swallows the frame, and the floor is
           background here, not subject */
        const floor = new THREE.Mesh(bevelDisc(5.4, 0.34, 0.22),
          mat(0x121b24, { flat: true }));
        floor.position.y = -0.2;
        group.add(floor);

        // capsules, not cylinders: an open tube end is visible on every one of these
        const stalkGeo = new THREE.CapsuleGeometry(0.1, 1.4, 3, 10);
        for (let i = 0; i < N_STRANDS; i++) {
          const [x, z] = strandXZ(i);
          const stalk = new THREE.Mesh(stalkGeo, greyMat);
          stalk.position.set(x, 0.8, z);
          group.add(stalk);
          strands.push({ x, z, beads: [] });
        }
        fitView(api, 12.6, 12.6, 1.02);
        api.camera.position.set(0, 4.5, 11.0);
        api.controls.target.set(0, 2.0, 0);
        api.controls.update();
        api.setHome();
      },
      tick(api, dt) {
        follow(api);
        if (!running) return;
        phaseT += dt * speed * 2.2;
        if (phaseT < 1) return;
        phaseT = 0;
        if (phaseName === 'inc') { incorporate(); phaseName = 'img'; }
        else if (phaseName === 'img') { image(); phaseName = 'cut'; }
        else { cleave(); phaseName = 'inc'; }
      }
    });

    /* the strands grow upward; drift the camera with the tips */
    function follow(api) {
      const want = Math.max(2.0, 1.1 + (cycle - KEEP * 0.55) * RISE);
      const dy = (want - api.controls.target.y) * 0.06;
      if (Math.abs(dy) < 1e-4) return;
      api.controls.target.y += dy;
      api.camera.position.y += dy;
    }

    function incorporate() {
      for (let i = 0; i < N_STRANDS; i++) {
        const u = noiseRng();
        let add = 1;
        if (u < phasing) add = 0;                       // failed to extend
        else if (u < phasing + prephasing) add = 2;     // ran ahead
        for (let k = 0; k < add; k++) {
          const p = pos[i];
          if (p >= TEMPLATE.length) break;
          const b = TEMPLATE[p];
          const m = pool.pop() || new THREE.Mesh(sphereGeo, bright[b]);
          m.material = bright[b];
          m.position.set(strands[i].x, 1.1 + p * RISE, strands[i].z);
          m.scale.setScalar(1);
          group.add(m);
          strands[i].beads.push(m);
          if (strands[i].beads.length > KEEP) { const old = strands[i].beads.shift(); group.remove(old); pool.push(old); }
          pos[i] = p + 1;
        }
      }
      cycle++;
    }

    function image() {
      const ch = [0, 0, 0, 0];
      for (let i = 0; i < N_STRANDS; i++) {
        const p = pos[i] - 1;
        if (p < 0 || p >= TEMPLATE.length) continue;
        ch[BASES.indexOf(TEMPLATE[p])] += 1;
      }
      for (let j = 0; j < 4; j++) ch[j] = Math.max(0, ch[j] + gauss(noiseRng) * 1.4);
      const tot = ch.reduce((a, b) => a + b, 0) || 1;
      signal = ch.map(v => v / tot);
      const top = signal.indexOf(Math.max(...signal));
      called = BASES[top];
      purity = signal[top];
      paintSignal();
    }

    function cleave() {
      for (let i = 0; i < N_STRANDS; i++) {
        const beads = strands[i].beads;
        for (let k = 0; k < beads.length - 1; k++) {
          const b = TEMPLATE[Math.round((beads[k].position.y - 1.1) / RISE)] || 'A';
          beads[k].material = dim[b];
        }
      }
    }

    const bars = BASES.map(() => el('span', { style: 'display:block;height:7px;border-radius:3px;background:var(--accent)' }));
    const chanRows = BASES.map((b, i) => el('div', { style: 'display:grid;grid-template-columns:14px 1fr 38px;gap:7px;align-items:center' },
      el('span', { text: b, style: `color:${BASE_COLOR[b]};font-weight:600` }),
      el('span', { style: 'background:var(--line);border-radius:3px;overflow:hidden' }, bars[i]),
      el('span', { class: 'pct', text: '0%', style: 'color:var(--ink-3);text-align:right' })));
    const sigBox = el('div', { class: 'readout', style: 'min-width:215px' },
      el('div', { style: 'margin-bottom:6px' }, el('strong', { class: 'hdr', text: 'cycle 0' })),
      ...chanRows);
    function paintSignal() {
      sigBox.querySelector('.hdr').textContent =
        `cycle ${cycle} · call ${called} · true ${TEMPLATE[cycle - 1] || '—'}`;
      BASES.forEach((b, i) => {
        bars[i].style.width = (signal[i] * 100).toFixed(0) + '%';
        bars[i].style.background = BASE_COLOR[b];
        chanRows[i].querySelector('.pct').textContent = (signal[i] * 100).toFixed(0) + '%';
      });
    }
    f1.stage.append(el('div', { class: 'overlay' }, sigBox));
    paintSignal();

    const playBtn = button('Pause', () => {
      running = !running;
      playBtn.textContent = running ? 'Pause' : 'Play';
    }, { primary: true });
    f1.controls.append(
      el('div', { class: 'ctl' }, el('span', { class: 'lab', text: 'Run' }),
        el('div', { class: 'btn-row' }, playBtn, button('Restart', () => resetRun(v1.api)))),
      slider({ label: 'Speed', min: 0.25, max: 4, step: 0.25, value: 1, format: v => v + '×', oninput: v => speed = v }),
      slider({ label: 'Phasing', min: 0, max: 0.05, step: 0.001, value: 0.004, format: v => (v * 100).toFixed(1) + '% / cycle', oninput: v => { phasing = v; } }),
      slider({ label: 'Pre-phasing', min: 0, max: 0.05, step: 0.001, value: 0.002, format: v => (v * 100).toFixed(1) + '% / cycle', oninput: v => { prephasing = v; } }));

    /* ===================== 2 · why quality decays ====================== */
    const s2 = el('section', { class: 'band', style: 'padding-top:0' });
    const w2 = el('div', { class: 'wrap' });
    s2.append(w2);
    w2.append(el('div', { class: 'prose' },
      el('h3', { text: 'The signal is an average, and averages drift apart' }),
      el('p', { html: 'A cluster is read as one spot of light, so the base call is a vote over every strand in it. At cycle 1 they are perfectly in step. Each cycle a small fraction of strands fail to extend and fall one base behind (<strong>phasing</strong>), and a smaller fraction incorporate two and run ahead (<strong>pre-phasing</strong>). The errors accumulate: by cycle 150 the cluster is a smear of molecules reading slightly different positions, the four-channel signal loses contrast, and the quality score falls. That — not the polymerase — is the main reason short-read platforms stop at a few hundred bases.' }),
      el('p', { html: 'Quality is reported as a <strong>Phred score</strong>, <span class="m">Q = −10 log₁₀(P<sub>error</sub>)</span>: Q20 is one error in 100, Q30 one in 1000, Q40 one in 10 000. A good Illumina run has most bases above Q30. The curve below runs the same phasing model as the 3D cluster, across many simulated clusters, and measures how often the majority call is wrong.' })));

    const f2 = fig({
      title: 'Measured miscall rate against cycle number',
      hint: 'sliders rerun the simulation',
      aspect: '16/8',
      note: 'Simulation, not instrument data: the phasing/pre-phasing distribution is propagated exactly over 300 cycles, and the miscall probability at each cycle is computed for 80 random templates under a heavy-tailed (Laplace) optical-noise model, then converted to a Phred score (capped at Q45). It reproduces the characteristic shape of a real quality-by-cycle plot; absolute values depend on chemistry and basecaller.'
    });
    w2.append(f2.root);

    let qPhasing = 0.002, qPre = 0.001, qNoise = 0.06, qCurve = [];
    /* P(a noisy competitor channel beats the true one) under heavy-tailed (Laplace) noise */
    const beats = (margin, sig) => margin >= 0 ? 0.5 * Math.exp(-margin / sig) : 1 - 0.5 * Math.exp(margin / sig);
    function computeQuality() {
      const MAXC = 300, W = 30, CLUSTERS = 80;
      let v = new Float64Array(MAXC + W + 4); v[0] = 1;
      const errs = new Float64Array(MAXC);
      const qr = rng(4242);
      const tpls = [];
      for (let c = 0; c < CLUSTERS; c++) tpls.push(Array.from({ length: MAXC + W + 4 }, () => Math.floor(qr() * 4)));
      const sig = Math.max(0.004, qNoise);
      for (let n = 1; n <= MAXC; n++) {
        const nv = new Float64Array(v.length);
        for (let k = 0; k < v.length - 2; k++) {
          const p = v[k]; if (p < 1e-12) continue;
          nv[k] += p * qPhasing;
          nv[k + 1] += p * (1 - qPhasing - qPre);
          nv[k + 2] += p * qPre;
        }
        v = nv;
        /* channel intensities: molecules at position k light the channel of template base k-1.
           Miscall probability under Gaussian optical noise of sd `sig` per channel. */
        let acc = 0;
        for (let c = 0; c < CLUSTERS; c++) {
          const ch = [0, 0, 0, 0];
          for (let k = Math.max(1, n - W); k < Math.min(v.length, n + W); k++) {
            if (v[k] > 1e-12) ch[tpls[c][k - 1]] += v[k];
          }
          const t = tpls[c][n - 1];
          let p = 0;
          for (let j = 0; j < 4; j++) if (j !== t) p += beats(ch[t] - ch[j], sig);
          acc += Math.min(0.75, p);
        }
        errs[n - 1] = acc / CLUSTERS;
      }
      qCurve = Array.from(errs);
    }
    computeQuality();

    const qOut = readout();
    f2.stage.append(el('div', { class: 'overlay' }, qOut));
    const c2 = canvas2d(ctx, f2.stage, (c, w, h) => {
      const pad = { l: 46, r: 14, t: 16, b: 32 };
      const W = w - pad.l - pad.r, H = h - pad.t - pad.b;
      const x = n => pad.l + (n / qCurve.length) * W;
      const y = q => pad.t + H * (1 - Math.min(1, Math.max(0, q / 45)));
      c.font = "500 11px 'IBM Plex Mono', monospace"; c.textBaseline = 'middle';
      for (let q = 0; q <= 45; q += 10) {
        c.strokeStyle = q === 30 ? '#2a3744' : '#161f28'; c.lineWidth = 1;
        c.beginPath(); c.moveTo(pad.l, y(q)); c.lineTo(w - pad.r, y(q)); c.stroke();
        c.fillStyle = q === 30 ? PAL.accent : PAL.ink3; c.textAlign = 'right';
        c.fillText('Q' + q, pad.l - 7, y(q));
      }
      c.textAlign = 'center'; c.fillStyle = PAL.ink3;
      for (let n = 0; n <= 300; n += 50) c.fillText(String(n), x(n), h - pad.b + 14);
      c.fillText('cycle (base position in the read)', pad.l + W / 2, h - 5);
      c.strokeStyle = PAL.accent; c.lineWidth = 2.4; c.beginPath();
      let q150 = 0;
      qCurve.forEach((e, i) => {
        const q = e <= 0 ? 45 : Math.min(45, -10 * Math.log10(e));
        if (i === 149) q150 = q;
        i ? c.lineTo(x(i), y(q)) : c.moveTo(x(i), y(q));
      });
      c.stroke();
      c.strokeStyle = '#ff4fa3'; c.setLineDash([4, 4]); c.lineWidth = 1.4;
      c.beginPath(); c.moveTo(x(150), pad.t); c.lineTo(x(150), pad.t + H); c.stroke(); c.setLineDash([]);
      c.fillStyle = '#ff4fa3'; c.textAlign = 'left';
      c.fillText('150 bp read ends here', x(150) + 6, pad.t + 10);
      const mean = qCurve.slice(0, 150).reduce((a, b) => a + b, 0) / 150;
      qOut.set(`at cycle 150:  Q${q150.toFixed(0)}\nmean error over 1–150: 1 in ${mean > 0 ? Math.round(1 / mean).toLocaleString('en') : '—'}\n≈ ${(mean * 150).toFixed(2)} wrong bases per 150 bp read`);
    });
    const rerun = () => { computeQuality(); c2.render(); };
    f2.controls.append(
      slider({ label: 'Phasing', min: 0, max: 0.02, step: 0.0005, value: 0.002, format: v => (v * 100).toFixed(2) + '%', oninput: v => { qPhasing = v; rerun(); } }),
      slider({ label: 'Pre-phasing', min: 0, max: 0.02, step: 0.0005, value: 0.001, format: v => (v * 100).toFixed(2) + '%', oninput: v => { qPre = v; rerun(); } }),
      slider({ label: 'Optical noise', min: 0, max: 0.3, step: 0.01, value: 0.06, format: v => v.toFixed(2), oninput: v => { qNoise = v; rerun(); } }));

    w2.append(el('div', { class: 'prose' },
      el('p', { html: 'Two consequences fall out of this plot. First, <strong>paired-end</strong> sequencing exists because reading 2×150 bases from the two ends of a 400 bp fragment gives you more information than 300 bases from one end — you get two high-quality stretches plus a known distance between them, which is what lets aligners place reads in repeats and detect structural variants. Second, trimming low-quality tails before alignment is standard practice, and anyone who reports variants from the last 20 cycles of a read without filtering is reporting phasing artefacts.' }),
      el('p', { html: 'One more short-read artefact worth naming: <strong>index hopping</strong>. Samples are pooled with short barcodes, and free-floating adapters can transfer a barcode from one fragment to another, assigning a read to the wrong sample at rates of roughly 0.1–2% depending on chemistry. For bulk work that is noise; for detecting a rare somatic variant or a contaminating cell line it can be the whole signal. Unique dual indexing fixes most of it.' })));

    /* ===================== 3 · long reads ============================== */
    const s3 = el('section', { class: 'band', style: 'padding-top:0' });
    const w3 = el('div', { class: 'wrap' });
    s3.append(w3);
    w3.append(el('div', { class: 'prose' },
      el('h2', { text: 'Long reads: measure the molecule, not a copy of it' }),
      el('p', { html: 'A <strong>nanopore</strong> does away with polymerases and cameras. A protein pore sits in a membrane with a voltage across it; ions flow through and you measure the current, about 100 picoamps. A motor protein ratchets a single DNA strand through the pore, and whichever bases are inside the constriction partially block the flow. The result is a <em>squiggle</em>: a current trace over time. Turning that trace into letters is a machine-learning problem — the signal at any instant depends on roughly five consecutive bases, so the basecaller is a sequence model trained on reads with known answers. Every improvement in accuracy over the last decade came from better pores and better neural networks, not from new chemistry.' })));

    const f3 = fig({
      title: 'A strand through a pore',
      hint: 'orbit · speed · noise',
      note: 'The pore and membrane are schematic. The current level for each 5-mer is drawn from a fixed pseudo-random table rather than measured values, so the shape of the problem is right but the numbers are illustrative. The homopolymer stretch marked in the trace is the real failure mode: identical consecutive k-mers produce a flat signal with no cue to how many bases passed.'
    });
    w3.append(f3.root);

    const poreSeq = ('ACGTTGCAAGGCTTAGCCATGGTACCAAAAAAAGCTTACGGATCGTTACGGCATTAGCCGTAACGGATCAGCTTAGCA').split('');
    const kmerRng = rng(777);
    const kmerLevel = new Map();
    function levelFor(kmer) {
      if (!kmerLevel.has(kmer)) kmerLevel.set(kmer, 40 + kmerRng() * 80);
      return kmerLevel.get(kmer);
    }
    let poreSpeed = 1, poreNoise = 0.1, poreIdx = 4, poreT = 0;
    const trace = [];
    for (let i = 0; i < 46; i++) {                      // prefill so the trace reads immediately
      const k = poreSeq.slice(i, i + 5).join('');
      trace.push({ k, lvl: levelFor(k), i });
    }
    poreIdx = 45;

    const traceMount = el('div', { style: 'height:150px;border-top:1px solid var(--line);background:var(--bg-2)' });
    f3.root.insertBefore(traceMount, f3.controls);

    let strandGroup = null, beadsP = [], backbone = null;
    makeViewer(ctx, f3.stage, {
      camera: [0, 1, 16], minDistance: 6, maxDistance: 46,
      build(api) {
        /* the membrane as a bevelled disc of bilayer rather than a box: a slab with
           four hard corners is the most diagrammatic shape in the chapter */
        /* unlit: a lit slab under the studio probe turns into a bright dome that
           takes over the frame, and the bilayer is background to the strand */
        const memMat = mat(0x16222c, { flat: true });
        const membrane = new THREE.Mesh(bevelDisc(3.4, 0.46, 0.26, 72), memMat);
        api.scene.add(membrane);
        const pore = new THREE.Mesh(poreGeometry(56),
          mat(0x2a6b88, { rough: 0.36, metal: 0.04, physical: true, clearcoat: 0.5 }));
        api.scene.add(pore);
        const motor = new THREE.Mesh(new THREE.TorusGeometry(0.82, 0.26, 18, 48),
          mat(PAL.accent2, { rough: 0.32, metal: 0.04, physical: true, clearcoat: 0.5 }));
        motor.rotation.x = Math.PI / 2; motor.position.y = 1.92;
        api.scene.add(motor);
        strandGroup = new THREE.Group();
        api.scene.add(strandGroup);
        const g = new THREE.SphereGeometry(0.34, 18, 13);
        const mats = {};
        BASES.forEach(b => mats[b] = mat(BASE_COLOR[b], { rough: 0.28, metal: 0.04, physical: true, clearcoat: 0.55 }));
        poreSeq.forEach((b, i) => {
          const m = new THREE.Mesh(g, mats[b]);
          strandGroup.add(m); beadsP.push(m);
        });
        /* backbone as capsules between consecutive bases: a THREE.Line is one pixel
           wide whatever the camera does, which reads as a diagram annotation */
        const linkGeo = new THREE.CapsuleGeometry(0.11, 1, 3, 10);
        const linkMat = mat(0x6f8696, { rough: 0.4, metal: 0.04, physical: true, clearcoat: 0.3 });
        backbone = new THREE.Group();
        for (let i = 0; i < beadsP.length - 1; i++) backbone.add(new THREE.Mesh(linkGeo, linkMat));
        api.scene.add(backbone);
        placeBeads(0);
        fitView(api, 11.6, 11.6, 1.02);
        api.camera.position.set(3.2, 1.5, 11.2);
        api.controls.target.set(0, 0, 0);
        api.controls.update(); api.setHome();
      },
      tick(api, dt) {
        poreT += dt * poreSpeed * 1.6;
        if (poreT >= 1) {
          poreT = 0;
          poreIdx = (poreIdx + 1) % (poreSeq.length - 5);
          const kmer = poreSeq.slice(poreIdx, poreIdx + 5).join('');
          trace.push({ k: kmer, lvl: levelFor(kmer), i: poreIdx });
          if (trace.length > 60) trace.shift();
        }
        placeBeads(poreT);
        traceCv.render();
      }
    });
    const _up = new THREE.Vector3(0, 1, 0), _d = new THREE.Vector3();
    function placeBeads(frac) {
      if (!strandGroup) return;
      const step = 0.56;
      beadsP.forEach((m, i) => {
        const d = (i - poreIdx - frac);
        const y = d * step;
        const rad = 0.24, a = i * 0.75;
        m.position.set(Math.cos(a) * rad, y, Math.sin(a) * rad);
        m.visible = Math.abs(y) < 4.3;
      });
      if (!backbone) return;
      backbone.children.forEach((seg, i) => {
        const a = beadsP[i].position, b = beadsP[i + 1].position;
        seg.visible = beadsP[i].visible && beadsP[i + 1].visible;
        if (!seg.visible) return;
        _d.subVectors(b, a);
        seg.position.copy(a).add(b).multiplyScalar(0.5);
        seg.scale.set(1, Math.max(0.05, _d.length()), 1);
        seg.quaternion.setFromUnitVectors(_up, _d.clone().normalize());
      });
    }
    const traceCv = canvas2d(ctx, traceMount, (c, w, h) => {
      c.fillStyle = PAL.ink3; c.font = "500 10.5px 'IBM Plex Mono', monospace";
      const pad = 26, W = w - pad * 2, H = h - 34;
      c.strokeStyle = '#1e2832'; c.beginPath(); c.moveTo(pad, h - 18); c.lineTo(w - pad, h - 18); c.stroke();
      if (!trace.length) return;
      const nr = rng(31);
      c.strokeStyle = PAL.accent; c.lineWidth = 1.8; c.beginPath();
      trace.forEach((t, i) => {
        const x0 = pad + (i / trace.length) * W, x1 = pad + ((i + 1) / trace.length) * W;
        const y = 18 + H * (1 - (t.lvl - 30) / 100) + gauss(nr) * poreNoise * 40;
        if (i === 0) c.moveTo(x0, y); else c.lineTo(x0, y);
        c.lineTo(x1, y);
      });
      c.stroke();
      // flag homopolymer runs
      trace.forEach((t, i) => {
        if (/(.)\1{3}/.test(t.k)) {
          const x0 = pad + (i / trace.length) * W;
          c.fillStyle = 'rgba(255,79,163,.18)';
          c.fillRect(x0, 14, W / trace.length + 1, H);
        }
      });
      c.fillStyle = PAL.ink3; c.textAlign = 'left';
      c.fillText('current (pA, illustrative)', pad, 12);
      c.fillStyle = PAL.ink2;
      c.fillText(`current trace · 5-mer in pore: ${trace[trace.length - 1].k}`, pad, h - 5);
      c.fillStyle = PAL.accent2; c.textAlign = 'right';
      c.fillText('pink = homopolymer, flat signal, length unknown', w - pad, h - 5);
    });
    f3.controls.append(
      slider({ label: 'Translocation speed', min: 0.25, max: 3, step: 0.25, value: 1, format: v => v + '×', oninput: v => poreSpeed = v }),
      slider({ label: 'Signal noise', min: 0, max: 0.5, step: 0.02, value: 0.1, format: v => v.toFixed(2), oninput: v => poreNoise = v }));

    w3.append(el('div', { class: 'prose' },
      el('p', { html: 'Nanopore reads routinely exceed 100 kb and have been pushed past 2 Mb, and because the native molecule is measured, chemical modifications such as 5-methylcytosine change the current and can be called directly — no bisulfite conversion needed (see <em>The epigenome</em>). <strong>PacBio HiFi</strong> takes a different route to accuracy: the template is circularised and the polymerase goes round it many times, so the same molecule is read repeatedly and the consensus of those passes reaches about 99.9% at 15–25 kb.' }),
      el('p', { html: 'Long reads are why the human reference is finally complete. Short reads cannot span a 3 Mb array of near-identical satellite repeats, so centromeres, acrocentric arms and segmental duplications stayed as gaps for twenty years. The <strong>T2T-CHM13</strong> assembly published in 2022 closed them using ultra-long ONT plus HiFi, adding about 200 Mb of sequence and nearly 2000 gene predictions.' })));

    const tbl = el('div', { class: 'tablewrap' }, el('table', { class: 'stack' },
      el('thead', {}, el('tr', {}, ['Platform', 'Read length', 'Per-base accuracy', 'Best at', 'Weak at'].map(t => el('th', { text: t })))),
      el('tbody', {}, [
        ['Sanger', '500–1000 bp', '>99.9%', 'Confirming one variant, one amplicon', 'Anything at scale'],
        ['Illumina SBS', '2 × 150 bp typical', '~99.9% (most bases ≥Q30)', 'Cheap depth: variants, RNA-seq, ATAC, Hi-C', 'Repeats, phasing, structural variants'],
        ['PacBio HiFi', '15–25 kb', '~99.9% after consensus', 'Assembly, phasing haplotypes, SVs', 'Cost per base'],
        ['Oxford Nanopore', '10 kb – >100 kb', '~95–99%, chemistry dependent', 'Ultra-long spans, native modifications, portability', 'Homopolymers, raw single-read accuracy']
      ].map(r => el('tr', {}, r.map(c => el('td', { text: c })))))));
    w3.append(tbl);

    /* ===================== 4 · coverage ================================ */
    const s4 = el('section', { class: 'band', style: 'padding-top:0' });
    const w4 = el('div', { class: 'wrap' });
    s4.append(w4);
    w4.append(el('div', { class: 'prose' },
      el('h3', { text: 'What "30×" means' })),
      el('div', { class: 'grid', style: 'margin:16px 0' },
        statCard('30×', 'reads per base, on average', 'Sequencing is random sampling. At 30× mean depth, Poisson statistics still leave a few percent of positions below 15× — and GC-extreme regions far lower. That tail is why depth is raised, not because the average needs it.'),
        statCard('~3 %', 'of a genome is hard for short reads', 'Segmental duplications, satellite arrays and the immune loci. Most clinical pipelines quietly exclude them.'),
        statCard('$3B → ~$500', 'cost of one human genome', 'From the Human Genome Project to a routine 30× short-read genome today. The curve fell faster than Moore\'s law for a decade; it is flattening now.'),
        statCard('Q30', 'one error in 1000 bases', 'At 2×150 bp that is about 0.3 wrong bases per read — tolerable when 30 reads vote, fatal when one read is all you have.')),
      el('div', { class: 'callout' },
        el('h4', { text: 'What this means for models' }),
        el('p', { html: 'Every genomic training set carries the fingerprint of the instrument that made it. Short-read datasets under-represent repeats and GC extremes; a model trained on them learns a genome with holes in the same places. When a sequence model appears to do poorly in centromeric or segmental-duplication regions, ask first whether the labels there were ever reliable. The same caution applies to the peak calls, contact maps and expression tracks in the next chapters.' })));

    const s5 = el('section', { class: 'band', style: 'padding-top:0' });
    s5.append(el('div', { class: 'wrap' }, quiz(ctx, [
      {
        q: 'Why does Illumina read quality fall as the cycle number rises?',
        options: [
          'The polymerase becomes less accurate as the strand gets longer',
          'Strands within a cluster drift out of step, so the pooled signal loses contrast',
          'The flow cell heats up and denatures the DNA',
          'Longer strands fold and hide the fluorophore'
        ],
        answer: 1,
        why: 'The base call is a vote across ~1000 strands imaged as one spot. Phasing and pre-phasing desynchronise them a fraction of a percent per cycle; the errors compound, so by cycle 150 the spot mixes several positions. Dye and chemistry decay contribute, but the dominant term is loss of synchrony — which is exactly why read length is capped rather than the polymerase failing.'
      },
      {
        q: 'You need to resolve a 12 kb tandem repeat array. Which is the better instrument choice?',
        options: [
          'Deeper Illumina coverage — 100× instead of 30×',
          'A long-read platform, even at lower per-base accuracy',
          'Sanger sequencing of the region',
          'Paired-end Illumina with a longer insert size'
        ],
        answer: 1,
        why: 'No amount of depth helps when every read is shorter than the repeat unit\'s ambiguity: identical 150 bp reads cannot be assigned to a copy. A read that spans the whole array resolves it in one observation, and consensus across reads recovers accuracy. This is the same reasoning that made T2T-CHM13 possible, and why insert-size tricks only partly help.'
      },
      {
        q: 'A tumour sample is sequenced at 30× and a variant appears in 3 of 30 reads. Why is this hard to call?',
        options: [
          'Three reads is below any detection limit',
          'A 10% allele fraction is within the range that sequencing error and a genuine subclone both produce, so depth has to rise to separate them',
          'Somatic variants are never real below 50%',
          'Phasing errors always create exactly 10% signal'
        ],
        answer: 1,
        why: 'At ~0.1–1% per-base error, 30 reads produce occasional spurious alt observations; a real subclone at 10% also produces about three. Separating them needs more depth (or molecular barcodes that collapse PCR duplicates to original molecules), plus strand-balance and position checks. This is why deep targeted panels, not whole genomes, are used for low-fraction somatic work — a point that returns in Reads to genomes.'
      }
    ])));

    root.append(s1, s2, s3, s4, s5);
  }
};

function statCard(stat, title, body) {
  return el('article', { class: 'card' },
    el('span', { class: 'stat', text: stat }),
    el('h4', { text: title }),
    el('p', { text: body }));
}
