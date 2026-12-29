import {
  el, fig, makeViewer, fitView, slider, segmented, toggle, button, readout, canvas2d, quiz,
  PAL, THREE, translate, revComp, rng, AA_CLASS, CLASS_COLOR
} from '../kit.js';
import { loadStructure, ribbon, trace, atomSpheres, centerOf, radiusOf, fitObject } from '../lib/pdb.js';

/* Put a structure into a stated orientation. fitView and fitObject both look down
   +Z, so whether a molecule reads as itself depends entirely on how it happens to
   be deposited: 1IGT's Y lies diagonally across the frame in file coordinates. Give
   two structure-space directions and they become screen right and screen up. */
function orientTo(group, ex0, ey0) {
  const ex = ex0.clone().normalize();
  const ey = ey0.clone().addScaledVector(ex, -ey0.dot(ex)).normalize();
  const ez = new THREE.Vector3().crossVectors(ex, ey);
  group.setRotationFromMatrix(new THREE.Matrix4().makeBasis(ex, ey, ez).transpose());
}

/* ---------------------------------------------------------------- *
 * Local helpers: Ig domain and CDR boundaries for PDB 1IGT.
 * Boundaries are read off the file's own (Kabat) residue numbering —
 * insertion-coded residues such as 100H–100K share a resSeq, so the
 * numeric spans below pick them up with the residue they extend.
 * They are located by the conserved motifs:
 * WGQGTTVTVSS ends VH at 113,
 * the mouse IgG2a hinge EPRGPTIKPCPPCKCP runs 226–243, CH2 starts
 * at APNLLGG (244) and CH3 at SVRAPQVYVLPPP (363).
 * ---------------------------------------------------------------- */
const HEAVY = { B: 1, D: 1 };
const DOM_COLOR = {
  VH: '#ff4fa3', VL: '#c678ff', CH1: '#7aa2ff', CL: '#3d8bff',
  hinge: '#ffb02e', CH2: '#2ee6c2', CH3: '#35c46a'
};
function igDomain(r) {
  const n = r.resSeq;
  if (HEAVY[r.chain]) {
    if (n <= 113) return 'VH';
    if (n <= 225) return 'CH1';
    if (n <= 243) return 'hinge';
    if (n <= 362) return 'CH2';
    return 'CH3';
  }
  return n <= 107 ? 'VL' : 'CL';
}
function igRegion(r) {
  const d = igDomain(r);
  return d === 'hinge' ? 'hinge' : (d === 'CH2' || d === 'CH3') ? 'Fc' : 'Fab';
}
/* Kabat CDR definitions, as residue numbers in this file */
const CDR_H = [[31, 35], [50, 65], [95, 102]];
const CDR_L = [[24, 34], [50, 56], [89, 97]];
function cdrOf(r) {
  const spans = HEAVY[r.chain] ? CDR_H : CDR_L;
  for (let i = 0; i < 3; i++) if (r.resSeq >= spans[i][0] && r.resSeq <= spans[i][1]) return (HEAVY[r.chain] ? 'H' : 'L') + (i + 1);
  return null;
}
/* HLA class I heavy chain: α1 1–90, α2 91–182, α3 183–275 */
function mhcDomain(r) {
  if (r.chain === 'C') return 'peptide';
  if (r.chain === 'B') return 'β2m';
  return r.resSeq <= 90 ? 'α1' : r.resSeq <= 182 ? 'α2' : 'α3';
}
const MHC_COLOR = { 'α1': '#2ee6c2', 'α2': '#ffb02e', 'α3': '#7aa2ff', 'β2m': '#73848f', peptide: '#ff4fa3' };

/* fitObject always ends up on +Z; a structure usually reads better from slightly
   above and to one side, which also foreshortens a tall molecule into a wide frame. */
function orbitView(api, elev = 0.34, azim = 0.3) {
  const t = api.controls.target;
  const d = api.camera.position.distanceTo(t);
  api.camera.position.set(
    t.x + d * Math.cos(elev) * Math.sin(azim),
    t.y + d * Math.sin(elev),
    t.z + d * Math.cos(elev) * Math.cos(azim));
  api.controls.update();
  api.setHome();
}

function disposeTree(g) {
  g.traverse(o => {
    o.geometry?.dispose?.();
    const m = o.material;
    if (Array.isArray(m)) m.forEach(x => x.dispose?.()); else m?.dispose?.();
  });
}
function cardOf(stat, title, body) {
  return el('article', { class: 'card' },
    stat ? el('span', { class: 'stat', text: stat }) : null,
    el('h4', { text: title }), el('p', { html: body }));
}

/* ---------------------------------------------------------------- *
 * V(D)J model. Segment ends are representative, not reference
 * alleles: every IGHV gene ends in the conserved TAT TAC TGT
 * (Tyr-Tyr-Cys) anchor and every IGHJ carries the TGG GGC (Trp-Gly)
 * anchor, and those are what fix the reading frame of CDR3.
 * ---------------------------------------------------------------- */
const VSEG = [
  ['IGHV1', 'TGTGCGAGAGA'],
  ['IGHV3', 'TGTGCGAAAGA'],
  ['IGHV4', 'TGTGCGAGAGG'],
  ['IGHV5', 'TGTGCGAGACA']
];
const DSEG = [
  ['IGHD1', 'GGTACAGCTATGGTTAC'],
  ['IGHD2', 'AGGATATTGTAGTAGTACCAGCTGCTATGCC'],
  ['IGHD3', 'GTATTACTATGGTTCGGGGAGTTATTATAAC'],
  ['IGHD6', 'GGGTATAGCAGTGGCTGGTAC'],
  ['(none)', '']
];
/* J ends are trimmed at the conserved TGG GGC (Trp-Gly) anchor, because
   CDR3 is defined as running from the V-region Cys to the J-region Trp. */
const JSEG = [
  ['IGHJ4', 'ACTACTTTGACTACTGGGGC'],
  ['IGHJ6', 'TACTACTACTACGGTATGGACGTCTGGGGC'],
  ['IGHJ1', 'GCTGAATACTTCCAGCACTGGGGC']
];

export default {
  title: 'Immune diversity',
  lede: 'Every other chapter has treated the genome as a fixed text. Here it is not: to build receptors for antigens that have never existed, lymphocytes cut their own chromosomes apart and stitch them back together with deliberate sloppiness. The diversity is generated, not inherited.',
  questions: [
    'How do ~40 gene segments make 10¹³ receptors?',
    'Why are two thirds of rearrangements thrown away?',
    'Why must a T cell see a peptide, not an antigen?',
    'What limits the repertoire you actually have?'
  ],

  async render(root, ctx) {

    /* ================= 1. the counting problem ===================== */
    const s1 = el('section', { class: 'band' });
    const w1 = el('div', { class: 'wrap' });
    s1.append(w1);
    w1.append(el('div', { class: 'prose' },
      el('h2', { text: 'A problem no genome can encode' }),
      el('p', { html: 'A human genome carries roughly 20,000 protein-coding genes — the number we counted in <a href="#/gene">Anatomy of a gene</a>. An adaptive immune system has to produce receptors capable of binding essentially any molecular surface, including surfaces from viruses that will not exist for another century. One gene per specificity is arithmetically impossible, and evolution cannot anticipate the targets anyway.' }),
      el('p', { html: 'The solution is to stop encoding receptors and start encoding <strong>parts</strong>. The immunoglobulin heavy-chain locus (IGH, on chromosome 14) holds about 40 functional <strong>V</strong> (variable) segments, 23 <strong>D</strong> (diversity) segments and 6 <strong>J</strong> (joining) segments. In a developing B cell, one of each is cut out of the chromosome and joined together to make a single exon encoding the antigen-binding region. The light-chain loci (IGK on chromosome 2, IGL on 22) do the same with V and J only. The joins are then made <em>badly</em>, on purpose, and that deliberate sloppiness is where most of the diversity comes from.' }),
      el('h3', { text: 'How the cut is made' }),
      el('p', { html: 'Each segment is flanked by a <strong>recombination signal sequence</strong> (RSS): a conserved heptamer, a spacer of either 12 or 23 base pairs, and a conserved nonamer. The RAG1/RAG2 recombinase binds a pair of these and cuts — but only a 12-spacer paired with a 23-spacer. That <strong>12/23 rule</strong> is what enforces the grammar: V joins to D and D joins to J, never V straight to J in the heavy chain, and never V to V.' }),
      el('p', { html: 'RAG leaves the coding ends sealed as DNA hairpins. Artemis, activated by DNA-PKcs, nicks each hairpin open — and because the nick is usually off-centre, the opened end carries a short self-complementary overhang whose fill-in produces <strong>P nucleotides</strong>. Exonucleases then chew back a few bases, and terminal deoxynucleotidyl transferase (TdT) adds <strong>N nucleotides</strong> with no template at all. Classical non-homologous end joining — the same repair pathway that patches accidental double-strand breaks, met in <a href="#/replication">Copying the code</a> — ligates what is left. Nothing about this process respects the reading frame.' })));

    /* --- F1: the recombination machine --- */
    const f1 = fig({
      title: 'Rearranging the heavy-chain locus, one join at a time',
      hint: 'pick segments · nibble the ends · add N nucleotides',
      note: 'Segment sequences are <em>representative</em> ends, not reference alleles: real assignment is done against the IMGT germline set. What is faithful here is the grammar — the 12/23 rule, the conserved Cys (TGT) and Trp (TGG) anchors that fix the reading frame of CDR3, hairpin-derived P nucleotides, exonuclease nibbling and template-free N addition. The <em>(none)</em> D option stands for a D trimmed back until nothing of it is left — not a direct V-to-J join, which the 12/23 rule forbids at IGH. The two sliders set exact lengths, so a single <em>Recombine</em> only redraws the N <em>sequence</em>: at fixed settings the frame never changes, and the sampling all happens in the batch. The batch run samples segments, trims and N lengths uniformly, so its <em>in-frame</em> fraction lands near one third and the productive fraction is lower still, because stop codons kill some in-frame joins too. Two things it gets wrong on purpose: real loci are used very non-uniformly, and the model nibbles less than real exonucleases do while sampling the long D segments as often as the short ones, so its CDR3s run longer than the real human distribution, which centres near 15 residues.'
    });
    w1.append(f1.root);

    let vi = 0, di = 2, ji = 0, nib = 2, nN = 4, usePN = true;
    let built = null;                       // current rearrangement
    let batch = null;                       // histogram from the 1000-run
    const vdjOut = readout('');

    function buildJunction(r = null) {
      const pick = (arr, fixed) => r ? Math.floor(r() * arr.length) : fixed;
      const V = VSEG[pick(VSEG, vi)], D = DSEG[pick(DSEG, di)], J = JSEG[pick(JSEG, ji)];
      const t = () => r ? Math.floor(r() * (nib + 1)) : nib;
      const nn = () => r ? Math.floor(r() * (nN + 1)) : nN;
      const rndN = n => { let s = ''; for (let i = 0; i < n; i++) s += 'GCGCTA'[Math.floor((r ? r() : Math.random()) * 6)]; return s; };

      const vTrim = t(), dTrim5 = t(), dTrim3 = t(), jTrim = t();
      const vKept = V[1].slice(0, Math.max(3, V[1].length - vTrim));
      const dKept = D[1] ? D[1].slice(dTrim5, Math.max(dTrim5, D[1].length - dTrim3)) : '';
      const jKept = J[1].slice(jTrim);
      // P nucleotides appear only where no nibbling happened
      const pV = (usePN && vTrim === 0) ? revComp(vKept.slice(-2)) : '';
      const pJ = (usePN && jTrim === 0) ? revComp(jKept.slice(0, 2)) : '';
      const n1 = rndN(nn()), n2 = rndN(nn());

      const parts = [
        ['V', vKept], ['P', pV], ['N', n1], ['D', dKept], ['N', n2], ['P', pJ], ['J', jKept]
      ].filter(p => p[1].length);
      const nt = parts.map(p => p[1]).join('');
      const aa = translate(nt);
      // The V anchor Cys opens the junction in frame 0 and the J anchor Trp sits
      // six nucleotides from the 3' end, so the join is in frame iff the whole
      // junction is a whole number of codons. Nibbling the J 5' end shifts the
      // J's own frame, which is why the test has to be on the total length.
      const upToJ = nt.length - jKept.length;
      const inFrame = nt.length % 3 === 0;
      const stop = inFrame && aa.includes('*');
      return { V, D, J, parts, nt, aa, inFrame, productive: inFrame && !stop, stop, upToJ, vTrim, dTrim5, dTrim3, jTrim, nAdded: n1.length + n2.length };
    }

    const ORIGIN_COLOR = { V: PAL.accent3, D: PAL.accent2, J: PAL.accent, N: PAL.warn, P: '#c678ff' };
    const ntRow = el('div', { class: 'seq', style: 'line-height:1.7;margin-top:8px;word-break:break-all' });
    const aaRow = el('div', { class: 'seq', style: 'line-height:1.7;letter-spacing:.32em' });
    const verdict = el('p', { class: 'fig-note', style: 'margin:6px 0 0' });
    let tried = 0, productive = 0;

    function paintJunction() {
      built = buildJunction();
      tried++; if (built.productive) productive++;
      ntRow.innerHTML = ''; aaRow.innerHTML = '';
      built.parts.forEach(([o, s]) => {
        ntRow.append(el('span', { text: s, style: `color:${ORIGIN_COLOR[o]}` }));
      });
      [...built.aa].forEach(c => aaRow.append(el('span', {
        text: c, style: `color:${c === '*' ? PAL.T : (CLASS_COLOR[AA_CLASS[c]] || PAL.ink2)}`
      })));
      verdict.innerHTML = built.productive
        ? `<strong style="color:${PAL.accent}">Productive.</strong> CDR3 junction ${built.nt.length} nt → ${built.aa.length} codons, in frame, no stop. This cell can make a heavy chain.`
        : built.inFrame
          ? `<strong style="color:${PAL.T}">Non-productive.</strong> In frame, but a stop codon landed in the junction. The allele is dead.`
          : `<strong style="color:${PAL.T}">Non-productive.</strong> Out of frame by ${built.nt.length % 3} nt — everything downstream, including the whole constant region, is frameshifted.`;
      vdjOut.set(
        `${built.V[0]} · ${built.D[0]} · ${built.J[0]}\n` +
        `nibbled ${built.vTrim}/${built.dTrim5}/${built.dTrim3}/${built.jTrim} nt · ${built.nAdded} N nucleotides\n` +
        `this session: ${productive}/${tried} productive (${(100 * productive / tried).toFixed(0)}%)`);
      cv1.render();
    }

    function runBatch() {
      const r = rng(20250714);
      const hist = new Array(34).fill(0);
      let prod = 0, inf = 0, n = 1000;
      for (let i = 0; i < n; i++) {
        const b = buildJunction(r);
        if (b.inFrame) inf++;
        if (b.productive) { prod++; hist[Math.min(33, Math.round(b.nt.length / 3))]++; }
      }
      batch = { hist, prod, inf, n };
      cv1.render();
    }

    const cv1 = canvas2d(ctx, f1.stage, (c, w, h) => {
      c.clearRect(0, 0, w, h);
      const pad = 16;
      const rowH = Math.min(26, h * 0.085);
      const top = pad;
      c.textBaseline = 'middle';
      const arrays = [['V', VSEG, vi, 40], ['D', DSEG, di, 23], ['J', JSEG, ji, 6]];
      arrays.forEach(([lab, arr, sel, total], ri) => {
        const y = top + ri * rowH * 1.35;
        c.fillStyle = PAL.ink3; c.font = "600 11px 'IBM Plex Mono', monospace"; c.textAlign = 'left';
        c.fillText(`${lab} ×${total}`, pad, y + rowH / 2);
        const x0 = pad + 56, avail = w - x0 - pad;
        const nShown = arr.length;
        const bw = Math.min(70, (avail - 8 * nShown) / nShown);
        for (let i = 0; i < nShown; i++) {
          const x = x0 + i * (bw + 8);
          const on = i === sel;
          c.fillStyle = on ? ORIGIN_COLOR[lab] : '#16202a';
          c.fillRect(x, y, bw, rowH);
          c.strokeStyle = on ? ORIGIN_COLOR[lab] : '#243040'; c.lineWidth = 1;
          c.strokeRect(x + 0.5, y + 0.5, bw - 1, rowH - 1);
          c.fillStyle = on ? '#070a0e' : PAL.ink3;
          c.font = "600 10px 'IBM Plex Mono', monospace"; c.textAlign = 'center';
          c.fillText(arr[i][0], x + bw / 2, y + rowH / 2);
          // RSS: 23 (large) on the V 3' side and the J 5' side, 12 (small) flanking D —
          // which is why V cannot join J directly at IGH (23 with 23 is forbidden)
          const tri = (tx, big, dir) => {
            const s = big ? 8 : 5;
            c.fillStyle = '#9fb3c2';
            c.globalAlpha = on ? 0.95 : 0.35;
            c.beginPath();
            c.moveTo(tx, y + rowH + 3);
            c.lineTo(tx + dir * s, y + rowH + 3);
            c.lineTo(tx + dir * s * 0.5, y + rowH + 3 + s);
            c.closePath(); c.fill();
            c.globalAlpha = 1;
          };
          if (lab === 'V') tri(x + bw, true, 1);
          if (lab === 'D') { tri(x, false, -1); tri(x + bw, false, 1); }
          if (lab === 'J') tri(x, true, -1);
        }
      });

      /* assembled junction bar, coloured by origin */
      const by = top + 3 * rowH * 1.45 + 18;
      const barH = Math.min(24, h * 0.085);
      if (built) {
        const totalNt = built.nt.length;
        let x = pad, avail = w - pad * 2;
        c.font = "600 10px 'IBM Plex Mono', monospace";
        built.parts.forEach(([o, s]) => {
          const bw2 = avail * s.length / totalNt;
          c.fillStyle = ORIGIN_COLOR[o];
          c.fillRect(x, by, Math.max(1, bw2 - 1), barH);
          if (bw2 > 18) {
            c.fillStyle = '#070a0e'; c.textAlign = 'center';
            c.fillText(o, x + bw2 / 2, by + barH / 2);
          }
          x += bw2;
        });
        c.fillStyle = PAL.ink3; c.textAlign = 'left'; c.font = "500 11px 'IBM Plex Mono', monospace";
        c.fillText(`assembled CDR3, conserved Cys to conserved Trp · ${totalNt} nt`, pad, by + barH + 12);
        // codon ticks
        c.strokeStyle = built.inFrame ? 'rgba(46,230,194,.55)' : 'rgba(255,77,94,.5)';
        c.beginPath();
        for (let k = 0; k <= totalNt; k += 3) {
          const tx = pad + avail * k / totalNt;
          c.moveTo(tx, by - 4); c.lineTo(tx, by);
        }
        c.stroke();
      }

      /* histogram of CDR3 length from the batch */
      const hy = by + barH + 26;
      const hh = h - hy - pad - 4;
      if (hh > 34) {
        c.strokeStyle = '#1e2832'; c.beginPath();
        c.moveTo(pad, hy + hh); c.lineTo(w - pad, hy + hh); c.stroke();
        c.fillStyle = PAL.ink3; c.font = "500 11px 'IBM Plex Mono', monospace"; c.textAlign = 'left';
        if (!batch) {
          c.fillText('press “Recombine ×1000” to sample the junction distribution', pad, hy + hh / 2);
        } else {
          const lo = 4, hi = 30;
          const maxv = Math.max(...batch.hist);
          const bw3 = (w - pad * 2) / (hi - lo + 1);
          // a count axis, so the bar heights are readable as numbers
          c.strokeStyle = '#1e2832'; c.beginPath();
          c.moveTo(pad, hy + hh); c.lineTo(pad, hy + hh - (hh - 18)); c.stroke();
          c.fillStyle = PAL.ink3; c.font = "500 10px 'IBM Plex Mono', monospace"; c.textAlign = 'left';
          c.fillText(String(maxv), pad + 4, hy + hh - (hh - 18) + 9);
          c.fillText('0', pad + 4, hy + hh - 4);
          c.save(); c.translate(pad - 4, hy + hh - (hh - 18) / 2); c.rotate(-Math.PI / 2);
          c.textAlign = 'center'; c.fillText('rearrangements', 0, 0); c.restore();
          for (let k = lo; k <= hi; k++) {
            const v = batch.hist[k] / maxv;
            const bh = v * (hh - 18);
            c.fillStyle = PAL.accent3;
            c.globalAlpha = 0.85;
            c.fillRect(pad + (k - lo) * bw3 + 1, hy + hh - bh, bw3 - 2, bh);
            c.globalAlpha = 1;
            if (k % 4 === 0) {
              c.fillStyle = PAL.ink3; c.textAlign = 'center'; c.font = "500 10px 'IBM Plex Mono', monospace";
              c.fillText(String(k), pad + (k - lo) * bw3 + bw3 / 2, hy + hh + 10);
            }
          }
          c.fillStyle = PAL.ink2; c.textAlign = 'left'; c.font = "600 11px 'IBM Plex Mono', monospace";
          c.fillText(`1000 rearrangements · ${(100 * batch.inf / batch.n).toFixed(1)}% in frame · ${(100 * batch.prod / batch.n).toFixed(1)}% productive · CDR3 length in codons →`,
            pad, hy + 8);
        }
      }
    });
    f1.controls.append(
      segmented({ label: 'V segment', value: '0', options: VSEG.map((v, i) => [String(i), v[0]]), onchange: v => { vi = +v; paintJunction(); } }),
      segmented({ label: 'D segment', value: '2', options: DSEG.map((v, i) => [String(i), v[0]]), onchange: v => { di = +v; paintJunction(); } }),
      segmented({ label: 'J segment', value: '0', options: JSEG.map((v, i) => [String(i), v[0]]), onchange: v => { ji = +v; paintJunction(); } }),
      slider({ label: 'Exonuclease nibbling', min: 0, max: 6, step: 1, value: 2, format: v => v + ' nt/end', oninput: v => { nib = v; paintJunction(); } }),
      slider({ label: 'TdT N nucleotides', min: 0, max: 8, step: 1, value: 4, format: v => v + ' nt/join', oninput: v => { nN = v; paintJunction(); } }),
      el('div', { class: 'ctl' }, el('span', { class: 'lab', text: 'Hairpin' }),
        toggle({ label: 'P nucleotides', value: true, onchange: v => { usePN = v; paintJunction(); } })),
      el('div', { class: 'ctl' }, el('span', { class: 'lab', text: 'Run' }),
        el('div', { style: 'display:flex;gap:8px;flex-wrap:wrap' },
          button('Recombine', () => paintJunction(), { primary: true }),
          button('Recombine ×1000', () => runBatch()))));

    f1.root.append(
      el('div', { class: 'legend' },
        el('span', {}, el('i', { style: `background:${PAL.accent3}` }), 'V germline'),
        el('span', {}, el('i', { style: `background:${PAL.accent2}` }), 'D germline'),
        el('span', {}, el('i', { style: `background:${PAL.accent}` }), 'J germline'),
        el('span', {}, el('i', { style: `background:${PAL.warn}` }), 'N (TdT, template-free)'),
        el('span', {}, el('i', { style: 'background:#c678ff' }), 'P (hairpin palindrome)'),
        el('span', {}, 'triangles below each segment are its RSS: small = 12-spacer, large = 23-spacer')),
      el('div', { style: 'margin-top:10px' },
        el('span', { class: 'lab', style: 'font:600 11px/1 var(--head);letter-spacing:.1em;text-transform:uppercase;color:var(--ink-3)', text: 'Junction (nucleotide, then translation)' }),
        ntRow, aaRow, verdict,
        el('div', { style: 'margin-top:10px' }, vdjOut)));
    paintJunction();
    runBatch();   // the histogram panel is half the stage: sample once so it is never blank

    w1.append(el('div', { class: 'prose', style: 'margin-top:22px' },
      el('p', { html: 'Watch the codon ticks above the junction bar. Because nibbling and N addition change the length by any number of nucleotides, only about one rearrangement in three comes out in frame — the rest frameshift the entire constant region and are dead. A developing B cell therefore tries again: the second heavy-chain allele, then the κ locus, then λ. If a productive heavy chain is made, the resulting pre-B-cell receptor signals back and shuts off further heavy-chain rearrangement. That is <strong>allelic exclusion</strong>, and it is why one B cell makes one antibody specificity rather than a mixture — without it, a cell could display both a harmless and a self-reactive receptor and selection could not tell them apart.' })));

    /* ================= 2. arithmetic of the repertoire ============== */
    const s2 = el('section', { class: 'band', style: 'padding-top:0' });
    const w2 = el('div', { class: 'wrap' });
    s2.append(w2);
    w2.append(el('div', { class: 'prose' },
      el('h2', { text: 'Where the diversity actually comes from' }),
      el('p', { html: 'Combinatorial segment choice is the small term. Multiply 40 V by 23 D by 6 J and you get about 5,500 heavy-chain combinations — the same order as the olfactory receptor repertoire of a mouse, which is a few times smaller, and nowhere near enough. The large term is <strong>junctional diversity</strong>: a junction with a few nibbled bases and a handful of N nucleotides has thousands of possible sequences, and it sits exactly where the third complementarity-determining loop, <strong>CDR3</strong>, is encoded. CDR3 is the loop that lies at the centre of the binding site, and it is the one the cell improvises.' })));

    const f2 = fig({
      title: 'Building the repertoire, term by term',
      hint: 'switch receptor · change the junction term',
      aspect: '16/8',
      note: 'Segment counts are the approximate numbers of <em>functional</em> genes in the human loci (IGHV ≈ 40, IGHD 23, IGHJ 6; IGKV ≈ 35 with 5 J; TRBV ≈ 50 with 2 D and 13 J; TRAV ≈ 45 with 50 J) — catalogues differ because pseudogenes and ORFs are counted differently and the loci are themselves polymorphic. The junctional term is a modelling choice you control, not a measurement. The two reference lines are estimates: an adult carries on the order of 10¹¹–10¹² lymphocytes, and sampling studies put the number of <em>distinct</em> B-cell clonotypes in one person at roughly 10⁹ and distinct TCRβ clonotypes at roughly 10⁷–10⁸, both with wide uncertainty.'
    });
    w2.append(f2.root);

    let receptor = 'bcr', junLog = 3.5;
    const RECEPTORS = {
      bcr: { name: 'Antibody (IGH × IGK)', v: 40, d: 23, j: 6, v2: 35, j2: 5, chain1: 'heavy', chain2: 'light' },
      tcr: { name: 'TCR αβ (TRB × TRA)', v: 50, d: 2, j: 13, v2: 45, j2: 50, chain1: 'β', chain2: 'α' }
    };
    const cv2 = canvas2d(ctx, f2.stage, (c, w, h) => {
      c.clearRect(0, 0, w, h);
      const R = RECEPTORS[receptor];
      const jun = Math.pow(10, junLog);
      const terms = [
        [`${R.chain1} V × D × J`, R.v * R.d * R.j],
        [`× ${R.chain1} junction`, R.v * R.d * R.j * jun],
        [`× ${R.chain2} V × J`, R.v * R.d * R.j * jun * R.v2 * R.j2],
        [`× ${R.chain2} junction`, R.v * R.d * R.j * jun * R.v2 * R.j2 * jun]
      ];
      const pad = { l: 136, r: 20, t: 18, b: 28 };
      const W = w - pad.l - pad.r, H = h - pad.t - pad.b;
      const maxLog = 15;
      const X = v => pad.l + W * Math.min(1, Math.log10(Math.max(1, v)) / maxLog);
      // grid
      c.font = "500 10px 'IBM Plex Mono', monospace"; c.textBaseline = 'middle';
      for (let k = 0; k <= maxLog; k += 3) {
        const x = pad.l + W * k / maxLog;
        c.strokeStyle = '#1e2832'; c.beginPath(); c.moveTo(x, pad.t); c.lineTo(x, pad.t + H); c.stroke();
        c.fillStyle = PAL.ink3; c.textAlign = 'center';
        c.fillText('10' + String(k).replace(/\d/g, d => '⁰¹²³⁴⁵⁶⁷⁸⁹'[+d]), x, pad.t + H + 12);
      }
      const bh = Math.min(26, H / (terms.length + 1.4));
      terms.forEach(([lab, v], i) => {
        const y = pad.t + i * (H / terms.length) + (H / terms.length - bh) / 2;
        c.fillStyle = [PAL.accent3, PAL.accent, PAL.warn, PAL.accent2][i];
        c.globalAlpha = 0.9;
        c.fillRect(pad.l, y, X(v) - pad.l, bh);
        c.globalAlpha = 1;
        c.fillStyle = PAL.ink2; c.textAlign = 'right'; c.font = "500 11px 'IBM Plex Mono', monospace";
        c.fillText(lab, pad.l - 8, y + bh / 2);
        c.fillStyle = PAL.ink; c.textAlign = 'left'; c.font = "600 11px 'IBM Plex Mono', monospace";
        c.fillText(v.toExponential(1).replace('e+', ' × 10^'), X(v) + 6, y + bh / 2);
      });
      // reference lines
      const refs = receptor === 'bcr'
        ? [[1e11, 'lymphocytes in a body'], [1e9, 'distinct clonotypes (est.)']]
        : [[1e11, 'lymphocytes in a body'], [3e7, 'distinct TCRβ (est.)']];
      refs.forEach(([v, lab], i) => {
        const x = pad.l + W * Math.log10(v) / maxLog;
        c.strokeStyle = i ? 'rgba(232,238,244,.45)' : 'rgba(255,176,46,.55)';
        c.setLineDash([4, 4]); c.beginPath(); c.moveTo(x, pad.t - 6); c.lineTo(x, pad.t + H); c.stroke();
        c.setLineDash([]);
        c.save(); c.translate(x - 4, pad.t + H * 0.46); c.rotate(-Math.PI / 2);
        c.fillStyle = i ? 'rgba(232,238,244,.75)' : PAL.warn;
        c.textAlign = 'left'; c.font = "500 10px 'IBM Plex Mono', monospace";
        c.fillText(lab, 0, 0); c.restore();
      });
      const total = terms[terms.length - 1][1];
      c.textAlign = 'right'; c.fillStyle = PAL.ink2; c.font = "600 12px 'IBM Plex Mono', monospace";
      c.fillText(R.name, w - pad.r, pad.t + 6);
      c.fillStyle = PAL.ink3; c.font = "500 11px 'IBM Plex Mono', monospace";
      c.fillText(`theoretical pairs ${total.toExponential(1).replace('e+', ' × 10^')}`, w - pad.r, pad.t + 22);
      c.fillText(`junction term 10^${junLog.toFixed(1)} per join`, w - pad.r, pad.t + 36);
    });

    f2.controls.append(
      segmented({
        label: 'Receptor', value: 'bcr',
        options: [['bcr', 'Antibody'], ['tcr', 'TCR αβ']],
        onchange: v => { receptor = v; cv2.render(); }
      }),
      slider({
        label: 'Junctional diversity', min: 2, max: 5, step: 0.1, value: 3.5,
        format: v => '10^' + v.toFixed(1), oninput: v => { junLog = v; cv2.render(); }
      }));

    w2.append(el('div', { class: 'grid', style: 'margin:18px 0' },
      cardOf('~1/3', 'In-frame fraction', 'Junction lengths are effectively random modulo three, so two of every three rearrangements frameshift. Cells rearrange sequentially until one works, which is why B-cell development is full of dead alleles.'),
      cardOf('10⁶×', 'Somatic hypermutation rate', 'AID deaminates cytosine in the rearranged V region at roughly 10⁻³ per base pair per division — about a million-fold above the genomic background rate from <a href="#/replication">Copying the code</a>. It is targeted mutagenesis, pointed at one exon.'),
      cardOf('>35,000', 'HLA alleles catalogued', 'A figure that only goes up: IMGT/HLA passed 35,000 in 2023 and keeps growing with every sequencing study. The MHC is the most polymorphic region of the human genome, kept variable by balancing selection — a population-genetic signature unlike anything in <a href="#/population">Populations</a>. Different people genuinely present different fragments of the same virus.'),
      cardOf('8–10', 'Residues per class I peptide', 'The class I groove is closed at both ends, so the peptide must be short enough to lie inside it and long enough to reach both anchor pockets. Class II grooves are open-ended and take 13–25 residues with a 9-residue core.')));

    /* ================= 3. the antibody itself ====================== */
    const s3 = el('section', { class: 'band', style: 'padding-top:0' });
    const w3 = el('div', { class: 'wrap' });
    s3.append(w3);
    w3.append(el('div', { class: 'prose' },
      el('h2', { text: 'What the rearranged gene builds' }),
      el('p', { html: 'An antibody is two identical heavy chains and two identical light chains, disulfide-bonded into a Y. Each chain is a string of <strong>immunoglobulin domains</strong>: a compact β-sandwich of two sheets pinned by an internal disulfide, one of the most reused folds in biology — the same architecture appears in T-cell receptors, MHC, and dozens of cell-surface receptors unrelated to immunity. The fold is the scaffold; the variation is confined to six loops at one end of it.' }),
      el('p', { html: 'Those loops are the <strong>complementarity-determining regions</strong> — three from the heavy chain, three from the light — and together they form the antigen-binding surface. CDR1 and CDR2 are encoded inside the V segment, so they vary only as much as the germline V repertoire does. CDR3 spans the junctions, so it carries the nibbling, the P nucleotides and the N additions from the figure above. It is the most diverse loop in the protein and often contributes the largest single share of the binding energy, though which loops dominate varies from antibody to antibody. That is also why it is the hardest loop for structure prediction: it has no germline template to copy, which you will see again in <a href="#/alphafold">AlphaFold</a>.' }),
      el('p', { html: 'The arms (Fab) do the recognising; the stem (Fc) does the signalling — binding Fc receptors on phagocytes and activating complement. <strong>Class switch recombination</strong> deletes the DNA between the V exon and a downstream constant-region gene, swapping IgM for IgG, IgA or IgE while leaving the binding site untouched. Recognition and effector function are encoded separately and can be recombined independently, which is exactly the modularity that therapeutic antibody engineering exploits.' })));

    const f3 = fig({
      title: 'An intact antibody, PDB 1IGT',
      hint: 'orbit · recolour · highlight the CDR loops',
      note: 'Real coordinates for a complete mouse IgG2a (Harris et al., 1997) — one of very few intact antibody crystal structures, because the hinge is flexible and intact IgG rarely crystallises. One caveat: this copy of the file carries backbone atoms only (N, Cα, C, O, Cβ), so no side chains are drawn. The heavy chains are Kabat-numbered with insertion codes — 52A, 82A–82C and 100H–100K — and four of those sit inside CDR-H3, so the loop is drawn at its full nine residues (HGGYYAMDY) rather than skipping the apex. Domain boundaries are taken from the file\'s own numbering at the conserved motifs; the Fab arms in solution swing far more than this one crystal snapshot suggests.'
    });
    w3.append(f3.root);

    let igColor = 'domain', showCDR = true, igRep = 'cartoon';
    let igGroup = null, igStruct = null, igShift = new THREE.Vector3();
    const igOut = readout('loading…');
    f3.stage.append(el('div', { class: 'overlay' }, igOut));

    const igView = makeViewer(ctx, f3.stage, {
      camera: [0, 0, 240], minDistance: 30, maxDistance: 900, dof: { aperture: 0.00030, maxblur: 0.0035 },
      async build(api) {
        await drawIg(api);
        api.hover(() => igGroup ? [igGroup] : [], hit => {
          const r = nearestRes(igStruct, hit, igShift, 7);
          if (!r) return null;
          const cdr = cdrOf(r);
          return `chain ${r.chain} ${r.resName} ${r.resSeq}\n${igDomain(r)} · ${igRegion(r)}${cdr ? `\nCDR-${cdr}` : ''}`;
        });
      }
    });

    function nearestRes(struct, hit, shift, cut) {
      if (hit.object.userData.res) return hit.object.userData.res;
      if (!struct) return null;
      const p = hit.point.clone().sub(shift);
      let best = null, bd = 1e9;
      for (const id of struct.order) for (const r of struct.chains[id]) {
        const d = r.atoms.CA.distanceTo(p);
        if (d < bd) { bd = d; best = r; }
      }
      return bd < cut ? best : null;
    }

    async function drawIg(api) {
      if (!api) return;
      igStruct = await loadStructure('1IGT');
      if (igGroup) { api.scene.remove(igGroup); disposeTree(igGroup); }
      const all = igStruct.order.flatMap(id => igStruct.chains[id]);
      const c0 = centerOf(all);
      igShift = c0.clone().negate();
      const g = new THREE.Group();
      const inner = new THREE.Group();
      const chainCol = { A: '#7aa2ff', B: '#2ee6c2', C: '#c678ff', D: '#ff4fa3' };
      const colorFn = r => new THREE.Color(
        igColor === 'domain' ? DOM_COLOR[igDomain(r)]
          : igColor === 'region' ? ({ Fab: '#2ee6c2', hinge: '#ffb02e', Fc: '#7aa2ff' })[igRegion(r)]
            : chainCol[r.chain]);
      igStruct.order.forEach(id => {
        const res = igStruct.chains[id];
        inner.add(igRep === 'cartoon' ? ribbon(res, { colorFn }) : trace(res, { colorFn, radius: 0.8 }));
      });
      if (showCDR) {
        const cdrRes = all.filter(r => cdrOf(r));
        const geo = new THREE.SphereGeometry(1, 20, 14);
        const m = new THREE.InstancedMesh(geo, new THREE.MeshPhysicalMaterial({
          roughness: 0.28, metalness: 0.04, clearcoat: 0.55, clearcoatRoughness: 0.3, envMapIntensity: 1.2
        }), cdrRes.length);
        const m4 = new THREE.Matrix4(), col = new THREE.Color();
        cdrRes.forEach((r, i) => {
          m4.makeScale(2.1, 2.1, 2.1).setPosition(r.atoms.CA.x, r.atoms.CA.y, r.atoms.CA.z);
          m.setMatrixAt(i, m4);
          m.setColorAt(i, col.set(cdrOf(r)[1] === '3' ? '#ffb02e' : '#e8eef4'));
        });
        m.instanceMatrix.needsUpdate = true;
        if (m.instanceColor) m.instanceColor.needsUpdate = true;
        inner.add(m);
      }
      inner.position.copy(igShift);
      g.add(inner);

      // span between the two antigen-binding sites
      const site = chains => {
        const rs = chains.flatMap(id => igStruct.chains[id]).filter(r => cdrOf(r));
        const p = new THREE.Vector3();
        rs.forEach(r => p.add(r.atoms.CA));
        return p.divideScalar(rs.length || 1);
      };
      const fabL = site(['A', 'B']), fabR = site(['C', 'D']);
      const span = fabL.distanceTo(fabR);
      /* arms across the screen, Fc pointing down: the shape that makes an antibody
         recognisable is the Y, and the file does not store it that way */
      const fcRes = all.filter(r => HEAVY[r.chain] && igRegion(r) === 'Fc');
      const fc = new THREE.Vector3();
      fcRes.forEach(r => fc.add(r.atoms.CA));
      fc.divideScalar(fcRes.length || 1);
      const mid = fabL.clone().add(fabR).multiplyScalar(0.5);
      orientTo(g, fabR.clone().sub(fabL), mid.clone().sub(fc));
      api.scene.add(g);
      igGroup = g;
      fitObject(api, g, 1.07);
      const nCDR = all.filter(r => cdrOf(r)).length;
      igOut.set(
        `IgG2a · 4 chains · ${all.length} residues modelled\n` +
        `2 light (${igStruct.chains.A.length} aa) + 2 heavy (${igStruct.chains.B.length} aa modelled)\n` +
        `${nCDR} CDR residues · binding sites ${span.toFixed(0)} Å apart`);
    }

    f3.controls.append(
      segmented({
        label: 'Colour by', value: 'domain',
        options: [['domain', 'Domain'], ['region', 'Fab / Fc'], ['chain', 'Chain']],
        onchange: v => { igColor = v; drawIg(igView.api); }
      }),
      segmented({
        label: 'Representation', value: 'cartoon',
        options: [['cartoon', 'Cartoon'], ['trace', 'Cα trace']],
        onchange: v => { igRep = v; drawIg(igView.api); }
      }),
      el('div', { class: 'ctl' }, el('span', { class: 'lab', text: 'Binding site' }),
        toggle({ label: 'CDR loops', value: true, onchange: v => { showCDR = v; drawIg(igView.api); } })));
    f3.root.append(el('div', { class: 'legend' },
      el('span', {}, el('i', { style: `background:${DOM_COLOR.VH}` }), 'VH'),
      el('span', {}, el('i', { style: `background:${DOM_COLOR.VL}` }), 'VL'),
      el('span', {}, el('i', { style: `background:${DOM_COLOR.CH1}` }), 'CH1'),
      el('span', {}, el('i', { style: `background:${DOM_COLOR.CL}` }), 'CL'),
      el('span', {}, el('i', { style: `background:${DOM_COLOR.hinge}` }), 'hinge'),
      el('span', {}, el('i', { style: `background:${DOM_COLOR.CH2}` }), 'CH2'),
      el('span', {}, el('i', { style: `background:${DOM_COLOR.CH3}` }), 'CH3'),
      el('span', {}, el('i', { style: 'background:#ffb02e' }), 'CDR3 Cα'),
      el('span', {}, el('i', { style: 'background:#e8eef4' }), 'CDR1/2 Cα')));

    /* ================= 4. T cells and MHC ========================== */
    const s4 = el('section', { class: 'band', style: 'padding-top:0' });
    const w4 = el('div', { class: 'wrap' });
    s4.append(w4);
    w4.append(el('div', { class: 'prose' },
      el('h2', { text: 'T cells cannot see an antigen' }),
      el('p', { html: 'B cells bind antigens directly, in whatever shape they come. T cells cannot. A T-cell receptor — built by the same V(D)J machinery at the TRB and TRA loci — recognises a short <strong>peptide</strong> held in the groove of an MHC molecule on another cell\'s surface. The cell is, in effect, publishing a sample of its own proteome for inspection, and a cytotoxic T cell kills on the strength of what it reads there.' }),
      el('p', { html: 'For <strong>class I</strong> MHC the sample comes from inside: the proteasome degrades cytosolic proteins, TAP pumps fragments into the endoplasmic reticulum, and those of about 8–10 residues that fit the groove are loaded and exported, to be read by CD8 T cells. A virus replicating in the cytosol is therefore advertised on the surface of the cell it infected. <strong>Class II</strong> molecules sample the endosomal compartment instead — material the cell swallowed — and present longer peptides to CD4 T cells.' }),
      el('p', { html: 'The groove itself is one of the most elegant structures in the cell: two long α-helices on a β-sheet floor, with pockets that grip the peptide\'s anchor residues. Because the class I groove is closed at both ends, peptide length is tightly constrained — too short and the anchors cannot reach, too long and it must bulge in the middle. Polymorphism in the residues lining those pockets is what makes each HLA allele present a different slice of the proteome, and it is why HLA type shows up again and again in infectious-disease and autoimmunity associations in <a href="#/population">Populations</a>.' })));

    const f4 = fig({
      title: 'HLA-A2 presenting a nine-residue peptide, PDB 1HHK',
      hint: 'orbit · strip the scaffold · look down the groove',
      note: 'Real coordinates: the HLA-A*02:01 heavy chain (chain A), β2-microglobulin (chain B) and a nine-residue peptide (chain C), from a 1993 study comparing five peptides on the same allele. The “look down the groove” button computes the view axis from the structure itself — the vector from the α3/β2m centroid to the peptide — rather than from a hard-coded camera. Distances in the readout are Cα–Cα, measured live from the file.'
    });
    w4.append(f4.root);

    let mhcShow = 'all', mhcColor = 'domain', pepBall = true;
    let mhcGroup = null, mhcStruct = null, mhcShift = new THREE.Vector3(), grooveAxis = null, pepMid = null;
    const mhcOut = readout('loading…');
    f4.stage.append(el('div', { class: 'overlay' }, mhcOut));

    const mhcView = makeViewer(ctx, f4.stage, {
      camera: [0, 0, 120], minDistance: 20, maxDistance: 600, dof: { aperture: 0.00030, maxblur: 0.0035 },
      async build(api) {
        await drawMhc(api);
        api.hover(() => mhcGroup ? [mhcGroup] : [], hit => {
          const r = nearestRes(mhcStruct, hit, mhcShift, 6);
          if (!r) return null;
          return `chain ${r.chain} ${r.resName} ${r.resSeq}\n${mhcDomain(r)}`;
        });
      }
    });

    async function drawMhc(api) {
      if (!api) return;
      mhcStruct = await loadStructure('1HHK');
      if (mhcGroup) { api.scene.remove(mhcGroup); disposeTree(mhcGroup); }
      const keep = mhcShow === 'all' ? ['A', 'B', 'C'] : mhcShow === 'nob2m' ? ['A', 'C'] : ['A', 'C'];
      const grooveOnly = mhcShow === 'groove';
      const shown = keep.flatMap(id => (mhcStruct.chains[id] || []))
        .filter(r => !grooveOnly || r.chain === 'C' || r.resSeq <= 182);
      const c0 = centerOf(shown);
      mhcShift = c0.clone().negate();
      const g = new THREE.Group();
      const colorFn = r => new THREE.Color(
        mhcColor === 'domain' ? MHC_COLOR[mhcDomain(r)]
          : r.chain === 'C' ? '#ff4fa3' : r.ss === 'H' ? '#ffb02e' : r.ss === 'E' ? '#7aa2ff' : '#73848f');
      for (const id of keep) {
        let res = mhcStruct.chains[id];
        if (!res) continue;
        if (grooveOnly && id === 'A') res = res.filter(r => r.resSeq <= 182);
        if (id === 'C') {
          g.add(trace(res, { colorFn, radius: 0.5 }));
          if (pepBall) g.add(atomSpheres(res, { mode: 'ball', colorFn }));
        } else if (res.length > 3) {
          g.add(ribbon(res, { colorFn }));
        }
      }
      const outer = new THREE.Group();
      g.position.copy(mhcShift);
      outer.add(g);
      api.scene.add(outer);
      mhcGroup = outer;

      /* measurements, all from the coordinates */
      const pep = mhcStruct.chains.C;
      const heavy = mhcStruct.chains.A;
      const pepSpan = pep[0].atoms.CA.distanceTo(pep[pep.length - 1].atoms.CA);
      const wallA = heavy.filter(r => r.resSeq >= 57 && r.resSeq <= 84 && r.ss === 'H');
      const wallB = heavy.filter(r => r.resSeq >= 138 && r.resSeq <= 180 && r.ss === 'H');
      let grooveLen = 0;
      if (wallA.length && wallB.length) {
        grooveLen = wallA[0].atoms.CA.distanceTo(wallA[wallA.length - 1].atoms.CA);
      }
      let wallGap = 0, nw = 0;
      wallA.forEach(a => {
        let best = 1e9;
        wallB.forEach(b => { best = Math.min(best, a.atoms.CA.distanceTo(b.atoms.CA)); });
        if (best < 40) { wallGap += best; nw++; }
      });
      wallGap = nw ? wallGap / nw : 0;
      // view axis: from the α3/β2m side up through the peptide
      const lower = new THREE.Vector3();
      const lowRes = heavy.filter(r => r.resSeq > 182);
      lowRes.forEach(r => lower.add(r.atoms.CA));
      lower.divideScalar(lowRes.length || 1);
      pepMid = new THREE.Vector3();
      pep.forEach(r => pepMid.add(r.atoms.CA));
      pepMid.divideScalar(pep.length);
      grooveAxis = pepMid.clone().sub(lower).normalize();
      /* peptide across the screen, groove axis up: the standard presentation of a
         class I molecule, with the two helices framing the peptide and α3 below */
      orientTo(outer,
        pep[pep.length - 1].atoms.CA.clone().sub(pep[0].atoms.CA),
        grooveAxis.clone());
      fitObject(api, outer, 1.0);
      orbitView(api, 0.52, -0.55);

      mhcOut.set(
        `HLA-A*02:01 + ${pep.map(r => r.aa1).join('')}\n` +
        `peptide ${pep.length} residues · Cα span ${pepSpan.toFixed(0)} Å\n` +
        `groove helix α1 (57–84) runs ${grooveLen.toFixed(0)} Å · walls ~${wallGap.toFixed(0)} Å apart`);
      pepSeqEl.innerHTML = '';
      pep.forEach(r => pepSeqEl.append(el('span', {
        text: r.aa1, style: `color:${CLASS_COLOR[AA_CLASS[r.aa1]] || PAL.ink2};padding:0 2px`
      })));
    }

    function grooveView() {
      const api = mhcView.api;
      if (!api || !grooveAxis || !mhcGroup) return;
      mhcGroup.updateMatrixWorld(true);
      const target = mhcGroup.localToWorld(pepMid.clone().add(mhcShift));
      const axisW = grooveAxis.clone().applyQuaternion(mhcGroup.quaternion).normalize();
      const d = api.camera.position.distanceTo(api.controls.target);
      api.camera.position.copy(target).addScaledVector(axisW, d);
      api.camera.up.set(0, 1, 0);
      api.controls.target.copy(target);
      api.controls.update();
    }

    const pepSeqEl = el('div', { class: 'seq', style: 'line-height:1.7;letter-spacing:.14em' });
    f4.controls.append(
      segmented({
        label: 'Show', value: 'all',
        options: [['all', 'Whole complex'], ['nob2m', 'Heavy chain only'], ['groove', 'Groove (α1+α2)']],
        onchange: v => { mhcShow = v; drawMhc(mhcView.api); }
      }),
      segmented({
        label: 'Colour by', value: 'domain',
        options: [['domain', 'Domain'], ['ss', 'Structure']],
        onchange: v => { mhcColor = v; drawMhc(mhcView.api); }
      }),
      el('div', { class: 'ctl' }, el('span', { class: 'lab', text: 'Peptide' }),
        toggle({ label: 'Atoms', value: true, onchange: v => { pepBall = v; drawMhc(mhcView.api); } })),
      el('div', { class: 'ctl' }, el('span', { class: 'lab', text: 'View' }),
        button('Look down the groove', grooveView)));
    f4.root.append(
      el('div', { class: 'legend' },
        el('span', {}, el('i', { style: `background:${MHC_COLOR['α1']}` }), 'α1 (1–90)'),
        el('span', {}, el('i', { style: `background:${MHC_COLOR['α2']}` }), 'α2 (91–182)'),
        el('span', {}, el('i', { style: `background:${MHC_COLOR['α3']}` }), 'α3 (183–275)'),
        el('span', {}, el('i', { style: `background:${MHC_COLOR['β2m']}` }), 'β2-microglobulin'),
        el('span', {}, el('i', { style: `background:${MHC_COLOR.peptide}` }), 'peptide')),
      el('div', { style: 'margin-top:8px' },
        el('span', { class: 'lab', style: 'font:600 11px/1 var(--head);letter-spacing:.1em;text-transform:uppercase;color:var(--ink-3)', text: 'Presented peptide' }),
        pepSeqEl));

    /* ================= 5. selection and affinity =================== */
    const s5 = el('section', { class: 'band', style: 'padding-top:0' });
    const w5 = el('div', { class: 'wrap' });
    s5.append(w5);
    w5.append(el('div', { class: 'prose' },
      el('h2', { text: 'Randomness, then editing' }),
      el('p', { html: 'A randomly generated repertoire has an obvious failure mode: some of it will bind the body. Both lineages therefore pass through a filter. In the thymus, a developing T cell must bind self-MHC at least weakly, or it can never read a peptide at all (positive selection), but not so strongly that it would attack healthy tissue (negative selection) — and medullary thymic epithelial cells, driven by the transcription factor AIRE, express tissue-restricted proteins they have no business making, precisely so that T cells can be tested against them. Losing AIRE causes a multi-organ autoimmune syndrome. Autoimmunity is not a malfunction added to the system; it is the standing cost of generating receptors at random.' }),
      el('p', { html: 'Surviving B cells then get a second round of improvement. In a germinal centre, AID deaminates cytosines across the rearranged V exon, and the resulting mismatches are processed into point mutations and occasional indels — <strong>somatic hypermutation</strong>. Cells compete for antigen held on follicular dendritic cells and for help from T follicular helper cells; those whose mutated receptors bind better capture more antigen, get more help, and divide again. Iterated over days to weeks, this is Darwinian selection running inside a lymph node, and it typically raises affinity by one to two orders of magnitude. It is also the only place in the body where a somatic mutator is switched on deliberately — and the reason B cells are prone to the translocations behind several lymphomas.' })));

    const f5 = fig({
      title: 'Affinity maturation as a selection loop',
      hint: 'change the mutation rate and the stringency',
      aspect: '16/8',
      note: 'A deliberately simple model, not data: a germinal centre seeded by one founder clone, expanded to 240 cells, each a 44-position binary “paratope”, affinity scored as matches to a fixed target, with the top fraction retained and re-expanded each round. Deterministic — everyone sees the same run for the same settings (seeded with <code>rng</code>). It reproduces the qualitative behaviour of a germinal centre, including the failure modes: too little mutation and nothing improves, too much and the best clone stops short at a lower plateau because new mutations keep undoing what selection has just enriched. Note that even at the top of the slider affinity still rises above the founder\'s — the error threshold shows up here as a ceiling, not as a collapse. Real germinal-centre reactions have population structure, antigen limitation and T-cell help that this leaves out entirely.'
    });
    w5.append(f5.root);

    let mu = 0.03, keepFrac = 0.2, seed = 7;
    function simulate() {
      const r = rng(seed);
      const L = 44, N = 240, ROUNDS = 16;
      const target = Array.from({ length: L }, () => r() < 0.5 ? 1 : 0);
      // a germinal centre is seeded by a handful of founders, so start from one clone
      const founder = Array.from({ length: L }, () => r() < 0.5 ? 1 : 0);
      let pop = Array.from({ length: N }, () => founder.slice());
      const score = s => s.reduce((a, v, i) => a + (v === target[i] ? 1 : 0), 0) / L;
      const hist = [];
      for (let t = 0; t < ROUNDS; t++) {
        const sc = pop.map(score);
        hist.push({
          best: Math.max(...sc),
          mean: sc.reduce((a, b) => a + b, 0) / sc.length,
          dist: sc.slice()
        });
        const order = sc.map((v, i) => [v, i]).sort((a, b) => b[0] - a[0]);
        const nKeep = Math.max(2, Math.round(N * keepFrac));
        const parents = order.slice(0, nKeep).map(([, i]) => pop[i]);
        pop = Array.from({ length: N }, (_, i) => {
          const p = parents[i % parents.length].slice();
          for (let k = 0; k < L; k++) if (r() < mu) p[k] = 1 - p[k];
          return p;
        });
      }
      return hist;
    }
    let hist = simulate();

    const cv5 = canvas2d(ctx, f5.stage, (c, w, h) => {
      c.clearRect(0, 0, w, h);
      const pad = { l: 52, r: 16, t: 18, b: 30 };
      const splitX = pad.l + (w - pad.l - pad.r) * 0.60;
      const W = splitX - pad.l - 18, H = h - pad.t - pad.b;
      const LO = 0.35, HI = 1.0;
      c.textBaseline = 'middle'; c.font = "500 10px 'IBM Plex Mono', monospace";
      for (let k = 0; k <= 4; k++) {
        const y = pad.t + H * k / 4;
        c.strokeStyle = '#1e2832'; c.beginPath(); c.moveTo(pad.l, y); c.lineTo(pad.l + W, y); c.stroke();
        c.fillStyle = PAL.ink3; c.textAlign = 'right';
        c.fillText((HI - (HI - LO) * k / 4).toFixed(2), pad.l - 6, y);
      }
      c.textAlign = 'center'; c.fillStyle = PAL.ink3;
      for (let i = 0; i < hist.length; i += 5) {
        const x = pad.l + W * i / (hist.length - 1);
        c.fillText(String(i + 1), x, pad.t + H + 11);
      }
      c.fillText('selection round →', pad.l + W / 2, h - 8);
      c.save(); c.translate(pad.l - 36, pad.t + H / 2); c.rotate(-Math.PI / 2);
      c.fillStyle = PAL.ink2; c.font = "600 11px 'IBM Plex Mono', monospace";
      c.fillText('affinity (fraction matched)', 0, 0); c.restore();
      const X = i => pad.l + W * i / (hist.length - 1);
      const Y = v => pad.t + H * (1 - (v - LO) / (HI - LO));
      [['best', PAL.accent], ['mean', PAL.accent3]].forEach(([k, col]) => {
        c.strokeStyle = col; c.lineWidth = 2.2; c.beginPath();
        hist.forEach((p, i) => i ? c.lineTo(X(i), Y(p[k])) : c.moveTo(X(i), Y(p[k])));
        c.stroke();
        c.fillStyle = col;
        hist.forEach((p, i) => { c.beginPath(); c.arc(X(i), Y(p[k]), 2.6, 0, 7); c.fill(); });
      });
      c.fillStyle = PAL.accent; c.textAlign = 'left'; c.font = "600 11px 'IBM Plex Mono', monospace";
      c.fillText('best clone', pad.l + 8, Y(hist[hist.length - 1].best) - 12);
      c.fillStyle = PAL.accent3;
      c.fillText('population mean', pad.l + 8, Y(hist[0].mean) + 14);

      /* right panel: first vs last affinity distribution */
      const bx = splitX + 44, bw = w - pad.r - bx;
      c.fillStyle = PAL.ink3; c.textAlign = 'left'; c.font = "500 10px 'IBM Plex Mono', monospace";
      c.fillText('cells per bin', bx, pad.t - 4);
      // key, in the two colours the bars actually use
      c.fillStyle = 'rgba(122,162,255,.55)'; c.fillRect(bx + 86, pad.t - 11, 9, 8);
      c.fillStyle = PAL.ink3; c.fillText('round 1', bx + 99, pad.t - 4);
      c.fillStyle = 'rgba(46,230,194,.8)'; c.fillRect(bx + 146, pad.t - 11, 9, 8);
      c.fillStyle = PAL.ink3; c.fillText('final', bx + 159, pad.t - 4);
      const bins = 13;
      const binsOf = d => {
        const b = new Array(bins).fill(0);
        d.forEach(v => b[Math.max(0, Math.min(bins - 1, Math.floor((v - LO) / (HI - LO) * bins)))]++);
        return b;
      };
      const b0 = binsOf(hist[0].dist), b1 = binsOf(hist[hist.length - 1].dist);
      const mx = Math.max(...b0, ...b1, 1);
      const rowH2 = H / bins;
      for (let i = 0; i < bins; i++) {
        const y = pad.t + 8 + (bins - 1 - i) * (rowH2 * 0.92);
        c.fillStyle = 'rgba(122,162,255,.55)';
        c.fillRect(bx, y, bw * b0[i] / mx, rowH2 * 0.38);
        c.fillStyle = 'rgba(46,230,194,.8)';
        c.fillRect(bx, y + rowH2 * 0.44, bw * b1[i] / mx, rowH2 * 0.38);
        if (i % 4 === 0) {
          c.fillStyle = PAL.ink3; c.textAlign = 'right'; c.font = "500 9px 'IBM Plex Mono', monospace";
          c.fillText((LO + (HI - LO) * (i + 0.5) / bins).toFixed(2), bx - 4, y + rowH2 * 0.42);
          c.textAlign = 'left';
        }
      }
      c.fillStyle = PAL.ink2; c.textAlign = 'left'; c.font = "600 11px 'IBM Plex Mono', monospace";
      const gain = hist[hist.length - 1].best - hist[0].best;
      c.fillText(`best clone improved ${(gain * 100).toFixed(0)} points`, bx, pad.t + H + 14);
    });

    f5.controls.append(
      slider({
        label: 'Mutation rate', min: 0, max: 0.12, step: 0.005, value: 0.03,
        format: v => (v * 100).toFixed(1) + '% / position / round',
        oninput: v => { mu = v; hist = simulate(); cv5.render(); }
      }),
      slider({
        label: 'Selection keeps top', min: 0.02, max: 0.6, step: 0.02, value: 0.2,
        format: v => (v * 100).toFixed(0) + '%',
        oninput: v => { keepFrac = v; hist = simulate(); cv5.render(); }
      }),
      el('div', { class: 'ctl' }, el('span', { class: 'lab', text: 'Founder' }),
        button('New starting population', () => { seed = (seed * 7919 + 13) % 99991; hist = simulate(); cv5.render(); })));

    /* ================= 6. what it means for models ================= */
    const s6 = el('section', { class: 'band', style: 'padding-top:0' });
    const w6 = el('div', { class: 'wrap' });
    s6.append(w6);
    w6.append(
      el('div', { class: 'prose' },
        el('h2', { text: 'Why this is a computational problem' }),
        el('p', { html: 'The immune system is the one place in biology where the interesting sequence is not in the reference genome, which makes it an awkward and interesting target for the methods in the rest of this course.' })),
      el('ol', { class: 'steps' },
        el('li', { html: '<strong>Repertoire sequencing.</strong> Amplifying and sequencing rearranged V(D)J loci (<a href="#/sequencing">Reading DNA</a>) gives millions of CDR3s per sample, but the data are deeply non-independent: clonal expansion, PCR bias and somatic mutation all distort counts, and no reference genome contains the sequences you are mapping.' }),
        el('li', { html: '<strong>Peptide–MHC prediction.</strong> Which fragments of a protein will be presented by a given HLA allele is now predicted well — NetMHCpan-style models trained on binding assays and mass-spectrometry-eluted ligands cover thousands of alleles, including ones with little direct data, by learning a shared representation of the groove. Predicting whether a presented peptide will actually provoke a T cell is far less solved.' }),
        el('li', { html: '<strong>Structure.</strong> Antibody frameworks are so conserved that homology modelling was already good before deep learning; CDR-H3 was and remains the hard part, because it is the one loop with no germline template (<a href="#/alphafold">AlphaFold</a>).' }),
        el('li', { html: '<strong>Design.</strong> Antibody humanisation, affinity maturation in silico and de novo binder design are now routine enough to be industrial — the subject of <a href="#/proteindesign">Designing proteins</a> — and protein language models trained partly on immune repertoires appear in <a href="#/languagemodels">Language models of life</a>.' })),
      el('div', { class: 'callout' },
        el('h4', { text: 'A caution that generalises' }),
        el('p', { html: 'Every model in this course learns a mapping from sequence to function on the assumption that the sequence is a property of the organism. For lymphocytes it is a property of the <em>cell</em>: two cells in the same body carry different immune receptor genes, and the cell that mattered yesterday may be a thousandth of a percent of the repertoire today. Any analysis that averages over cells — bulk RNA-seq from <a href="#/expression">Measuring expression</a>, most GWAS — silently averages over a population of genomes that disagree. It is the clearest case in biology of a question that only makes sense at single-cell resolution.' })));

    /* ========================= quiz ================================ */
    const s7 = el('section', { class: 'band', style: 'padding-top:0' });
    s7.append(el('div', { class: 'wrap' }, quiz(ctx, [
      {
        q: 'Why are roughly two of every three V(D)J rearrangements non-productive?',
        options: [
          'RAG1/RAG2 cuts at the wrong RSS about two thirds of the time',
          'Exonuclease nibbling and template-free N addition change the junction length by arbitrary numbers of nucleotides, so only a third leave the downstream exons in frame',
          'The 12/23 rule is violated in most cells',
          'Most V segments are pseudogenes'
        ],
        answer: 1,
        why: 'The junction length is effectively uniform modulo three, so one third of joins keep the reading frame. The 12/23 rule is obeyed almost perfectly — it governs which segments may join, not how neatly. It is also why the cell rearranges one allele at a time and stops as soon as one works — sequential rearrangement is forced on it by how wasteful the joining is, and pre-BCR feedback is what makes the stopping stick.'
      },
      {
        q: 'A class I MHC molecule presents a 9-residue peptide, a class II molecule a 15-residue one. What explains the difference?',
        options: [
          'Class I grooves are narrower',
          'Class I peptides come from the proteasome, which cannot make long fragments',
          'The class I groove is closed at both ends by conserved pockets that pin the peptide termini; the class II groove is open, so a longer peptide can hang out of both ends',
          'Class II molecules bind two peptides at once'
        ],
        answer: 2,
        why: 'Geometry, not supply. The closed class I groove sets both a minimum (the anchors must reach) and a maximum (longer peptides must bulge) length; the open class II groove reads a 9-residue core and lets the flanks extend past the ends. You can see the closed ends directly in the structure figure by looking down the groove with β2-microglobulin and α3 stripped away.'
      },
      {
        q: 'In the affinity-maturation figure, affinity improves fastest at a middling mutation rate: at the maximum the best clone stalls at a <em>lower</em> plateau than it reaches at a tenth of that rate. Why is that biologically realistic?',
        options: [
          'Mutations are always deleterious',
          'Above some rate, good variants are broken up by new mutations about as fast as selection can enrich them, so the population cannot hold on to what it has found — the error threshold',
          'The simulation runs out of clones',
          'High mutation rates switch off AID'
        ],
        answer: 1,
        why: 'This is Eigen\'s error threshold, the same constraint that caps viral mutation rates (see <a href="#/population">Populations</a>). Note what the figure actually shows: the high-mutation run still improves on its founder, it just cannot climb past a ceiling set by the rate at which selection\'s gains are undone. A germinal centre has to sit in the window where mutation supplies variation faster than selection exhausts it but slower than it erases what selection has built — which is part of why AID is aimed at one exon rather than let loose on the genome.'
      }
    ])));

    root.append(s1, s2, s3, s4, s5, s6, s7);
  }
};
