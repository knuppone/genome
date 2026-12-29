import {
  el, fig, makeViewer, slider, segmented, toggle, button, readout,
  canvas2d, quiz, rng, gauss, mat, label, glowSprite, PAL, AA_CLASS, CLASS_COLOR, HYDRO, THREE
} from '../kit.js';

/* ================================================================ data
   Approximate Swiss-Prot amino-acid frequencies (percent). Used as the
   background distribution everywhere in this chapter. */
const AAS = 'ACDEFGHIKLMNPQRSTVWY'.split('');
const BG_PCT = {
  A: 8.25, R: 5.53, N: 4.06, D: 5.45, C: 1.38, Q: 3.93, E: 6.75, G: 7.07, H: 2.27,
  I: 5.91, L: 9.65, K: 5.80, M: 2.41, F: 3.86, P: 4.74, S: 6.63, T: 5.35, W: 1.10,
  Y: 2.92, V: 6.86
};
const BG = (() => {
  const t = AAS.reduce((s, a) => s + BG_PCT[a], 0);
  return Object.fromEntries(AAS.map(a => [a, BG_PCT[a] / t]));
})();
const CHARGE = { D: -1, E: -1, K: 1, R: 1, H: 0.1 };

/* Exact front-on framing. fitObject() in pdb.js samples every 11th vertex,
   which on scenes built from boxes always picks the same three corners of
   every box, so the solved distance comes out too far and the figure sits at
   about two thirds of its frame. A Box3 is exact, and it counts the sprite
   labels, which must not be clipped either. */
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

/* the stage is not always at its final size on the frame a viewer is built,
   so re-run the fit once, a few frames in */
function refitter(api, obj, pad) {
  fitBox(api, obj, pad);
  let t = 0, done = false;
  return dt => { if (done) return; t += dt || 0.016; if (t > 0.4) { done = true; fitBox(api, obj, pad); } };
}

/* a 28-residue window built around the Walker A / P-loop consensus.
   Motif positions spell GxxxxGKS (as in the GAGGVGKS of human KRAS);
   the flanks are drawn from the background frequencies above. */
const MOTIF_AT = 10;
const MOTIF = 'GAGGVGKS';
const SITE = { 0: 'G', 5: 'G', 6: 'K', 7: 'S' };     // the positions that actually do the work
const LEN = 28;

function drawFromBackground(r) {
  const x = r();
  let acc = 0;
  for (const a of AAS) { acc += BG[a]; if (x <= acc) return a; }
  return 'L';
}
const WT = (() => {
  const r = rng(20261229);
  const s = Array.from({ length: LEN }, () => drawFromBackground(r));
  [...MOTIF].forEach((a, k) => { s[MOTIF_AT + k] = a; });
  return s;
})();

/* similarity between amino acids: shared class + hydropathy proximity.
   A transparent stand-in for the substitution preferences a model learns. */
function similarity(a, b) {
  if (a === b) return 1;
  const sameClass = AA_CLASS[a] === AA_CLASS[b] ? 0.55 : 0;
  const dh = Math.abs((HYDRO[a] ?? 0) - (HYDRO[b] ?? 0)) / 9;
  return sameClass + 0.45 * (1 - dh);
}

/* per-position motif preference: sharp at the catalytic positions,
   softer at the spacer positions, background outside the motif. */
function motifPrior(i) {
  const k = i - MOTIF_AT;
  if (k < 0 || k >= MOTIF.length) return null;
  const cons = MOTIF[k];
  const sharp = SITE[k] ? 7.5 : 2.2;                 // nats of preference
  const p = {};
  let z = 0;
  for (const a of AAS) { const v = BG[a] * Math.exp(sharp * similarity(cons, a)); p[a] = v; z += v; }
  for (const a of AAS) p[a] /= z;
  return p;
}

/* "how much does the visible context look like a P-loop?" — 0…1.
   This is the one piece that makes the predictor contextual rather than a
   fixed table: break the motif and the confidence collapses. */
function contextSupport(seq, masked) {
  let hit = 0, maxv = 0;
  for (let k = 0; k < MOTIF.length; k++) {
    const i = MOTIF_AT + k;
    if (i === masked) continue;
    const w = SITE[k] ? 1.6 : 1;                       // the catalytic positions count for more
    maxv += w;
    hit += Math.max(0, (similarity(MOTIF[k], seq[i]) - 0.35) / 0.65) * w;
  }
  // normalised by what is visible, so an intact motif reads 100%
  return maxv ? Math.min(1, hit / maxv) : 0;
}

/* the predicted distribution at a masked position */
function predict(seq, i, { contextWeight = 1 } = {}) {
  const prior = motifPrior(i);
  const support = prior ? contextSupport(seq, i) * contextWeight : 0;
  const p = {};
  let z = 0;
  for (const a of AAS) {
    const v = prior ? Math.pow(BG[a], 1 - support) * Math.pow(prior[a], support) : BG[a];
    p[a] = v; z += v;
  }
  for (const a of AAS) p[a] /= z;
  return { p, support };
}
const surpriseOf = (seq, i, o) => -Math.log2(Math.max(1e-9, predict(seq, i, o).p[seq[i]]));

/* swap a sprite's texture and keep its aspect ratio correct */
function setLabel(sprite, text, opts = {}, size = 0.8) {
  const src = label(text, opts);
  sprite.material.map = src.material.map;
  sprite.material.needsUpdate = true;
  const im = sprite.material.map.image;
  sprite.scale.set(size * (im.width / im.height), size, 1);
}

/* ================================================================ page */
export default {
  title: 'Language models of life',
  lede: 'Hide one residue, predict it from the rest, repeat across hundreds of millions of sequences. No labels, no assays, no structures — and what falls out is a model that can rank mutations it has never been told anything about.',
  questions: ['Where does the training signal come from?', 'What is an embedding for?', 'Why is DNA hard to tokenise?', 'What can a likelihood not tell you?'],

  async render(root, ctx) {

    /* ================================================== 1. the turn */
    const s1 = el('section', { class: 'band' });
    const w1 = el('div', { class: 'wrap' });
    s1.append(w1);
    w1.append(el('div', { class: 'prose' },
      el('h2', { text: 'The labels were the bottleneck' }),
      el('p', { html: 'Every model in <a href="#/ml">Learning from sequence</a> needed someone to produce a <em>y</em>: a ChIP-seq peak, an expression value, a measured binding affinity. Labels of that kind are expensive, unevenly distributed across the genome and across species, and almost always fewer than the parameters you would like to fit. For twenty years that ceiling defined what sequence models could do.' }),
      el('p', { html: '<strong>Masked language modelling</strong> removes the ceiling by deleting the need for <em>y</em> altogether. Take a protein sequence, hide about 15% of its residues, and ask the network to reconstruct them from the residues that remain. The answer is already in the data, so the supervision is free and the training set is every sequence anyone has ever deposited. This is the same recipe BERT used on text, applied to a corpus that happens to be written in a twenty-letter alphabet.' }),
      el('p', { html: 'The reason it works on biology — and not merely the reason it is convenient — is that the corpus has already been filtered. A sequence in UniProt is a sequence that folded, functioned and was carried by something that lived long enough to be sampled. So the distribution the model is fitting is not "strings over 20 letters" but "strings that work". Learning <em>P(residue | context)</em> over that corpus means learning which positions a protein family cannot afford to change, which pairs of positions must change together, and which substitutions are interchangeable — the same information that <a href="#/alphafold">coevolution analysis</a> extracts from a multiple sequence alignment, except computed once across all of protein space instead of rebuilt per family from scratch.' }),
      el('p', { html: 'That difference matters in practice. An MSA has to be searched and built for every query, it dominates AlphaFold2\'s runtime, and for an orphan protein or a designed sequence there is nothing to align to. A language model has already absorbed the statistics and will answer in a single forward pass.' })));

    /* ================================= 2. masked-token predictor (3D) */
    const s2 = el('section', { class: 'band', style: 'padding-top:0' });
    const w2 = el('div', { class: 'wrap' });
    s2.append(w2);
    w2.append(el('div', { class: 'prose' },
      el('h3', { text: 'What a masked prediction looks like' }),
      el('p', { html: 'Mask a position inside a conserved motif and the distribution collapses onto one or two residues. Mask a position in the linker two residues away and it relaxes back to the background frequencies of the proteome. The width of that distribution <em>is</em> the model\'s estimate of how constrained the position is, and it is the quantity everything later in this chapter is built from.' })));

    const seq = WT.slice();
    let maskedI = 16, contextWeight = 1, showSurprise = true;
    const f1 = fig({
      title: 'Masking one residue in a P-loop',
      hint: 'click a tile, or use the slider · drag to orbit',
      aspect: '16/9',
      legend: [[CLASS_COLOR.hydrophobic, 'hydrophobic'], [CLASS_COLOR.aromatic, 'aromatic'], [CLASS_COLOR.polar, 'polar'],
      [CLASS_COLOR.acidic, 'acidic'], [CLASS_COLOR.basic, 'basic'], [CLASS_COLOR.special, 'G / P / C'],
      [PAL.accent2, 'masked position · its true residue'], ['#cfe0ea', 'predicted probability'],
      [PAL.accent, 'surprise under 1.2 bits'], [PAL.accent3, 'surprise 1.2–3 bits'], [PAL.warn, 'surprise over 3 bits']],
      note: 'A transparent stand-in, not a neural network. The distribution is computed from approximate Swiss-Prot background frequencies combined with a hand-built position-specific preference for the Walker A / P-loop consensus <span class="m">GxxxxGKS</span>, weighted by how much of that motif is still visible in the unmasked context. A real model learns an equivalent (and far richer) function from hundreds of millions of sequences with no motif ever being specified. The 28-residue window is constructed: the eight motif positions spell the consensus, the flanks were drawn from the background frequencies with a fixed seed.'
    });
    w2.append(f1.root);

    const out1 = readout();
    out1.setAttribute('style', 'flex:1 1 100%');

    let tiles = [], probBars = [], probLabels = [], footLabels = [], surpBars = [], maskRing = null;
    let scaleLabels = [], refit1 = null;
    const TW = 1.05, TGAP = 0.14, TSTEP = TW + TGAP;
    const ROW_W = LEN * TSTEP;
    const BAR_Y = -7.2, SURP_Y = 2.2, PSTEP = ROW_W / 21;

    function refresh1() {
      const { p, support } = predict(seq, maskedI, { contextWeight });
      const ranked = [...AAS].sort((a, b) => p[b] - p[a]);
      const pmax = p[ranked[0]];

      tiles.forEach((t, i) => {
        const a = seq[i];
        t.material.color.set(i === maskedI ? '#243040' : (CLASS_COLOR[AA_CLASS[a]] || PAL.ink3));
        t.material.emissiveIntensity = i === maskedI ? 0 : 0.07;
        setLabel(t.letter, i === maskedI ? '?' : a,
          { color: i === maskedI ? PAL.accent2 : '#061018', weight: 800 }, 0.78);
      });
      if (maskRing) maskRing.position.x = (maskedI - (LEN - 1) / 2) * TSTEP;

      // probability bars, in alphabetical order so the shape of the distribution is readable
      AAS.forEach((a, r) => {
        const bar = probBars[r], top = probLabels[r], foot = footLabels[r];
        const h = Math.max(0.03, (p[a] / pmax) * 5.0);
        bar.scale.set(PSTEP * 0.62, h, 0.8);
        bar.position.y = BAR_Y + h / 2;
        const isWT = a === seq[maskedI];
        const isTop = ranked.indexOf(a) < 4;
        bar.material.color.set(isWT ? PAL.accent2 : '#cfe0ea');
        bar.material.emissiveIntensity = isWT ? 0.5 : (isTop ? 0.3 : 0.05);
        setLabel(foot, a, { color: isWT ? PAL.accent2 : PAL.ink3, weight: 700 }, 0.62);
        top.visible = isTop || isWT;
        if (top.visible) {
          setLabel(top, `${(100 * p[a]).toFixed(0)}%`, { color: isWT ? PAL.accent2 : PAL.ink2, weight: 700 }, 0.6);
          top.position.y = BAR_Y + h + 0.5;
        }
      });

      // per-position surprise profile
      surpBars.forEach((b, i) => {
        b.visible = showSurprise;
        if (!showSurprise) return;
        const su = surpriseOf(seq, i, { contextWeight });
        const h = Math.max(0.03, (su / 4.4) * 2.2);
        b.scale.set(0.78, h, 0.78);
        b.position.y = SURP_Y + h / 2;
        b.material.color.set(su < 1.2 ? PAL.accent : su < 3 ? PAL.accent3 : PAL.warn);
      });

      scaleLabels.forEach(([l, f]) => setLabel(l, `${(100 * pmax * f).toFixed(0)}%`, { color: PAL.ink3 }, 0.56));

      const bits = -Math.log2(Math.max(1e-9, p[seq[maskedI]]));
      const inMotif = maskedI >= MOTIF_AT && maskedI < MOTIF_AT + MOTIF.length;
      out1.set(
        `masked position ${maskedI + 1} (${seq[maskedI]})${inMotif ? ' · inside the motif' : ' · flank'}\n` +
        `top call ${ranked[0]} at ${(100 * p[ranked[0]]).toFixed(0)}% · surprise ${bits.toFixed(2)} bits\n` +
        (inMotif
          ? `motif support from visible context ${(100 * support).toFixed(0)}%`
          : 'outside the motif · nothing to condition on, so this is the background distribution'));
    }

    makeViewer(ctx, f1.stage, {
      camera: [0, 0, 46], noPan: false,
      build(api) {
        const g = new THREE.Group();
        const tileGeo = new THREE.BoxGeometry(TW, TW, 0.3);
        const barGeo = new THREE.BoxGeometry(1, 1, 1);

        for (let i = 0; i < LEN; i++) {
          const m = new THREE.Mesh(tileGeo, mat('#243040', { rough: 0.4 }));
          m.position.set((i - (LEN - 1) / 2) * TSTEP, 0, 0);
          m.userData.i = i;
          const lt = label('A', { color: '#061018', weight: 800, size: 0.95 });
          lt.position.set(0, 0, 0.3);
          m.add(lt);
          m.letter = lt;
          tiles.push(m); g.add(m);
        }
        maskRing = new THREE.Mesh(
          new THREE.BoxGeometry(TW + 0.3, TW + 0.3, 0.9),
          new THREE.MeshBasicMaterial({ color: PAL.accent2, transparent: true, opacity: 0.2 }));
        g.add(maskRing);
        maskRing.add(new THREE.LineSegments(new THREE.EdgesGeometry(maskRing.geometry),
          new THREE.LineBasicMaterial({ color: PAL.accent2 })));

        for (let r = 0; r < 20; r++) {
          const x = (r - 9.5) * PSTEP;
          const b = new THREE.Mesh(barGeo, mat('#cfe0ea', { rough: 0.35 }));
          b.position.set(x, BAR_Y, 0);
          probBars.push(b); g.add(b);
          const l = label('0%', { color: PAL.ink2, weight: 700, size: 0.6 });
          l.position.set(x, BAR_Y, 0);
          probLabels.push(l); g.add(l);
          const ft = label('A', { color: PAL.ink3, weight: 700, size: 0.62 });
          ft.position.set(x, BAR_Y - 0.62, 0);
          footLabels.push(ft); g.add(ft);
        }
        for (let i = 0; i < LEN; i++) {
          const b = new THREE.Mesh(barGeo, mat(PAL.accent3, { rough: 0.4 }));
          b.position.set((i - (LEN - 1) / 2) * TSTEP, SURP_Y, 0);
          surpBars.push(b); g.add(b);
        }
        const axis = new THREE.Mesh(new THREE.BoxGeometry(ROW_W, 0.05, 0.05), mat('#2a3744', { flat: true }));
        axis.position.y = BAR_Y; g.add(axis);
        const cap = label('P(residue | the rest of the window)', { color: PAL.ink3, size: 0.72 });
        cap.position.set(0, BAR_Y - 1.6, 0); g.add(cap);
        /* a scale behind the bars: the bars are normalised to the top call,
           so without tick values their heights are only a ranking */
        for (let k = 1; k <= 4; k++) {
          const y = BAR_Y + (k / 4) * 5.0;
          const rule = new THREE.Mesh(new THREE.BoxGeometry(ROW_W, 0.035, 0.02),
            new THREE.MeshBasicMaterial({ color: 0x24313e, transparent: true, opacity: 0.8 }));
          rule.position.set(0, y, -0.5); g.add(rule);
          const tl = label('0%', { color: PAL.ink3, size: 0.56 });
          tl.center.set(1, 0.5);
          tl.position.set(-ROW_W / 2 - 0.4, y, 0);
          g.add(tl); scaleLabels.push([tl, k / 4]);
        }
        const cap2 = label('surprise per position (bits)', { color: PAL.ink3, size: 0.72 });
        cap2.position.set(0, SURP_Y + 3.1, 0); g.add(cap2);

        g.position.y = 1.8;
        api.scene.add(g);
        refresh1();

        // click to mask
        const ray = new THREE.Raycaster(), pt = new THREE.Vector2();
        const onDown = ev => {
          const r = f1.stage.getBoundingClientRect();
          pt.x = ((ev.clientX - r.left) / r.width) * 2 - 1;
          pt.y = -((ev.clientY - r.top) / r.height) * 2 + 1;
          ray.setFromCamera(pt, api.camera);
          const hit = ray.intersectObjects(tiles, false)[0];
          if (hit) { maskedI = hit.object.userData.i; posSlider.set(maskedI + 1); refresh1(); }
        };
        api.renderer.domElement.addEventListener('pointerdown', onDown);
        ctx.onCleanup(() => api.renderer?.domElement?.removeEventListener('pointerdown', onDown));

        api.hover(() => tiles, h => {
          const i = h.object.userData.i;
          return `position ${i + 1} · ${seq[i]} · ${surpriseOf(seq, i, { contextWeight }).toFixed(2)} bits`;
        });
        refit1 = refitter(api, g, 1.02);
      },
      tick(api, dt) { if (refit1) refit1(dt); }
    });

    const posSlider = slider({
      label: 'masked position', min: 1, max: LEN, step: 1, value: maskedI + 1,
      format: v => `${v} (${seq[v - 1]})`,
      oninput: v => { maskedI = v - 1; refresh1(); }
    });
    f1.controls.append(
      out1,
      posSlider,
      slider({
        label: 'context weight', min: 0, max: 1, step: 0.02, value: 1,
        format: v => v.toFixed(2),
        oninput: v => { contextWeight = v; refresh1(); }
      }),
      toggle({ label: 'surprise profile', value: true, onchange: v => { showSurprise = v; refresh1(); } }),
      el('div', { class: 'btn-row' },
        button('Break the motif', () => {
          // three substitutions in the visible context, away from the default masked lysine
          seq[MOTIF_AT] = 'W'; seq[MOTIF_AT + 3] = 'D'; seq[MOTIF_AT + 7] = 'P';
          posSlider.set(maskedI + 1); refresh1();
        }),
        button('Restore', () => { WT.forEach((a, i) => { seq[i] = a; }); posSlider.set(maskedI + 1); refresh1(); })));

    w2.append(el('div', { class: 'prose' },
      el('p', { html: 'Two things in that figure carry over to the real models. First, turning the context weight to zero leaves only the background frequencies, and the prediction becomes worthless — a masked language model is not a lookup table of amino-acid abundance, it is a conditional model, and almost all of its value is in the conditioning. Second, substituting three residues elsewhere in the motif roughly halves the support the visible context gives the motif, and the top call at a position you did not touch falls with it — from about 47% to about 35% on the default masked lysine — because the evidence that this window is a P-loop at all came from those other residues. That coupling between positions is coevolution, learned without ever building an alignment.' })));

    /* ================================================== 3. tokens, context */
    const s3 = el('section', { class: 'band', style: 'padding-top:0' });
    const w3 = el('div', { class: 'wrap' });
    s3.append(w3);
    w3.append(el('div', { class: 'prose' },
      el('h2', { text: 'Protein is easy to tokenise. DNA is not.' }),
      el('p', { html: 'Proteins come pre-tokenised: twenty amino acids make twenty tokens, each one chemically meaningful, and a 300-residue protein is a 300-token sequence — comfortably inside any transformer. This is why protein language models arrived first and still work best.' }),
      el('p', { html: 'DNA offers four letters, which is far too small a vocabulary to be informative per token, and sequences that are four to six orders of magnitude longer. Two bad options follow. Group bases into <strong>k-mers</strong> — DNABERT and the first Nucleotide Transformer both settled on 6-mers, a vocabulary of roughly 4,100 tokens — and you blur exactly the thing a variant-effect question is about. DNABERT\'s 6-mers overlap at stride one, so nothing gets shorter and a single substitution rewrites six adjacent tokens at once; the Nucleotide Transformer\'s are non-overlapping, which does cut the token count sixfold, but then one changed base swaps a whole token for an unrelated one. Either way single-base resolution is what you spend. Keep that resolution and you must instead find an architecture that survives sequences of 10<sup>5</sup>–10<sup>6</sup> tokens.' }),
      el('p', { html: 'The second path is where the interesting engineering is. <strong>Dilated convolutions</strong> grow the receptive field exponentially with depth at linear cost, which is how Basenji2 covered a 131,072-base window with convolutions alone; Enformer widened the input to 196,608 bases and spends a convolution tower with pooling on compressing it into 1,536 bins of 128 bp before any attention is applied. <strong>State-space and long-convolution operators</strong> — Hyena, Mamba and the StripedHyena stack behind Evo — scale close to linearly in length, which is how single-nucleotide models reach hundreds of kilobases (Evo\'s context is 131 kb, HyenaDNA\'s longest runs to a million tokens) and Evo 2 about a megabase. Attention is kept for the part that genuinely needs all-pairs reasoning, usually after the sequence has been pooled into bins. <a href="#/alphagenome">AlphaGenome</a> is built on exactly this compromise.' })));

    const f2 = fig({
      title: 'What a megabase costs',
      hint: 'drag the sliders',
      aspect: '16/9',
      legend: [[PAL.accent2, 'full attention  O(L²)'], [PAL.accent3, 'long convolution  O(L log L)'], [PAL.accent, 'convolution  O(L)'], [PAL.warn, 'your sequence length']],
      note: 'Relative cost per layer, normalised to 1 at L = 1,000, on log–log axes. These are the asymptotic scalings, not measured runtimes: real throughput also depends on constants, kernel fusion, memory bandwidth and hardware. The receptive-field panel is exact arithmetic for a stack of kernel-3 convolutions with dilation doubling each layer.'
    });
    w3.append(f2.root);
    let L = 196608, depth = 11;
    const out2 = readout();
    out2.setAttribute('style', 'flex:1 1 100%');
    const cv2 = canvas2d(ctx, f2.stage, (c, w, h) => {
      const padL = 60, padR = 14, padT = 26, padB = 58;
      const splitX = padL + (w - padL - padR) * 0.60;
      const gw = splitX - padL - 30, gh = h - padT - padB;
      const x0 = Math.log10(1e3), x1 = Math.log10(2e6);
      const y0 = Math.log10(0.5), y1 = Math.log10(5e6);
      const X = v => padL + ((Math.log10(v) - x0) / (x1 - x0)) * gw;
      const Y = v => padT + gh - ((Math.log10(Math.max(0.5, v)) - y0) / (y1 - y0)) * gh;
      c.font = "500 10px 'IBM Plex Mono', monospace";
      c.strokeStyle = '#1e2832'; c.lineWidth = 1;
      for (let e = 3; e <= 6; e++) {
        const px = X(Math.pow(10, e));
        c.beginPath(); c.moveTo(px, padT); c.lineTo(px, padT + gh); c.stroke();
        c.fillStyle = PAL.ink3; c.textAlign = 'center';
        c.fillText(`10${['\u00b3', '\u2074', '\u2075', '\u2076'][e - 3]}`, px, padT + gh + 15);
      }
      for (const e of [0, 2, 4, 6]) {
        const py = Y(Math.pow(10, e));
        c.beginPath(); c.moveTo(padL, py); c.lineTo(padL + gw, py); c.stroke();
        c.fillStyle = PAL.ink3; c.textAlign = 'right';
        c.fillText(e === 0 ? '1\u00d7' : `10${['', '', '\u00b2', '', '\u2074', '', '\u2076'][e]}\u00d7`, padL - 6, py + 3);
      }
      c.fillStyle = PAL.ink3; c.textAlign = 'center';
      c.fillText('sequence length L (bases)', padL + gw / 2, padT + gh + 31);
      c.textAlign = 'left'; c.fillStyle = PAL.ink2; c.font = "600 10.5px Inter, sans-serif";
      c.fillText('relative cost per layer', padL, padT - 10);
      const curves = [
        [PAL.accent2, v => Math.pow(v / 1e3, 2), 'O(L\u00b2)'],
        [PAL.accent3, v => (v * Math.log2(v)) / (1e3 * Math.log2(1e3)), 'O(L log L)'],
        [PAL.accent, v => v / 1e3, 'O(L)']
      ];
      curves.forEach(([col, f]) => {
        c.strokeStyle = col; c.lineWidth = 2; c.beginPath();
        for (let i = 0; i <= 120; i++) {
          const v = Math.pow(10, x0 + (x1 - x0) * i / 120);
          const px = X(v), py = Y(f(v));
          i ? c.lineTo(px, py) : c.moveTo(px, py);
        }
        c.stroke();
      });
      /* name each curve where it ends, so the three slopes are readable
         without crossing back to the legend */
      c.font = "600 10.5px 'IBM Plex Mono', monospace"; c.textAlign = 'right';
      curves.forEach(([col, f, tag], k) => {
        const v = Math.pow(10, x1);
        const py = Math.max(padT + 9, Math.min(padT + gh - 2, Y(f(v))));
        c.fillStyle = col; c.fillText(tag, padL + gw - 3, py + (k === 2 ? 14 : -6));
      });
      const lx = X(L);
      c.strokeStyle = PAL.warn; c.setLineDash([4, 4]); c.lineWidth = 1.5;
      c.beginPath(); c.moveTo(lx, padT + 2); c.lineTo(lx, padT + gh); c.stroke(); c.setLineDash([]);
      c.fillStyle = PAL.warn; c.font = "600 10px 'IBM Plex Mono', monospace";
      c.textAlign = lx > padL + gw * 0.7 ? 'right' : 'left';
      c.fillText('your L', lx + (lx > padL + gw * 0.7 ? -4 : 4), padT + 8);

      // right panel: receptive field vs depth
      const rx = splitX + 40, rw = w - padR - rx;
      c.fillStyle = PAL.ink2; c.font = "600 10.5px Inter, sans-serif"; c.textAlign = 'left';
      c.fillText('receptive field of a conv stack', splitX + 6, padT - 10);
      const rf = d => 1 + 2 * (Math.pow(2, d) - 1);
      const plain = d => 1 + 2 * d;
      const maxD = 16;
      const ry0 = padT, rgh = gh - 4;
      const RY = v => ry0 + rgh - (Math.log10(Math.max(1, v)) / Math.log10(2e6)) * rgh;
      const RX = d => rx + (d / maxD) * rw;
      c.font = "500 10px 'IBM Plex Mono', monospace";
      c.strokeStyle = '#1e2832';
      for (const e of [0, 2, 4, 6]) {
        const py = RY(Math.pow(10, e));
        c.beginPath(); c.moveTo(rx, py); c.lineTo(rx + rw, py); c.stroke();
        c.fillStyle = PAL.ink3; c.textAlign = 'right';
        c.fillText(e === 0 ? '1 bp' : `10${['', '', '\u00b2', '', '\u2074', '', '\u2076'][e]}`, rx - 6, py + 3);
      }
      /* depth axis: without ticks the horizontal position means nothing */
      c.strokeStyle = '#1e2832';
      c.beginPath(); c.moveTo(rx, ry0 + rgh); c.lineTo(rx + rw, ry0 + rgh); c.stroke();
      c.textAlign = 'center'; c.fillStyle = PAL.ink3;
      c.font = "500 10px 'IBM Plex Mono', monospace";
      for (let d = 2; d <= maxD; d += 2) {
        const px = RX(d);
        c.strokeStyle = '#2a3744';
        c.beginPath(); c.moveTo(px, ry0 + rgh); c.lineTo(px, ry0 + rgh + 4); c.stroke();
        c.fillText(String(d), px, ry0 + rgh + 15);
      }
      [[PAL.accent, rf, 'dilated'], ['#73848f', plain, 'plain']].forEach(([col, f, tag]) => {
        c.strokeStyle = col; c.lineWidth = 2; c.beginPath();
        for (let d = 1; d <= maxD; d++) { const px = RX(d), py = RY(f(d)); d === 1 ? c.moveTo(px, py) : c.lineTo(px, py); }
        c.stroke();
        c.fillStyle = col; c.textAlign = 'right';
        c.font = "600 10.5px 'IBM Plex Mono', monospace";
        c.fillText(tag, RX(maxD) - 2, RY(f(maxD)) - 7);
      });
      const dx = RX(depth);
      c.fillStyle = PAL.accent; c.beginPath(); c.arc(dx, RY(rf(depth)), 4, 0, 7); c.fill();
      c.fillStyle = PAL.ink2; c.textAlign = 'center';
      c.font = "600 10.5px Inter, sans-serif";
      c.fillText('layers in the stack', rx + rw / 2, ry0 + rgh + 31);
      c.textAlign = 'center';
      c.font = "500 10px 'IBM Plex Mono', monospace";
      c.fillStyle = PAL.accent;
      c.fillText(`depth ${depth}: dilated ${rf(depth).toLocaleString()} bp \u00b7 plain ${plain(depth)} bp`,
        rx + rw / 2, ry0 + rgh + 45);
    });
    function refresh2() {
      const pairs = L * L;
      const binned = Math.round(L / 128);
      out2.set(
        `L = ${L.toLocaleString()} bases\n` +
        `full attention at base resolution ≈ ${pairs.toExponential(1)} pairwise scores\n` +
        `pooled to ${binned.toLocaleString()} bins of 128 bp ≈ ${(binned * binned).toExponential(1)}`);
      cv2.render();
    }
    f2.controls.append(
      out2,
      slider({
        label: 'sequence length', min: 3, max: 6.3, step: 0.05, value: Math.log10(196608),
        format: v => Math.round(Math.pow(10, v)).toLocaleString() + ' bp',
        oninput: v => { L = Math.round(Math.pow(10, v)); refresh2(); }
      }),
      slider({
        label: 'conv stack depth', min: 1, max: 16, step: 1, value: 11,
        format: v => `${v} layers`,
        oninput: v => { depth = v; refresh2(); }
      }),
      el('div', { class: 'btn-row' },
        button('Enformer window (196 kb)', () => { L = 196608; depth = 11; syncSliders(); }),
        button('A gene (20 kb)', () => { L = 20000; depth = 11; syncSliders(); }),
        button('A chromosome arm (1 Mb)', () => { L = 1000000; depth = 14; syncSliders(); })));
    function syncSliders() {
      f2.controls.children[1].set(Math.log10(L));
      f2.controls.children[2].set(depth);
      refresh2();
    }
    refresh2();

    /* ================================================== 4. embeddings */
    const s4 = el('section', { class: 'band', style: 'padding-top:0' });
    const w4 = el('div', { class: 'wrap' });
    s4.append(w4);
    w4.append(el('div', { class: 'prose' },
      el('h2', { text: 'The by-product that turned out to be the point' }),
      el('p', { html: 'Nobody needs a model that fills in missing amino acids. What people wanted was the <strong>embedding</strong>: the vector the network holds internally at each position on the way to making that prediction. A per-residue embedding is a few hundred to a few thousand numbers summarising what the model thinks that residue is doing in that context; averaging over the sequence gives a single vector for the whole protein.' }),
      el('p', { html: 'Those vectors turn out to be a general-purpose representation. A <em>linear probe</em> — logistic regression on frozen embeddings — recovers secondary structure, subcellular localisation, enzyme class and contact maps well enough to be a serious baseline, which tells you the information was already there and the downstream head is only reading it out. Nearest neighbours in embedding space find homologues below the <strong>twilight zone</strong>, the roughly 25–30% sequence identity floor where pairwise alignment stops being able to distinguish real relatives from noise. And because the embedding is fixed-size, a few thousand labelled examples are enough to fit a useful head for a property that would need millions of examples to learn from raw sequence.' }),
      el('p', { html: 'The families are real and worth knowing by name: <span class="m">ESM-1b</span> (650M parameters) and <span class="m">ESM-2</span> (a ladder from 8M to 15B parameters) from the Meta team; <span class="m">ESM-3</span>, from EvolutionaryScale, which is generative and reasons jointly over sequence, structure and function tracks, at up to 98B parameters; <span class="m">ProtTrans</span>; <span class="m">ProGen</span> for generating new sequences rather than scoring existing ones. On the nucleotide side, <span class="m">DNABERT</span>, the <span class="m">Nucleotide Transformer</span> series, <span class="m">HyenaDNA</span> and <span class="m">Evo</span>. The ESM Metagenomic Atlas — over 600 million predicted structures for sequences with no close relatives in the PDB — exists because a single-sequence model is cheap enough to run on all of them.' })));

    /* ---- simulated families, real features, real PCA, real identities ---- */
    const FAMS = [
      { name: 'α-helical bundle', motif: 'LEELLKKLEELLKK', at: 22, bias: { L: 3.2, E: 2.6, K: 2.4, A: 1.8 }, col: PAL.accent },
      { name: 'β-barrel', motif: 'VTVSVGYTVNVSV', at: 48, bias: { V: 4.2, T: 3.6, S: 3.0, Y: 2.4, G: 2.0 }, col: PAL.accent3 },
      { name: 'P-loop NTPase', motif: 'GAGGVGKS', at: 34, bias: { G: 4.0, D: 2.6, I: 2.4, R: 2.2, P: 2.0 }, col: PAL.warn },
      { name: 'Zn finger', motif: 'YKCHECGKAFSQ', at: 18, bias: { C: 6.0, H: 3.4, K: 2.2, R: 2.0 }, col: '#c678ff' }
    ];
    const NPER = 42;
    /* one ancestor per family, then members derived by substituting at a
       per-sequence divergence level — so within-family identity is real,
       spans a wide range, and reaches well below the twilight zone. */
    const POP = (() => {
      const r = rng(991);
      const out = [];
      FAMS.forEach((fam, fi) => {
        const w = {};
        let z = 0;
        for (const a of AAS) { w[a] = BG[a] * (fam.bias[a] || 1); z += w[a]; }
        for (const a of AAS) w[a] /= z;
        const pick = () => { const x = r(); let acc = 0; for (const a of AAS) { acc += w[a]; if (x <= acc) return a; } return 'L'; };
        const ANC_N = 150;
        const anc = Array.from({ length: ANC_N }, pick);
        [...fam.motif].forEach((a, i) => { anc[fam.at + i] = a; });
        for (let k = 0; k < NPER; k++) {
          const div = 0.22 + 0.72 * r();
          const s2 = anc.slice();
          for (let i = 0; i < ANC_N; i++) {
            const inMotif = i >= fam.at && i < fam.at + fam.motif.length;
            if (r() < div * (inMotif ? 0.3 : 1)) s2[i] = pick();
          }
          const trimL = Math.floor(r() * 14), trimR = Math.floor(r() * 26);
          out.push({ fam: fi, seq: s2.slice(trimL, ANC_N - trimR).join(''), div });
        }
      });
      return out;
    })();

    function featuresOf(s) {
      const n = s.length, cnt = Object.fromEntries(AAS.map(a => [a, 0]));
      let hyd = 0, chg = 0;
      for (const a of s) { if (cnt[a] !== undefined) cnt[a]++; hyd += HYDRO[a] ?? 0; chg += CHARGE[a] ?? 0; }
      return [...AAS.map(a => cnt[a] / n), hyd / n / 4.5, chg / n * 4, (n - 135) / 50];
    }
    /* principal components by power iteration with deflation */
    function pca3(rows) {
      const d = rows[0].length, m = new Array(d).fill(0), sd = new Array(d).fill(0);
      rows.forEach(v => v.forEach((x, j) => { m[j] += x / rows.length; }));
      rows.forEach(v => v.forEach((x, j) => { sd[j] += (x - m[j]) ** 2 / rows.length; }));
      // standardise so a rare-but-diagnostic residue does not dominate by raw variance
      const X = rows.map(v => v.map((x, j) => (x - m[j]) / (Math.sqrt(sd[j]) || 1)));
      const comps = [];
      for (let k = 0; k < 3; k++) {
        let v = Array.from({ length: d }, (_, i) => Math.sin(i * 7.1 + k * 3.3));
        for (let it = 0; it < 90; it++) {
          const u = new Array(d).fill(0);
          for (const row of X) {
            let dot = 0;
            for (let j = 0; j < d; j++) dot += row[j] * v[j];
            for (let j = 0; j < d; j++) u[j] += row[j] * dot;
          }
          comps.forEach(cv => { let dp = 0; for (let j = 0; j < d; j++) dp += u[j] * cv[j]; for (let j = 0; j < d; j++) u[j] -= dp * cv[j]; });
          const nrm = Math.hypot(...u) || 1;
          v = u.map(x => x / nrm);
        }
        comps.push(v);
      }
      return X.map(row => comps.map(cv => { let s = 0; for (let j = 0; j < row.length; j++) s += row[j] * cv[j]; return s; }));
    }
    const FEATS = POP.map(p => featuresOf(p.seq));
    const COORDS = (() => {
      const pts = pca3(FEATS);
      const radii = pts.map(p => Math.hypot(...p)).sort((a, b) => a - b);
      const r95 = radii[Math.floor(radii.length * 0.95)] || 1;
      return pts.map(p => p.map(v => (v / r95) * 9.5));
    })();
    /* ungapped identity at the best offset — not a real alignment, but honest arithmetic */
    function identity(a, b) {
      let best = 0;
      const span = Math.min(a.length, b.length);
      for (let off = -24; off <= 24; off += 3) {
        let hit = 0, n = 0;
        for (let i = 0; i < span; i++) {
          const j = i + off;
          if (j < 0 || j >= b.length) continue;
          n++; if (a[i] === b[j]) hit++;
        }
        if (n > 60) best = Math.max(best, hit / n);
      }
      return best;
    }

    const f3 = fig({
      title: 'Sequence space, projected',
      hint: 'click a point · drag to orbit',
      aspect: '16/9',
      legend: FAMS.map(f => [f.col, f.name]).concat([
        [PAL.ink, 'selected sequence'], ['#cfe0ea', 'link to a neighbour in the same family'],
        [PAL.accent2, 'link to a neighbour in another family']]),
      note: 'The 168 sequences are <em>simulated</em>, with a fixed seed: four families, each one an ancestral sequence from which 42 descendants are derived by substituting at a per-sequence divergence level, more slowly inside the family motif, then trimming the ends. Everything after that is real computation on those strings — a 23-dimensional composition, hydropathy, charge and length feature vector, standardised; three principal components found here by power iteration; and ungapped percent identity at the best of 17 offsets, which is an approximation, not a true alignment. The representation is deliberately crude and alignment-free. A trained model\'s embedding is learned rather than hand-built, has hundreds of dimensions, and recovers relationships this one misses.'
    });
    w4.append(f3.root);
    const out3 = readout();
    out3.setAttribute('style', 'flex:1 1 100%');
    let colorBy = 'family', sel = 0, kNN = 8, showLinks = true, twilightOnly = false;
    let pointMeshes = [], linkGroup = null, scene3 = null, refit3 = null, groupAll3 = null, selHalo = null;

    function colorFor(i) {
      const p = POP[i];
      if (colorBy === 'family') return new THREE.Color(FAMS[p.fam].col);
      if (colorBy === 'length') {
        const t = (p.seq.length - 110) / 50;
        return new THREE.Color().lerpColors(new THREE.Color(PAL.accent3), new THREE.Color(PAL.warn), Math.min(1, Math.max(0, t)));
      }
      const h = [...p.seq].reduce((s, a) => s + (HYDRO[a] ?? 0), 0) / p.seq.length;
      const t = (h + 1.2) / 2.4;
      return new THREE.Color().lerpColors(new THREE.Color('#3d8bff'), new THREE.Color('#ffb02e'), Math.min(1, Math.max(0, t)));
    }
    function refresh3() {
      const near = COORDS.map((p, i) => ({ i, d: Math.hypot(p[0] - COORDS[sel][0], p[1] - COORDS[sel][1], p[2] - COORDS[sel][2]) }))
        .filter(x => x.i !== sel).sort((a, b) => a.d - b.d).slice(0, kNN);
      const ids = near.map(x => identity(POP[sel].seq, POP[x.i].seq));
      const nbr = new Map(near.map((x, n) => [x.i, { same: POP[x.i].fam === POP[sel].fam, id: ids[n] }]));

      pointMeshes.forEach((m, i) => {
        const hit = showLinks ? nbr.get(i) : null;
        const keep = !hit || !twilightOnly || (hit.id < 0.25 && hit.same);
        /* neighbours keep their family colour and gain size and glow; the
           same/other-family distinction is carried by the link, so no
           highlight colour has to compete with a family colour */
        /* focus and context: the clusters are tight, so the selected point
           and its links are inside a crowd. Fading everything else is the
           only way they can be seen at all. */
        if (i === sel) {
          m.material.color.set(PAL.ink);
          m.material.emissive.set(PAL.ink);
          m.material.opacity = 1;
          m.scale.setScalar(2.4); m.material.emissiveIntensity = 0.9;
        } else if (hit && keep) {
          m.material.color.copy(colorFor(i));
          m.material.emissive.copy(colorFor(i));
          m.material.opacity = 1;
          m.scale.setScalar(1.8); m.material.emissiveIntensity = 0.55;
        } else {
          m.material.color.copy(colorFor(i));
          m.material.emissive.copy(colorFor(i));
          m.material.opacity = showLinks ? 0.4 : 1;
          m.scale.setScalar(1); m.material.emissiveIntensity = 0.08;
        }
      });

      if (linkGroup) {
        /* solid capsules, not THREE.Line: a one-pixel line disappears under
           the tone mapping and at any distance, and reads as nothing at all */
        linkGroup.children.slice().forEach(o => { o.geometry.dispose(); linkGroup.remove(o); });
        if (showLinks) {
          const a = new THREE.Vector3(...COORDS[sel]);
          near.forEach((x, n) => {
            if (twilightOnly && !(ids[n] < 0.25 && POP[x.i].fam === POP[sel].fam)) return;
            const b = new THREE.Vector3(...COORDS[x.i]);
            const dir = new THREE.Vector3().subVectors(b, a);
            const len = Math.max(0.05, dir.length());
            const same = POP[x.i].fam === POP[sel].fam;
            const m = new THREE.Mesh(
              new THREE.CapsuleGeometry(0.17, len, 4, 12),
              mat(same ? '#cfe0ea' : PAL.accent2, {
                rough: 0.35, metal: 0.05, emissive: same ? '#cfe0ea' : PAL.accent2,
                emissiveIntensity: 0.75
              }));
            m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.clone().normalize());
            m.position.copy(a).add(b).multiplyScalar(0.5);
            linkGroup.add(m);
          });
        }
      }

      if (selHalo) { selHalo.position.set(...COORDS[sel]); selHalo.visible = true; }

      const same = near.filter(x => POP[x.i].fam === POP[sel].fam).length;
      const lo = Math.min(...ids), hi = Math.max(...ids);
      out3.set(showLinks
        ? `selected #${sel + 1} · ${FAMS[POP[sel].fam].name} · ${POP[sel].seq.length} aa\n` +
        `${same} of its ${kNN} nearest neighbours share its family\n` +
        `their sequence identity to it: ${(100 * lo).toFixed(0)}–${(100 * hi).toFixed(0)}%` +
        `${hi < 0.25 ? ' — all below the twilight zone' : ''}`
        : `selected #${sel + 1} · ${FAMS[POP[sel].fam].name} · ${POP[sel].seq.length} aa`);
    }

    makeViewer(ctx, f3.stage, {
      camera: [0, 0, 40], autoRotate: true, autoRotateSpeed: 0.35,
      build(api) {
        scene3 = api.scene;
        /* everything framable goes in one group: fitting api.scene would
           include the viewer's gradient backdrop and frame nothing useful */
        groupAll3 = new THREE.Group();
        api.scene.add(groupAll3);
        const geo = new THREE.SphereGeometry(0.34, 18, 14);
        COORDS.forEach((p, i) => {
          const m = new THREE.Mesh(geo, mat(FAMS[POP[i].fam].col, {
            rough: 0.26, metal: 0.04, physical: true, clearcoat: 0.5,
            emissive: FAMS[POP[i].fam].col, emissiveIntensity: 0.1,
            transparent: true, opacity: 1
          }));
          m.position.set(...p);
          m.userData.i = i;
          pointMeshes.push(m); groupAll3.add(m);
        });
        linkGroup = new THREE.Group(); groupAll3.add(linkGroup);
        selHalo = glowSprite(PAL.ink, 3.4); groupAll3.add(selHalo);
        /* a corner triad, so "projected" is visibly three axes and not a
           picture with arbitrary orientation */
        const triad = new THREE.Group();
        const o = new THREE.Vector3(-11.5, -10.5, 0);
        [['PC1', new THREE.Vector3(1, 0, 0)], ['PC2', new THREE.Vector3(0, 1, 0)], ['PC3', new THREE.Vector3(0, 0, 1)]]
          .forEach(([nm, dir]) => {
            const arm = new THREE.Mesh(new THREE.CapsuleGeometry(0.08, 3.4, 4, 8),
              mat('#44566a', { rough: 0.6, env: 0.4 }));
            arm.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir);
            arm.position.copy(o).addScaledVector(dir, 1.7);
            triad.add(arm);
            const l = label(nm, { color: PAL.ink3, size: 1.0 });
            l.position.copy(o).addScaledVector(dir, 4.2);
            triad.add(l);
          });
        groupAll3.add(triad);
        refresh3();
        const ray = new THREE.Raycaster(), pt = new THREE.Vector2();
        const onDown = ev => {
          const r = f3.stage.getBoundingClientRect();
          pt.x = ((ev.clientX - r.left) / r.width) * 2 - 1;
          pt.y = -((ev.clientY - r.top) / r.height) * 2 + 1;
          ray.setFromCamera(pt, api.camera);
          const hit = ray.intersectObjects(pointMeshes, false)[0];
          if (hit) { sel = hit.object.userData.i; refresh3(); }
        };
        api.renderer.domElement.addEventListener('pointerdown', onDown);
        ctx.onCleanup(() => api.renderer?.domElement?.removeEventListener('pointerdown', onDown));
        api.hover(() => pointMeshes, h => {
          const i = h.object.userData.i;
          return `#${i + 1} · ${FAMS[POP[i].fam].name} · ${POP[i].seq.length} aa`;
        });
        refit3 = refitter(api, groupAll3, 1.03);
      },
      tick(api, dt) { if (refit3) refit3(dt); }
    });
    f3.controls.append(
      out3,
      segmented({ label: 'colour by', options: [['family', 'family'], ['length', 'length'], ['hydro', 'hydropathy']], value: 'family', onchange: v => { colorBy = v; refresh3(); } }),
      slider({ label: 'neighbours (k)', min: 2, max: 16, step: 1, value: 8, format: v => String(v), oninput: v => { kNN = v; refresh3(); } }),
      toggle({ label: 'neighbour links', value: true, onchange: v => { showLinks = v; refresh3(); } }),
      toggle({ label: 'twilight-zone pairs only', value: false, onchange: v => { twilightOnly = v; refresh3(); } }));

    /* ================================================== 5. zero-shot */
    const s5 = el('section', { class: 'band', style: 'padding-top:0' });
    const w5 = el('div', { class: 'wrap' });
    s5.append(w5);
    w5.append(el('div', { class: 'prose' },
      el('h2', { text: 'Scoring a mutation without running an experiment' }),
      el('p', { html: 'Here is the move that made these models matter clinically. Mask position <em>i</em>, read off the distribution, and take the log-likelihood ratio of the mutant against the wild type: <span class="m">log P(x<sub>i</sub> = mut) − log P(x<sub>i</sub> = wt)</span>. A strongly negative score means the model finds the mutant residue implausible in that context. No experimental measurement enters anywhere, which is why this is called <strong>zero-shot</strong> variant effect prediction.' }),
      el('p', { html: 'It works because the likelihood is a proxy for evolutionary tolerance. If a position has been invariant across a billion years of divergence, something was removing the alternatives, and the model has learned that. Across <a href="#/variation">ProteinGym</a>-style benchmarks — more than 200 deep mutational scanning assays covering millions of individual mutants — the best zero-shot protein language models reach Spearman correlations against the measured fitness of roughly 0.4–0.5 on average. That is a genuinely useful ranking from a model that saw no data, and it is also nowhere near a measurement: alignment-based methods still win on families with deep MSAs, and any supervision at all, even a few hundred assayed mutants, beats zero-shot comfortably.' }),
      el('p', { html: 'Two hybrids are worth naming. <strong>EVE</strong> fits a generative model to a single family\'s alignment and was shown to classify clinical variants competitively with the models used in practice. <strong>AlphaMissense</strong> combines an AlphaFold-derived structural backbone with a language-model objective and assigned a score to essentially all ~71 million possible human missense substitutions, giving a confident label to about 89% of them — roughly 32% likely pathogenic, 57% likely benign. Those are predictions and were published as such: the authors are explicit that they are not diagnoses, and clinical guidelines treat computational evidence as supporting, never decisive.' })));

    const f4 = fig({
      title: 'A substitution matrix for one window',
      hint: 'hover the cells',
      aspect: '16/9',
      legend: [[PAL.accent2, 'under −2.5 bits'], ['#8e3d63', '−2.5 to −1'], ['#1d6b62', '−1 to −0.25'], [PAL.accent, 'above −0.25 bits'], [PAL.ink, 'wild type']],
      note: 'All 20 substitutions at all 28 positions of the constructed P-loop window, scored as log₂ P(mutant) − log₂ P(wild type) under the same hand-built stand-in used in the first figure — a conservation-and-chemistry model written in this file, <em>not</em> a trained language model and <em>not</em> a measurement. Real deep mutational scanning heatmaps look like this but are produced by making every variant in the lab, competing them in a pooled assay and sequencing the survivors (see <a href="#/sequencing">Reading DNA</a>). The near-uniform tryptophan and cysteine rows are not a bug: those residues are rare in the background distribution, so a likelihood ratio scores them negatively almost everywhere. Real zero-shot scores carry the same bias.'
    });
    w5.append(f4.root);
    const out4 = readout();
    out4.setAttribute('style', 'flex:1 1 100%');
    let cwt = 1, showWT = true, cutoff = -2;
    const scores = [];
    function computeScores() {
      scores.length = 0;
      for (let i = 0; i < LEN; i++) {
        const { p } = predict(WT, i, { contextWeight: cwt });
        const wt = Math.max(1e-9, p[WT[i]]);
        scores.push(AAS.map(a => Math.log2(Math.max(1e-9, p[a]) / wt)));
      }
    }
    computeScores();
    const geom = { ox: 0, oy: 0, cw: 0, ch: 0 };
    const cv4 = canvas2d(ctx, f4.stage, (c, w, h) => {
      const padL = 30, padR = 14, padT = 26, padB = 56;
      const cw = (w - padL - padR) / LEN, ch = (h - padT - padB) / 20;
      Object.assign(geom, { ox: padL, oy: padT, cw, ch });
      for (let i = 0; i < LEN; i++) for (let r = 0; r < 20; r++) {
        const s = scores[i][r];
        const isWT = AAS[r] === WT[i];
        let col;
        if (isWT && showWT) col = '#e8eef4';
        /* a diverging ramp that is monotonic in severity: bright teal for
           tolerated, through a dark neutral, to bright pink for lethal. The
           old middle step was a purple that read lighter than its neighbours. */
        else if (s >= -0.25) col = '#2ee6c2';
        else if (s >= -1) col = '#1d6b62';
        else if (s >= -2.5) col = '#8e3d63';
        else col = '#ff4fa3';
        c.fillStyle = col;
        c.globalAlpha = (!isWT && s < cutoff) ? 1 : (isWT ? 1 : 0.55);
        c.fillRect(padL + i * cw, padT + r * ch, Math.max(1, cw - 0.6), Math.max(1, ch - 0.6));
      }
      c.globalAlpha = 1;
      c.font = "500 9px 'IBM Plex Mono', monospace"; c.fillStyle = PAL.ink3; c.textAlign = 'right';
      AAS.forEach((a, r) => c.fillText(a, padL - 4, padT + r * ch + ch * 0.75));
      c.textAlign = 'center';
      for (let i = 0; i < LEN; i++) {
        const inM = i >= MOTIF_AT && i < MOTIF_AT + MOTIF.length;
        const site = inM && SITE[i - MOTIF_AT];
        c.fillStyle = site ? PAL.accent : inM ? PAL.ink2 : PAL.ink3;
        c.fillText(WT[i], padL + i * cw + cw / 2, padT + 20 * ch + 12);
        if (site) {
          c.fillStyle = PAL.accent;
          c.fillRect(padL + i * cw, padT + 20 * ch + 16, Math.max(1, cw - 0.6), 2);
        }
      }
      c.fillStyle = PAL.ink3; c.font = "500 10.5px 'IBM Plex Mono', monospace";
      c.fillText('wild-type sequence · teal underline = catalytic P-loop position', padL + (w - padL - padR) / 2, h - 22);
      /* position numbers every five residues, and the cutoff spelled out */
      c.font = "500 9px 'IBM Plex Mono', monospace"; c.fillStyle = '#5c6b78';
      for (let i = 4; i < LEN; i += 5) c.fillText(String(i + 1), padL + i * cw + cw / 2, h - 8);
      c.textAlign = 'left'; c.fillStyle = PAL.ink2; c.font = "600 10.5px Inter, sans-serif";
      c.fillText('substituted residue  ×  position in the window', padL, 13);
      c.textAlign = 'right'; c.fillStyle = PAL.ink3; c.font = "500 10px 'IBM Plex Mono', monospace";
      c.fillText(`cells at full opacity score below the ${cutoff.toFixed(1)} bit cutoff`, w - padR, 13);
    });

    function callFrac() {
      let n = 0, bad = 0;
      for (let i = 0; i < LEN; i++) for (let r = 0; r < 20; r++) {
        if (AAS[r] === WT[i]) continue;
        n++; if (scores[i][r] < cutoff) bad++;
      }
      return [bad, n];
    }
    function refresh4() {
      computeScores();
      const [bad, n] = callFrac();
      out4.set(`cutoff ${cutoff.toFixed(1)} bits → ${bad} of ${n} substitutions called deleterious (${(100 * bad / n).toFixed(0)}%)\nhover a cell for its score`);
      cv4.render();
    }
    const onMove4 = ev => {
      const r = cv4.canvas.getBoundingClientRect();
      const i = Math.floor((ev.clientX - r.left - geom.ox) / geom.cw);
      const row = Math.floor((ev.clientY - r.top - geom.oy) / geom.ch);
      if (i < 0 || i >= LEN || row < 0 || row >= 20) return;
      const s = scores[i][row];
      out4.set(`${WT[i]}${i + 1}${AAS[row]} · ${s >= 0 ? '+' : ''}${s.toFixed(2)} bits` +
        `${AAS[row] === WT[i] ? ' (wild type)' : ''}\n` +
        `${(i >= MOTIF_AT && i < MOTIF_AT + MOTIF.length) ? (SITE[i - MOTIF_AT] ? 'catalytic P-loop position' : 'P-loop spacer position') : 'flanking position'}`);
    };
    cv4.canvas.addEventListener('pointermove', onMove4);
    ctx.onCleanup(() => cv4.canvas.removeEventListener('pointermove', onMove4));
    f4.controls.append(
      out4,
      slider({ label: 'context weight', min: 0, max: 1, step: 0.02, value: 1, format: v => v.toFixed(2), oninput: v => { cwt = v; refresh4(); } }),
      slider({ label: 'deleterious cutoff', min: -6, max: 0, step: 0.1, value: -2, format: v => `${v.toFixed(1)} bits`, oninput: v => { cutoff = v; refresh4(); } }),
      toggle({ label: 'mark wild type', value: true, onchange: v => { showWT = v; cv4.render(); } }));
    refresh4();

    w5.append(el('div', { class: 'prose' },
      el('p', { html: 'Two artefacts in that matrix are worth naming because they survive into the real thing. The tryptophan and cysteine rows are depleted almost everywhere, simply because those residues are rare in the background distribution and a likelihood ratio therefore punishes them regardless of position — a known bias of zero-shot scoring that benchmarks correct for by ranking within a position rather than across the whole protein. And the flanking positions score <em>positive</em> for common residues such as leucine and alanine, which is not a prediction that the mutation is beneficial, only that the model has no opinion and the background frequencies are doing the talking.' }),
      el('p', { html: 'Notice what the cutoff slider does. The scores are a continuous ranking, and turning them into a binary call requires a threshold that the model cannot supply — move it across its range here and the fraction of substitutions labelled deleterious swings from about one in eight to three in four. Every published "fraction of variants predicted pathogenic" figure carries a threshold chosen against some reference set, and the choice is doing a lot of the work.' }),
      el('h3', { text: 'Structure from sequence alone' }),
      el('p', { html: '<strong>ESMFold</strong> is the same idea pointed at folding: replace AlphaFold2\'s MSA stack with a language-model embedding of the single query sequence and keep a structure module on top. It is roughly an order of magnitude faster end to end — much more than that on short sequences, because no database search happens at all — and it is somewhat less accurate, with the gap widest on exactly the targets where a deep alignment would have helped. For one protein you want AlphaFold. For six hundred million metagenomic proteins, nothing else was going to finish.' })));

    s5.append(el('div', { class: 'wrap' },
      el('div', { class: 'callout warn' },
        el('h4', { text: 'What a likelihood does not know' }),
        el('p', { html: 'It conflates "rare in evolution" with "harmful to this person". A variant can be strongly depleted because it broke the protein in a fish, and tolerated in a human tissue that does not express the gene; it can be <em>enriched</em> in evolution and still cause disease by gain of function, which a depletion score reads as benign. The model has no notion of cell type, dosage, expression timing, binding partners or genetic background — the entire subject of <a href="#/regulation">Gene regulation</a> and <a href="#/development">Building a body</a> is invisible to it. And its corpus is not a sample of life: it is a sample of what has been sequenced, which means bacteria, model organisms and whatever was fundable. A benchmark that does not cluster homologous sequences out of the training set will also flatter every one of these models, for the same reason the chromosome-held-out split mattered in <a href="#/ml">Learning from sequence</a>.' }))));

    s5.append(el('div', { class: 'wrap' },
      el('div', { class: 'grid', style: 'margin-top:22px' },
        cardOf('~15%', 'Masking rate', 'The fraction of residues hidden per training example in the BERT-style recipe ESM uses. Too low and training is slow; too high and there is not enough context left to condition on.'),
        cardOf('25–30%', 'Twilight zone', 'The pairwise sequence identity below which alignment can no longer reliably distinguish homologues from chance similarity. Embedding neighbours routinely find relatives beneath it.'),
        cardOf('0.4–0.5', 'Zero-shot Spearman', 'Typical average rank correlation of the best protein language models against measured fitness across ProteinGym-scale collections of deep mutational scans. Useful; not a measurement.'),
        cardOf('~71M', 'Human missense space', 'Every possible single-amino-acid substitution in the human proteome. AlphaMissense gave about 89% of them a confident predicted label — predictions, not diagnoses.'))));

    /* ====================================================== 6. quiz */
    const s6 = el('section', { class: 'band', style: 'padding-top:0' });
    s6.append(el('div', { class: 'wrap' }, quiz(ctx, [
      {
        q: 'A protein language model is trained only to fill in masked residues. Why does its output probability rank disease variants at all?',
        options: [
          'Because clinical variant databases are part of its training data',
          'Because the corpus contains only sequences that survived selection, so low probability tracks evolutionary intolerance',
          'Because masked prediction is mathematically equivalent to a stability calculation',
          'Because the model is fine-tuned on deep mutational scanning data before release'
        ],
        answer: 1,
        why: 'The corpus does the work. Nothing clinical enters training — that is what "zero-shot" means. The consequence is also the limitation: the score measures what purifying selection removed, which is why gain-of-function variants and tissue-specific effects escape it entirely, and why the same model can be excellent at ranking and useless at diagnosis.'
      },
      {
        q: 'Why do nucleotide language models mostly avoid 6-mer tokenisation when the question is variant effect?',
        options: [
          'Because 4,096 tokens is too large a vocabulary to embed',
          'Because k-mers cannot represent reverse complements',
          'Because a single substitution rewrites whole k-mer tokens, so single-base resolution is lost',
          'Because 6-mers make the sequence longer, not shorter'
        ],
        answer: 2,
        why: 'The two schemes fail in different ways and neither keeps base resolution. DNABERT\'s 6-mers overlap at stride one, so every base sits in six words and one SNV perturbs six tokens at once; the first Nucleotide Transformer\'s are non-overlapping, which does shorten the sequence sixfold, but then a single changed base swaps an entire token for an unrelated one. Either way the model\'s representation of "this one base changed" is smeared — which is the trade the long-context single-nucleotide architectures, HyenaDNA and Evo, were built to avoid.'
      },
      {
        q: 'A linear probe on frozen ESM-2 embeddings predicts secondary structure almost as well as a fully fine-tuned network. What does that mainly tell you?',
        options: [
          'That secondary structure is an easy problem',
          'That the information is already present in the embedding, and fine-tuning is mostly reading it out',
          'That the probe is overfitting to the test set',
          'That embeddings are a poor representation and the task is being solved by the probe'
        ],
        answer: 1,
        why: 'A linear map cannot create information, only select it — so a strong linear probe is evidence about the representation, not about the probe. This is why frozen embeddings plus a small head is the standard first baseline for any new protein property: if a linear probe already works, the expensive fine-tune has little left to buy, and if it does not, the property may simply not be in the model\'s view of the sequence.'
      }
    ])));

    root.append(s1, s2, s3, s4, s5, s6);
  }
};

function cardOf(stat, title, body) {
  return el('article', { class: 'card' },
    el('span', { class: 'stat', style: 'font-size:clamp(20px,2.6vw,28px)', text: stat }),
    el('h4', { text: title }),
    el('p', { html: body }));
}
