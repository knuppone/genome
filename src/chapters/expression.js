import {
  el, fig, makeViewer, fitView, slider, segmented, toggle, button, readout,
  canvas2d, quiz, mat, label, rng, gauss, PAL, THREE
} from '../kit.js';
import { fitObject } from '../lib/pdb.js';

/* A bevelled column. A plain box reads as a chart primitive; the bevel gives
   every bar an edge highlight under the studio probe. */
function roundedColumn(w = 0.72, radius = 0.17, depth = 1) {
  const h = w / 2 - radius;
  const sh = new THREE.Shape();
  sh.moveTo(-h - radius, -h);
  sh.lineTo(-h - radius, h);
  sh.quadraticCurveTo(-h - radius, h + radius, -h, h + radius);
  sh.lineTo(h, h + radius);
  sh.quadraticCurveTo(h + radius, h + radius, h + radius, h);
  sh.lineTo(h + radius, -h);
  sh.quadraticCurveTo(h + radius, -h - radius, h, -h - radius);
  sh.lineTo(-h, -h - radius);
  sh.quadraticCurveTo(-h - radius, -h - radius, -h - radius, -h);
  const g = new THREE.ExtrudeGeometry(sh, {
    depth, bevelEnabled: true, bevelThickness: 0.06, bevelSize: 0.06,
    bevelSegments: 1, curveSegments: 3
  });
  g.rotateX(-Math.PI / 2);          // extrude along +Y, base at y = 0
  return g;
}

/* ---------- small statistics kit (Numerical-Recipes style) ---------- */
function gammaln(x) {
  const c = [76.18009172947146, -86.50532032941677, 24.01409824083091,
    -1.231739572450155, 0.1208650973866179e-2, -0.5395239384953e-5];
  let y = x, tmp = x + 5.5;
  tmp -= (x + 0.5) * Math.log(tmp);
  let ser = 1.000000000190015;
  for (let j = 0; j < 6; j++) ser += c[j] / ++y;
  return -tmp + Math.log(2.5066282746310005 * ser / x);
}
function betacf(a, b, x) {
  const FPMIN = 1e-30;
  let qab = a + b, qap = a + 1, qam = a - 1, c = 1, d = 1 - qab * x / qap;
  if (Math.abs(d) < FPMIN) d = FPMIN;
  d = 1 / d; let h = d;
  for (let m = 1; m <= 200; m++) {
    const m2 = 2 * m;
    let aa = m * (b - m) * x / ((qam + m2) * (a + m2));
    d = 1 + aa * d; if (Math.abs(d) < FPMIN) d = FPMIN;
    c = 1 + aa / c; if (Math.abs(c) < FPMIN) c = FPMIN;
    d = 1 / d; h *= d * c;
    aa = -(a + m) * (qab + m) * x / ((a + m2) * (qap + m2));
    d = 1 + aa * d; if (Math.abs(d) < FPMIN) d = FPMIN;
    c = 1 + aa / c; if (Math.abs(c) < FPMIN) c = FPMIN;
    d = 1 / d;
    const del = d * c; h *= del;
    if (Math.abs(del - 1) < 3e-8) break;
  }
  return h;
}
function betai(a, b, x) {
  if (x <= 0) return 0;
  if (x >= 1) return 1;
  const bt = Math.exp(gammaln(a + b) - gammaln(a) - gammaln(b) + a * Math.log(x) + b * Math.log(1 - x));
  return x < (a + 1) / (a + b + 2) ? bt * betacf(a, b, x) / a : 1 - bt * betacf(b, a, 1 - x) / b;
}
const tTestP = (t, df) => df <= 0 ? 1 : betai(df / 2, 0.5, df / (df + t * t));

/* negative-binomial draw: Poisson with a gamma-distributed mean */
function nbSample(r, mean, disp) {
  if (mean <= 0) return 0;
  const shape = disp > 0 ? 1 / disp : 1e6;
  // gamma(shape) by sum of exponentials for small integer-ish shape, Marsaglia otherwise
  let g;
  if (shape < 1) {
    g = -Math.log(Math.max(1e-12, r())) * shape;        // crude but adequate at this scale
  } else {
    const d = shape - 1 / 3, c = 1 / Math.sqrt(9 * d);
    for (; ;) {
      const z = gauss(r), v = (1 + c * z) ** 3;
      if (v <= 0) continue;
      const u = r();
      if (Math.log(Math.max(1e-12, u)) < 0.5 * z * z + d - d * v + d * Math.log(v)) { g = d * v; break; }
    }
  }
  const lam = mean * g / shape;
  // Poisson(lam): Knuth for small, normal approximation for large
  if (lam < 30) {
    const L = Math.exp(-lam); let k = 0, p = 1;
    do { k++; p *= r(); } while (p > L);
    return k - 1;
  }
  return Math.max(0, Math.round(lam + gauss(r) * Math.sqrt(lam)));
}

export default {
  title: 'Measuring expression',
  lede: 'An expression matrix looks like a measurement of how much each gene is on. It is really a count of sequenced fragments, shaped by transcript length, library depth, PCR and the composition of everything else in the sample. Most mistakes in transcriptomics are made before any statistics are run.',
  questions: ['What is actually counted?', 'Why is TPM not CPM?', 'Why a negative binomial?', 'What can RNA-seq never tell you?'],

  async render(root, ctx) {

    /* ================= 1 · bench to counts ================= */
    const s1 = el('section', { class: 'band' });
    const w1 = el('div', { class: 'wrap' });
    s1.append(w1);
    w1.append(el('div', { class: 'prose' },
      el('h2', { text: 'What a count actually is' }),
      el('p', { html: 'RNA-seq starts by throwing most of the RNA away. About 80–90% of the RNA in a cell is ribosomal, so the library is enriched either by <strong>poly(A) selection</strong> — which keeps mature mRNA and discards histone mRNAs, most lncRNAs and anything degraded — or by <strong>rRNA depletion</strong>, which keeps non-polyadenylated and nascent transcripts at the cost of more reads spent on introns. The choice is made at the bench and silently determines what the matrix can contain.' }),
      el('p', { html: 'What survives is fragmented, reverse-transcribed, PCR-amplified and sequenced. Three consequences follow. A long transcript yields more fragments than a short one at equal molar abundance, so counts scale with <strong>length</strong>. A deeper library yields more of everything, so counts scale with <strong>depth</strong>. And PCR copies the same original molecule many times, so apparent counts are inflated unless duplicates are collapsed — which is only possible if a <strong>unique molecular identifier</strong> was attached before amplification. None of these three is a property of the biology.' })));

    /* --- 3D matrix --- */
    const f1 = fig({
      title: 'The same experiment under four normalisations',
      hint: '16 genes × 10 samples · orbit · switch normalisation · break the experiment',
      legend: [[PAL.accent3, 'control samples'], [PAL.accent2, 'treated samples'], [PAL.warn, 'the one gene that is truly unchanged']],
      note: 'Counts are simulated from fixed per-gene abundances and lengths with a negative-binomial model (deterministic seed), not measured data. The normalisation formulas — CPM, TPM, and DESeq2-style median of ratios — are the real ones.'
    });
    w1.append(f1.root);

    const NG = 16, NS = 10, WATCH = 5;
    const dr = rng(515);
    const geneLen = Array.from({ length: NG }, () => 0.4 + dr() * 7.6);          // kb
    const geneAbund = Array.from({ length: NG }, () => Math.exp(gauss(dr) * 1.1 + 3));
    let deepToggle = false, domToggle = false, norm = 'raw';
    let counts = [], shown = [];

    function simulateMatrix() {
      const r = rng(8080);
      counts = [];
      for (let s = 0; s < NS; s++) {
        const treated = s >= NS / 2;
        const depth = (treated && deepToggle ? 3 : 1) * 2.2e6;
        const ab = geneAbund.slice();
        if (domToggle && treated) ab[0] = geneAbund[0] * 160;                   // one gene floods the library
        const rate = ab.map((a, g) => a * geneLen[g]);
        const tot = rate.reduce((a, b) => a + b, 0);
        counts.push(rate.map(x => nbSample(r, depth * x / tot, 0.04)));
      }
    }
    function normalise() {
      const lib = counts.map(c => c.reduce((a, b) => a + b, 0));
      if (norm === 'raw') shown = counts.map(c => c.slice());
      else if (norm === 'cpm') shown = counts.map((c, s) => c.map(x => x / lib[s] * 1e6));
      else if (norm === 'tpm') shown = counts.map(c => {
        const rate = c.map((x, g) => x / geneLen[g]);
        const t = rate.reduce((a, b) => a + b, 0) || 1;
        return rate.map(x => x / t * 1e6);
      });
      else {                                                                     // median of ratios
        const gm = [];
        for (let g = 0; g < NG; g++) {
          let s = 0, ok = true;
          for (let i = 0; i < NS; i++) { if (counts[i][g] <= 0) { ok = false; break; } s += Math.log(counts[i][g]); }
          gm.push(ok ? Math.exp(s / NS) : 0);
        }
        const sf = counts.map(c => {
          const ratios = c.map((x, g) => gm[g] > 0 ? x / gm[g] : NaN).filter(x => !isNaN(x)).sort((a, b) => a - b);
          return ratios.length ? ratios[Math.floor(ratios.length / 2)] : 1;
        });
        shown = counts.map((c, s) => c.map(x => x / (sf[s] || 1)));
      }
    }

    let bars = [], barGroup = null;
    const barGeo = roundedColumn(0.78, 0.18, 1);
    /* Phong, not standard: a hundred and sixty bevelled bars fill most of the frame, and
       the image-based lighting in the standard shader is sampled per fragment — on a
       software rasteriser it cost this figure half its frame rate for very little. */
    const barMat = (c, spec = 0x2a3340) => new THREE.MeshPhongMaterial({ color: c, specular: spec, shininess: 36 });
    const matCtl = barMat(PAL.accent3);
    const matTrt = barMat(PAL.accent2);
    const matWatchC = barMat(PAL.warn, 0x3a3020);

    const mOut = readout();
    function paintBars(api) {
      normalise();
      const flat = shown.flat().filter(x => x > 0).map(x => Math.log10(x + 1)).sort((a, b) => a - b);
      const lo = flat[Math.floor(flat.length * 0.03)] ?? 0, hi = flat[flat.length - 1] ?? 1;
      const scale = v => Math.max(0.05, 5.6 * (Math.log10(v + 1) - lo) / Math.max(0.3, hi - lo));
      bars.forEach(({ mesh, g, s }) => {
        const v = Math.max(0, shown[s][g]);
        const hgt = scale(v);
        mesh.scale.y = hgt;
        mesh.position.y = 0;
        mesh.material = g === WATCH ? matWatchC : (s < NS / 2 ? matCtl : matTrt);
        mesh.userData.value = v;
      });
      const a = mean(shown.slice(0, NS / 2).map(c => c[WATCH]));
      const b = mean(shown.slice(NS / 2).map(c => c[WATCH]));
      const lfc = Math.log2((b + 1e-9) / (a + 1e-9));
      mOut.set(
        `normalisation: ${{ raw: 'raw counts', cpm: 'CPM', tpm: 'TPM', mor: 'median of ratios' }[norm]}\n` +
        `library size, control vs treated: ${fmt(mean(counts.slice(0, NS / 2).map(sum)))} vs ${fmt(mean(counts.slice(NS / 2).map(sum)))}\n` +
        `gene 6 (truly unchanged, ${geneLen[WATCH].toFixed(1)} kb)\n` +
        `apparent log2 fold change: ${lfc >= 0 ? '+' : ''}${lfc.toFixed(2)}  ${Math.abs(lfc) > 0.4 ? '← artefact' : '✓ correct'}`);
    }
    const mean = a => a.reduce((x, y) => x + y, 0) / a.length;
    const sum = a => a.reduce((x, y) => x + y, 0);
    const fmt = v => v >= 1e6 ? (v / 1e6).toFixed(2) + 'M' : v >= 1e3 ? (v / 1e3).toFixed(0) + 'k' : v.toFixed(0);

    simulateMatrix();
    const v1 = makeViewer(ctx, f1.stage, {
      camera: [0, 10, 20], minDistance: 8, maxDistance: 80,
      build(api) {
        barGroup = new THREE.Group();
        api.scene.add(barGroup);
        for (let g = 0; g < NG; g++) for (let s = 0; s < NS; s++) {
          const m = new THREE.Mesh(barGeo, matCtl);
          m.position.set(s - (NS - 1) / 2, 0, g - (NG - 1) / 2);
          m.userData = { g, s };
          barGroup.add(m);
          bars.push({ mesh: m, g, s });
        }
        const plate = new THREE.Mesh(new THREE.BoxGeometry(NS + 1.6, 0.3, NG + 1.6), mat(0x101a24, { rough: 0.8 }));
        plate.position.y = -0.16;
        barGroup.add(plate);

        /* axes: a bar chart with no named axes is a texture, not a measurement */
        const ax = (text, x, z, size = 0.9, color = PAL.ink3) => {
          const l = label(text, { color, size });
          l.position.set(x, 0.8, z);
          barGroup.add(l);
        };
        ax('gene 6', NS / 2 + 1.4, WATCH - (NG - 1) / 2, 0.62, PAL.warn);

        paintBars(api);
        fitView(api, 14.5, NG - 2, 1.02);
        const d = api.camera.position.z;
        api.camera.position.set(d * 0.52, d * 0.62, d * 0.78);
        api.controls.target.set(0, 2.2, 0);
        api.controls.update(); api.setHome();
        api.hover(() => bars.map(b => b.mesh), hit => {
          const d = hit.object.userData;
          if (d.g === undefined) return null;
          return `gene ${d.g + 1} · ${geneLen[d.g].toFixed(1)} kb\nsample ${d.s + 1} (${d.s < NS / 2 ? 'control' : 'treated'})\nvalue ${d.value < 100 ? d.value.toFixed(1) : Math.round(d.value).toLocaleString('en')}`;
        });
      }
    });
    f1.stage.append(el('div', { class: 'overlay' }, mOut));
    f1.controls.append(
      segmented({
        label: 'Normalisation', value: 'raw',
        options: [['raw', 'Raw counts'], ['cpm', 'CPM'], ['tpm', 'TPM'], ['mor', 'Median of ratios']],
        onchange: v => { norm = v; paintBars(v1.api); }
      }),
      el('div', { class: 'ctl' }, el('span', { class: 'lab', text: 'Break the experiment' }),
        toggle({ label: 'Treated sequenced 3× deeper', onchange: v => { deepToggle = v; simulateMatrix(); paintBars(v1.api); } }),
        toggle({ label: 'One gene floods the treated libraries', onchange: v => { domToggle = v; simulateMatrix(); paintBars(v1.api); } })));

    w1.append(el('div', { class: 'prose' },
      el('h3', { text: 'CPM, TPM, FPKM — and why only one of them is comparable' }),
      el('p', { html: '<strong>CPM</strong> divides by library size: it fixes depth but not length, so a 10 kb transcript still looks ten times more abundant than a 1 kb transcript present at the same molar concentration. <strong>FPKM</strong> divides by library size and then by length. <strong>TPM</strong> does it the other way round — divide by length first, then rescale so every sample sums to a million. The order matters: because TPM sums to a fixed total, a TPM value is the fraction of the transcript pool that this gene occupies, and that fraction means the same thing in every sample. FPKM totals differ between samples, so FPKM values are not comparable across them, which is why TPM replaced it.' }),
      el('p', { html: 'Now turn on the second toggle above. One gene takes over the treated libraries; every other gene\'s share of the pool falls, and CPM and TPM both report a fold change for genes whose absolute abundance never moved. This is <strong>compositionality</strong>: these are proportions, and proportions are coupled. The <strong>median of ratios</strong> estimator sidesteps it by assuming most genes do not change and taking the median — a robust statistic that one runaway gene cannot move. It is the right default, and it fails exactly when its assumption fails: global shifts such as a Myc-driven amplification of all transcription need spike-ins to detect at all.' })));

    /* ================= 2 · noise ================= */
    const s2 = el('section', { class: 'band', style: 'padding-top:0' });
    const w2 = el('div', { class: 'wrap' });
    s2.append(w2);
    w2.append(el('div', { class: 'prose' },
      el('h2', { text: 'Counting noise, and the noise on top of it' }),
      el('p', { html: 'If sequencing were the only source of variation, counts would be <strong>Poisson</strong>: sample the same library twice and the variance equals the mean. Real replicates do not behave that way. Biological replicates differ in cell state, dissection, time of day, and the transcriptional bursting described in <em>Transcription</em>, so variance exceeds the mean by a gene-specific factor. The standard model is the <strong>negative binomial</strong>, variance = μ + αμ², where α is the dispersion. For well-behaved human tissue α is around 0.01–0.1; for single cells it is far higher.' }),
      el('p', { html: 'That extra term is why you cannot do RNA-seq statistics with a Poisson test, and why DESeq2 and edgeR spend most of their effort estimating α per gene by borrowing strength across all genes. It is also why three replicates is the floor and not a target: with n = 3 the dispersion estimate itself is barely identified.' })));

    const f2 = fig({
      title: 'Counting noise versus biological noise',
      hint: 'raise dispersion and watch the spread detach from the mean',
      aspect: '16/7',
      note: 'Simulated: 4000 draws at the chosen mean under a Poisson and a negative-binomial model. The variances quoted are measured from those draws; the line below them is what the negative-binomial formula μ + αμ² predicts, so you can check that the model does what it claims.'
    });
    w2.append(f2.root);
    let dispDemo = 0.05, meanDemo = 60;
    const c2 = canvas2d(ctx, f2.stage, (c, w, h) => {
      const r = rng(31337);
      const pois = [], nb = [];
      for (let i = 0; i < 4000; i++) { pois.push(nbSample(r, meanDemo, 0)); nb.push(nbSample(r, meanDemo, dispDemo)); }
      const hi = Math.max(meanDemo * 3.2, Math.max(...nb) * 0.75);
      const bins = 46, hp = new Array(bins).fill(0), hn = new Array(bins).fill(0);
      pois.forEach(v => hp[Math.min(bins - 1, Math.floor(v / hi * bins))]++);
      nb.forEach(v => hn[Math.min(bins - 1, Math.floor(v / hi * bins))]++);
      const pad = { l: 44, r: 14, t: 62, b: 34 }, W = w - pad.l - pad.r, H = h - pad.t - pad.b;
      const top = Math.max(...hp, ...hn) * 1.06;
      c.strokeStyle = '#1e2832';
      c.beginPath(); c.moveTo(pad.l, pad.t + H); c.lineTo(w - pad.r, pad.t + H); c.stroke();
      const bw = W / bins;
      hn.forEach((v, i) => { c.fillStyle = 'rgba(255,79,163,.45)'; c.fillRect(pad.l + i * bw, pad.t + H - v / top * H, bw - 1, v / top * H); });
      hp.forEach((v, i) => { c.fillStyle = 'rgba(46,230,194,.55)'; c.fillRect(pad.l + i * bw + bw * 0.25, pad.t + H - v / top * H, bw * 0.5, v / top * H); });
      c.beginPath(); c.moveTo(pad.l, pad.t); c.lineTo(pad.l, pad.t + H); c.stroke();
      c.font = "500 11px 'IBM Plex Mono', monospace"; c.fillStyle = PAL.ink3; c.textAlign = 'right';
      [0, 0.5, 1].forEach(f => c.fillText(String(Math.round(top * f)), pad.l - 6, pad.t + H - f * H + 4));
      c.save(); c.translate(12, pad.t + H / 2); c.rotate(-Math.PI / 2);
      c.textAlign = 'center'; c.fillText('draws per bin', 0, 0); c.restore();
      c.textAlign = 'center';
      for (let f = 0; f <= 1.001; f += 0.25) c.fillText(Math.round(hi * f), pad.l + W * f, h - pad.b + 14);
      c.fillText('counts for one gene across replicates', pad.l + W / 2, h - 4);
      const vP = variance(pois), vN = variance(nb);
      c.textAlign = 'left'; c.fillStyle = PAL.accent;
      c.fillText(`Poisson: mean ${meanDemo}, variance ${vP.toFixed(0)}  (CV ${(Math.sqrt(vP) / meanDemo).toFixed(2)})`, pad.l + 6, 18);
      c.fillStyle = PAL.accent2;
      c.fillText(`Negative binomial α=${dispDemo.toFixed(2)}: variance ${vN.toFixed(0)}  (CV ${(Math.sqrt(vN) / meanDemo).toFixed(2)})`, pad.l + 6, 34);
      c.fillStyle = PAL.ink3;
      c.fillText(`predicted NB variance μ + αμ² = ${(meanDemo + dispDemo * meanDemo * meanDemo).toFixed(0)}`, pad.l + 6, 50);
    });
    const variance = a => { const m = a.reduce((x, y) => x + y, 0) / a.length; return a.reduce((s, v) => s + (v - m) ** 2, 0) / (a.length - 1); };
    f2.controls.append(
      slider({ label: 'Mean count', min: 5, max: 400, step: 5, value: 60, format: v => String(v), oninput: v => { meanDemo = v; c2.render(); } }),
      slider({ label: 'Dispersion α', min: 0, max: 0.5, step: 0.01, value: 0.05, format: v => v.toFixed(2), oninput: v => { dispDemo = v; c2.render(); } }));

    /* ================= 3 · differential expression ================= */
    const s3 = el('section', { class: 'band', style: 'padding-top:0' });
    const w3 = el('div', { class: 'wrap' });
    s3.append(w3);
    w3.append(el('div', { class: 'prose' },
      el('h2', { text: 'Twenty thousand tests at once' }),
      el('p', { html: 'A differential expression analysis asks the same question of every gene, so a p-value threshold of 0.05 produces about a thousand false positives in a human transcriptome before any biology happens. The standard correction is the <strong>Benjamini–Hochberg</strong> procedure, which controls the false discovery rate: of the genes you call significant, at most 5% are expected to be null. That is a different and weaker promise than "each result is 95% certain", and it is the right one for a screen whose output is a shortlist to follow up.' })));

    const f3 = fig({
      title: 'A volcano plot you can change the experiment behind',
      hint: 'replicates, effect size and dispersion',
      aspect: '16/9',
      legend: [[PAL.accent, 'called significant, truly differential'], [PAL.accent2, 'called significant, actually null'], ['#73848f', 'not called']],
      note: 'Fully simulated: 1500 genes, 12% truly differential at the effect size shown, negative-binomial counts, a limma-style moderated t-test on log₂ counts (per-gene variance shrunk toward the median, as real tools do), Benjamini–Hochberg at FDR 5%. Because the truth is known here, the readout can report real power and real false discoveries — something no actual experiment can do.'
    });
    w3.append(f3.root);
    let nRep = 5, effect = 1.2, disp = 0.06, shrink = true, pts = [], stats = {};
    function runDE() {
      const r = rng(2468);
      const NGENES = 1500, FRAC = 0.12;
      pts = [];
      let tp = 0, fp = 0, nTrue = 0, called = 0;
      const rows = [];
      for (let g = 0; g < NGENES; g++) {
        const base = Math.exp(gauss(r) * 1.3 + 4);
        const isDE = r() < FRAC;
        if (isDE) nTrue++;
        const lfcTrue = isDE ? (r() < 0.5 ? -effect : effect) : 0;
        const a = [], b = [];
        for (let i = 0; i < nRep; i++) a.push(nbSample(r, base, disp));
        for (let i = 0; i < nRep; i++) b.push(nbSample(r, base * 2 ** lfcTrue, disp));
        const la = a.map(x => Math.log2(x + 1)), lb = b.map(x => Math.log2(x + 1));
        const ma = avg(la), mb = avg(lb);
        const s2 = (vr(la, ma) + vr(lb, mb)) / 2;              // pooled within-group variance
        rows.push({ lfc: mb - ma, s2, isDE, base });
      }
      /* limma-style variance moderation: shrink each gene's variance toward the global median */
      const med = rows.map(x => x.s2).sort((x, y) => x - y)[Math.floor(NGENES / 2)];
      const df = 2 * nRep - 2, df0 = shrink ? 4 : 0;
      rows.forEach(row => {
        const s2m = (df * row.s2 + df0 * med) / (df + df0);
        const se = Math.sqrt(Math.max(1e-9, s2m) * 2 / nRep);
        const t = se > 1e-9 ? row.lfc / se : 0;
        row.p = Math.max(1e-16, tTestP(t, df + df0));
      });
      rows.sort((x, y) => x.p - y.p);
      let cut = 0;
      rows.forEach((row, i) => { if (row.p <= 0.05 * (i + 1) / rows.length) cut = i + 1; });
      rows.forEach((row, i) => {
        row.sig = i < cut;
        if (row.sig) { called++; row.isDE ? tp++ : fp++; }
        pts.push(row);
      });
      stats = { tp, fp, called, nTrue, power: nTrue ? tp / nTrue : 0, fdr: called ? fp / called : 0 };
    }
    const avg = a => a.reduce((x, y) => x + y, 0) / a.length;
    const vr = (a, m) => a.length < 2 ? 0 : a.reduce((s, v) => s + (v - m) ** 2, 0) / (a.length - 1);
    runDE();

    const dOut = readout();
    /* the gap between the volcano's two wings is the only part of this plot with
       no points in it — the default bottom strip would cover the axis */
    f3.stage.append(el('div', { class: 'overlay', style: 'inset:8px auto auto 50%;transform:translateX(-50%);width:auto' }, dOut));
    const c3 = canvas2d(ctx, f3.stage, (c, w, h) => {
      const pad = { l: 48, r: 16, t: 16, b: 36 }, W = w - pad.l - pad.r, H = h - pad.t - pad.b;
      const maxL = Math.max(2.5, effect * 2.4);
      const maxY = Math.max(6, ...pts.map(p => -Math.log10(p.p))) * 1.05;
      const X = v => pad.l + W * (v + maxL) / (2 * maxL);
      const Y = v => pad.t + H * (1 - v / maxY);
      c.strokeStyle = '#161f28';
      for (let v = -Math.floor(maxL); v <= maxL; v++) { c.beginPath(); c.moveTo(X(v), pad.t); c.lineTo(X(v), pad.t + H); c.stroke(); }
      c.font = "500 11px 'IBM Plex Mono', monospace"; c.fillStyle = PAL.ink3; c.textAlign = 'center';
      for (let v = -Math.floor(maxL); v <= maxL; v++) c.fillText(v > 0 ? '+' + v : String(v), X(v), h - pad.b + 14);
      c.fillText('log₂ fold change (measured)', pad.l + W / 2, h - 4);
      c.textAlign = 'right';
      for (let v = 0; v <= maxY; v += Math.ceil(maxY / 5)) { c.fillText(String(v), pad.l - 7, Y(v)); }
      pts.forEach(p => {
        c.fillStyle = !p.sig ? 'rgba(115,132,143,.35)' : (p.isDE ? 'rgba(46,230,194,.85)' : 'rgba(255,79,163,.95)');
        c.beginPath(); c.arc(X(Math.max(-maxL, Math.min(maxL, p.lfc))), Y(Math.min(maxY, -Math.log10(p.p))), p.sig ? 2.6 : 1.8, 0, 7); c.fill();
      });
      c.save(); c.translate(13, pad.t + H / 2); c.rotate(-Math.PI / 2);
      c.fillStyle = PAL.ink3; c.textAlign = 'center'; c.fillText('−log₁₀ p', 0, 0); c.restore();
      dOut.set(
        `n = ${nRep} per group · true effect ${effect.toFixed(1)} log₂ · α = ${disp.toFixed(2)}\n` +
        `significant at FDR 5%: ${stats.called}\n` +
        `true positives ${stats.tp} of ${stats.nTrue} (power ${(stats.power * 100).toFixed(0)}%)\n` +
        `false discoveries ${stats.fp} (observed FDR ${(stats.fdr * 100).toFixed(1)}%)`);
    });
    const reDE = () => { runDE(); c3.render(); };
    f3.controls.append(
      slider({ label: 'Replicates per group', min: 2, max: 12, step: 1, value: 5, format: v => 'n = ' + v, oninput: v => { nRep = v; reDE(); } }),
      slider({ label: 'True effect size', min: 0.2, max: 3, step: 0.1, value: 1.2, format: v => v.toFixed(1) + ' log₂', oninput: v => { effect = v; reDE(); } }),
      slider({ label: 'Dispersion α', min: 0.01, max: 0.5, step: 0.01, value: 0.06, format: v => v.toFixed(2), oninput: v => { disp = v; reDE(); } }),
      el('div', { class: 'ctl' }, el('span', { class: 'lab', text: 'Variance estimate' }),
        toggle({ label: 'Shrink across genes', value: true, onchange: v => { shrink = v; reDE(); } })));

    w3.append(el('div', { class: 'prose' },
      el('p', { html: 'Drag replicates from 5 down to 3 and the discovery list does not shrink gradually — it collapses to nothing, because Benjamini–Hochberg\'s threshold depends on how many genes clear it, so power falls off a cliff rather than a slope. Drag it up and the observed false discovery rate stays near the 5% you asked for: the procedure is working. Push dispersion up instead and power collapses again. Biological variability, not sequencing depth, is what limits most experiments: more reads per sample buy almost nothing once a gene has a few hundred counts, while more biological replicates buy everything. That single fact should decide most RNA-seq budgets.' }),
      el('p', { html: 'The <em>shrink across genes</em> switch turns off the variance moderation. With it off, each gene\'s variance is estimated from its own handful of replicates alone; a gene whose replicates happen to agree looks spectacularly significant, and the false discovery rate drifts above the nominal 5%. Borrowing information across thousands of genes — limma\'s moderated t, DESeq2\'s dispersion trend, edgeR\'s empirical Bayes — is what makes small-n transcriptomics work at all.' }),
      el('h3', { text: 'Batch effects, and the limits of the assay' }),
      el('p', { html: 'If all the controls were processed on Monday and all the treated samples on Tuesday, no statistical method can separate the treatment from the day, because the design confounded them. Randomising samples across batches, and recording the batch, is the only fix; correction methods such as ComBat or including batch as a covariate work only when the design left something to correct. This is the most common fatal flaw in transcriptomics, and it is a planning error, not an analysis error.' }),
      el('p', { html: 'Finally, the honest limits. RNA levels predict protein levels only loosely — correlations around 0.4–0.6 across genes — because translation rate and protein degradation vary by orders of magnitude (see <em>Translation</em>). Bulk RNA-seq measures a weighted average over whatever cells were in the tube, so a "change in expression" is often a change in cell-type proportions; deconvolution methods estimate those proportions, and <em>Single cells</em> measures them directly. And a differential gene is a correlate of the condition, never a cause of it.' })));

    const s4 = el('section', { class: 'band', style: 'padding-top:0' });
    s4.append(el('div', { class: 'wrap' }, quiz(ctx, [
      {
        q: 'A treated sample is sequenced twice as deep as its control. Raw counts for every gene roughly double. Which normalisation does NOT fix this?',
        options: ['CPM', 'TPM', 'Median of ratios', 'None of them — all three handle depth'],
        answer: 3,
        why: 'Depth is the easy problem: any of the three removes a uniform scaling. The hard problem is composition — when one gene takes a large share of the library, CPM and TPM shift every other gene while median of ratios holds, because it assumes most genes are unchanged and uses a median rather than a total.'
      },
      {
        q: 'Why model RNA-seq counts as negative binomial rather than Poisson?',
        options: [
          'Because counts can be negative',
          'Because biological replicates vary more than sampling alone predicts, so variance exceeds the mean',
          'Because the Poisson distribution cannot handle large counts',
          'Because reads are not independent'
        ],
        answer: 1,
        why: 'Poisson has exactly one parameter, forcing variance = mean. Replicate variation from cell state, handling and bursting adds a term proportional to μ², giving variance = μ + αμ². Ignoring it makes every test anti-conservative: you get a long, confident list of genes that will not replicate.'
      },
      {
        q: 'An experiment with n = 2 per group finds 3000 significant genes at FDR 5%. The most likely explanation is:',
        options: [
          'A strong, clean biological effect',
          'The dispersion is badly estimated from two points, so the variance is underestimated and p-values are too small',
          'The sequencing depth was too high',
          'TPM was used instead of CPM'
        ],
        answer: 1,
        why: 'With two replicates there is one degree of freedom per group and the sample variance is extremely unstable; genes that happen to have two similar values look significant. Tools shrink dispersion toward a trend across genes precisely to limit this, but no shrinkage rescues n = 2. Treat such lists as hypotheses, and spend the next budget on replicates.'
      }
    ])));

    root.append(s1, s2, s3, s4);
  }
};
