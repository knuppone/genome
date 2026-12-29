import {
  el, fig, makeViewer, fitView, slider, segmented, toggle, button, readout,
  canvas2d, quiz, mat, rng, cleanSeq, PAL, BASE_COLOR, THREE
} from '../kit.js';
import { fitObject } from '../lib/pdb.js';

const BASES = ['A', 'C', 'G', 'T'];

export default {
  title: 'Reads to genomes',
  lede: 'A sequencer returns a pile of short, unordered, slightly wrong strings. Turning that into "this person carries this variant" or "this is the chromosome" is inference, and every step of it has a confidence attached that is easy to lose track of.',
  questions: ['How is a read placed on a genome?', 'When is a variant real?', 'Why is 30× the default?', 'Why did the genome stay unfinished until 2022?'],

  async render(root, ctx) {

    /* ================== 1 · alignment ================== */
    const s1 = el('section', { class: 'band' });
    const w1 = el('div', { class: 'wrap' });
    s1.append(w1);
    w1.append(el('div', { class: 'prose' },
      el('h2', { text: 'Placing a read' }),
      el('p', { html: 'Given a reference genome, the first job is to find where each read came from. Exact string matching fails immediately: reads carry real variants, sequencing errors and adapter remnants, so almost nothing matches perfectly. Aligners therefore use <strong>seed and extend</strong> — find short exact matches (seeds), then do expensive gapped alignment only around them. The seed lookup has to work against 3.1 billion positions, which is where the <strong>FM-index</strong> comes in: the Burrows–Wheeler transform of the genome is a reversible permutation in which all occurrences of any substring sit in one contiguous block, so you can count matches by walking the query backwards one character at a time, in memory that fits on a laptop. That single data structure is why whole-genome alignment went from a cluster job to minutes.' }),
      el('p', { html: 'Every alignment comes with <strong>MAPQ</strong>, a Phred-scaled estimate that the read is in the wrong place. A read inside a recent segmental duplication aligns equally well to two loci, so MAPQ collapses to 0 — the base calls may be perfect while the position is a coin flip. Filtering on MAPQ is standard, and it silently deletes exactly the regions that are hardest and often most interesting: immune loci, recent duplications, satellite arrays. Paired ends rescue some of them, because the mate\'s unique position anchors the ambiguous read.' })));

    /* --- MAPQ in a repeat --- */
    const f0 = fig({
      title: 'Two places this read could have come from',
      hint: 'make the copies more similar and watch confidence collapse',
      aspect: '16/6',
      note: 'The alignment scores use a BWA-like scheme (+1 per match, −4 per mismatch) and MAPQ is derived from them with the standard approximation — the posterior over candidate loci is proportional to 10^(score/10), and MAPQ = −10 log₁₀(1 − P(best)). Real aligners add gap penalties and empirical calibration, but the collapse shown here is the real behaviour.'
    });
    w1.append(f0.root);
    let mReadLen = 120, mDiv = 6, mPaired = false;
    const mOut = readout();
    f0.stage.append(el('div', { class: 'overlay' }, mOut));
    const c0 = canvas2d(ctx, f0.stage, (c, w, h) => {
      const pad = 40, W = w - pad * 2;
      const y = h * 0.42;
      c.fillStyle = '#131b24'; c.fillRect(pad, y - 10, W, 20);
      const copies = [[0.12, 0.3], [0.58, 0.76]];        // repeat copies as fractions of the reference
      copies.forEach(([a, b], i) => {
        c.fillStyle = i ? 'rgba(122,162,255,.3)' : 'rgba(46,230,194,.3)';
        c.fillRect(pad + a * W, y - 10, (b - a) * W, 20);
        c.strokeStyle = i ? PAL.accent3 : PAL.accent; c.lineWidth = 1.4;
        c.strokeRect(pad + a * W, y - 10, (b - a) * W, 20);
        c.fillStyle = PAL.ink3; c.font = "500 11px 'IBM Plex Mono', monospace"; c.textAlign = 'center';
        c.fillText(`repeat copy ${i + 1}`, pad + (a + b) / 2 * W, y + 28);
      });
      // mismatches between the copies, drawn on copy 2
      const r2 = rng(404);
      for (let i = 0; i < mDiv; i++) {
        const t = 0.58 + r2() * 0.18;
        c.fillStyle = PAL.warn; c.fillRect(pad + t * W - 1.5, y - 10, 3, 20);
      }
      // the read, drawn above copy 1 (its true origin)
      const rw = (mReadLen / 1000) * W;
      c.fillStyle = '#5a6a78'; c.fillRect(pad + 0.14 * W, y - 46, rw, 13);
      c.fillStyle = PAL.ink2; c.font = "500 11px Inter, sans-serif"; c.textAlign = 'left';
      c.fillText('read (true origin)', pad + 0.14 * W, y - 52);
      if (mPaired) {
        c.fillStyle = '#5a6a78'; c.fillRect(pad + 0.33 * W, y - 46, rw * 0.9, 13);
        c.strokeStyle = '#3a4a58'; c.setLineDash([3, 3]);
        c.beginPath(); c.moveTo(pad + 0.14 * W + rw, y - 40); c.lineTo(pad + 0.33 * W, y - 40); c.stroke(); c.setLineDash([]);
        c.fillStyle = PAL.ink3; c.fillText('mate, in unique sequence', pad + 0.33 * W, y - 52);
      }
      // scores
      const mmInRead = Math.round(mDiv * Math.min(1, mReadLen / 180));
      const s1 = mReadLen;                                  // perfect match to true copy
      const s2 = mReadLen - 5 * mmInRead;                   // +1 match → −4 mismatch = −5 per difference
      const p1 = 10 ** (s1 / 10), p2 = 10 ** (s2 / 10);
      let pBest = p1 / (p1 + p2);
      let mapq = -10 * Math.log10(Math.max(1e-7, 1 - pBest));
      if (mPaired) mapq = Math.min(60, mapq + 35);
      mapq = Math.min(60, mapq);
      c.textAlign = 'center'; c.font = "500 11px 'IBM Plex Mono', monospace";
      c.fillStyle = PAL.accent; c.fillText(`score ${s1}`, pad + 0.21 * W, y + 48);
      c.fillStyle = PAL.accent3; c.fillText(`score ${s2}  (${mmInRead} mismatch${mmInRead === 1 ? '' : 'es'})`, pad + 0.67 * W, y + 48);
      mOut.set(
        `read ${mReadLen} bp · copies differ by ${mDiv} bases per kb\n` +
        `mismatches seen inside this read: ${mmInRead}\n` +
        `MAPQ ${mapq.toFixed(0)}${mPaired ? '  (mate anchors the pair)' : ''} — ${mapq >= 20 ? 'placed confidently' : mapq >= 10 ? 'ambiguous' : 'unplaceable; most pipelines discard it'}`);
    });
    f0.controls.append(
      slider({ label: 'Read length', min: 50, max: 300, step: 10, value: 120, format: v => v + ' bp', oninput: v => { mReadLen = v; c0.render(); } }),
      slider({ label: 'Divergence between copies', min: 0, max: 15, step: 1, value: 6, format: v => v + ' / kb', oninput: v => { mDiv = v; c0.render(); } }),
      el('div', { class: 'ctl' }, el('span', { class: 'lab', text: 'Paired end' }),
        toggle({ label: 'Mate lands in unique sequence', onchange: v => { mPaired = v; c0.render(); } })));

    /* --- 3D pileup --- */
    const f1 = fig({
      title: 'A pileup, and the decision made from it',
      hint: 'orbit · change depth, allele fraction, error rate',
      aspect: '16/9',
      legend: [['#566a7a', 'read matching the reference'], [PAL.accent2, 'read carrying the alternate base'], [PAL.warn, 'sequencing error'], [BASE_COLOR.A, 'reference A'], [BASE_COLOR.C, 'C'], [BASE_COLOR.G, 'G'], [BASE_COLOR.T, 'T']],
      note: 'Reads are simulated: each read overlapping the site carries the alternate allele with probability equal to the true allele fraction, then every base is corrupted at the error rate you set. The genotype likelihoods and QUAL in the readout are computed from those simulated observations with the standard binomial model, not invented.'
    });
    w1.append(f1.root);

    let cov = 30, trueVAF = 0.5, errRate = 0.005, readLen = 18;
    let reads = [], pileGroup = null;
    const REF_LEN = 44, SITE = 22;
    const refRng = rng(1337);
    const REF = Array.from({ length: REF_LEN }, () => BASES[Math.floor(refRng() * 4)]);
    const ALT = BASES[(BASES.indexOf(REF[SITE]) + 2) % 4];

    const readMat = mat(0x566a7a, { rough: 0.42, metal: 0.04, physical: true, clearcoat: 0.35 });
    const altMat = mat(PAL.accent2, { rough: 0.3, metal: 0.04, physical: true, clearcoat: 0.6, emissive: PAL.accent2, emissiveIntensity: 0.3 });
    const errMat = mat(PAL.warn, { rough: 0.32, metal: 0.04, physical: true, clearcoat: 0.5 });
    const refMats = {};
    BASES.forEach(b => refMats[b] = mat(BASE_COLOR[b], { rough: 0.3, metal: 0.04, physical: true, clearcoat: 0.5 }));
    /* one capsule geometry per role, reused: a read is a rounded bar, not a box with
       six flat faces and twelve hard edges */
    const tileGeo = new THREE.CapsuleGeometry(0.3, 0.38, 4, 16);   // lying along x
    tileGeo.rotateZ(Math.PI / 2);
    const markGeo = new THREE.CapsuleGeometry(0.34, 0.3, 4, 16);

    function simulate() {
      const r = rng(97 + Math.round(cov * 7 + trueVAF * 1000 + errRate * 100000));
      reads = [];
      for (let i = 0; i < cov; i++) {
        const start = Math.max(0, Math.min(REF_LEN - readLen, Math.round(SITE - readLen / 2 + (r() - 0.5) * readLen * 0.8)));
        const isAlt = r() < trueVAF;
        const bases = [];
        for (let j = 0; j < readLen; j++) {
          const pos = start + j;
          let b = (pos === SITE && isAlt) ? ALT : REF[pos];
          if (r() < errRate) b = BASES[Math.floor(r() * 4)];
          bases.push(b);
        }
        reads.push({ start, bases });
      }
    }

    /* binomial genotype likelihoods, flat priors */
    function callVariant() {
      let nAlt = 0, nRef = 0, nOther = 0;
      reads.forEach(rd => {
        const j = SITE - rd.start;
        if (j < 0 || j >= readLen) return;
        const b = rd.bases[j];
        if (b === ALT) nAlt++; else if (b === REF[SITE]) nRef++; else nOther++;
      });
      const e = Math.max(1e-6, errRate);
      const logL = f => {
        const pAlt = f * (1 - e) + (1 - f) * (e / 3);
        const pRef = f * (e / 3) + (1 - f) * (1 - e);
        return nAlt * Math.log(pAlt) + nRef * Math.log(pRef) + nOther * Math.log(e / 3);
      };
      const ls = [logL(0), logL(0.5), logL(1)];
      const mx = Math.max(...ls);
      const ws = ls.map(l => Math.exp(l - mx));
      const tot = ws.reduce((a, b) => a + b, 0);
      const post = ws.map(x => x / tot);
      const qual = Math.min(99, -10 * Math.log10(Math.max(1e-10, post[0])));
      const best = post.indexOf(Math.max(...post));
      return { nAlt, nRef, nOther, depth: nAlt + nRef + nOther, post, qual, best };
    }

    function buildPile(api) {
      if (!pileGroup) return;
      while (pileGroup.children.length) pileGroup.remove(pileGroup.children[0]);
      // reference row
      const rowH = 0.52;
      /* the reference strip sits above the reads: the stage's overlay panel is
         anchored to the bottom-left and would cover it down there */
      const refY = 0.5 + cov * rowH + 0.9;
      REF.forEach((b, i) => {
        const m = new THREE.Mesh(tileGeo, refMats[b]);
        m.position.set(i - REF_LEN / 2, refY, 0);
        pileGroup.add(m);
      });
      reads.forEach((rd, k) => {
        const y = 0.5 + k * rowH;
        const bar = new THREE.Mesh(new THREE.CapsuleGeometry(0.27, readLen * 0.96 - 0.54, 4, 16), readMat);
        bar.rotation.z = Math.PI / 2;
        bar.position.set(rd.start + readLen / 2 - 0.5 - REF_LEN / 2, y, 0);
        pileGroup.add(bar);
        rd.bases.forEach((b, j) => {
          const pos = rd.start + j;
          if (b === REF[pos]) return;
          const isSiteAlt = pos === SITE && b === ALT;
          const m = new THREE.Mesh(markGeo, isSiteAlt ? altMat : errMat);
          m.position.set(pos - REF_LEN / 2, y, 0.1);
          pileGroup.add(m);
        });
      });
      // marker column at the site
      const colH = Math.max(4, cov * rowH + 1.6);
      const col = new THREE.Mesh(new THREE.CapsuleGeometry(0.07, colH, 3, 10),
        mat(PAL.accent3, { rough: 0.4, metal: 0.04 }));
      col.position.set(SITE - REF_LEN / 2, colH / 2 + 0.2, -0.5);
      pileGroup.add(col);
      /* a flat-on view of a pileup is a screenshot of IGV; a shallow three-quarter
         view keeps every row readable but shows that the reads are stacked objects */
      pileGroup.rotation.set(0.08, -0.17, 0);
      fitObject(api, pileGroup, 1.03);
      paintCall();
    }

    const callOut = readout();
    function paintCall() {
      const c = callVariant();
      const names = ['0/0 hom-ref', '0/1 het', '1/1 hom-alt'];
      callOut.set(
        `site ${SITE + 1}: ref ${REF[SITE]} → alt ${ALT}\n` +
        `depth ${c.depth} · alt ${c.nAlt} · observed VAF ${(c.depth ? c.nAlt / c.depth : 0).toFixed(2)}\n` +
        `P(0/0) ${c.post[0].toExponential(1)}  P(0/1) ${c.post[1].toFixed(3)}  P(1/1) ${c.post[2].toFixed(3)}\n` +
        `call: ${c.qual >= 20 ? names[c.best] : 'no call'} · QUAL ${c.qual.toFixed(1)}`);
    }
    f1.stage.append(el('div', { class: 'overlay' }, callOut));

    simulate();
    const v1 = makeViewer(ctx, f1.stage, {
      camera: [0, 6, 34], minDistance: 8, maxDistance: 160,
      build(api) {
        pileGroup = new THREE.Group();
        api.scene.add(pileGroup);
        buildPile(api);
      }
    });
    const refresh = () => { simulate(); buildPile(v1.api); };
    f1.controls.append(
      slider({ label: 'Coverage at the site', min: 2, max: 80, step: 1, value: 30, format: v => v + '×', oninput: v => { cov = v; refresh(); } }),
      slider({ label: 'True allele fraction', min: 0, max: 1, step: 0.01, value: 0.5, format: v => v.toFixed(2), oninput: v => { trueVAF = v; refresh(); } }),
      slider({ label: 'Sequencing error', min: 0, max: 0.05, step: 0.001, value: 0.005, format: v => (v * 100).toFixed(1) + '%', oninput: v => { errRate = v; refresh(); } }),
      el('div', { class: 'ctl' }, el('span', { class: 'lab', text: 'Presets' }),
        el('div', { class: 'btn-row' },
          button('Germline het', () => setAll(30, 0.5, 0.005)),
          button('Somatic 8%', () => setAll(30, 0.08, 0.005)),
          button('Deep panel', () => setAll(80, 0.08, 0.005)))));
    function setAll(c, v, e) {
      cov = c; trueVAF = v; errRate = e;
      const ins = f1.controls.querySelectorAll('input[type=range]');
      [c, v, e].forEach((val, i) => { if (ins[i]) { ins[i].value = val; ins[i].dispatchEvent(new Event('input')); } });
    }

    w1.append(el('div', { class: 'prose' },
      el('p', { html: 'The pileup makes the statistics concrete. A heterozygous germline site produces alternate reads at about 50%, so even 10× is usually enough to be certain. The hard cases are low allele fractions: a subclonal tumour variant at 8% produces two or three alternate reads out of thirty — the same number that a 0.5% error rate produces by accident. Push coverage to 80× with the preset and watch QUAL climb, because the expected error count stays proportional to depth while the real signal grows faster. This is why somatic calling uses deep targeted panels, unique molecular identifiers to collapse PCR duplicates, and a matched normal sample, rather than more whole genomes.' }),
      el('p', { html: 'Real callers add what this toy omits: strand bias (a true variant appears on both strands), position bias (artefacts cluster at read ends — see the quality curve in <em>Reading DNA</em>), local realignment around indels, and population priors. GATK-style tools then recalibrate the raw QUAL against known-variant sites, because the raw model is always overconfident.' })));

    /* ================== 2 · assembly ================== */
    const s2 = el('section', { class: 'band', style: 'padding-top:0' });
    const w2 = el('div', { class: 'wrap' });
    s2.append(w2);
    w2.append(el('div', { class: 'prose' },
      el('h2', { text: 'Assembly: when there is nothing to align to' }),
      el('p', { html: 'Without a reference you have to reconstruct the sequence from overlaps. The classical approach builds an <strong>overlap graph</strong>: every read is a node, every sufficient overlap an edge, and the genome is a path through it. That is expensive — all-against-all comparison — so short-read assemblers use the <strong>de Bruijn graph</strong> instead. Chop every read into overlapping k-mers; each distinct (k−1)-mer becomes a node and each k-mer an edge from its prefix to its suffix. Assembly becomes finding a path that uses each edge once, and the cost no longer depends on how many reads you have, only on how many distinct k-mers exist.' }),
      el('p', { html: 'The price is that identical sequence collapses. Any repeat longer than k becomes a single node with several ways in and several ways out, and the graph can no longer tell you which entrance pairs with which exit. Raising k separates more repeats but requires longer, cleaner reads and fragments the graph wherever coverage is thin. That trade-off is the whole of short-read assembly.' })));

    const f2 = fig({
      title: 'A de Bruijn graph, and where it loses the plot',
      hint: 'edit the sequence · change k',
      aspect: '16/9',
      note: 'The graph is built live from the sequence you type (a single perfect read, no errors). Real assemblers must additionally prune error-induced tips and bubbles, which outnumber the true nodes at any realistic error rate.'
    });
    w2.append(f2.root);

    let dbSeq = 'ATGCGTTACCGAAGTTACCGTTCA', k = 5, nodes = [], edges = [];
    function buildGraph() {
      const s = dbSeq;
      const nodeIdx = new Map();
      nodes = []; edges = [];
      for (let i = 0; i + k <= s.length; i++) {
        const a = s.slice(i, i + k - 1), b = s.slice(i + 1, i + k);
        for (const m of [a, b]) if (!nodeIdx.has(m)) { nodeIdx.set(m, nodes.length); nodes.push({ id: m, x: 0, y: 0, out: 0, in: 0 }); }
        const ai = nodeIdx.get(a), bi = nodeIdx.get(b);
        const ex = edges.find(e => e.a === ai && e.b === bi);
        if (ex) ex.n++; else edges.push({ a: ai, b: bi, n: 1 });
      }
      edges.forEach(e => { nodes[e.a].out++; nodes[e.b].in++; });
      // deterministic force layout
      const r = rng(5);
      nodes.forEach((n, i) => { n.x = Math.cos(i * 2.2) * 0.6 + (r() - 0.5) * 0.2; n.y = Math.sin(i * 2.2) * 0.6 + (r() - 0.5) * 0.2; });
      for (let it = 0; it < 420; it++) {
        const t = 1 - it / 420;
        nodes.forEach((p, i) => {
          let fx = -p.x * 0.012, fy = -p.y * 0.012;
          nodes.forEach((q, j) => {
            if (i === j) return;
            const dx = p.x - q.x, dy = p.y - q.y;
            const d2 = Math.max(0.004, dx * dx + dy * dy);
            fx += dx / d2 * 0.0035; fy += dy / d2 * 0.0035;
          });
          edges.forEach(e => {
            if (e.a !== i && e.b !== i) return;
            const q = nodes[e.a === i ? e.b : e.a];
            fx += (q.x - p.x) * 0.055; fy += (q.y - p.y) * 0.055;
          });
          p.x += fx * t * 3; p.y += fy * t * 3;
        });
      }
    }
    buildGraph();

    const gOut = readout();
    f2.stage.append(el('div', { class: 'overlay' }, gOut));
    const c2 = canvas2d(ctx, f2.stage, (c, w, h) => {
      if (!nodes.length) return;
      const xs = nodes.map(n => n.x), ys = nodes.map(n => n.y);
      const minX = Math.min(...xs), maxX = Math.max(...xs), minY = Math.min(...ys), maxY = Math.max(...ys);
      const padX = 56, padT = 40, padB = 104;
      const availW = Math.max(60, w - padX * 2), availH = Math.max(60, h - padT - padB);
      const sx = (maxX - minX) < 1e-6 ? 1 : availW / (maxX - minX);
      const sy = (maxY - minY) < 1e-6 ? 1 : availH / (maxY - minY);
      const sc = Math.min(sx, sy);
      const X = n => w / 2 + (n.x - (minX + maxX) / 2) * sc;
      const Y = n => padT + availH / 2 + (n.y - (minY + maxY) / 2) * sc;
      const branching = nodes.filter(n => n.out > 1 || n.in > 1);
      c.lineWidth = 1.6;
      edges.forEach(e => {
        const a = nodes[e.a], b = nodes[e.b];
        const x1 = X(a), y1 = Y(a), x2 = X(b), y2 = Y(b);
        const dx = x2 - x1, dy = y2 - y1, L = Math.hypot(dx, dy) || 1;
        const ux = dx / L, uy = dy / L, R = 15;
        c.strokeStyle = e.n > 1 ? PAL.accent2 : '#3a4a58';
        c.lineWidth = e.n > 1 ? 2.6 : 1.6;
        c.beginPath(); c.moveTo(x1 + ux * R, y1 + uy * R); c.lineTo(x2 - ux * R, y2 - uy * R); c.stroke();
        const hx = x2 - ux * R, hy = y2 - uy * R;
        c.fillStyle = e.n > 1 ? PAL.accent2 : '#3a4a58';
        c.beginPath();
        c.moveTo(hx, hy);
        c.lineTo(hx - ux * 9 + uy * 4.5, hy - uy * 9 - ux * 4.5);
        c.lineTo(hx - ux * 9 - uy * 4.5, hy - uy * 9 + ux * 4.5);
        c.fill();
      });
      nodes.forEach(n => {
        const branch = n.out > 1 || n.in > 1;
        c.beginPath(); c.arc(X(n), Y(n), 14, 0, 7);
        c.fillStyle = branch ? 'rgba(255,176,46,.22)' : '#0e141b';
        c.strokeStyle = branch ? PAL.warn : '#2a3744'; c.lineWidth = branch ? 2.2 : 1.4;
        c.fill(); c.stroke();
        if (k <= 6) {
          c.fillStyle = branch ? PAL.warn : PAL.ink2;
          c.font = "500 9.5px 'IBM Plex Mono', monospace";
          c.textAlign = 'center'; c.textBaseline = 'middle';
          c.fillText(n.id, X(n), Y(n));
        }
      });
      gOut.set(
        `k = ${k} · ${nodes.length} nodes · ${edges.length} edges\n` +
        `branching nodes: ${branching.length}\n` +
        (branching.length
          ? `ambiguous: the repeat collapsed, ${branching.length} junction${branching.length > 1 ? 's' : ''} with no way to choose`
          : 'unambiguous: one path uses every edge once'));
    });

    const seqIn = el('textarea', { rows: 2, spellcheck: 'false', 'aria-label': 'sequence to assemble' });
    seqIn.value = dbSeq;
    seqIn.addEventListener('input', () => {
      const v = cleanSeq(seqIn.value).slice(0, 60);
      if (v.length < k + 2) return;
      dbSeq = v; buildGraph(); c2.render();
    });
    f2.controls.append(
      el('div', { class: 'ctl', style: 'flex:1 1 260px' }, el('span', { class: 'lab', text: 'Sequence (contains a repeat)' }), seqIn),
      slider({ label: 'k-mer size', min: 3, max: 11, step: 1, value: 5, format: v => 'k = ' + v, oninput: v => { k = v; buildGraph(); c2.render(); } }));

    w2.append(el('div', { class: 'prose' },
      el('p', { html: 'The default sequence contains <span class="m">GTTACCG</span> twice. At k = 5 the shared 4-mers merge into a tangle with branch points, and the assembler cannot tell whether the true sequence goes left-then-right or right-then-left — both paths use every edge. Raise k past the repeat length and the graph straightens into a single path. Now scale that up: the human genome contains repeats of 6 kb (full-length LINE-1 elements), hundreds of kilobases (segmental duplications) and megabases (centromeric satellite arrays). No k you can build from 150 bp reads resolves those.' }),
      el('p', { html: 'That is the whole story of why the human genome stayed 8% unfinished from 2001 to 2022. <strong>T2T-CHM13</strong> finished it with ultra-long nanopore reads spanning entire satellite arrays plus HiFi reads for accuracy, adding about 200 Mb of previously missing sequence — mostly centromeres, acrocentric short arms and segmental duplications — and nearly 2000 new gene predictions. The lesson generalises: resolution is set by read length relative to repeat length, not by depth.' }),
      el('h3', { text: 'One reference is not enough' }),
      el('p', { html: 'Aligning everyone to a single linear reference creates <strong>reference bias</strong>: reads carrying a non-reference allele align slightly worse, so they are more likely to be thrown out — the effect is strongest for insertions, which have nowhere to go in the reference at all, and for ancestries under-represented in the reference. <strong>Pangenome</strong> graph references, such as the Human Pangenome Reference Consortium\'s draft built from 47 diverse individuals, replace the single line with a graph of common alternatives. This matters for everything downstream, including the training data of every model in Track 4: a variant that cannot be represented cannot be learned.' })));

    const tbl = el('div', { class: 'tablewrap' }, el('table', { class: 'stack' },
      el('thead', {}, el('tr', {}, ['Format', 'Holds', 'One record is', 'Typical size'].map(t => el('th', { text: t })))),
      el('tbody', {}, [
        ['FASTQ', 'Raw reads and per-base quality', 'A read: name, sequence, Phred string', '~50–100 GB per 30× genome'],
        ['BAM / CRAM', 'Aligned reads', 'A read plus position, CIGAR, MAPQ, flags', '~15–60 GB (CRAM is reference-compressed)'],
        ['VCF', 'Variants against a reference', 'A site: position, ref, alt, QUAL, genotypes', '~1–2 GB per genome, ~150 MB gzipped'],
        ['GFA / FASTA', 'Assembly graph or finished sequence', 'A segment or contig', '~1 GB per haploid genome']
      ].map(r => el('tr', {}, r.map(c => el('td', { text: c })))))));
    w2.append(tbl);

    w2.append(el('div', { class: 'callout' },
      el('h4', { text: 'Where confidence goes to die' }),
      el('p', { html: 'A VCF row looks like a fact. It is the output of a chain — cluster signal, basecall, alignment, genotype likelihood, filter thresholds — in which every step had a probability attached and most of them were discarded on the way. When a downstream model treats variant calls as ground truth, it inherits all of those decisions, including the systematic ones: the regions that were never callable are not marked wrong, they are simply absent.' })));

    const s3 = el('section', { class: 'band', style: 'padding-top:0' });
    s3.append(el('div', { class: 'wrap' }, quiz(ctx, [
      {
        q: 'A read aligns equally well to two places in a segmental duplication. What should its MAPQ be?',
        options: ['High — the base qualities are good', 'Zero or near zero', 'Negative', 'Equal to the alignment score'],
        answer: 1,
        why: 'MAPQ scores the probability that the chosen position is wrong, which is independent of base quality. Two equally good placements means about a 50% chance of error, which is MAPQ ≈ 3 or 0 depending on the aligner. The practical consequence is that default MAPQ filters discard these regions entirely — the data are not bad, they are unplaceable.'
      },
      {
        q: 'Why does raising k in a de Bruijn graph help with repeats, and why not just use a huge k?',
        options: [
          'Large k makes the graph smaller, which is always better',
          'A repeat shorter than k stops collapsing, but large k needs long error-free reads and enough coverage of every k-mer',
          'Large k removes sequencing errors',
          'k has no effect on repeats'
        ],
        answer: 1,
        why: 'Only repeats longer than k−1 collapse, so k must exceed the repeat. But each read of length L contributes only L−k+1 k-mers, so raising k shrinks effective coverage, and a single sequencing error destroys k k-mers. The sweet spot depends on read length, error rate and depth — which is why modern assemblers use multiple k values or move to long-read overlap assembly.'
      },
      {
        q: 'A tumour biopsy is sequenced at 100× and a variant shows 4 alternate reads. The matched blood sample shows 0 of 90. The best interpretation is:',
        options: [
          'A germline variant',
          'Certainly an artefact — 4% is too low',
          'A candidate subclonal somatic variant whose confidence depends on the error model, duplicate structure and strand balance',
          'A sequencing error, because the normal is clean'
        ],
        answer: 2,
        why: 'Absence in the normal argues against germline, and 4/100 is above what a 0.1% error rate predicts (expected 0.1 reads) but not above what PCR duplicates or an oxidative damage artefact can produce. The deciding evidence is whether the four reads are independent molecules (UMIs), balanced across strands, and away from read ends. "Low fraction" is not the same as "false".'
      }
    ])));

    root.append(s1, s2, s3);
  }
};
