import {
  el, fig, makeViewer, fitView, slider, segmented, toggle, button, readout,
  canvas2d, quiz, mat, label, rng, PAL, BASE_COLOR, THREE
} from '../kit.js';
import { buildHelix, B_DNA } from '../lib/helix.js';

/* ---------- idealised position weight matrices ----------
   Built from published consensus strings, not from ChIP count data: each
   consensus base gets p=0.85, degenerate positions split 0.45/0.45. Shapes are
   right, exact probabilities are not. */
const BASES = ['A', 'C', 'G', 'T'];
function pwmFromConsensus(cons) {
  const IUPAC = { A: 'A', C: 'C', G: 'G', T: 'T', R: 'AG', Y: 'CT', W: 'AT', S: 'CG', K: 'GT', M: 'AC', N: 'ACGT' };
  return [...cons].map(ch => {
    const allowed = IUPAC[ch] || 'ACGT';
    const col = {};
    const strong = allowed.length === 1 ? 0.85 : allowed.length === 2 ? 0.45 : 0.25;
    const weak = allowed.length === 4 ? 0.25 : (1 - strong * allowed.length) / (4 - allowed.length);
    BASES.forEach(b => { col[b] = allowed.includes(b) ? strong : weak; });
    return col;
  });
}
const MOTIFS = {
  GATA: { label: 'GATA factor — WGATAR', cons: 'WGATAR', about: 'Blood and heart lineage factors. Short and degenerate, so it matches by chance constantly.' },
  TATA: { label: 'TATA box — TATAWAWR', cons: 'TATAWAWR', about: 'A core-promoter element bound by TBP; present at only a minority of human promoters.' },
  CTCF: { label: 'CTCF core — CCGCGNGGNGGCAG', cons: 'CCGCGNGGNGGCAG', about: 'Long and information-rich, which is why CTCF sites are among the most predictable in the genome. You meet CTCF again in 3D genome.' },
  CREB: { label: 'CREB — TGACGTCA', cons: 'TGACGTCA', about: 'A palindromic cAMP-response element: the same site reads identically on both strands.' }
};
for (const m of Object.values(MOTIFS)) m.pwm = pwmFromConsensus(m.cons);

const score = (pwm, seq, i) => {
  let s = 0;
  for (let k = 0; k < pwm.length; k++) {
    const b = seq[i + k];
    if (b === undefined) return -Infinity;
    s += Math.log2((pwm[k][b] ?? 0.001) / 0.25);
  }
  return s;
};
const maxScore = pwm => pwm.reduce((s, c) => s + Math.log2(Math.max(...BASES.map(b => c[b])) / 0.25), 0);
const infoContent = col => 2 + BASES.reduce((s, b) => s + (col[b] > 0 ? col[b] * Math.log2(col[b]) : 0), 0);

function randomSeq(n, seed, gc = 0.41) {
  const r = rng(seed); let s = '';
  for (let i = 0; i < n; i++) {
    const x = r();
    s += x < gc / 2 ? 'G' : x < gc ? 'C' : x < gc + (1 - gc) / 2 ? 'A' : 'T';
  }
  return s;
}
function plant(seq, sites) {
  const a = [...seq];
  for (const [pos, s] of sites) [...s].forEach((c, k) => { a[pos + k] = c; });
  return a.join('');
}

export default {
  title: 'Gene regulation',
  lede: 'Every cell in your body carries the same genome, yet a neuron and a liver cell share almost nothing in behaviour. The difference is which genes are read, how often, and when — decided by proteins that find short, fuzzy addresses in three billion base pairs of sequence.',
  questions: ['How does a protein find one site in a genome?', 'What is a motif, really?', 'Why does an 8 bp site not work on its own?', 'How do enhancers act from far away?'],

  async render(root, ctx) {
    /* ===================== 1. finding a site ===================== */
    const s1 = el('section', { class: 'band' });
    const w1 = el('div', { class: 'wrap' });
    s1.append(w1);
    w1.append(el('div', { class: 'prose' },
      el('h2', { text: 'The needle-in-a-haystack problem' }),
      el('p', { html: 'A <strong>transcription factor</strong> (TF) is a protein that binds DNA at particular sequences and changes how much nearby genes are transcribed. Humans have about 1 600 of them. As you saw in <em>The double helix</em>, a TF does not read letters: it presses a recognition surface — classically an α-helix — into the <strong>major groove</strong> and tests the pattern of hydrogen-bond donors, acceptors and methyl groups presented by the base-pair edges there. Matching is physical and graded, so a site that is almost right still binds, just more weakly and more briefly.' }),
      el('p', { html: 'That immediately creates a counting problem. A perfectly specified 6 bp site occurs by chance about once every 4<sup>6</sup> = 4 096 bp — roughly <strong>750 000 times</strong> in a 3 Gb genome. Even a 10 bp site occurs about 3 000 times by chance. Yet a typical TF occupies only a few thousand to tens of thousands of positions in a given cell type, and functionally matters at far fewer. The sequence motif is real, but it is nowhere near sufficient.' }),
      el('p', { html: 'Watch the search below. The protein slides along the duplex — real TFs do this, alternating one-dimensional sliding with three-dimensional hopping, which speeds up target finding far beyond free diffusion — and pauses where the local score crosses a threshold. Lower the threshold and it stops everywhere; raise it and it walks past real sites.' })));

    const SEQ_LEN = 64;
    const scanSeq = plant(randomSeq(SEQ_LEN, 7), [[12, 'AGATAA'], [40, 'TGATAG'], [52, 'AGATAT']]);
    const f1 = fig({
      title: 'A transcription factor scanning for its site',
      hint: 'drag to orbit · the bars under the helix are the match score at each position',
      legend: [[PAL.A, 'A'], [PAL.T, 'T'], [PAL.C, 'C'], [PAL.G, 'G'], [PAL.accent, 'score above threshold'], [PAL.accent2, 'bound factor']],
      note: 'The scan is a real PWM scan of the sequence shown, using the idealised GATA matrix (WGATAR) described below. The protein body is a cartoon; sliding, hopping and residence times are compressed into one animation. Occupancy is the Hill-type fraction bound at the chosen concentration, not a measurement.'
    });
    w1.append(f1.root);

    let threshold = 4.5, conc = 1.0, running = true;
    let scanPos = 0, dwell = 0;
    let tfBody = null, bars = [], scores = [];
    const motifGATA = MOTIFS.GATA.pwm;
    const rise = B_DNA.rise;
    const xOf = i => (i - (SEQ_LEN - 1) / 2) * rise;

    const out1 = readout();
    f1.stage.append(el('div', { class: 'overlay' }, out1));

    const v1 = makeViewer(ctx, f1.stage, {
      camera: [0, 0, 60], minDistance: 12, maxDistance: 220,
      build(api) {
        const helix = buildHelix(THREE, scanSeq, { style: 'ladder' });
        const wrapper = new THREE.Group();
        wrapper.rotation.z = -Math.PI / 2;
        wrapper.add(helix);
        api.scene.add(wrapper);

        scores = [];
        for (let i = 0; i <= SEQ_LEN - motifGATA.length; i++) scores.push(score(motifGATA, scanSeq, i));
        const maxS = maxScore(motifGATA);
        const barGeo = new THREE.BoxGeometry(rise * 0.75, 1, 1.3);
        bars = scores.map((sc, i) => {
          const hgt = Math.max(0.12, (Math.max(0, sc) / maxS) * 6);
          const m = new THREE.Mesh(barGeo, mat(0x2a3744, { rough: 0.6 }));
          m.scale.y = hgt;
          m.position.set(xOf(i + (motifGATA.length - 1) / 2), -12 + hgt / 2, 0);
          m.userData = { i, sc };
          api.scene.add(m);
          return m;
        });

        // baseline + threshold plane
        const base = new THREE.Mesh(new THREE.BoxGeometry(SEQ_LEN * rise, 0.08, 1.3), mat(0x1e2832, { flat: true }));
        base.position.y = -12; api.scene.add(base);
        const thrLine = new THREE.Mesh(new THREE.BoxGeometry(SEQ_LEN * rise, 0.06, 1.6), mat(0xff4fa3, { flat: true }));
        thrLine.name = 'thr'; api.scene.add(thrLine);

        // TF body: two recognition helices on a globular base
        tfBody = new THREE.Group();
        const core = new THREE.Mesh(new THREE.SphereGeometry(2.1, 20, 16), mat(0xff4fa3, { rough: 0.45 }));
        core.scale.set(1.25, 1, 1);
        tfBody.add(core);
        [-0.85, 0.85].forEach(dz => {
          const fingerGeo = new THREE.CapsuleGeometry(0.5, 2.0, 6, 12);
          const f = new THREE.Mesh(fingerGeo, mat(0xffa0cd, { rough: 0.5 }));
          f.position.set(0, -2.1, dz);
          tfBody.add(f);
        });
        tfBody.add(label('TF', { color: '#ffd4e8', size: 1.6 }).translateY(3.4));
        api.scene.add(tfBody);

        api.hover(() => bars, hit => {
          const d = hit.object.userData;
          return `position ${d.i + 1}\n${scanSeq.slice(d.i, d.i + motifGATA.length)}\nscore ${d.sc.toFixed(2)} bits (max ${maxS.toFixed(1)})`;
        });
        api.scene.position.y = 3;
        fitView(api, 28, SEQ_LEN * rise + 6);
      },
      tick(api, dt) {
        if (!tfBody) return;
        const thr = api.scene.getObjectByName('thr');
        if (thr) thr.position.y = -12 + (threshold / maxScore(motifGATA)) * 6;
        if (running) {
          if (dwell > 0) dwell -= dt;
          else {
            scanPos += dt * 9;
            if (scanPos > scores.length - 1) scanPos = 0;
            const i = Math.round(scanPos);
            if (scores[i] >= threshold) dwell = 1.4;
          }
        }
        const i = Math.round(scanPos);
        tfBody.position.set(xOf(i + (motifGATA.length - 1) / 2), 6.4 + (dwell > 0 ? -1.4 : Math.sin(performance.now() / 160) * 0.35), 0);
        tfBody.scale.setScalar(dwell > 0 ? 1.12 : 1);
        bars.forEach((b, k) => {
          const hit = scores[k] >= threshold;
          b.material = hit ? hitMat : missMat;
          b.material.needsUpdate = true;
        });
        const nHits = scores.filter(s => s >= threshold).length;
        const occ = Math.pow(conc, 1) / (1 + Math.pow(conc, 1));
        out1.set(
          `scanning position ${i + 1} / ${scores.length}   score ${scores[i] === -Infinity ? '—' : scores[i].toFixed(2)}\n` +
          `${dwell > 0 ? 'BOUND' : 'sliding'} · threshold ${threshold.toFixed(1)} bits\n` +
          `sites above threshold here: ${nHits} in ${SEQ_LEN} bp → ≈ ${Math.round(nHits / SEQ_LEN * 1e6).toLocaleString()} per Mb\n` +
          `occupancy at this concentration ≈ ${(occ * 100).toFixed(0)}%`);
      }
    });
    const hitMat = mat(PAL.accent, { rough: 0.4 });
    const missMat = mat(0x2a3744, { rough: 0.6 });

    f1.controls.append(
      slider({ label: 'Binding threshold', min: 0, max: 9, step: 0.1, value: 4.5, format: v => v.toFixed(1) + ' bits', oninput: v => { threshold = v; } }),
      slider({ label: 'TF concentration', min: 0.05, max: 10, step: 0.05, value: 1, format: v => v.toFixed(2) + ' × Kd', oninput: v => { conc = v; } }),
      el('div', { class: 'ctl' }, el('span', { class: 'lab', text: 'Scan' }),
        toggle({ label: 'Running', value: true, onchange: v => { running = v; } })));

    w1.append(el('div', { class: 'prose' },
      el('h3', { text: 'What turns a match into a site' }),
      el('p', { html: 'Four things separate the few thousand sites a factor actually uses from the million sequences that merely match:' })),
      el('ol', { class: 'steps' },
        el('li', { html: '<strong>Accessibility.</strong> Most of the genome is wrapped in nucleosomes or compacted heterochromatin. A site inside a nucleosome is largely invisible; pioneer factors such as FOXA1 are the exception that can engage closed chromatin and open it.' }),
        el('li', { html: '<strong>Cooperativity.</strong> Factors bind in clusters, stabilising one another directly or by competing with nucleosomes together. Two weak sites side by side beat one strong site alone.' }),
        el('li', { html: '<strong>Concentration.</strong> Occupancy follows a binding curve. A factor present at low nuclear concentration fills only its best sites; raise the concentration and weaker sites start to fill, which is exactly how a dose signal becomes a graded expression response.' }),
        el('li', { html: '<strong>Context.</strong> The same site in a different cell type, with different partners and a different local chromatin state, simply does nothing. This is why motif scanning alone is a poor predictor, and why the sequence models in <em>AlphaGenome</em> learn chromatin context rather than motifs in isolation.' })));

    /* ===================== 2. PWM explorer ===================== */
    const s2 = el('section', { class: 'band', style: 'padding-top:0' });
    const w2 = el('div', { class: 'wrap' });
    s2.append(w2);
    w2.append(el('div', { class: 'prose' },
      el('h2', { text: 'A motif is a probability model' }),
      el('p', { html: 'The standard description of a binding preference is a <strong>position weight matrix</strong>: for each position in the site, the probability of each base. The familiar sequence logo draws that matrix with each column scaled to its <strong>information content</strong>, 2 − H bits, where H is the Shannon entropy of that column. A column that must be G is worth 2 bits; a column that tolerates anything is worth 0. Add the columns and you get the total information in the motif, which is roughly the log<sub>2</sub> of how rare the site should be by chance.' }),
      el('p', { html: 'Scanning scores each window as the log-odds of the matrix against a background base composition. The score threshold is a dial between missing real sites and drowning in false ones — and because the genome is enormous, even a very good threshold yields thousands of chance matches per megabase for a short motif. Try it:' })));

    const f2 = fig({
      title: 'Motif logo and genome-wide scanning',
      hint: 'change motif and threshold',
      aspect: '16/9',
      note: 'Matrices are idealised from published consensus sequences (0.85 for a fixed base, 0.45/0.45 for a degenerate one) rather than taken from count data, so logo heights are schematic. The false-positive rate is measured live by scanning 200 kb of sequence generated at 41% GC, which is roughly the human genome average.'
    });
    w2.append(f2.root);

    let motifKey = 'GATA', thr2 = 6, userSeq = plant(randomSeq(320, 21), [[40, 'AGATAA'], [150, 'TGATAG'], [250, 'AGATAT'], [300, 'AGATAA']]);
    const bgSeq = randomSeq(200000, 99);
    const bgCache = {};            // motif -> sorted background scores, computed once
    let fpPerMb = 0;
    function measureFP() {
      const pwm = MOTIFS[motifKey].pwm;
      if (!bgCache[motifKey]) {
        const arr = new Float32Array(bgSeq.length - pwm.length + 1);
        for (let i = 0; i < arr.length; i++) arr[i] = score(pwm, bgSeq, i);
        arr.sort();
        bgCache[motifKey] = arr;
      }
      const arr = bgCache[motifKey];
      // binary search for the first score >= threshold
      let lo = 0, hi = arr.length;
      while (lo < hi) { const mid = (lo + hi) >> 1; if (arr[mid] < thr2) lo = mid + 1; else hi = mid; }
      fpPerMb = (arr.length - lo) / (bgSeq.length / 1e6);
    }
    measureFP();

    const c2 = canvas2d(ctx, f2.stage, (c, w, h) => {
      const pwm = MOTIFS[motifKey].pwm;
      const pad = 16, logoH = Math.min(h * 0.52, 190);
      c.fillStyle = PAL.ink3; c.font = "500 11px 'IBM Plex Mono', monospace"; c.textAlign = 'left';
      c.fillText('information content (bits)', pad, 16);
      // axis
      c.strokeStyle = '#1e2832';
      for (let b = 0; b <= 2; b++) {
        const y = 26 + logoH - (b / 2) * logoH;
        c.beginPath(); c.moveTo(pad + 26, y); c.lineTo(w - pad, y); c.stroke();
        c.fillStyle = PAL.ink3; c.textAlign = 'right'; c.fillText(String(b), pad + 20, y + 4);
      }
      const colW = Math.min(44, (w - pad * 2 - 26) / pwm.length);
      const x0 = pad + 30;
      pwm.forEach((col, i) => {
        const ic = Math.max(0, infoContent(col));
        let y = 26 + logoH;
        BASES.map(b => [b, col[b]]).sort((a, b) => a[1] - b[1]).forEach(([b, p]) => {
          const hgt = (p * ic / 2) * logoH;
          if (hgt < 0.6) return;
          c.save();
          c.translate(x0 + i * colW + colW / 2, y);
          c.scale(colW / 30, hgt / 30);
          c.fillStyle = BASE_COLOR[b];
          c.font = "700 36px 'IBM Plex Mono', monospace";
          c.textAlign = 'center'; c.textBaseline = 'alphabetic';
          c.fillText(b, 0, 2);
          c.restore();
          y -= hgt;
        });
        c.fillStyle = PAL.ink3; c.font = "500 10px 'IBM Plex Mono', monospace"; c.textAlign = 'center';
        c.fillText(String(i + 1), x0 + i * colW + colW / 2, 26 + logoH + 14);
      });
      const total = pwm.reduce((s, col) => s + Math.max(0, infoContent(col)), 0);
      c.fillStyle = PAL.ink2; c.textAlign = 'left'; c.font = "500 12px 'IBM Plex Mono', monospace";
      c.fillText(`${pwm.length} bp · ${total.toFixed(1)} bits total · roughly once per ${Math.round(Math.pow(2, total)).toLocaleString()} bp by chance`, pad, 26 + logoH + 34);

      // scan track
      const trackY = 26 + logoH + 58, trackH = Math.max(28, h - trackY - 34);
      const hits = [];
      let best = -Infinity, bestI = 0;
      for (let i = 0; i <= userSeq.length - pwm.length; i++) {
        const sc = score(pwm, userSeq, i);
        if (sc > best) { best = sc; bestI = i; }
        if (sc >= thr2) hits.push([i, sc]);
      }
      c.fillStyle = '#0b1016'; c.fillRect(pad, trackY, w - pad * 2, trackH);
      c.strokeStyle = '#1e2832'; c.strokeRect(pad, trackY, w - pad * 2, trackH);
      const sx = i => pad + (i / userSeq.length) * (w - pad * 2);
      const maxS = maxScore(pwm);
      for (let i = 0; i <= userSeq.length - pwm.length; i++) {
        const sc = score(pwm, userSeq, i);
        if (sc <= 0) continue;
        const hgt = (sc / maxS) * (trackH - 10);
        c.fillStyle = sc >= thr2 ? PAL.accent : '#24313d';
        c.fillRect(sx(i), trackY + trackH - hgt - 2, Math.max(1, (w - pad * 2) / userSeq.length), hgt);
      }
      c.fillStyle = PAL.accent2; c.font = "500 11px 'IBM Plex Mono', monospace";
      c.fillText(`${hits.length} hit${hits.length === 1 ? '' : 's'} in ${userSeq.length} bp  ·  best ${best.toFixed(1)} bits at ${bestI + 1}  ·  background false positives ≈ ${Math.round(fpPerMb).toLocaleString()} per Mb`, pad, h - 12);
    });

    f2.controls.append(
      segmented({
        label: 'Motif', value: 'GATA',
        options: Object.entries(MOTIFS).map(([k, m]) => [k, k]),
        onchange: v => { motifKey = v; aboutEl.textContent = MOTIFS[v].about; thrCtl.input.max = maxScore(MOTIFS[v].pwm).toFixed(1); measureFP(); c2.render(); }
      }),
      (() => {
        const sl = slider({
          label: 'Score threshold', min: 0, max: 18, step: 0.25, value: 6, format: v => v.toFixed(2) + ' bits',
          oninput: v => { thr2 = v; measureFP(); c2.render(); }
        });
        return sl;
      })());
    const thrCtl = f2.controls.lastChild;
    const aboutEl = el('p', { class: 'fig-note', style: 'border-top:1px solid var(--line);margin:0', text: MOTIFS.GATA.about });
    f2.root.append(aboutEl);

    /* ===================== 3. enhancer hub ===================== */
    const s3 = el('section', { class: 'band', style: 'padding-top:0' });
    const w3 = el('div', { class: 'wrap' });
    s3.append(w3);
    w3.append(el('div', { class: 'prose' },
      el('h2', { text: 'Enhancers, and how distance stops mattering' }),
      el('p', { html: 'Promoters sit at the start of a gene and are where the polymerase assembles. <strong>Enhancers</strong> are separate stretches, typically a few hundred base pairs holding clusters of TF sites, that increase transcription of a target — often from tens or hundreds of kilobases away, sometimes over a megabase, sometimes from the other side of intervening genes they ignore. Silencers do the reverse; insulators, marked by CTCF, block the interaction entirely.' }),
      el('p', { html: 'Distance stops mattering because chromatin is a flexible polymer: the enhancer and promoter are brought into physical proximity, and the loop is constrained by the architecture you will meet in <em>3D genome</em>. Once together, the TFs, coactivators and Mediator bound at the enhancer form a locally concentrated <strong>hub</strong> — current models describe it as a condensate or a high-local-concentration cloud rather than a rigid wire — which raises the rate at which polymerase initiates at the promoter. Transcription then comes out in <strong>bursts</strong>: enhancer contact raises burst frequency more than burst size.' })));

    const f3 = fig({
      title: 'Three enhancers, one promoter',
      hint: 'raise a factor and watch the contact form',
      legend: [['#7aa2ff', 'chromatin'], [PAL.accent, 'promoter'], [PAL.warn, 'enhancer 1'], [PAL.accent2, 'enhancer 2'], ['#c678ff', 'enhancer 3'], ['#ffffff', 'RNA']],
      note: 'A toy polymer: 48 beads linked by springs, with weak confinement and thermal jitter, plus an attraction between an engaged enhancer and the promoter. Output rate is proportional to the number of enhancers currently in contact, and transcripts are released in bursts of three. Illustrative dynamics, not a fit to measured data.'
    });
    w3.append(f3.root);

    const N = 48, PROM = 24, ENH = [6, 20, 42];
    const ENH_COL = [PAL.warn, PAL.accent2, '#c678ff'];
    let tfLevel = [0.2, 0.2, 0.2], logic = 'additive';
    let beads = [], pos = [], vel = [], rnaPool = [], rnaMade = 0, burstT = 0;
    const out3 = readout();
    f3.stage.append(el('div', { class: 'overlay' }, out3));

    const v3 = makeViewer(ctx, f3.stage, {
      camera: [0, 0, 70], minDistance: 20, maxDistance: 220, autoRotate: true, autoRotateSpeed: 0.35,
      build(api) {
        const r = rng(5);
        const beadGeo = new THREE.SphereGeometry(1, 14, 12);
        const chromMat = mat(0x7aa2ff, { rough: 0.5 });
        for (let i = 0; i < N; i++) {
          const ei = ENH.indexOf(i);
          const m = new THREE.Mesh(beadGeo, i === PROM ? mat(PAL.accent, { rough: 0.3 }) : ei >= 0 ? mat(ENH_COL[ei], { rough: 0.35 }) : chromMat);
          m.scale.setScalar(i === PROM ? 1.9 : ei >= 0 ? 1.7 : 0.9);
          const t = (i - N / 2) * 1.25;
          pos.push(new THREE.Vector3(t, Math.sin(i * 0.6) * 4 + (r() - 0.5) * 2, Math.cos(i * 0.5) * 4 + (r() - 0.5) * 2));
          vel.push(new THREE.Vector3());
          m.position.copy(pos[i]);
          api.scene.add(m); beads.push(m);
        }
        const promLab = label('promoter', { color: PAL.accent, size: 2.2 });
        promLab.name = 'promLab'; api.scene.add(promLab);
        ENH.forEach((e, k) => {
          const l = label('E' + (k + 1), { color: ENH_COL[k], size: 2.0 });
          l.name = 'enhLab' + k; api.scene.add(l);
        });
        fitView(api, 30, 66);
      },
      tick(api, dt, tNow) {
        const engaged = tfLevel.map(v => v > 0.5);
        // spring relaxation
        for (let it = 0; it < 2; it++) {
          for (let i = 0; i < N; i++) {
            const f = new THREE.Vector3();
            if (i > 0) f.add(springF(pos[i], pos[i - 1], 1.5));
            if (i < N - 1) f.add(springF(pos[i], pos[i + 1], 1.5));
            f.addScaledVector(pos[i], -0.012);              // weak confinement
            f.x += (noise(i * 0.7 + tNow * 0.6) - 0.5) * 0.5;   // thermal motion
            f.y += (noise(i * 1.3 + 11 + tNow * 0.5) - 0.5) * 0.9;
            f.z += (noise(i * 0.9 + 23 + tNow * 0.7) - 0.5) * 0.9;
            ENH.forEach((e, k) => {
              if (!engaged[k]) return;
              if (i === e) f.add(springF(pos[i], pos[PROM], 3.2).multiplyScalar(0.55 * tfLevel[k]));
              if (i === PROM) f.add(springF(pos[i], pos[e], 3.2).multiplyScalar(0.55 * tfLevel[k]));
            });
            vel[i].addScaledVector(f, dt * 6).multiplyScalar(0.86);
            pos[i].addScaledVector(vel[i], dt * 6);
          }
        }
        beads.forEach((b, i) => b.position.copy(pos[i]));
        const promLab = api.scene.getObjectByName('promLab');
        if (promLab) promLab.position.copy(pos[PROM]).add(new THREE.Vector3(0, 3.8, 0));
        ENH.forEach((e, k) => {
          const l = api.scene.getObjectByName('enhLab' + k);
          if (l) l.position.copy(pos[e]).add(new THREE.Vector3(0, -3.0, 0));
          beads[e].material.emissiveIntensity = engaged[k] ? 0.7 : 0.06;
        });

        // how many enhancers are actually in contact
        const contacts = ENH.filter(e => pos[e].distanceTo(pos[PROM]) < 6).length;
        const rate = logic === 'additive' ? contacts * 0.9 : (contacts === ENH.length ? 3.2 : 0);
        burstT -= dt;
        if (rate > 0 && burstT <= 0) {
          burstT = 1 / rate;
          for (let k = 0; k < 3; k++) {
            const s = new THREE.Mesh(new THREE.SphereGeometry(0.55, 8, 6), mat(0xffffff, { flat: true }));
            s.position.copy(pos[PROM]);
            s.userData.v = new THREE.Vector3((Math.random() - 0.5) * 6, 8 + Math.random() * 4, (Math.random() - 0.5) * 6);
            s.userData.life = 1.6;
            api.scene.add(s); rnaPool.push(s); rnaMade++;
          }
        }
        for (let i = rnaPool.length - 1; i >= 0; i--) {
          const s = rnaPool[i];
          s.userData.life -= dt;
          s.position.addScaledVector(s.userData.v, dt);
          s.material.opacity = Math.max(0, s.userData.life / 1.6);
          s.material.transparent = true;
          if (s.userData.life <= 0) { api.scene.remove(s); s.geometry.dispose(); s.material.dispose(); rnaPool.splice(i, 1); }
        }
        out3.set(`enhancers engaged: ${engaged.filter(Boolean).length}/3 · in contact now: ${contacts}\n` +
          `logic: ${logic === 'additive' ? 'additive (each contact adds)' : 'AND (all three required)'}\n` +
          `transcripts produced: ${rnaMade}`);
      }
    });
    const noise = x => { const s = Math.sin(x * 12.9898) * 43758.5453; return s - Math.floor(s); };
    function springF(a, b, rest) {
      const d = new THREE.Vector3().subVectors(b, a);
      const len = Math.max(0.001, d.length());
      return d.multiplyScalar((len - rest) / len * 1.0);
    }

    f3.controls.append(
      ...[0, 1, 2].map(k => slider({
        label: `Factor at E${k + 1}`, min: 0, max: 1, step: 0.01, value: 0.2,
        format: v => (v * 100).toFixed(0) + '%', oninput: v => { tfLevel[k] = v; }
      })),
      segmented({
        label: 'Promoter logic', value: 'additive',
        options: [['additive', 'Additive'], ['and', 'AND gate']],
        onchange: v => { logic = v; }
      }));

    /* ===================== 4. dose response ===================== */
    const s4 = el('section', { class: 'band', style: 'padding-top:0' });
    const w4 = el('div', { class: 'wrap' });
    s4.append(w4);
    w4.append(el('div', { class: 'prose' },
      el('h3', { text: 'From concentration to decision' }),
      el('p', { html: 'A single binding site gives a gentle, hyperbolic response to factor concentration: double the factor, get somewhat more output. Cells frequently need something sharper — a threshold, a switch, a decision. <strong>Cooperativity</strong> provides it. When n molecules must bind together, the response follows a Hill curve with exponent n and becomes steeply sigmoidal. Combine two factors with an AND requirement and the gene fires only where both are present, which is how a few hundred factors can carve an embryo into distinct territories.' })));

    const f4 = fig({
      title: 'Hill curves and combinatorial logic',
      hint: 'drag the Hill coefficient',
      aspect: '16/8',
      note: 'Left: fraction bound = cⁿ/(Kⁿ + cⁿ). Right: the same function for two factors combined by the chosen logic, over a 2D concentration plane. Pure models — real promoters sit somewhere between these idealisations.'
    });
    w4.append(f4.root);
    let hillN = 2, K = 1, gate = 'AND';
    const c4 = canvas2d(ctx, f4.stage, (c, w, h) => {
      const gap = 26, panelW = (w - gap * 3) / 2, panelH = h - 46;
      const hill = (x, n) => Math.pow(x, n) / (Math.pow(K, n) + Math.pow(x, n));
      // left: curves
      const lx = gap, ly = 26;
      c.fillStyle = PAL.ink3; c.font = "500 11px 'IBM Plex Mono', monospace"; c.textAlign = 'left';
      c.fillText('fraction bound vs concentration', lx, 16);
      c.strokeStyle = '#1e2832';
      c.strokeRect(lx, ly, panelW, panelH);
      const X = v => lx + ((Math.log10(v) + 2) / 4) * panelW;
      const Y = v => ly + panelH - v * panelH;
      [1, 2, 4, 8].forEach(n => {
        c.strokeStyle = n === hillN ? PAL.accent : '#2a3744';
        c.lineWidth = n === hillN ? 2.6 : 1.2;
        c.beginPath();
        for (let e = -2; e <= 2.001; e += 0.04) { const x = Math.pow(10, e); const px = X(x), py = Y(hill(x, n)); e === -2 ? c.moveTo(px, py) : c.lineTo(px, py); }
        c.stroke();
        c.fillStyle = n === hillN ? PAL.accent : PAL.ink3;
        c.font = "500 10px 'IBM Plex Mono', monospace";
        c.fillText('n = ' + n, lx + panelW - 52, ly + 16 + [1, 2, 4, 8].indexOf(n) * 14);
      });
      c.fillStyle = PAL.ink3; c.textAlign = 'right'; c.font = "500 10px 'IBM Plex Mono', monospace";
      [0, 0.5, 1].forEach(v => c.fillText(v.toFixed(1), lx - 3, Y(v) + 3));
      c.textAlign = 'left';
      c.strokeStyle = PAL.accent2; c.lineWidth = 1; c.setLineDash([3, 3]);
      c.beginPath(); c.moveTo(X(K), ly); c.lineTo(X(K), ly + panelH); c.stroke(); c.setLineDash([]);
      c.fillStyle = PAL.ink3; c.textAlign = 'center';
      c.fillText('K', X(K), ly + panelH + 14);
      c.fillText('0.01×', X(0.01) + 14, ly + panelH + 14);
      c.fillText('100×', X(100) - 14, ly + panelH + 14);

      // right: 2D logic plane
      const rx = gap * 2 + panelW;
      c.fillStyle = PAL.ink3; c.textAlign = 'left';
      c.fillText(`output over [factor A] × [factor B] — ${gate}`, rx, 16);
      const cells = 42, cw = panelW / cells, ch = panelH / cells;
      for (let i = 0; i < cells; i++) for (let j = 0; j < cells; j++) {
        const a = Math.pow(10, -2 + (i / (cells - 1)) * 4), b = Math.pow(10, -2 + (j / (cells - 1)) * 4);
        const fa = hill(a, hillN), fb = hill(b, hillN);
        const v = gate === 'AND' ? fa * fb : gate === 'OR' ? 1 - (1 - fa) * (1 - fb) : fa * (1 - fb);
        const g = Math.round(20 + v * 210);
        c.fillStyle = `rgb(${Math.round(12 + v * 34)},${g},${Math.round(40 + v * 150)})`;
        c.fillRect(rx + i * cw, ly + panelH - (j + 1) * ch, cw + 0.6, ch + 0.6);
      }
      c.strokeStyle = '#1e2832'; c.strokeRect(rx, ly, panelW, panelH);
      c.fillStyle = PAL.ink3; c.textAlign = 'center';
      c.fillText('[A] →', rx + panelW / 2, ly + panelH + 14);
      c.save(); c.translate(rx - 6, ly + panelH / 2); c.rotate(-Math.PI / 2);
      c.fillText('[B] →', 0, 0); c.restore();
    });
    f4.controls.append(
      slider({ label: 'Hill coefficient', min: 1, max: 8, step: 1, value: 2, format: v => 'n = ' + v, oninput: v => { hillN = v; c4.render(); } }),
      slider({ label: 'Half-maximal K', min: -1, max: 1, step: 0.05, value: 0, format: v => Math.pow(10, v).toFixed(2), oninput: v => { K = Math.pow(10, v); c4.render(); } }),
      segmented({ label: 'Logic', value: 'AND', options: [['AND', 'A AND B'], ['OR', 'A OR B'], ['ANDNOT', 'A NOT B']], onchange: v => { gate = v; c4.render(); } }));

    w4.append(el('div', { class: 'grid', style: 'margin:22px 0 8px' },
      card('~1 600', 'human transcription factors', 'Roughly 8% of all human genes code for a sequence-specific DNA-binding factor. Combinations, not individual factors, specify cell types.'),
      card('~1 Mb', 'classic long-range enhancer', 'The ZRS limb enhancer of SHH acts from about a megabase away, across other genes. Distance along the sequence says little about what regulates what.'),
      card('8–16 bits', 'typical motif information', 'Most curated vertebrate motifs land in this range. Short motifs are everywhere by chance; long CTCF-like motifs are far rarer, though still present thousands of times. Information content predicts how much extra evidence you need.'),
      card('seconds', 'TF residence time scale', 'Most factors sit on DNA for seconds, not hours. Regulation is a steady-state of rapid binding and unbinding, not a permanent switch.')),
      el('div', { class: 'callout' },
        el('h4', { text: 'What this means for models' }),
        el('p', { html: 'If motif matching were sufficient, gene regulation would have been solved in the 1990s with a scanner and a threshold. It was not, because the signal lives in combinations, accessibility and distance-weighted context. That is precisely the gap deep models fill: a convolutional or attention-based network can learn that a GATA site matters <em>only</em> when flanked by a TAL1 site in open chromatin within so many kilobases of a promoter. Keep this in mind in <em>Learning from sequence</em> and <em>AlphaGenome</em>.' })));

    /* ===================== quiz ===================== */
    const s5 = el('section', { class: 'band', style: 'padding-top:0' });
    s5.append(el('div', { class: 'wrap' }, quiz(ctx, [
      {
        q: 'A factor binds a 6 bp motif with 10 bits of information. Roughly how many chance matches are in a 3 Gb genome?',
        options: ['About 10', 'About 3 000', 'About 3 million', 'About 750 000'],
        answer: 2,
        why: '2<sup>10</sup> ≈ 1 000, so a 10-bit site occurs roughly once per 1 000 bp — about 3 million times in 3 Gb. The factor nevertheless binds a few thousand of them, because accessibility, partners and concentration decide which matches are usable. Information content, not motif length alone, sets the chance rate.'
      },
      {
        q: 'Deleting a CTCF-marked insulator between an enhancer and a neighbouring gene causes that neighbour to switch on. Why?',
        options: ['The enhancer sequence was changed by the deletion', 'The insulator normally blocked contact; without it the enhancer can reach a promoter it previously could not', 'CTCF is itself a transcription factor for that gene', 'The deletion changed the gene\'s codon usage'],
        answer: 1,
        why: 'This is enhancer hijacking, and it is a real disease mechanism — for example in limb malformations and in cancers where a boundary deletion exposes an oncogene to a strong enhancer. Regulatory architecture, not just sequence content, is functional.'
      },
      {
        q: 'Why does cooperativity make a gene behave like a switch?',
        options: ['It increases the binding affinity of each site equally', 'It raises the Hill exponent, so output changes steeply over a narrow concentration range', 'It makes transcription continuous rather than bursty', 'It removes the need for chromatin accessibility'],
        answer: 1,
        why: 'With n cooperating molecules the response goes as cⁿ/(Kⁿ+cⁿ). At n=1 you need an 81-fold concentration change to go from 10% to 90% output; at n=4 about three-fold. Sharp thresholds from cooperative binding are how graded morphogen gradients produce sharp boundaries in development.'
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
