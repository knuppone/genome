import {
  el, fig, makeViewer, fitView, slider, segmented, toggle, button, readout,
  canvas2d, quiz, mat, label, rng, gauss, PAL, THREE
} from '../kit.js';
import { fitObject } from '../lib/pdb.js';

const erf = x => {                                   // Abramowitz–Stegun 7.1.26
  const s = Math.sign(x); x = Math.abs(x);
  const t = 1 / (1 + 0.3275911 * x);
  const y = 1 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-x * x);
  return s * y;
};
const pFromZ = z => Math.max(1e-300, 1 - erf(Math.abs(z) / Math.SQRT2));

export default {
  title: 'Populations',
  lede: 'A variant does not exist in one person; it exists at a frequency in a population, shaped by chance, selection and history. Every statement linking genotype to trait — GWAS hits, polygenic scores, heritability — is a statement about populations, and breaks in predictable ways when moved between them.',
  questions: ['Why do rare variants mostly disappear?', 'What does a PCA of genomes actually show?', 'Why is the top GWAS SNP usually not causal?', 'Why do polygenic scores travel badly?'],

  async render(root, ctx) {
    /* ================== 1. drift and selection ================== */
    const s1 = el('section', { class: 'band' });
    const w1 = el('div', { class: 'wrap' });
    s1.append(w1);
    w1.append(el('div', { class: 'prose' },
      el('h2', { text: 'Frequencies move even when nothing is selected' }),
      el('p', { html: 'In an idealised population with random mating, no selection and no mutation, genotype frequencies settle in one generation at the <strong>Hardy–Weinberg</strong> proportions p², 2pq, q², and stay there. That null model is useful precisely because real data depart from it: a locus out of Hardy–Weinberg equilibrium in a sample usually signals a genotyping error, a deletion, or population structure — it is a standard quality-control filter before any association test.' }),
      el('p', { html: 'The first force that moves frequencies is not selection but <strong>drift</strong>: each generation is a finite sample of the previous one, so frequencies wander. The size of the wander scales as √(p(1−p)/2N), so drift is violent in small populations and slow in large ones. Every allele eventually fixes at 1 or is lost at 0; for a neutral allele the probability of fixation is simply its current frequency. Selection only reliably beats drift when the selection coefficient s is larger than about 1/(2N) — below that threshold, a genuinely advantageous allele is still at the mercy of chance.' })));

    const f1 = fig({
      title: 'Twenty replicate populations, same starting frequency',
      hint: 'each ribbon is an independent population · raise selection and watch the spread change',
      legend: [[PAL.accent, 'segregating'], ['#ffffff', 'fixed at 1'], ['#3a4854', 'lost at 0']],
      note: 'A Wright–Fisher simulation run live in your browser: each generation draws 2N gametes with the post-selection allele frequency, using an exact binomial for small N and its normal approximation above 2N = 200. Deterministic seed, so the same settings always give the same run until you reset.'
    });
    w1.append(f1.root);

    const REP = 20, GENS = 160;
    let popN = 50, sel = 0, p0 = 0.5, running = true, gen = 0;
    let freqs = [], traces = [], lines = [], rr = rng(1234);
    const out1 = readout();
    f1.stage.append(el('div', { class: 'overlay' }, out1));
    let api1 = null;

    const X = g => -40 + (g / GENS) * 80;
    const Y = p => -14 + p * 28;
    const Z = r => (r - (REP - 1) / 2) * 1.6;

    function resetSim() {
      gen = 0; rr = rng(1234);
      freqs = new Array(REP).fill(p0);
      traces = Array.from({ length: REP }, () => [p0]);
      lines.forEach(l => { l.geometry.setDrawRange(0, 1); });
      lines.forEach((l, r) => {
        const pos = l.geometry.attributes.position;
        for (let g = 0; g <= GENS; g++) pos.setXYZ(g, X(0), Y(p0), Z(r));
        pos.needsUpdate = true;
        l.material.color.setHex(0x2ee6c2);
      });
      refresh1();
    }
    function stepGen() {
      if (gen >= GENS) return;
      gen++;
      for (let r = 0; r < REP; r++) {
        let p = freqs[r];
        if (p > 0 && p < 1) {
          const w = p * (1 + sel) / (p * (1 + sel) + (1 - p));   // selection on the allele
          const two = 2 * popN;
          let k;
          if (two <= 200) { k = 0; for (let i = 0; i < two; i++) if (rr() < w) k++; }
          else k = Math.round(Math.max(0, Math.min(two, two * w + gauss(rr) * Math.sqrt(two * w * (1 - w)))));
          p = k / two;
        }
        freqs[r] = p;
        traces[r].push(p);
        const pos = lines[r].geometry.attributes.position;
        for (let g = gen; g <= GENS; g++) pos.setXYZ(g, X(gen), Y(p), Z(r));
        pos.needsUpdate = true;
        lines[r].geometry.setDrawRange(0, gen + 1);
        lines[r].material.color.setHex(p >= 1 ? 0xffffff : p <= 0 ? 0x3a4854 : 0x2ee6c2);
      }
      refresh1();
    }
    function refresh1() {
      const fixed = freqs.filter(p => p >= 1).length, lost = freqs.filter(p => p <= 0).length;
      const mean = freqs.reduce((a, b) => a + b, 0) / REP;
      const Ns = 2 * popN * sel;
      const pfix = Math.abs(Ns) < 1e-6 ? p0 : (1 - Math.exp(-2 * Ns * p0)) / (1 - Math.exp(-2 * Ns));
      out1.set(`generation ${gen} / ${GENS} · 2N = ${2 * popN} · s = ${sel.toFixed(3)}\n` +
        `fixed ${fixed} · lost ${lost} · still segregating ${REP - fixed - lost}\n` +
        `mean frequency ${mean.toFixed(3)} (started at ${p0})\n` +
        `theoretical fixation probability ≈ ${(pfix * 100).toFixed(1)}%   ·   drift beats selection when |s| < 1/2N = ${(1 / (2 * popN)).toFixed(4)}`);
    }

    makeViewer(ctx, f1.stage, {
      camera: [0, 0, 70], minDistance: 20, maxDistance: 260,
      build(api) {
        api1 = api;
        for (let r = 0; r < REP; r++) {
          const geo = new THREE.BufferGeometry();
          geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array((GENS + 1) * 3), 3));
          const line = new THREE.Line(geo, new THREE.LineBasicMaterial({ color: 0x2ee6c2, transparent: true, opacity: 0.9 }));
          api.scene.add(line); lines.push(line);
        }
        // frame
        /* guide rails and their labels sit in front of the bundle: behind it the
           text was landing on top of the traces */
        const frameMat = mat(0x2c3a49, { rough: 0.7 });
        const railGeo = new THREE.CapsuleGeometry(0.1, 80, 4, 10).rotateZ(Math.PI / 2);
        [[0, 'lost'], [0.5, ''], [1, 'fixed']].forEach(([p, t]) => {
          const g = new THREE.Mesh(railGeo, frameMat);
          g.position.set(0, Y(p), -19);
          api.scene.add(g);
          const l = label(t ? `${t} (p = ${p})` : 'p = 0.5', { color: PAL.ink3, size: 1.9 });
          l.position.set(-47, Y(p), -19);
          api.scene.add(l);
        });
        const axl = label('generations →', { color: PAL.ink3, size: 2.4 });
        axl.position.set(33, Y(1) + 5.0, -19); api.scene.add(axl);
        const repl = label('20 independent populations, one line each', { color: PAL.ink3, size: 2.4 });
        repl.position.set(0, Y(1) + 5.0, -19); api.scene.add(repl);
        resetSim();
        fitView(api, 44, 116, 1.0);
        const R = api.camera.position.length();
        api.camera.position.set(-0.26, 0.2, 0.95).setLength(R * 1.0);
        api.controls.update();
        api.setHome();
      },
      tick(api, dt) {
        if (!running) return;
        stepGen();
      }
    });

    f1.controls.append(
      slider({
        label: 'Population size N', min: 1, max: 3.7, step: 0.05, value: Math.log10(50),
        format: v => Math.round(Math.pow(10, v)).toLocaleString(), oninput: v => { popN = Math.round(Math.pow(10, v)); resetSim(); }
      }),
      slider({ label: 'Selection coefficient s', min: -0.06, max: 0.06, step: 0.002, value: 0, format: v => v.toFixed(3), oninput: v => { sel = v; resetSim(); } }),
      slider({ label: 'Starting frequency', min: 0.02, max: 0.98, step: 0.02, value: 0.5, format: v => v.toFixed(2), oninput: v => { p0 = v; resetSim(); } }),
      el('div', { class: 'ctl' }, el('span', { class: 'lab', text: 'Run' }),
        el('div', { class: 'btn-row' },
          toggle({ label: 'Playing', value: true, onchange: v => { running = v; } }),
          button('Reset', () => resetSim()))));

    /* ================== 2. structure ================== */
    const s2 = el('section', { class: 'band', style: 'padding-top:0' });
    const w2 = el('div', { class: 'wrap' });
    s2.append(w2);
    w2.append(el('div', { class: 'prose' },
      el('h2', { text: 'Structure: what a genomic PCA really shows' }),
      el('p', { html: 'Human populations are not independent replicates. They share a history of splits, bottlenecks and continuous migration, with the deepest divergence within Africa and a comparatively recent out-of-Africa bottleneck that left non-African populations with a subset of African variation. The standard way to visualise this is a principal-component analysis of genotype matrices: individuals plotted on the axes that explain the most genetic variance.' }),
      el('p', { html: 'Those plots are routinely over-read. Clusters appear because sampling is clustered — collect individuals along a continuous geographic transect and the PCA becomes a smooth cline, not clusters. And the overall split is small: roughly 85–90% of human genetic variation is <em>within</em> populations and only something like 5–15% between them, depending on which populations and which markers are used (Lewontin\'s observation, broadly borne out by modern Fst estimates). PCA exaggerates the between-population part because it is explicitly looking for it. And what it measures is genetic ancestry — a continuous, often admixed quantity — which is not the same thing as the race or ethnicity a person reports about themselves; the two correlate loosely and should never be used as proxies for one another. Run the model below and lower the divergence: the clusters dissolve while the within-population scatter barely changes.' })));

    const f2 = fig({
      title: 'Simulated populations in genotype space',
      hint: 'drag to orbit · change divergence and migration',
      legend: [['#2ee6c2', 'population A'], ['#ff4fa3', 'B'], ['#ffb02e', 'C'], ['#7aa2ff', 'D']],
      note: 'Four populations of 40 individuals, 300 independent SNPs, allele frequencies drifted from a common ancestor by the chosen Fst, then genotypes drawn binomially and projected onto the top three principal components computed in the page. A model, not real data — but the structure, and the way it collapses as divergence falls, follow the same mathematics as a real PCA.'
    });
    w2.append(f2.root);

    const NPOP = 4, NIND = 40, NSNP = 300;
    let fst = 0.12, mig = 0;
    let dots = [];
    let api2 = null;
    const out2 = readout();
    f2.stage.append(el('div', { class: 'overlay' }, out2));
    const POP_COL = [0x2ee6c2, 0xff4fa3, 0xffb02e, 0x7aa2ff];

    function simulateAndProject() {
      const r = rng(7);
      const anc = Array.from({ length: NSNP }, () => 0.1 + r() * 0.8);
      const popP = Array.from({ length: NPOP }, () =>
        anc.map(p => Math.min(0.99, Math.max(0.01, p + gauss(r) * Math.sqrt(fst * p * (1 - p))))));
      const n = NPOP * NIND;
      const G = [];
      const popOf = [];
      for (let k = 0; k < NPOP; k++) for (let i = 0; i < NIND; i++) {
        // migration mixes this individual's ancestry with a random other population
        const other = (k + 1 + Math.floor(r() * (NPOP - 1))) % NPOP;
        const row = new Float64Array(NSNP);
        for (let j = 0; j < NSNP; j++) {
          const p = (1 - mig) * popP[k][j] + mig * popP[other][j];
          row[j] = (r() < p ? 1 : 0) + (r() < p ? 1 : 0);
        }
        G.push(row); popOf.push(k);
      }
      // standardise columns
      for (let j = 0; j < NSNP; j++) {
        let m = 0; for (let i = 0; i < n; i++) m += G[i][j]; m /= n;
        let sd = 0; for (let i = 0; i < n; i++) sd += (G[i][j] - m) ** 2;
        sd = Math.sqrt(sd / n) || 1;
        for (let i = 0; i < n; i++) G[i][j] = (G[i][j] - m) / sd;
      }
      // Gram matrix and power iteration for 3 PCs
      const K = Array.from({ length: n }, () => new Float64Array(n));
      for (let i = 0; i < n; i++) for (let j = i; j < n; j++) {
        let s = 0; for (let k2 = 0; k2 < NSNP; k2++) s += G[i][k2] * G[j][k2];
        K[i][j] = K[j][i] = s / NSNP;
      }
      let trace = 0; for (let i = 0; i < n; i++) trace += K[i][i];
      const pcs = [], eigs = [];
      for (let c = 0; c < 3; c++) {
        let v = Array.from({ length: n }, () => r() - 0.5);
        let lam = 0;
        for (let it = 0; it < 120; it++) {
          const u = new Float64Array(n);
          for (let i = 0; i < n; i++) { let s = 0; for (let j = 0; j < n; j++) s += K[i][j] * v[j]; u[i] = s; }
          for (const prev of pcs) {                      // deflate
            let d = 0; for (let i = 0; i < n; i++) d += u[i] * prev[i];
            for (let i = 0; i < n; i++) u[i] -= d * prev[i];
          }
          let norm = Math.hypot(...u) || 1;
          lam = norm;
          v = Array.from(u, x => x / norm);
        }
        pcs.push(v); eigs.push(lam);
      }
      return { pcs, eigs, trace, popOf, n };
    }

    function rebuildPCA() {
      const { pcs, eigs, trace, popOf, n } = simulateAndProject();
      const scale = 13;
      if (!dots.length) {
        const g = new THREE.SphereGeometry(0.62, 20, 16);
        for (let i = 0; i < n; i++) {
          const m = new THREE.Mesh(g, mat(POP_COL[popOf[i]], { rough: 0.28, metal: 0.04, physical: true, clearcoat: 0.55 }));
          api2.scene.add(m); dots.push(m);
        }
      }
      const norm = a => { const mx = Math.max(...a.map(Math.abs)) || 1; return a.map(x => x / mx); };
      const [a, b, c] = [norm(pcs[0]), norm(pcs[1]), norm(pcs[2])];
      dots.forEach((m, i) => {
        m.position.set(a[i] * scale, b[i] * scale, c[i] * scale);
        m.material.color.setHex(POP_COL[popOf[i]]);
      });
      const pct = eigs.map(e => 100 * e / trace);
      out2.set(`Fst = ${fst.toFixed(3)} · migration ${(mig * 100).toFixed(0)}%\n` +
        `PC1 ${pct[0].toFixed(1)}% of variance · PC2 ${pct[1].toFixed(1)}% · PC3 ${pct[2].toFixed(1)}%\n` +
        `variance between populations ≈ ${(fst * 100).toFixed(0)}% — the other ${((1 - fst) * 100).toFixed(0)}% is within them`);
    }

    makeViewer(ctx, f2.stage, {
      camera: [0, 0, 60], autoRotate: true, autoRotateSpeed: 0.5, minDistance: 14, maxDistance: 160,
      build(api) {
        api2 = api;
        rebuildPCA();
        ['PC1', 'PC2', 'PC3'].forEach((t, i) => {
          const l = label(t, { color: PAL.ink3, size: 1.7 });
          l.position.set(i === 0 ? 15.2 : 0, i === 1 ? 15.2 : 0, i === 2 ? 15.2 : 0);
          api.scene.add(l);
        });
        const ax = new THREE.AxesHelper(14.5);
        ax.material.transparent = true; ax.material.opacity = 0.3;
        api.scene.add(ax);
        api.scene.position.y = 1.6;
        fitView(api, 35.5, 35.5, 1.0);
      }
    });
    f2.controls.append(
      slider({ label: 'Divergence (Fst)', min: 0, max: 0.25, step: 0.005, value: 0.12, format: v => v.toFixed(3), oninput: v => { fst = v; rebuildPCA(); } }),
      slider({ label: 'Migration / admixture', min: 0, max: 0.5, step: 0.02, value: 0, format: v => (v * 100).toFixed(0) + '%', oninput: v => { mig = v; rebuildPCA(); } }));

    /* ================== 3. LD and GWAS ================== */
    const s3 = el('section', { class: 'band', style: 'padding-top:0' });
    const w3 = el('div', { class: 'wrap' });
    s3.append(w3);
    w3.append(el('div', { class: 'prose' },
      el('h2', { text: 'Linkage disequilibrium: the thing that makes GWAS work, and ambiguous' }),
      el('p', { html: 'Recombination shuffles chromosomes, but not uniformly: it is concentrated in hotspots, leaving blocks of sequence that are inherited together. Within a block, genotypes at nearby sites are correlated — <strong>linkage disequilibrium</strong>, measured as r². This is what makes genotyping arrays viable: measure one <em>tag</em> SNP and you have effectively measured its whole block. A million markers can capture most common variation in a genome of three billion bases.' }),
      el('p', { html: 'The same correlation is what makes the result ambiguous. If the causal variant is correlated at r² = 0.9 with fifty neighbours, all fifty show almost the same association statistic, and the most significant one is as likely to be a neighbour as the cause — noise decides. Resolving that is <strong>fine-mapping</strong>: using the LD structure, functional annotation and multiple ancestries (whose LD blocks differ) to compute a credible set of variants that probably contains the causal one.' })));

    const f3 = fig({
      title: 'From genotypes to a Manhattan plot, and back into the block',
      hint: 'change the sample size and look at which SNP wins',
      aspect: '16/9',
      legend: [['#35506a', 'unlinked marker (low r²)'], [PAL.accent, 'high r² with the causal variant'],
      [PAL.accent2, 'the causal variant'], [PAL.warn, '95% credible set']],
      note: 'Simulated with a fixed seed: 1 800 null markers plus one 200-marker region containing a single causal variant, with LD falling off with distance. Association z-scores are drawn from the implied non-centrality, so the plot reacts to sample size in the same way a real study does. No real cohort data is used.'
    });
    w3.append(f3.root);

    let nSample = 50000, beta = 0.035, showCredible = false;
    let gwas = null;
    function simGWAS() {
      const r = rng(55);
      const NULLS = 1800, REGION = 200, CAUSAL = 120;
      const nulls = Array.from({ length: NULLS }, (_, i) => ({ chrPos: r(), z: gauss(r) }));
      const zc = beta * Math.sqrt(nSample) + gauss(r);          // non-centrality at the causal SNP
      const region = Array.from({ length: REGION }, (_, i) => {
        const d = Math.abs(i - CAUSAL);
        const r2 = Math.exp(-d / 26);                            // LD decay with distance
        const rho = Math.sqrt(r2);
        return { i, r2, z: rho * zc + Math.sqrt(Math.max(0, 1 - r2)) * gauss(r) };
      });
      const top = region.reduce((a, b) => Math.abs(b.z) > Math.abs(a.z) ? b : a);
      // credible set: SNPs whose approximate Bayes factor keeps them in the top 95% of posterior mass
      const bf = region.map(s => Math.exp(0.5 * s.z * s.z * 0.9));
      const tot = bf.reduce((a, b) => a + b, 0);
      const order = region.map((s, k) => [k, bf[k] / tot]).sort((a, b) => b[1] - a[1]);
      let acc = 0; const cred = new Set();
      for (const [k, pp] of order) { cred.add(k); acc += pp; if (acc > 0.95) break; }
      return { nulls, region, top, cred, causal: CAUSAL };
    }
    const c3 = canvas2d(ctx, f3.stage, (c, w, h) => {
      if (!gwas) gwas = simGWAS();
      const gap = 22, top = 24;
      const manW = w - gap * 2, manH = (h - top - 40) * 0.52;
      const Y = lp => top + manH - Math.min(1, lp / 30) * manH;
      c.fillStyle = PAL.ink3; c.font = "500 11px 'IBM Plex Mono', monospace"; c.textAlign = 'left';
      c.fillText('−log₁₀ p across the genome', gap, 14);
      c.strokeStyle = '#1e2832';
      [0, 10, 20, 30].forEach(v => {
        c.beginPath(); c.moveTo(gap, Y(v)); c.lineTo(w - gap, Y(v)); c.stroke();
        c.textAlign = 'right'; c.fillStyle = PAL.ink3; c.fillText(String(v), gap - 4, Y(v) + 4);
      });
      // genome-wide significance line
      c.strokeStyle = PAL.accent2; c.setLineDash([5, 4]);
      c.beginPath(); c.moveTo(gap, Y(7.3)); c.lineTo(w - gap, Y(7.3)); c.stroke(); c.setLineDash([]);
      c.fillStyle = PAL.accent2; c.textAlign = 'left'; c.font = "500 10px 'IBM Plex Mono', monospace";
      c.fillText('p = 5×10⁻⁸', gap + 4, Y(7.3) - 5);
      gwas.nulls.forEach(s => {
        const lp = -Math.log10(pFromZ(s.z));
        c.fillStyle = '#35506a';
        c.beginPath(); c.arc(gap + s.chrPos * manW * 0.78, Y(lp), 1.7, 0, 7); c.fill();
      });
      gwas.region.forEach(s => {
        const lp = -Math.log10(pFromZ(s.z));
        c.fillStyle = s.i === gwas.causal ? PAL.accent2 : PAL.accent;
        c.beginPath(); c.arc(gap + (0.8 + s.i / 200 * 0.18) * manW, Y(lp), s.i === gwas.causal ? 3.4 : 2, 0, 7); c.fill();
      });

      // zoom panel
      const zy = top + manH + 34, zh = h - zy - 24;
      c.fillStyle = PAL.ink3; c.font = "500 11px 'IBM Plex Mono', monospace";
      c.fillText('the associated region, coloured by r² with the causal variant', gap, zy - 8);
      const zx = s => gap + 26 + (s.i / 200) * (w - gap * 2 - 26);
      const zY = lp => zy + zh - Math.min(1, lp / 30) * zh;
      c.strokeStyle = '#1e2832'; c.strokeRect(gap + 26, zy, w - gap * 2 - 26, zh);
      c.font = "500 10px 'IBM Plex Mono', monospace"; c.textAlign = 'right';
      [0, 10, 20].forEach(v => {
        c.fillStyle = PAL.ink3; c.fillText(String(v), gap + 20, zY(v) + 3);
      });
      gwas.region.forEach(s => {
        const lp = -Math.log10(pFromZ(s.z));
        const t = s.r2;
        /* an r² ramp in colour, not opacity: at low alpha the unlinked markers
           simply disappeared instead of reading as low-r² neighbours */
        const col = [Math.round(53 + (46 - 53) * t), Math.round(80 + (230 - 80) * t), Math.round(106 + (194 - 106) * t)];
        c.fillStyle = s.i === gwas.causal ? PAL.accent2 : `rgb(${col[0]},${col[1]},${col[2]})`;
        const inCred = showCredible && gwas.cred.has(s.i);
        c.beginPath(); c.arc(zx(s), zY(lp), s.i === gwas.causal ? 5 : inCred ? 4.4 : 2.8, 0, 7); c.fill();
        if (inCred) { c.strokeStyle = PAL.warn; c.lineWidth = 1.2; c.stroke(); }
        if (s.i === gwas.causal) { c.strokeStyle = '#ffffff'; c.lineWidth = 1.2; c.stroke(); }
      });
      c.fillStyle = PAL.ink3; c.textAlign = 'center'; c.font = "500 10px 'IBM Plex Mono', monospace";
      c.fillText('marker position within the region  ·  −log₁₀ p on the vertical axis', gap + 26 + (w - gap * 2 - 26) / 2, zy + zh + 14);
      const topLp = -Math.log10(pFromZ(gwas.top.z));
      c.strokeStyle = '#ffffff55'; c.beginPath();
      c.arc(zx(gwas.top), zY(topLp), 7, 0, 7); c.stroke();
      c.fillStyle = PAL.ink2; c.font = "500 11px Inter, sans-serif"; c.textAlign = 'left';
      c.fillText(`top SNP: #${gwas.top.i}  (causal is #${gwas.causal}${gwas.top.i === gwas.causal ? ' — correct this time' : `, ${Math.abs(gwas.top.i - gwas.causal)} markers away`})`, gap + 8, zy + 16);
      if (showCredible) c.fillText(`95% credible set: ${gwas.cred.size} variants`, gap + 8, zy + 32);
    });
    f3.controls.append(
      slider({
        label: 'Sample size', min: 3, max: 6, step: 0.05, value: Math.log10(50000),
        format: v => Math.round(Math.pow(10, v)).toLocaleString(),
        oninput: v => { nSample = Math.round(Math.pow(10, v)); gwas = simGWAS(); c3.render(); }
      }),
      slider({
        label: 'Causal effect size', min: 0.005, max: 0.08, step: 0.001, value: 0.035,
        format: v => v.toFixed(3) + ' SD', oninput: v => { beta = v; gwas = simGWAS(); c3.render(); }
      }),
      el('div', { class: 'ctl' }, el('span', { class: 'lab', text: 'Fine-mapping' }),
        toggle({ label: '95% credible set', value: false, onchange: v => { showCredible = v; c3.render(); } })));

    /* ================== 4. scores and causation ================== */
    const s4 = el('section', { class: 'band', style: 'padding-top:0' });
    const w4 = el('div', { class: 'wrap' });
    s4.append(w4);
    w4.append(el('div', { class: 'grid' },
      card('≈ 0.1%', 'pairwise SNV difference', 'Two unrelated people differ at roughly one base in a thousand by substitution — a few million positions across the genome.'),
      card('5–15%', 'variance between populations', 'Depending on the populations and markers compared; the remaining 85–95% is within populations. Ancestry is continuous and continental labels are poor predictors of an individual genome.'),
      card('5×10⁻⁸', 'genome-wide significance', 'A Bonferroni correction for roughly a million independent common-variant tests. Not a law of nature — a convention for one testing regime.'),
      card('25–50%', 'score portability', 'Of the predictive accuracy a polygenic score achieves in the European-ancestry cohort it was trained in, typically only a quarter to a half survives in African-ancestry samples. The gap tracks genetic distance from the training cohort, and it is a property of the training data, not of the people being scored.')),
      el('div', { class: 'prose' },
        el('h3', { text: 'Polygenic scores and why they travel badly' }),
        el('p', { html: 'A <strong>polygenic score</strong> sums the effects of thousands to millions of variants, weighted by GWAS estimates. For traits like height it captures a real fraction of variance; for most diseases it provides modest risk stratification, not diagnosis. Its accuracy drops in populations unlike the training cohort for three compounding reasons: LD differs, so the tag SNP no longer tracks the causal variant equally well; allele frequencies differ, so a variant may be informative in one group and almost absent in another; and the environments and population structure differ, so effect estimates do not transfer cleanly. Since the training cohorts have been overwhelmingly European-ancestry, the practical result is a tool that works best for the group already best served — an equity problem, not just a statistical one.' }),
        el('h3', { text: 'Heritability is not destiny, and association is not cause' }),
        el('p', { html: '<strong>Heritability</strong> is the share of variation in a trait, <em>in a particular population and environment</em>, attributable to genetic variation. It says nothing about how modifiable a trait is — myopia is highly heritable and also strongly affected by time spent outdoors — and nothing about individuals. Change the environment, change the heritability.' }),
        el('p', { html: 'Teasing cause from association sometimes has a genetic solution. <strong>Mendelian randomisation</strong> uses variants that affect an exposure (say, LDL cholesterol) as instruments: because alleles are assigned at conception and shuffled by meiosis, they are mostly independent of the lifestyle confounders that plague observational epidemiology. If the LDL-raising alleles also raise heart-disease risk in proportion, that supports a causal path. It is a powerful trick, and it fails exactly when its assumptions do — when a variant affects the outcome through some other route (pleiotropy), or when population structure correlates with both.' })),
      el('div', { class: 'callout warn' },
        el('h4', { text: 'A caution that carries into the model chapters' }),
        el('p', { html: 'Every dataset in this track is a sample of people, collected somewhere, by someone, with inclusion criteria. Models trained on it — polygenic scores, variant-effect predictors, the sequence models in Track 4 — inherit that sampling. When you read a benchmark number, ask who was in the training set and who the model will be used on.' })));

    /* ================== quiz ================== */
    const s5 = el('section', { class: 'band', style: 'padding-top:0' });
    s5.append(el('div', { class: 'wrap' }, quiz(ctx, [
      {
        q: 'A new allele arises in a population of 1 000 breeding individuals and is advantageous, with s = 0.0002. What is most likely to happen?',
        options: ['It sweeps to fixation because selection always wins', 'It is probably lost, because s is smaller than 1/(2N) and drift dominates', 'It stays at exactly its starting frequency', 'It causes the population to grow'],
        answer: 1,
        why: 'With 2N = 2 000, the drift threshold 1/(2N) = 0.0005 is larger than s, so the allele is effectively neutral: its fixation probability is close to its starting frequency, 1/2N. This is why effective population size governs which selection pressures a species can respond to at all.'
      },
      {
        q: 'A GWAS finds its strongest signal at a SNP inside an intron with no known function. The 60 SNPs around it are nearly as significant. What is the right conclusion?',
        options: ['That SNP causes the trait', 'The intron contains the causal gene', 'Some variant in this LD block affects the trait; which one, and through which gene, is not yet determined', 'The association is a false positive'],
        answer: 2,
        why: 'The association localises a block, not a variant. Identifying the causal variant needs fine-mapping; identifying the gene it acts on needs regulatory data, since the target is frequently not the nearest gene. Multi-ancestry studies help because LD blocks are shorter and differently structured in populations with deeper history.'
      },
      {
        q: 'A polygenic score for a disease has an AUC of 0.64 in the cohort where it was trained and 0.55 in another ancestry group. Why?',
        options: ['The disease is not genetic in the second group', 'LD patterns, allele frequencies and environments differ, so GWAS-estimated weights on tag SNPs transfer imperfectly', 'The second group was genotyped with a worse array', 'Polygenic scores are always exactly 0.5 outside the training set'],
        answer: 1,
        why: 'Scores are built on tag SNPs, not causal variants, so they depend on the LD structure of the training population. Portability improves with multi-ancestry GWAS and with fine-mapped, causally weighted scores — which is one reason diversifying cohorts is a technical priority, not only an ethical one.'
      }
    ])));

    root.append(s1, s2, s3, s4, s5);
  }
};

function card(stat, title, body) {
  return el('article', { class: 'card' },
    el('span', { class: 'stat', text: stat }),
    el('h4', { text: title }),
    el('p', { text: body }));
}
