import {
  el, fig, makeViewer, fitView, slider, segmented, toggle, button, readout,
  canvas2d, quiz, mat, label, PAL, BASE_COLOR, cleanSeq, THREE
} from '../kit.js';

/* ---------------------------------------------------------------------------
   A model gene. Lengths are invented but typical: six coding exons, introns of
   0.9–4.2 kb, 5' and 3' UTRs. Two exons are deliberately not multiples of three
   so that skipping them breaks the reading frame.
--------------------------------------------------------------------------- */
const GENE = [
  { k: 'prom', name: 'promoter', len: 300 },
  { k: 'utr', name: "5′ UTR", len: 180 },
  { k: 'exon', name: 'E1', len: 120, locked: true },
  { k: 'intron', name: 'I1', len: 1800 },
  { k: 'exon', name: 'E2', len: 94 },
  { k: 'intron', name: 'I2', len: 4200 },
  { k: 'exon', name: 'E3', len: 149 },
  { k: 'intron', name: 'I3', len: 900 },
  { k: 'exon', name: 'E4', len: 201 },
  { k: 'intron', name: 'I4', len: 2600 },
  { k: 'exon', name: 'E5', len: 132 },
  { k: 'intron', name: 'I5', len: 1500 },
  { k: 'exon', name: 'E6', len: 240, locked: true },
  { k: 'utr', name: "3′ UTR", len: 900 }
];
const COLOR = { prom: 0xff4fa3, utr: 0x5c7d99, exon: 0x2ee6c2, intron: 0x1e2832 };

/* 5′ splice-site frequencies for the human U2-type consensus, positions −3…+6
   (MAG | GTRAGT). Rounded approximations of the published consensus. */
const PWM5 = [
  { A: .33, C: .36, G: .18, T: .13 },
  { A: .61, C: .13, G: .12, T: .14 },
  { A: .10, C: .03, G: .80, T: .07 },
  { A: .00, C: .00, G: 1.0, T: .00 },
  { A: .00, C: .00, G: .00, T: 1.0 },
  { A: .52, C: .03, G: .41, T: .04 },
  { A: .71, C: .07, G: .12, T: .10 },
  { A: .06, C: .05, G: .84, T: .05 },
  { A: .17, C: .15, G: .18, T: .50 }
];
const POS5 = ['−3', '−2', '−1', '+1', '+2', '+3', '+4', '+5', '+6'];

export default {
  title: 'Anatomy of a gene',
  lede: 'In a human genome, "a gene" is not a contiguous stretch of coding sequence. It is a sparse set of exons scattered through introns an order of magnitude larger, driven by regulatory elements that may sit a megabase away, and read out as a family of alternative transcripts rather than one product.',
  questions: ['What is physically inside a gene?', 'Why are introns there at all?', 'How does one gene make many proteins?', 'Why can a silent-looking mutation be lethal?'],

  async render(root, ctx) {

    /* ===================== 1. the parts list ============================= */
    const s1 = el('section', { class: 'band' });
    const w1 = el('div', { class: 'wrap' });
    s1.append(w1);
    w1.append(el('div', { class: 'prose' },
      el('h2', { text: 'The parts list' }),
      el('p', { html: 'Reading left to right on the coding strand: a <strong>promoter</strong> where the pre-initiation complex assembles; the transcription start site; a <strong>5′ untranslated region</strong> that the ribosome scans but does not translate; then alternating <strong>exons</strong> and <strong>introns</strong>; a <strong>3′ UTR</strong> carrying the signals that set mRNA stability, localisation and microRNA targeting; and a poly(A) signal that triggers cleavage. Enhancers — the elements that actually decide whether the gene fires in <em>this</em> cell — are not drawn inside the gene because they are frequently 10 kb to 1 Mb away, sometimes past other genes entirely.' }),
      el('p', { html: 'The proportions are the surprise. In a typical human gene, exons are a few per cent of the transcribed length. The median human gene spans about 24 kb and yields an mRNA of roughly 2–3 kb. Transcription therefore spends most of its time making sequence that will be cut out and degraded within minutes — and in the extreme case of dystrophin (2.2 Mb, 79 exons) a single round of transcription takes about 16 hours.' })));

    const f1 = fig({
      title: 'A gene, its transcript, and its protein',
      hint: 'click an exon to skip it · drag to orbit',
      legend: [['#ff4fa3', 'promoter'], ['#5c7d99', 'UTR'], ['#2ee6c2', 'exon (included)'], ['#3a4753', 'exon (skipped)'], ['#1e2832', 'intron'], ['#7aa2ff', 'protein']],
      aspect: '2/1',
      note: 'A model gene with invented but typical lengths (13.3 kb genomic, 936 bp of coding sequence in six exons). E1 and E6 are locked because they carry the start and stop codons. Frame arithmetic is computed from the exon lengths shown; the premature-stop prediction is the standard 50-nucleotide rule for nonsense-mediated decay, not a sequence-level calculation.'
    });
    w1.append(f1.root);

    const included = new Set(GENE.filter(g => g.k === 'exon').map(g => g.name));
    let logScale = true;
    let trackGroup = null, pickTargets = [];

    const v1 = makeViewer(ctx, f1.stage, {
      camera: [0, 0, 150], minDistance: 25, maxDistance: 500,
      build(api) {
        rebuild(api);
        onPick(ctx, api, () => pickTargets, hit => {
          const seg = hit.object.userData.seg;
          if (!seg || seg.k !== 'exon' || seg.locked) return;
          included.has(seg.name) ? included.delete(seg.name) : included.add(seg.name);
          rebuild(api, true);
        });
        api.hover(() => pickTargets, hit => {
          const seg = hit.object.userData.seg;
          if (!seg) return null;
          return `${seg.name}\n${seg.len.toLocaleString()} bp` +
            (seg.k === 'exon' ? `\n${seg.len % 3 === 0 ? 'length is a multiple of 3' : 'length is NOT a multiple of 3'}` +
              (seg.locked ? '\n(locked)' : '\nclick to skip') : '');
        });
      }
    });

    function rebuild(api, keepCamera) {
      if (trackGroup) { api.scene.remove(trackGroup); dispose(trackGroup); }
      trackGroup = new THREE.Group();
      pickTargets = [];
      const W = 120;
      const total = GENE.reduce((a, g) => a + g.len, 0);
      const weight = g => logScale ? Math.log10(1 + g.len) : g.len;
      const wTotal = GENE.reduce((a, g) => a + weight(g), 0);

      // --- row 0: genomic DNA
      let x = -W / 2;
      GENE.forEach(seg => {
        const w = W * weight(seg) / wTotal;
        const off = seg.k === 'exon' && !included.has(seg.name);
        const isIntron = seg.k === 'intron';
        const col = off ? 0x3a4753 : COLOR[seg.k];
        const box = new THREE.Mesh(
          new THREE.BoxGeometry(Math.max(0.4, w - 0.25), isIntron ? 0.9 : 4.4, isIntron ? 0.9 : 3.2),
          mat(col, { rough: 0.35, transparent: off, opacity: off ? 0.5 : 1 }));
        box.position.set(x + w / 2, 0, 0);
        box.userData.seg = seg;
        trackGroup.add(box);
        pickTargets.push(box);
        if (seg.k === 'exon' || seg.k === 'prom') {
          const t = label(seg.name, { color: off ? '#73848f' : (seg.k === 'prom' ? PAL.accent2 : PAL.accent), size: 3.1 });
          t.position.set(x + w / 2, 5.2, 0);
          trackGroup.add(t);
        }
        x += w;
      });
      trackGroup.add(rowLabel('genomic DNA  13.3 kb', -W / 2 - 2, 0, PAL.ink2, 'right'));

      // --- row 1: mature mRNA
      const parts = GENE.filter(g => (g.k === 'utr') || (g.k === 'exon' && included.has(g.name)));
      const mrnaLen = parts.reduce((a, g) => a + g.len, 0);
      const codingLen = parts.filter(g => g.k === 'exon').reduce((a, g) => a + g.len, 0);
      const scale = W / total;                      // same bp→unit scale as a to-scale genome row
      let mx = -W / 2;
      parts.forEach(seg => {
        const w = Math.max(0.6, seg.len * scale * 3.2);
        const box = new THREE.Mesh(new THREE.BoxGeometry(w - 0.2, 3.2, 2.4),
          mat(seg.k === 'utr' ? COLOR.utr : COLOR.exon, { rough: 0.35 }));
        box.position.set(mx + w / 2, -12, 0);
        trackGroup.add(box);
        mx += w;
      });
      trackGroup.add(rowLabel(`mature mRNA  ${mrnaLen.toLocaleString()} nt`, -W / 2 - 2, -12, PAL.ink2, 'right'));

      // --- row 2: protein
      const inFrame = codingLen % 3 === 0;
      const aa = Math.floor(codingLen / 3) - 1;
      const pw = Math.max(2, (inFrame ? aa : Math.floor(firstSkipOffset() / 3)) * 0.22);
      const pbox = new THREE.Mesh(new THREE.BoxGeometry(pw, 3.0, 2.4),
        mat(inFrame ? 0x7aa2ff : 0xff4d5e, { rough: 0.3 }));
      pbox.position.set(-W / 2 + pw / 2, -22, 0);
      trackGroup.add(pbox);
      trackGroup.add(rowLabel(inFrame ? `protein  ${aa} aa` : 'protein  truncated', -W / 2 - 2, -22,
        inFrame ? PAL.accent3 : '#ff4d5e', 'right'));

      api.scene.add(trackGroup);
      if (!keepCamera) frame(api, trackGroup, 14, 9);
      else { const box = new THREE.Box3().setFromObject(trackGroup), c = new THREE.Vector3(); box.getCenter(c); trackGroup.position.x -= c.x; trackGroup.position.y -= c.y; }

      const skipped = GENE.filter(g => g.k === 'exon' && !included.has(g.name)).map(g => g.name);
      out1.set(
        `exons in  ${[...GENE.filter(g => g.k === 'exon' && included.has(g.name)).map(g => g.name)].join(' ')}\n` +
        `coding    ${codingLen} nt  →  ${inFrame ? aa + ' aa' : 'frameshift'}\n` +
        (skipped.length ? `skipped   ${skipped.join(' ')}\n` : '') +
        (inFrame ? 'reading frame intact' : 'frame broken → premature stop → NMD likely')
      );
      warn1.textContent = inFrame
        ? (skipped.length
          ? `Skipping ${skipped.join(' + ')} removes ${936 - codingLen} nt — a multiple of three, so the frame survives and the protein is simply ${Math.floor((936 - codingLen) / 3)} residues shorter. Whether that protein still works is a separate question.`
          : 'All six exons included: the full-length isoform, 311 residues.')
        : `Skipping ${skipped.join(' + ')} removes ${936 - codingLen} nt, which is not a multiple of three. Every codon downstream is read in the wrong frame, translation hits an out-of-frame stop, and if that stop falls more than 50 nt upstream of the last exon–exon junction the transcript is usually destroyed by nonsense-mediated decay. Net effect: little or no protein from this allele.`;
    }
    /* centre a freshly built group on the origin and frame it */
    function frame(api, group, padX = 8, padY = 8, pad = 1.04) {
      const box = new THREE.Box3().setFromObject(group);
      const size = new THREE.Vector3(), c = new THREE.Vector3();
      box.getSize(size); box.getCenter(c);
      group.position.x -= c.x; group.position.y -= c.y;
      fitView(api, size.y + padY, size.x + padX, pad);
    }

    function firstSkipOffset() {
      let n = 0;
      for (const g of GENE) {
        if (g.k !== 'exon') continue;
        if (!included.has(g.name)) return n;
        n += g.len;
      }
      return n;
    }
    function rowLabel(text, x, y, color, align) {
      const t = label(text, { color, size: 2.9 });
      t.position.set(x - t.scale.x / 2, y, 0);
      return t;
    }
    function dispose(g) {
      g.traverse(o => { o.geometry?.dispose?.(); const m = o.material; Array.isArray(m) ? m.forEach(x => x.dispose?.()) : m?.dispose?.(); });
    }
    function onPick(ctx, api, getTargets, cb) {
      const ray = new THREE.Raycaster(), p = new THREE.Vector2();
      const dom = api.renderer.domElement;
      let downAt = null;
      const down = e => { downAt = [e.clientX, e.clientY]; };
      const up = e => {
        if (!downAt) return;
        const moved = Math.hypot(e.clientX - downAt[0], e.clientY - downAt[1]);
        downAt = null;
        if (moved > 6) return;
        const r = dom.getBoundingClientRect();
        p.x = ((e.clientX - r.left) / r.width) * 2 - 1;
        p.y = -((e.clientY - r.top) / r.height) * 2 + 1;
        ray.setFromCamera(p, api.camera);
        const hits = ray.intersectObjects(getTargets(), true);
        if (hits.length) cb(hits[0]);
      };
      dom.addEventListener('pointerdown', down);
      dom.addEventListener('pointerup', up);
      ctx.onCleanup(() => { dom.removeEventListener('pointerdown', down); dom.removeEventListener('pointerup', up); });
    }

    const out1 = readout();
    f1.stage.append(el('div', { class: 'overlay' }, out1));
    const warn1 = el('figcaption', { class: 'fig-note', style: 'border-top:1px solid var(--line)' });
    f1.root.append(warn1);
    f1.controls.append(
      segmented({
        label: 'Horizontal scale', value: 'log',
        options: [['log', 'Introns compressed'], ['lin', 'True to scale']],
        onchange: v => { logScale = v === 'log'; rebuild(v1.api); }
      }),
      el('div', { class: 'ctl' }, el('span', { class: 'lab', text: 'Isoform' }),
        el('div', { class: 'btn-row' },
          button('All exons in', () => { GENE.forEach(g => g.k === 'exon' && included.add(g.name)); rebuild(v1.api, true); }, { primary: true }),
          button('Skip E2', () => { included.delete('E2'); rebuild(v1.api, true); }),
          button('Skip E2 + E3', () => { included.delete('E2'); included.delete('E3'); rebuild(v1.api, true); }))));

    w1.append(el('div', { class: 'prose' },
      el('h3', { text: 'Why the frame is everything' }),
      el('p', { html: 'Exon E2 in the model above is 94 nucleotides long — not a multiple of three. Skip it and every codon after the junction is read one base out of register; translation runs into an out-of-frame stop and the transcript is usually destroyed by <strong>nonsense-mediated decay</strong>. Skip E2 <em>and</em> E3 (94 + 149 = 243) and the frame is restored: you lose 81 residues but keep a protein. This arithmetic is why exon-skipping therapy works for Duchenne muscular dystrophy — deliberately skipping one more exon can convert a frameshifted, protein-null allele into an internally deleted but partly functional dystrophin.' })));

    /* ===================== 2. alternative splicing ======================= */
    const s2 = el('section', { class: 'band', style: 'padding-top:0' });
    const w2 = el('div', { class: 'wrap' });
    s2.append(w2);
    w2.append(el('div', { class: 'prose' },
      el('h2', { text: 'One gene, many transcripts' }),
      el('p', { html: 'About 95% of human multi-exon genes are alternatively spliced. The spliceosome — five snRNPs plus well over a hundred proteins — assembles on each intron as it emerges from the polymerase, identifies the 5′ splice site, branch point and 3′ splice site, and performs two transesterifications that release the intron as a lariat. Which sites it chooses depends on their intrinsic strength, on splicing enhancers and silencers in the neighbouring exons and introns, on the concentrations of SR and hnRNP proteins in that cell type, and on how fast the polymerase is moving. The same pre-mRNA in two cell types can yield different proteins.' })));

    const f2 = fig({
      title: 'Five ways to splice the same pre-mRNA',
      hint: 'switch mode · drag to orbit',
      legend: [[PAL.accent, 'constitutive exon'], [PAL.warn, 'regulated region'], ['#1e2832', 'intron'], [PAL.accent3, 'isoform A joins'], [PAL.accent2, 'isoform B joins']],
      aspect: '2/1',
      note: 'Schematic: block widths are arbitrary, not genomic lengths. Arcs show which donor is joined to which acceptor in each isoform. Intron retention is drawn as an isoform because it often is one — retained-intron transcripts are a regulated, nucleus-retained class, not simply failed splicing.'
    });
    w2.append(f2.root);

    const MODES = {
      cassette: {
        name: 'Cassette exon',
        blocks: [['A', 10, 'c'], ['i', 9, 'i'], ['B', 7, 'r'], ['i', 9, 'i'], ['C', 10, 'c']],
        isoA: [[0, 2], [2, 4]], isoB: [[0, 4]],
        text: 'The commonest pattern: a whole exon is either included or skipped. Roughly a third of alternative events in human are of this type.'
      },
      mutex: {
        name: 'Mutually exclusive',
        blocks: [['A', 9, 'c'], ['i', 7, 'i'], ['B1', 7, 'r'], ['i', 6, 'i'], ['B2', 7, 'r'], ['i', 7, 'i'], ['C', 9, 'c']],
        isoA: [[0, 2], [2, 6]], isoB: [[0, 4], [4, 6]],
        text: 'Exactly one of two exons is used, never both. Pyruvate kinase PKM1/PKM2 works this way, and the choice rewires central metabolism in tumours.'
      },
      alt5: {
        name: 'Alternative 5′ donor',
        blocks: [['A', 13, 'r'], ['i', 11, 'i'], ['C', 11, 'c']],
        isoA: [[0, 2]], isoB: [[0, 2]], altDonor: true,
        text: 'The same exon ends at two different donor sites, changing the exon length — and therefore the frame if the difference is not a multiple of three.'
      },
      alt3: {
        name: 'Alternative 3′ acceptor',
        blocks: [['A', 11, 'c'], ['i', 11, 'i'], ['C', 13, 'r']],
        isoA: [[0, 2]], isoB: [[0, 2]], altAcceptor: true,
        text: 'The downstream exon starts at two different acceptor sites. Common at NAGNAG acceptors, where the two options differ by a single codon.'
      },
      retain: {
        name: 'Intron retention',
        blocks: [['A', 11, 'c'], ['i', 10, 'r'], ['C', 11, 'c']],
        isoA: [[0, 2]], isoB: [], retain: true,
        text: 'The intron simply stays in. Frequent in plants and in human immune and neuronal genes; retained-intron transcripts are often held in the nucleus as a reservoir, or degraded.'
      }
    };
    let mode = 'cassette';
    let modeGroup = null;

    const v2 = makeViewer(ctx, f2.stage, {
      camera: [0, 0, 110],
      build(api) { buildMode(api); }
    });

    function buildMode(api) {
      if (modeGroup) { api.scene.remove(modeGroup); dispose(modeGroup); }
      modeGroup = new THREE.Group();
      const M = MODES[mode];
      const unit = 3.0;
      const total = M.blocks.reduce((a, b) => a + b[1], 0) * unit;
      let x = -total / 2;
      const ends = [];   // [startX, endX] per block
      M.blocks.forEach(([name, w, kind]) => {
        const W = w * unit;
        const isI = kind === 'i';
        const box = new THREE.Mesh(
          new THREE.BoxGeometry(W - (isI ? 0 : 0.6), isI ? 0.8 : 4.2, isI ? 0.8 : 3),
          mat(isI ? COLOR.intron : (kind === 'r' ? 0xffb02e : COLOR.exon), { rough: 0.35 }));
        box.position.set(x + W / 2, 8, 0);
        modeGroup.add(box);
        if (!isI) {
          const t = label(name, { color: kind === 'r' ? PAL.warn : PAL.accent, size: 2.6 });
          t.position.set(x + W / 2, 12.4, 0);
          modeGroup.add(t);
        }
        ends.push([x, x + W]);
        x += W;
      });
      // splice arcs
      const arc = (x1, x2, color, lift) => {
        const c = new THREE.QuadraticBezierCurve3(
          new THREE.Vector3(x1, 10.4, 0), new THREE.Vector3((x1 + x2) / 2, 10.4 + lift, 0), new THREE.Vector3(x2, 10.4, 0));
        return new THREE.Mesh(new THREE.TubeGeometry(c, 36, 0.3, 8, false), mat(color, { rough: 0.4 }));
      };
      (M.isoA || []).forEach(([a, b]) => modeGroup.add(arc(ends[a][1], ends[b][0], 0x7aa2ff, 7)));
      (M.isoB || []).forEach(([a, b]) => modeGroup.add(arc(ends[a][1], ends[b][0], 0xff4fa3, 12)));
      if (M.altDonor) {
        modeGroup.add(arc(ends[0][1] - 4 * unit, ends[2][0], 0xff4fa3, 12));
        modeGroup.add(markTick(ends[0][1] - 4 * unit, 'alt donor'));
      }
      if (M.altAcceptor) {
        modeGroup.add(arc(ends[0][1], ends[2][0] + 4 * unit, 0xff4fa3, 12));
        modeGroup.add(markTick(ends[2][0] + 4 * unit, 'alt acceptor'));
      }

      // resulting mRNAs
      const draw = (y, keep, color, name) => {
        let mx = -total / 2;
        keep.forEach(([a, b, kind]) => {
          const W = b - a;
          const box = new THREE.Mesh(new THREE.BoxGeometry(W - 0.6, 3.4, 2.4),
            mat(kind === 'r' ? 0xffb02e : COLOR.exon, { rough: 0.35 }));
          box.position.set(mx + W / 2, y, 0);
          modeGroup.add(box);
          mx += W;
        });
        const t = label(name, { color, size: 2.7 });
        t.position.set(-total / 2 - t.scale.x / 2 - 2, y, 0);
        modeGroup.add(t);
      };
      const kinds = M.blocks.map(b => b[2]);
      const span = i => [ends[i][0], ends[i][1], kinds[i]];
      if (mode === 'cassette') { draw(-2, [span(0), span(2), span(4)], PAL.accent3, 'isoform A'); draw(-10, [span(0), span(4)], PAL.accent2, 'isoform B'); }
      if (mode === 'mutex') { draw(-2, [span(0), span(2), span(6)], PAL.accent3, 'isoform A'); draw(-10, [span(0), span(4), span(6)], PAL.accent2, 'isoform B'); }
      if (mode === 'alt5') {
        draw(-2, [span(0), span(2)], PAL.accent3, 'long donor');
        draw(-10, [[ends[0][0], ends[0][1] - 4 * unit, 'r'], span(2)], PAL.accent2, 'short donor');
      }
      if (mode === 'alt3') {
        draw(-2, [span(0), span(2)], PAL.accent3, 'long acceptor');
        draw(-10, [span(0), [ends[2][0] + 4 * unit, ends[2][1], 'r']], PAL.accent2, 'short acceptor');
      }
      if (mode === 'retain') {
        draw(-2, [span(0), span(2)], PAL.accent3, 'spliced');
        draw(-10, [span(0), span(1), span(2)], PAL.accent2, 'intron retained');
      }
      api.scene.add(modeGroup);
      frame(api, modeGroup, 16, 10);
      modeText.textContent = M.text;
    }
    function markTick(x, text) {
      const g = new THREE.Group();
      const m = new THREE.Mesh(new THREE.BoxGeometry(0.4, 6, 0.4), mat(0xff4fa3));
      m.position.set(x, 8, 1.8);
      const t = label(text, { color: PAL.accent2, size: 2.4 });
      t.position.set(x, 4.2, 2);
      g.add(m, t);
      return g;
    }
    const modeText = el('figcaption', { class: 'fig-note', style: 'border-top:1px solid var(--line)' });
    f2.root.append(modeText);
    f2.controls.append(segmented({
      label: 'Splicing pattern', value: 'cassette',
      options: Object.entries(MODES).map(([k, m]) => [k, m.name]),
      onchange: v => { mode = v; buildMode(v2.api); }
    }));

    /* ===================== 3. splice sites =============================== */
    const s3 = el('section', { class: 'band', style: 'padding-top:0' });
    const w3 = el('div', { class: 'wrap' });
    s3.append(w3);
    w3.append(el('div', { class: 'prose' },
      el('h2', { text: 'The sites themselves are weak — deliberately' }),
      el('p', { html: 'A 5′ splice site is only nine informative positions, and only two of them (<code>GT</code>, the first two bases of the intron) are essentially invariant. Everything else is a preference. Measured as information content the whole site carries about 8 bits, while finding a unique position in 3 Gb needs roughly 32 — so splice sites cannot be located by sequence matching alone. The spliceosome succeeds because it works co-transcriptionally on short windows, assisted by exonic and intronic enhancers, with exon definition rather than intron definition as the search strategy.' }),
      el('p', { html: 'The practical consequence: a point mutation that leaves the amino acid unchanged can still be catastrophic if it degrades a splice site or creates a new one. Roughly 10% of disease-causing variants act through splicing, and many were originally misclassified as benign synonymous changes. This is also why splicing was one of the first places deep learning clearly beat hand-built rules — see <code>ml</code> and <code>alphagenome</code>.' })));

    const f3 = fig({
      title: '5′ splice site: consensus and score',
      hint: 'edit the nine-base site',
      aspect: '16/8',
      note: 'Frequencies are rounded approximations of the human U2-type 5′ splice-site consensus (positions −3 to +6, exon | intron). Letter height is information content, as in a sequence logo. The score is a simple log-odds sum against a uniform background — real tools (MaxEntScan, SpliceAI) model dependencies between positions and surrounding context, and give calibrated probabilities rather than bits. Note one honest failure of this matrix: GC–AG introns really exist (about 0.8% of human introns, usually with an otherwise strong site) but score as dead here.'
    });
    w3.append(f3.root);

    let site = 'CAGGTAAGT';
    const c3 = canvas2d(ctx, f3.stage, (c, w, h) => drawLogo(c, w, h));
    const out3 = readout();
    f3.stage.append(el('div', { style: 'position:absolute;right:10px;top:10px;max-width:min(94%,360px)' }, out3));

    function score(s) {
      let t = 0;
      for (let i = 0; i < 9; i++) {
        const p = PWM5[i][s[i]] ?? 0;
        t += Math.log2(Math.max(p, 0.001) / 0.25);
      }
      return t;
    }
    function drawLogo(c, w, h) {
      const padL = 48, padR = 14, padT = 18;
      const cols = 9;
      const cw = (w - padL - padR) / cols;
      const logoH = (h - padT - 96);
      const base = padT + logoH;
      // axis
      c.strokeStyle = '#1e2832'; c.lineWidth = 1;
      c.beginPath(); c.moveTo(padL - 6, base); c.lineTo(w - padR, base); c.stroke();
      c.fillStyle = PAL.ink3; c.font = "500 10.5px 'IBM Plex Mono', monospace";
      c.textAlign = 'right'; c.textBaseline = 'middle';
      c.fillText('2 bits', padL - 8, padT + 4);
      c.fillText('0', padL - 8, base);
      c.fillText('±2', padL - 8, base + 50);
      for (let i = 0; i < cols; i++) {
        const p = PWM5[i];
        let H = 0;
        for (const b of 'ACGT') if (p[b] > 0) H -= p[b] * Math.log2(p[b]);
        const ic = 2 - H;
        const stack = 'ACGT'.split('').map(b => [b, p[b] * ic]).filter(x => x[1] > 0.004).sort((a, b) => a[1] - b[1]);
        let y = base;
        stack.forEach(([b, hgt]) => {
          const px = hgt / 2 * logoH;
          c.save();
          c.translate(padL + i * cw + cw / 2, y);
          c.scale(cw / 42, px / 42);
          c.font = '600 48px Inter, sans-serif';
          c.textAlign = 'center'; c.textBaseline = 'alphabetic';
          c.fillStyle = BASE_COLOR[b];
          c.fillText(b, 0, 0);
          c.restore();
          y -= px;
        });
        // position labels + the typed base
        c.font = "500 11px 'IBM Plex Mono', monospace";
        c.textAlign = 'center'; c.textBaseline = 'top';
        c.fillStyle = i === 3 || i === 4 ? PAL.ink2 : PAL.ink3;
        c.fillText(POS5[i], padL + i * cw + cw / 2, base + 6);
        const b = site[i];
        c.font = "600 17px 'IBM Plex Mono', monospace";
        c.fillStyle = BASE_COLOR[b] || PAL.ink3;
        c.fillText(b || '·', padL + i * cw + cw / 2, base + 24);
        // per-base contribution bar
        const contrib = Math.log2(Math.max(PWM5[i][b] ?? 0, 0.001) / 0.25);
        const barY = base + 50, maxBar = 26;
        const bh = Math.max(-maxBar, Math.min(maxBar, contrib / 2 * maxBar));
        c.fillStyle = contrib >= 0 ? PAL.accent : '#ff4d5e';
        c.fillRect(padL + i * cw + cw * 0.22, barY, cw * 0.56, bh);
      }
      c.strokeStyle = '#2a3744';
      c.beginPath(); c.moveTo(padL - 6, base + 50); c.lineTo(w - padR, base + 50); c.stroke();
      c.fillStyle = PAL.ink3; c.font = "500 10.5px 'IBM Plex Mono', monospace"; c.textAlign = 'left';
      c.textBaseline = 'middle';
      c.fillText('log-odds per position', padL + 2, base + 88);
      c.fillText('exon', padL + 2, padT + 8);
      c.fillText('intron', padL + 3 * cw + 4, padT + 8);
      c.strokeStyle = PAL.ink3; c.setLineDash([4, 4]);
      c.beginPath(); c.moveTo(padL + 3 * cw, padT); c.lineTo(padL + 3 * cw, base + 76); c.stroke();
      c.setLineDash([]);

      const sc = score(site);
      const best = score('CAGGTAAGT');
      out3.set(`site   ${site.slice(0, 3)} | ${site.slice(3)}\nscore  ${sc.toFixed(1)} bits   (strong consensus ${best.toFixed(1)})\n${sc > 7 ? 'strong — recognised efficiently' : sc > 3 ? 'weak — competes poorly, often skipped' : 'dead — spliceosome will look elsewhere'}`);
    }
    const siteInput = el('input', { type: 'text', value: site, maxlength: 9, spellcheck: 'false', 'aria-label': '5 prime splice site sequence' });
    siteInput.addEventListener('input', () => {
      const v = cleanSeq(siteInput.value).replace(/U/g, 'T').slice(0, 9).padEnd(9, 'N');
      site = v; c3.render();
    });
    const setSite = v => { site = v; siteInput.value = v; c3.render(); };
    f3.controls.append(
      el('div', { class: 'ctl', style: 'flex:1 1 200px' }, el('span', { class: 'lab', text: 'Candidate site (exon | intron)' }), siteInput),
      el('div', { class: 'ctl' }, el('span', { class: 'lab', text: 'Try' }),
        el('div', { class: 'btn-row' },
          button('Perfect consensus', () => setSite('CAGGTAAGT'), { primary: true }),
          button('+5 G→A', () => setSite(site.slice(0, 7) + 'A' + site.slice(8))),
          button('GT→GC', () => setSite(site.slice(0, 4) + 'C' + site.slice(5))),
          button('Typical real site', () => setSite('AAGGTGAGG')))));

    /* ===================== 4. numbers + annotation ======================= */
    const s4 = el('section', { class: 'band', style: 'padding-top:0' });
    const w4 = el('div', { class: 'wrap' });
    s4.append(w4);
    w4.append(el('div', { class: 'grid' },
      stat('~24 kb', 'median gene span', 'Against a median mRNA of 2–3 kb. Introns dominate the transcribed length in almost every human gene.'),
      stat('~120 bp', 'median exon', 'Strikingly uniform across genes and species — exon definition works on short, well-sized windows.'),
      stat('~95%', 'multi-exon genes alternatively spliced', 'Measured by RNA-seq across tissues. Most genes therefore have no single "the" protein product.'),
      stat('2.2 Mb', 'dystrophin, DMD', 'The largest human gene: 79 exons, ~16 hours to transcribe once, and 99.4% intron.')));

    w4.append(el('div', { class: 'prose' },
      el('h3', { text: 'Annotation is a model, not an observation' }),
      el('p', { html: 'Every number above comes from a <strong>gene annotation</strong> — GENCODE, RefSeq — which is a curated set of inferences from transcript evidence. Counts move between releases: protein-coding gene estimates have drifted from ~22 000 to ~19 500 as fragments were merged and pseudogenes reclassified, while the count of annotated transcripts keeps rising. Long-read sequencing keeps finding isoforms that short reads could not resolve.' }),
      el('p', { html: 'Treat "the gene" the way a cartographer treats a coastline: a useful, revisable summary of something continuous. Models trained on annotation inherit its boundaries and its mistakes — a point to keep in mind when a sequence model appears to predict exon structure with high accuracy on a benchmark built from the same annotation.' }),
      el('div', { class: 'callout' },
        el('h4', { text: 'And the non-coding genes' }),
        el('p', { html: 'Roughly as many annotated human loci are non-coding as coding: long non-coding RNAs, microRNAs (which bind 3′ UTRs and destabilise targets), small nucleolar RNAs, transfer RNAs and the ribosomal RNA repeats. Their products never become protein, and most lack the conservation signatures that make coding genes easy to find — which is exactly why their annotation is the least settled part of the catalogue.' }))));

    w4.append(quiz(ctx, [
      {
        q: 'A patient has a point mutation at the last base of exon 7, changing GAG to GAA — both glutamate. Why might this still be pathogenic?',
        options: ['Glutamate is encoded differently in different tissues', 'The change may weaken the adjacent 5′ splice site and cause exon 7 to be skipped', 'Synonymous changes always alter protein folding', 'The mutation shifts the reading frame'],
        answer: 1,
        why: 'The −1 position of a 5′ splice site is part of the recognised motif (strongly G), and it is also the third base of the last codon in the exon. A synonymous change there can drop the site\'s score below the threshold for efficient recognition, skipping the exon — and if that exon\'s length is not a multiple of three, a silent variant has produced a frameshift null allele. This is why splice-aware scoring is now standard in clinical variant interpretation.'
      },
      {
        q: 'In the model gene, skipping exon E2 (94 nt) destroys the protein, but skipping E2 and E3 (94 + 149 nt) gives a shorter working protein. Why?',
        options: ['Two deletions cancel out chemically', '243 is a multiple of three, so the reading frame downstream is preserved', 'E3 contains the stop codon', 'NMD only triggers on single-exon skips'],
        answer: 1,
        why: '94 is not divisible by three, so skipping E2 alone shifts the frame and produces a premature stop that triggers nonsense-mediated decay. 94 + 149 = 243 = 81 × 3, so the frame is restored and the mRNA simply encodes 81 fewer residues. Exon-skipping drugs for Duchenne muscular dystrophy exploit exactly this arithmetic.'
      },
      {
        q: 'A 5′ splice site scores 8.5 bits against the consensus, but the exon is skipped in muscle and included in brain. What is the best explanation?',
        options: ['The score is wrong', 'Splice-site strength is only part of the code — enhancers, silencers and tissue-specific SR/hnRNP levels decide the outcome', 'The gene is mutated in muscle', 'Muscle lacks a spliceosome'],
        answer: 1,
        why: 'Intrinsic site strength sets a baseline; inclusion is decided competitively by exonic/intronic splicing enhancers and silencers and the trans-acting factors present in that cell, plus polymerase speed. That context dependence is why tissue-specific splicing prediction needs a model of the surrounding kilobases, not a motif score.'
      }
    ]));

    root.append(s1, s2, s3, s4);
  }
};

function stat(n, title, body) {
  return el('article', { class: 'card' },
    el('span', { class: 'stat', text: n }), el('h4', { text: title }), el('p', { text: body }));
}
