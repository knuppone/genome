import {
  el, fig, makeViewer, fitView, slider, segmented, toggle, button, readout,
  canvas2d, quiz, mat, label, rng, gauss, showcase, contactShadow, PAL, THREE
} from '../kit.js';

/* ---------- marks ---------- */
const MARK = {
  none: { c: 0x3a4854, t: 'unmarked' },
  K4me3: { c: 0x2ee6c2, t: 'H3K4me3 — active promoter' },
  K27ac: { c: 0xffb02e, t: 'H3K27ac — active enhancer' },
  K4me1: { c: 0x7aa2ff, t: 'H3K4me1 — primed enhancer' },
  K36me3: { c: 0x35c46a, t: 'H3K36me3 — transcribed gene body' },
  K27me3: { c: 0xff4fa3, t: 'H3K27me3 — Polycomb repressed' },
  K9me3: { c: 0xc678ff, t: 'H3K9me3 — constitutive heterochromatin' }
};
const NUC = 40;
/* regions along the model locus (nucleosome indices) */
const REG = {
  promA: [3, 5], bodyA: [6, 13], enh: [17, 19], promB: [23, 25], bodyB: [26, 32], het: [34, 39]
};
const inReg = (i, r) => i >= REG[r][0] && i <= REG[r][1];

/* illustrative composite cell states */
const STATES = {
  stem: {
    label: 'Stem cell',
    marks: i => inReg(i, 'promA') ? 'K4me3' : inReg(i, 'bodyA') ? 'K36me3'
      : inReg(i, 'enh') ? 'K4me1' : inReg(i, 'promB') ? 'K27me3'
        : inReg(i, 'het') ? 'K9me3' : 'none',
    meth: i => inReg(i, 'promA') || inReg(i, 'promB') ? 0 : inReg(i, 'bodyA') ? 0.8 : inReg(i, 'het') ? 0.95 : 0.7,
    open: i => inReg(i, 'promA') || inReg(i, 'enh'),
    genes: { A: 'on', B: 'poised (bivalent)' },
    note: 'Developmental promoters are held bivalent — H3K4me3 and H3K27me3 together — unmethylated and ready to resolve either way. Each nucleosome here can only be drawn with one mark, so gene B shows just the H3K27me3 half of that pair.'
  },
  neuron: {
    label: 'Neuron',
    marks: i => inReg(i, 'promA') ? 'K27me3' : inReg(i, 'bodyA') ? 'none'
      : inReg(i, 'enh') ? 'K27ac' : inReg(i, 'promB') ? 'K4me3'
        : inReg(i, 'bodyB') ? 'K36me3' : inReg(i, 'het') ? 'K9me3' : 'none',
    meth: i => inReg(i, 'promB') ? 0 : inReg(i, 'promA') ? 0.6 : inReg(i, 'bodyB') ? 0.85 : inReg(i, 'het') ? 0.95 : 0.75,
    open: i => inReg(i, 'promB') || inReg(i, 'enh'),
    genes: { A: 'off', B: 'on' },
    note: 'The enhancer has acetylated (H3K27ac) and now drives gene B; gene A has been shut by Polycomb and its promoter has picked up methylation.'
  },
  fibro: {
    label: 'Fibroblast',
    marks: i => inReg(i, 'promA') ? 'K4me3' : inReg(i, 'bodyA') ? 'K36me3'
      : inReg(i, 'enh') ? 'none' : inReg(i, 'promB') || inReg(i, 'bodyB') ? 'K9me3'
        : inReg(i, 'het') ? 'K9me3' : 'none',
    meth: i => inReg(i, 'promA') ? 0 : inReg(i, 'promB') ? 0.9 : inReg(i, 'het') ? 0.95 : 0.8,
    open: i => inReg(i, 'promA'),
    genes: { A: 'on', B: 'off (methylated promoter)' },
    note: 'Gene B is locked down: CpG-island methylation plus H3K9me3, the combination that makes silencing stable through division.'
  }
};

export default {
  title: 'The epigenome',
  lede: 'A liver cell and a neuron run the same three billion letters. What differs is a layer of chemical annotation written on the DNA and on the histones it is wrapped around — a layer that is copied when the cell divides, which is what lets a cell type remember what it is.',
  questions: ['What is actually inherited besides sequence?', 'Why do CpG islands matter?', 'Are histone marks a code?', 'How can methylation tell your age?'],

  async render(root, ctx) {
    /* ============ 0. hero showcase: the two surfaces a mark sits on ======== */
    {
      const A = {};
      let G = null;
      const at = k => () => A[k] || new THREE.Vector3();
      const only = (...keys) => api => {
        if (!G) return;
        Object.entries(G).forEach(([k, g]) => { g.visible = keys.includes(k); });
      };

      const sc = showcase(ctx, {
        kicker: 'The layer on top of the sequence',
        title: 'Where an epigenetic mark is actually written',
        lede: 'A stretch of chromatin at molecular scale: the DNA duplex as a 2 nm tube, wrapped about 1.65 times around each 11 nm histone core. Every mark in this chapter is a small chemical group added to one of two surfaces you can see here — the DNA itself, or a histone tail. Scroll to put them on.',
        viewer: {
          camera: [-47, 31, 114], target: [7, 2, 0], envTint: 'warm',
          dof: { aperture: 0.00024, maxblur: 0.0032 },
          bloom: { strength: 0.22, threshold: 1.15 },
          minDistance: 16, maxDistance: 320,
          build(api) { G = buildFibre(api, A); }
        },
        steps: [
          {
            title: 'Two surfaces, one fibre',
            body: 'The orange tube is the double helix; each green disc is a <strong>nucleosome core</strong> — an octamer of histones with about 147 bp of DNA wound round it. Between cores runs <strong>linker DNA</strong>, typically 20–60 bp. The pale strands reaching out of each core are the <strong>histone tails</strong>, and they are where most of the marks go.',
            camera: [-47, 31, 114], target: [7, 2, 0],
            onEnter: only(),
            pins: () => [
              { at: at('core'), label: 'Nucleosome core', detail: '~147 bp wrapped 1.65 turns', tone: '1' },
              { at: at('linker'), label: 'Linker DNA', detail: '20–60 bp between cores', tone: '4' },
              { at: at('tail'), label: 'Histone tail', detail: 'sticks out of the core, unstructured', tone: '3' }
            ]
          },
          {
            title: 'A methyl group on the DNA itself',
            body: 'The first layer is written on cytosine, almost always where a C is followed by a G. About <strong>70–80%</strong> of the ~28 million CpGs in a human genome carry one at any time. It does not change base pairing, so a methylated C still reads as C — which is why measuring it needs bisulfite conversion or a nanopore.',
            camera: [-19, 13, 54], target: [-30, -7, 4],
            onEnter: only('me'),
            pins: () => [
              { at: at('me'), label: 'Me · 5-methylcytosine', detail: 'added at the 5-carbon of C in a CpG', tone: '1' },
              { at: at('linkerCpG'), label: 'Me · and ~28 million more', detail: '70–80% of human CpGs carry one at any time', tone: '3' }
            ]
          },
          {
            title: 'An acetyl group on a histone tail',
            body: 'The second layer is written on the tails: acetylation, several kinds of methylation, phosphorylation and more, at named residues. Acetylation neutralises the tail\'s positive charge, loosening its grip on the DNA\'s backbone — which is why <strong>H3K27ac</strong> is the single best marker of an enhancer that is firing right now.',
            camera: [8, 28, 38], target: [-4.5, 6, -2],
            onEnter: only('me', 'ac'),
            pins: () => [
              { at: at('ac'), label: 'Ac · H3K27ac', detail: 'active enhancer — this element is firing', tone: '4' },
              { at: at('core'), label: 'Loosened contact', detail: 'acetyl cancels the tail\'s positive charge', tone: '1' }
            ]
          },
          {
            title: 'Methyl on a tail can mean the opposite',
            body: 'Methylation of a tail does not loosen anything; what it does is create a <em>binding site</em>. <strong>H3K27me3</strong> is read by Polycomb, <strong>H3K9me3</strong> by HP1, and each reader recruits the writer of the same mark — the self-propagating loop that lets a repressed domain copy itself through division. Same chemical group, opposite meaning to the one on the DNA.',
            camera: [-2, 19, 80], target: [2, 3, 0],
            onEnter: only('me', 'ac', 'k27', 'k9'),
            pins: () => [
              { at: at('k27'), label: 'Me3 · H3K27me3', detail: 'Polycomb repression — reversible', tone: '2' },
              { at: at('k9'), label: 'Me3 · H3K9me3', detail: 'constitutive heterochromatin — stable', tone: '3' }
            ]
          }
        ]
      });
      root.append(sc.root);
    }

    /* ================= 1. methylation ================= */
    const s1 = el('section', { class: 'band', style: 'padding-top:0' });
    const w1 = el('div', { class: 'wrap' });
    s1.append(w1);
    w1.append(el('div', { class: 'prose' },
      el('h2', { text: 'Two layers of annotation' }),
      el('p', { html: 'The first layer is written on the DNA itself. In mammals a methyl group can be added to the 5-carbon of cytosine, almost always where a C is immediately followed by a G — a <strong>CpG dinucleotide</strong>. About 70–80% of the ~28 million CpGs in a human genome are methylated at any time. Methylation does not change base pairing, so a methylated C still reads as C in sequencing — which is why measuring it needs a chemical trick such as bisulfite conversion, or direct detection on a nanopore.' }),
      el('p', { html: 'CpG is rare in the genome (about a fifth of the expected frequency) precisely <em>because</em> it is methylated: methyl-C deaminates to T, so methylated CpGs have been eroding into TpGs over evolutionary time. The exception is <strong>CpG islands</strong> — CpG-dense stretches, typically a few hundred base pairs, found at roughly 60–70% of human promoters, and normally kept unmethylated. Methylating a CpG island promoter is a reliable way to silence the gene, and is how tumour suppressors are switched off in many cancers without any mutation at all.' }),
      el('p', { html: 'The marks on the histone tails are placed by <em>writers</em>, removed by <em>erasers</em>, and recognised by <em>readers</em> — protein domains that bind a specific modified residue and recruit other machinery. There are dozens of them, at named residues, and they correlate strongly enough with function to be used as a map of the genome:' })));

    w1.append(el('div', { class: 'tablewrap' },
      el('table', { class: 'stack' },
        el('thead', {}, el('tr', {}, el('th', { text: 'Mark' }, ''), el('th', { text: 'Where' }), el('th', { text: 'What it usually means' }))),
        el('tbody', {}, [
          ['H3K4me3', 'Sharp peak at active promoters', 'This promoter is in use, or poised to be'],
          ['H3K27ac', 'Active enhancers and promoters', 'This element is firing now — the best single marker of enhancer activity'],
          ['H3K4me1', 'Enhancers, with or without K27ac', 'Primed: the element is available to this lineage'],
          ['H3K36me3', 'Spread across transcribed gene bodies', 'This gene is being transcribed; also guides co-transcriptional splicing'],
          ['H3K27me3', 'Broad domains over developmental genes', 'Polycomb repression — reversible, used to hold options open'],
          ['H3K9me3', 'Repeats, transposons, whole chromosome arms', 'Constitutive heterochromatin — stable, hard to reactivate']
        ].map(([m, wh, mean]) => el('tr', {},
          el('td', { html: `<span class="m">${m}</span>` }), el('td', { text: wh }), el('td', { text: mean })))))));

    /* ================= 2. chromatin landscape (3D) ================= */
    const f1 = fig({
      title: 'The same locus in three cell types',
      hint: 'drag to orbit · hover a nucleosome · switch cell state',
      legend: Object.entries(MARK).filter(([k]) => k !== 'none').map(([k, v]) => ['#' + v.c.toString(16).padStart(6, '0'), v.t.split(' — ')[0]])
        .concat([['#ffffff', 'methylated CpG'], ['#3a4854', 'unmethylated CpG']]),
      note: 'A model locus of 40 nucleosomes with two genes and one enhancer. The three cell states are illustrative composites built from the standard mark-to-function mapping above, not measured ChIP-seq data from any particular experiment. Each lollipop stands for the local CpG methylation level, drawn pale once that level is above 50%; hover for the underlying number.'
    });
    w1.append(f1.root);

    let state = 'stem', showMeth = true, showMarks = true;
    let nucs = [], lollis = [], fibre = null;
    const out1 = readout();
    f1.stage.append(el('div', { class: 'overlay' }, out1));

    const NSPACE = 2.6;
    const nucX = i => (i - (NUC - 1) / 2) * NSPACE;
    const nucY = i => Math.sin(i * 0.36) * 9.5;
    const nucZ = i => Math.cos(i * 0.29) * 5.0;

    makeViewer(ctx, f1.stage, {
      camera: [0, 0, 80], minDistance: 14, maxDistance: 300,
      build(api) {
        // linker DNA path
        const pts = [];
        for (let i = 0; i < NUC; i++) pts.push(new THREE.Vector3(nucX(i), nucY(i), nucZ(i)));
        const fibreMat = mat(0x7d94a2, { rough: 0.3, metal: 0.05, physical: true, clearcoat: 0.6 });
        const fibreCurve = new THREE.CatmullRomCurve3(pts);
        fibre = new THREE.Mesh(
          new THREE.TubeGeometry(fibreCurve, NUC * 10, 0.55, 14, false), fibreMat);
        api.scene.add(fibre);
        // a tube has open ends; cap them so the fibre does not read as cut pipe
        [0, 1].forEach(u => {
          const c = new THREE.Mesh(new THREE.SphereGeometry(0.55, 14, 10), fibreMat);
          c.position.copy(fibreCurve.getPointAt(u)); api.scene.add(c);
        });

        const discGeo = roundedDisc(2.0, 2.0, 0.45, 36);
        for (let i = 0; i < NUC; i++) {
          const m = new THREE.Mesh(discGeo, mat(MARK.none.c, { rough: 0.22, metal: 0.05, physical: true, clearcoat: 0.8 }));
          m.position.set(nucX(i), nucY(i), nucZ(i));
          m.rotation.z = Math.PI / 2;
          m.rotation.x = i * 0.5;
          m.userData.i = i;
          api.scene.add(m); nucs.push(m);
        }
        const lolliGeo = new THREE.SphereGeometry(0.62, 20, 15);
        const stemGeo = new THREE.CapsuleGeometry(0.15, 1.3, 6, 12);
        for (let i = 0; i < NUC; i++) {
          const g = new THREE.Group();
          const head = new THREE.Mesh(lolliGeo, mat(0xffffff, { rough: 0.16, metal: 0.05, physical: true, clearcoat: 0.85 }));
          head.position.y = 3.0;
          const st = new THREE.Mesh(stemGeo, mat(0x7d94a2, { rough: 0.5, metal: 0.04 }));
          st.position.y = 2.1;
          g.add(st, head);
          g.position.set(nucX(i) + NSPACE / 2, nucY(i), nucZ(i));
          g.userData = { i, head };
          api.scene.add(g); lollis.push(g);
        }
        // gene / element labels
        const addLab = (txt, i, col) => {
          const l = label(txt, { color: col, size: 2.2 });
          l.position.set(nucX(i), -16.5, nucZ(i));
          api.scene.add(l);
        };
        addLab('gene A', 9, PAL.ink2);
        addLab('enhancer', 18, PAL.warn);
        addLab('gene B', 28, PAL.ink2);
        addLab('heterochromatin', 36, '#c678ff');

        api.hover(() => nucs, hit => {
          const i = hit.object.userData.i;
          const st = STATES[state];
          return `nucleosome ${i + 1}\n${MARK[st.marks(i)].t}\nCpG methylation ≈ ${(st.meth(i) * 100).toFixed(0)}%\n${st.open(i) ? 'accessible (ATAC peak)' : 'closed'}`;
        });
        paint();
        fitView(api, 36, NUC * NSPACE + 13, 1.02);
      }
    });

    function paint() {
      const st = STATES[state];
      nucs.forEach((m, i) => {
        const mk = showMarks ? st.marks(i) : 'none';
        m.material.color.setHex(MARK[mk].c);
        m.material.emissive.setHex(MARK[mk].c);
        m.material.emissiveIntensity = mk === 'none' ? 0.04 : 0.25;
        m.scale.setScalar(st.open(i) ? 0.72 : 1);   // accessible = nucleosome-depleted
      });
      lollis.forEach((g, i) => {
        g.visible = showMeth;
        const m = st.meth(i);
        g.userData.head.material.color.setHex(m > 0.5 ? 0xffffff : 0x3a4854);
        g.userData.head.material.emissiveIntensity = m > 0.5 ? 0.5 : 0.03;
      });
      out1.set(`${st.label}\ngene A: ${st.genes.A}   ·   gene B: ${st.genes.B}\n` +
        `mean CpG methylation across the locus ≈ ${(Array.from({ length: NUC }, (_, i) => st.meth(i)).reduce((a, b) => a + b, 0) / NUC * 100).toFixed(0)}%\n` +
        `accessible positions: ${Array.from({ length: NUC }, (_, i) => st.open(i)).filter(Boolean).length}`);
      noteEl.textContent = st.note;
    }

    f1.controls.append(
      segmented({
        label: 'Cell state', value: 'stem',
        options: Object.entries(STATES).map(([k, v]) => [k, v.label]),
        onchange: v => { state = v; paint(); }
      }),
      el('div', { class: 'ctl' }, el('span', { class: 'lab', text: 'Layers' }),
        toggle({ label: 'Histone marks', value: true, onchange: v => { showMarks = v; paint(); } }),
        toggle({ label: 'CpG methylation', value: true, onchange: v => { showMeth = v; paint(); } })));
    const noteEl = el('p', { class: 'fig-note', style: 'border-top:1px solid var(--line);margin:0', text: STATES.stem.note });
    f1.root.append(noteEl);

    w1.append(el('div', { class: 'prose' },
      el('h3', { text: 'A map, not a code' }),
      el('p', { html: 'It is tempting to read the table above as a cipher — mark in, meaning out. Be careful. Most marks are <strong>correlates and consequences</strong> of transcription as much as causes of it: H3K36me3 appears because polymerase passed through, and depositing H3K4me3 at a promoter does not reliably switch a gene on. The marks that do carry real causal weight — Polycomb\'s H3K27me3, heterochromatic H3K9me3, CpG-island methylation — work by making chromatin inaccessible and by being <em>self-propagating</em>: readers recruit writers of the same mark, so a domain can maintain itself. That feedback is what makes an epigenetic state heritable through division, and it is the same positive-feedback motif you will see make cell types stable in <em>Regulatory networks</em>.' })));

    /* ================= 3. maintenance through replication (3D) ============= */
    const s2 = el('section', { class: 'band', style: 'padding-top:0' });
    const w2 = el('div', { class: 'wrap' });
    s2.append(w2);
    w2.append(el('div', { class: 'prose' },
      el('h2', { text: 'How a mark survives cell division' }),
      el('p', { html: 'Replication is a problem for any annotation layer: the parental duplex is pulled apart and each daughter gets one old strand and one brand-new, unmarked one. For methylation the solution is elegant. Immediately after the fork passes, a CpG that was methylated on both strands is <strong>hemimethylated</strong> — marked on the parental strand only. DNMT1, tethered to the replication machinery through UHRF1, recognises exactly that asymmetry and copies the mark onto the new strand. The symmetric CpG dinucleotide is itself the template.' }),
      el('p', { html: 'Maintenance is good but not perfect — roughly 95–99% per site per division — and de novo methyltransferases (DNMT3A/B) add marks at a low rate. Run the lineage below and watch what those two numbers do over tens of divisions. The slow, near-deterministic drift that results is the basis of <strong>epigenetic clocks</strong>, and the reason methylation patterns can act as a lineage barcode.' })));

    const f2 = fig({
      title: 'A lineage of divisions, with imperfect maintenance',
      hint: 'press divide, or lower the fidelity',
      legend: [['#ffffff', 'methylated CpG'], ['#3a4854', 'unmethylated'], [PAL.accent, 'parental strand'], ['#7aa2ff', 'newly synthesised strand']],
      note: 'A per-site Monte Carlo simulation (deterministic seed) of 24 CpGs in one cell lineage: each division gives the daughter one parental strand, then each site is restored with the maintenance probability and unmethylated sites gain a mark at the de novo rate. Illustrative dynamics with realistic rates; not measured data.'
    });
    w2.append(f2.root);

    const SITES = 24;
    let fidelity = 0.985, deNovo = 0.004, gen = 0;
    let sites = new Array(SITES).fill(1);
    let r2 = rng(2024);
    let rows = [];                       // {group, heads[]}
    let api2 = null;                     // kept so the view can refit as rows pile up
    const out2 = readout();   /* shown under the figure: the stack fills the stage */
    let scene2 = null;

    makeViewer(ctx, f2.stage, {
      camera: [0, 0, 70], minDistance: 18, maxDistance: 220, noPan: false,
      build(api) {
        scene2 = api.scene; api2 = api;
        drawRow(api, 0, sites, true);
        refit();
        refresh2();
      }
    });

    /* the stack grows from one row to six, so pull the camera back as it does
       rather than framing six rows' worth of empty space from the start */
    function refit() {
      if (!api2) return;
      fitView(api2, Math.max(15, (rows.length - 1) * 7 + 9), 72, 1.02);
    }

    const rowGeoCache = {};
    function drawRow(api, g, state, parental) {
      const grp = new THREE.Group();
      const len = SITES * 2.0;
      const strandGeo = rowGeoCache.strand || (rowGeoCache.strand = new THREE.CapsuleGeometry(0.34, len, 8, 18));
      const top = new THREE.Mesh(strandGeo, mat(parental ? PAL.accent : 0x7aa2ff, { rough: 0.24, metal: 0.05, physical: true, clearcoat: 0.7 }));
      top.rotation.z = Math.PI / 2; top.position.y = 1.0;
      const bot = new THREE.Mesh(strandGeo, mat(g === 0 ? PAL.accent : 0x7aa2ff, { rough: 0.24, metal: 0.05, physical: true, clearcoat: 0.7 }));
      bot.rotation.z = Math.PI / 2; bot.position.y = -1.0;
      grp.add(top, bot);
      const headGeo = rowGeoCache.head || (rowGeoCache.head = new THREE.SphereGeometry(0.62, 20, 15));
      const heads = [];
      for (let i = 0; i < SITES; i++) {
        const h = new THREE.Mesh(headGeo, mat(0xffffff, { rough: 0.3 }));
        h.position.set((i - (SITES - 1) / 2) * 2.0, 2.3, 0);
        grp.add(h); heads.push(h);
      }
      grp.position.y = 0;
      const lab = label('division ' + g, { color: PAL.ink3, size: 1.6 });
      lab.position.set(-len / 2 - 7, 0, 0);
      grp.add(lab);
      api.scene.add(grp);
      rows.push({ grp, heads });
      paintRow(rows.length - 1, state);
      while (rows.length > 6) { const old = rows.shift(); api.scene.remove(old.grp); }
      rows.forEach((row, k) => { row.grp.position.y = (rows.length - 1) * 3.5 - k * 7; });
    }
    function paintRow(k, state) {
      rows[k].heads.forEach((h, i) => {
        h.material = state[i] ? headOn : headOff;
      });
    }
    const headOn = mat(0xffffff, { rough: 0.14, metal: 0.05, physical: true, clearcoat: 0.85 });
    const headOff = mat(0x3a4854, { rough: 0.55, metal: 0.03 });

    function divide() {
      gen++;
      sites = sites.map(m => {
        if (m) return r2() < fidelity ? 1 : 0;      // maintenance on the hemimethylated site
        return r2() < deNovo ? 1 : 0;               // de novo
      });
      drawRow({ scene: scene2, controls: null }, gen, sites, false);
      refit();
      refresh2();
    }
    function refresh2() {
      const frac = sites.reduce((a, b) => a + b, 0) / SITES;
      const predicted = Math.pow(fidelity, gen);
      out2.set(`division ${gen}\nmethylated sites in this cell: ${sites.reduce((a, b) => a + b, 0)} / ${SITES} (${(frac * 100).toFixed(0)}%)\n` +
        `expected from maintenance alone: ${(predicted * 100).toFixed(1)}%\n` +
        `maintenance ${(fidelity * 100).toFixed(1)}% · de novo ${(deNovo * 100).toFixed(1)}% per division`);
    }

    f2.controls.append(
      out2,
      slider({ label: 'Maintenance fidelity', min: 0.9, max: 1, step: 0.001, value: 0.985, format: v => (v * 100).toFixed(1) + '%', oninput: v => { fidelity = v; refresh2(); } }),
      slider({ label: 'De novo rate', min: 0, max: 0.05, step: 0.001, value: 0.004, format: v => (v * 100).toFixed(1) + '%', oninput: v => { deNovo = v; refresh2(); } }),
      el('div', { class: 'ctl' }, el('span', { class: 'lab', text: 'Lineage' }),
        el('div', { class: 'btn-row' },
          button('Divide', () => divide(), { primary: true }),
          button('×10 divisions', () => { for (let i = 0; i < 10; i++) divide(); }),
          button('Reset', () => {
            rows.forEach(r => scene2.remove(r.grp)); rows = [];
            gen = 0; sites = new Array(SITES).fill(1); r2 = rng(2024);
            drawRow({ scene: scene2 }, 0, sites, true); refit(); refresh2();
          }))));

    /* ================= 4. epigenetic clock ================= */
    const s3 = el('section', { class: 'band', style: 'padding-top:0' });
    const w3 = el('div', { class: 'wrap' });
    s3.append(w3);
    w3.append(el('div', { class: 'prose' },
      el('h3', { text: 'Clocks, reprogramming and what is actually inherited' }),
      el('p', { html: 'Because methylation drifts in a partly predictable way, a weighted combination of a few hundred CpGs predicts chronological age to within a few years — the Horvath and Hannum clocks, and later versions trained on mortality rather than age. More CpGs averages away the per-site noise, which is why clock accuracy improves with panel size.' })));

    const f3 = fig({
      title: 'Why an epigenetic clock needs many sites',
      hint: 'add CpGs to the panel',
      aspect: '16/8',
      note: 'Simulated: each CpG drifts linearly with age plus independent noise, and the predicted age is the panel mean. Deterministic seed. Real clocks use regularised regression on measured arrays — the point reproduced here is only that averaging many weakly informative sites produces a strong predictor.'
    });
    w3.append(f3.root);
    let nCpG = 5;
    const people = (() => {
      const r = rng(11);
      return Array.from({ length: 160 }, () => ({ age: 5 + r() * 85, noise: Array.from({ length: 400 }, () => gauss(r)) }));
    })();
    const c3 = canvas2d(ctx, f3.stage, (c, w, h) => {
      const pad = { l: 52, r: 18, t: 18, b: 38 };
      const W = w - pad.l - pad.r, H = h - pad.t - pad.b;
      const X = a => pad.l + (a / 100) * W, Y = a => pad.t + H - (a / 100) * H;
      c.strokeStyle = '#1e2832';
      for (let a = 0; a <= 100; a += 25) {
        c.beginPath(); c.moveTo(pad.l, Y(a)); c.lineTo(w - pad.r, Y(a)); c.stroke();
        c.beginPath(); c.moveTo(X(a), pad.t); c.lineTo(X(a), pad.t + H); c.stroke();
        c.fillStyle = PAL.ink3; c.font = "500 11px 'IBM Plex Mono', monospace";
        c.textAlign = 'right'; c.fillText(a, pad.l - 7, Y(a) + 4);
        c.textAlign = 'center'; c.fillText(a, X(a), h - pad.b + 15);
      }
      c.fillStyle = PAL.ink3; c.textAlign = 'center';
      c.fillText('chronological age (years)', pad.l + W / 2, h - 7);
      c.save(); c.translate(14, pad.t + H / 2); c.rotate(-Math.PI / 2);
      c.fillText('predicted age (years)', 0, 0); c.restore();
      c.strokeStyle = '#2a3744'; c.setLineDash([4, 4]);
      c.beginPath(); c.moveTo(X(0), Y(0)); c.lineTo(X(100), Y(100)); c.stroke(); c.setLineDash([]);
      let se = 0;
      people.forEach(p => {
        let acc = 0;
        for (let i = 0; i < nCpG; i++) acc += p.age + p.noise[i] * 22;
        const pred = Math.max(0, Math.min(100, acc / nCpG));
        se += (pred - p.age) ** 2;
        c.fillStyle = PAL.accent + 'cc';
        c.beginPath(); c.arc(X(p.age), Y(pred), 3, 0, 7); c.fill();
      });
      const mae = Math.sqrt(se / people.length);
      c.fillStyle = PAL.accent2; c.textAlign = 'left'; c.font = "600 12px 'IBM Plex Mono', monospace";
      c.fillText(`${nCpG} CpG${nCpG > 1 ? 's' : ''} in panel · RMSE ${mae.toFixed(1)} years`, pad.l + 10, pad.t + 18);
    });
    f3.controls.append(slider({
      label: 'CpGs in the panel', min: 1, max: 400, step: 1, value: 5,
      format: v => v + ' sites', oninput: v => { nCpG = v; c3.render(); }
    }));

    w3.append(el('div', { class: 'prose' },
      el('p', { html: 'Two honest caveats close the chapter. First, <strong>reprogramming</strong>: the methylation landscape is almost entirely erased and rewritten twice — in primordial germ cells and again after fertilisation — which is precisely why most acquired marks are <em>not</em> passed to your children. Imprinted loci — on the order of a hundred or so human genes where the paternal and maternal copies are marked differently — are the famous exception that escapes erasure. Second, <strong>transgenerational epigenetic inheritance</strong> in humans is not established. In plants and in <em>C. elegans</em> it is real and well documented; in mammals the clean examples are imprinting and a handful of metastable alleles in mice. Popular claims that your grandparents\' diet rewired your epigenome run far ahead of the evidence.' })),
      el('div', { class: 'callout warn' },
        el('h4', { text: 'A measurement caveat worth carrying forward' }),
        el('p', { html: 'Bisulfite sequencing cannot distinguish 5-methylcytosine from 5-hydroxymethylcytosine, an oxidation intermediate that is abundant in brain and in stem cells and that may mean the opposite thing functionally. Much published "methylation" is really the sum of the two. When a model is trained on such data — see <em>AlphaGenome</em> — it inherits that ambiguity.' })));

    /* ================= quiz ================= */
    const s4 = el('section', { class: 'band', style: 'padding-top:0' });
    s4.append(el('div', { class: 'wrap' }, quiz(ctx, [
      {
        q: 'Why is the CpG dinucleotide, rather than a single C, the unit of mammalian methylation?',
        options: ['CpG is the only context DNMT enzymes can physically reach', 'CpG is palindromic, so a methylated site on one strand marks the same site on the other — which is what makes the mark copyable after replication', 'CpG is the most common dinucleotide in the genome', 'Methylated CpG changes base pairing and so changes the sequence read'],
        answer: 1,
        why: 'CpG reads as CpG on both strands. After replication each daughter duplex is hemimethylated, and DNMT1 recognises that asymmetry and restores the mark. Non-CpG methylation does exist — it is substantial in neurons and stem cells — but it has no symmetric template and so is not maintained this way.'
      },
      {
        q: 'A tumour suppressor gene is silenced in a cancer, but sequencing finds no mutation in it at all. What should you check?',
        options: ['Whether the gene has been deleted from the reference genome', 'Whether its CpG island promoter has become methylated', 'Whether the codon usage has shifted', 'Whether the protein has misfolded'],
        answer: 1,
        why: 'Promoter CpG-island hypermethylation is a standard mechanism of tumour-suppressor loss — MLH1 in colorectal cancer is the textbook case, and silencing MLH1 knocks out mismatch repair, producing the microsatellite instability seen in those tumours. Epigenetic silencing is also, in principle, reversible, which is why DNMT inhibitors are used clinically.'
      },
      {
        q: 'Maintenance methylation is 99% faithful per division. After 50 divisions, roughly what fraction of originally methylated sites still carry the mark, ignoring de novo methylation?',
        options: ['About 99%', 'About 95%', 'About 61%', 'About 1%'],
        answer: 2,
        why: '0.99⁵⁰ ≈ 0.61. Highly faithful per-step processes still drift substantially over a lifetime of divisions — which is exactly what epigenetic clocks measure, and why de novo methyltransferases are needed to hold the steady state.'
      }
    ])));

    root.append(s1, s2, s3, s4);
  }
};
/* ---------------------------------------------------------------------------
   Hero scene: a short stretch of chromatin fibre, drawn at molecular-
   illustration scale. 1 world unit = 1 nm: the nucleosome core is an 11 nm
   disc, the DNA duplex a 2 nm tube wrapped 1.65 times around it, and the
   linkers between cores are the ~20–60 bp of free DNA.
--------------------------------------------------------------------------- */
const NUCS = 5, SPACING = 21, DISC_R = 6.2, DISC_H = 5.8, WRAP_R = 6.9;

/* a cylinder with a properly rounded rim — a flat-ended one is the clearest
   tell of an untouched primitive under the reflective probe */
function roundedDisc(r, h, bev = 1.1, seg = 56) {
  const pts = [], hh = h / 2, n = 7;
  // a few rings across the flat face, so the cap shades instead of reading as a hole
  for (let i = 0; i < 4; i++) pts.push(new THREE.Vector2(0.001 + (i / 4) * (r - bev), hh));
  for (let i = 0; i <= n; i++) {
    const a = (i / n) * Math.PI / 2;
    pts.push(new THREE.Vector2(r - bev + Math.sin(a) * bev, hh - bev + Math.cos(a) * bev));
  }
  for (let i = n; i >= 0; i--) {
    const a = (i / n) * Math.PI / 2;
    pts.push(new THREE.Vector2(r - bev + Math.sin(a) * bev, -hh + bev - Math.cos(a) * bev));
  }
  for (let i = 4; i >= 0; i--) pts.push(new THREE.Vector2(0.001 + (i / 4) * (r - bev), -hh));
  return new THREE.LatheGeometry(pts, seg);
}

/* the fibre: nucleosome centres on a gentle arc, each disc tilted a little */
function fibreLayout() {
  const out = [];
  for (let i = 0; i < NUCS; i++) {
    const f = i - (NUCS - 1) / 2;
    const centre = new THREE.Vector3(f * SPACING, f * 6.5 + Math.sin(i * 1.05) * 2.6, Math.cos(i * 0.8) * 5.0);
    const axis = new THREE.Vector3(Math.sin(i * 1.4) * 0.5, 1, Math.cos(i * 1.15) * 0.5).normalize();
    const u = new THREE.Vector3(1, 0, 0).sub(axis.clone().multiplyScalar(axis.x)).normalize();
    const v = new THREE.Vector3().crossVectors(axis, u);
    out.push({ centre, axis, u, v });
  }
  return out;
}

/* the DNA path: 1.65 left-handed turns around each core, straight in between.
   The linkers carry explicit intermediate points — a Catmull-Rom spline left to
   bridge two helices on its own bows out into a loop far wider than the core. */
function dnaPath(sites) {
  const turns = 1.65, pitch = 2.9, steps = 30;
  const segs = sites.map(s => {
    const seg = [];
    for (let t = 0; t <= steps; t++) {
      const f = t / steps - 0.5;
      const a = -f * turns * Math.PI * 2;
      seg.push(s.centre.clone()
        .addScaledVector(s.u, Math.cos(a) * WRAP_R)
        .addScaledVector(s.v, Math.sin(a) * WRAP_R)
        .addScaledVector(s.axis, f * turns * pitch));
    }
    return seg;
  });
  const tanOut = seg => seg[seg.length - 1].clone().sub(seg[seg.length - 2]).normalize();
  const tanIn = seg => seg[0].clone().sub(seg[1]).normalize();
  const pts = [];
  const head = segs[0];
  pts.push(head[0].clone().addScaledVector(tanIn(head), 17), head[0].clone().addScaledVector(tanIn(head), 8));
  segs.forEach((seg, i) => {
    pts.push(...seg);
    const next = segs[i + 1];
    if (!next) return;
    const e = seg[seg.length - 1], s0 = next[0];
    const a = e.clone().addScaledVector(tanOut(seg), 2.6);
    const b = s0.clone().addScaledVector(tanIn(next), 2.6);
    pts.push(a, a.clone().lerp(b, 0.35), a.clone().lerp(b, 0.65), b);
  });
  const tail = segs[segs.length - 1];
  const e = tail[tail.length - 1];
  pts.push(e.clone().addScaledVector(tanOut(tail), 8), e.clone().addScaledVector(tanOut(tail), 17));
  return new THREE.CatmullRomCurve3(pts, false, 'centripetal', 0.35);
}

function buildFibre(api, A) {
  const S = api.scene;
  S.fog = new THREE.FogExp2(0x070a0e, 0.0042);
  const sites = fibreLayout();
  const curve = dnaPath(sites);

  /* the duplex: one thick, clearcoated tube through the whole stretch */
  const dnaMat = mat(0xe07a2f, { rough: 0.22, metal: 0.05, physical: true, clearcoat: 0.85 });
  const dna = new THREE.Mesh(new THREE.TubeGeometry(curve, 1400, 1.05, 16, false), dnaMat);
  S.add(dna);
  const capGeo = new THREE.SphereGeometry(1.05, 16, 12);
  [0, 1].forEach(u => {
    const c = new THREE.Mesh(capGeo, dnaMat);
    c.position.copy(curve.getPointAt(u)); S.add(c);
  });

  /* the cores */
  const coreGeo = roundedDisc(DISC_R, DISC_H);
  const coreMat = mat(0x3fbf74, { rough: 0.2, metal: 0.05, physical: true, clearcoat: 0.9 });
  const tailMat = mat(0x8ddcae, { rough: 0.35, metal: 0.03, physical: true, clearcoat: 0.5 });
  const tails = [];                       // {pos, dir} tips, for the mark badges
  sites.forEach((s, i) => {
    const core = new THREE.Mesh(coreGeo, coreMat);
    core.position.copy(s.centre);
    core.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), s.axis);
    S.add(core);
    for (let k = 0; k < 4; k++) {
      const a = (k / 4) * Math.PI * 2 + i * 0.7;
      const out = s.u.clone().multiplyScalar(Math.cos(a)).addScaledVector(s.v, Math.sin(a)).normalize();
      const up = s.axis.clone().multiplyScalar(k % 2 ? 1 : -1);
      const p0 = s.centre.clone().addScaledVector(out, DISC_R * 0.86).addScaledVector(up, DISC_H * 0.3);
      const p1 = p0.clone().addScaledVector(out, 3.4).addScaledVector(up, 2.6);
      const p2 = p1.clone().addScaledVector(out, 2.2).addScaledVector(up, 3.4);
      const t = new THREE.Mesh(
        new THREE.TubeGeometry(new THREE.CatmullRomCurve3([p0, p1, p2]), 24, 0.72, 12, false), tailMat);
      S.add(t);
      const tip = new THREE.Mesh(new THREE.SphereGeometry(0.72, 14, 10), tailMat);
      tip.position.copy(p2); S.add(tip);
      tails.push({ i, k, pos: p2.clone(), dir: p2.clone().sub(p1).normalize() });
    }
  });

  /* ---- the marks, each a small bead sitting on what it modifies ---- */
  const beadGeo = new THREE.SphereGeometry(1.25, 20, 16);
  const group = () => { const g = new THREE.Group(); g.visible = false; S.add(g); return g; };
  const G = { me: group(), ac: group(), k27: group(), k9: group() };

  const put = (g, p, colour) => {
    const m = new THREE.Mesh(beadGeo, mat(colour, {
      rough: 0.16, metal: 0.04, physical: true, clearcoat: 0.9,
      emissive: colour, emissiveIntensity: 0.22
    }));
    m.position.copy(p); g.add(m); return m;
  };

  /* CpG methylation sits on the duplex itself. Put the beads on the free linker
     DNA, where they are visible, rather than buried in a wrap. */
  const linkerU = [];
  for (let u = 0.02; u < 0.99; u += 0.004) {
    const q = curve.getPointAt(u);
    if (Math.abs(q.x) < 46 && sites.every(s => q.distanceTo(s.centre) > 9.2)) linkerU.push(u);
  }
  const meAt = [];
  for (let i = 0; i < linkerU.length; i += 3) meAt.push(linkerU[i]);
  meAt.forEach((u, i) => {
    const p = curve.getPointAt(u);
    const n = curve.getTangentAt(u);
    const off = new THREE.Vector3(0, 1, 0).cross(n).normalize().multiplyScalar(1.45)
      .add(new THREE.Vector3(0, 0.95, 0));
    const m = put(G.me, p.clone().add(off), 0xffffff);
    if (i === 1) A.me = m.position.clone();
    if (i === 0) A.linkerCpG = m.position.clone();
  });
  /* histone marks sit on the tails */
  tails.forEach((t, n) => {
    if (t.i === 2) { const m = put(G.ac, t.pos.clone().addScaledVector(t.dir, 1.2), 0xffd166); if (t.k === 1) A.ac = m.position.clone(); }
    if (t.i === 1) { const m = put(G.k27, t.pos.clone().addScaledVector(t.dir, 1.2), 0xff4fa3); if (t.k === 0) A.k27 = m.position.clone(); }
    if (t.i === 3) { const m = put(G.k9, t.pos.clone().addScaledVector(t.dir, 1.2), 0xc678ff); if (t.k === 2) A.k9 = m.position.clone(); }
  });

  /* anchors for the pins */
  A.core = sites[2].centre.clone().addScaledVector(sites[2].axis, DISC_H * 0.62);
  A.linker = curve.getPointAt(0.63);
  A.tail = tails.find(t => t.i === 2 && t.k === 3).pos.clone();
  A.duplex = curve.getPointAt(0.21);
  A.core1 = sites[1].centre.clone();
  A.core4 = sites[4].centre.clone();

  const sh = contactShadow(70, { opacity: 0.4, squash: 0.45 });
  sh.position.y = -16;
  S.add(sh);

  fitView(api, 46, 118, 1.02);
  return G;
}
