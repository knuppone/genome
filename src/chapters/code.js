import {
  el, fig, makeViewer, fitView, slider, segmented, toggle, button, readout,
  canvas2d, quiz, label, mat, rng,
  CODON_TABLE, AA_NAME, AA_CLASS, CLASS_COLOR, HYDRO, BASE_COLOR, revComp, cleanSeq,
  PAL, THREE
} from '../kit.js';
import { fitObject } from '../lib/pdb.js';

/* residue volumes (Å³, Zamyatnin) — used as a second chemical distance metric */
const VOL = {
  A: 88.6, R: 173.4, N: 114.1, D: 111.1, C: 108.5, Q: 143.8, E: 138.4, G: 60.1,
  H: 153.2, I: 166.7, L: 166.7, K: 168.6, M: 162.9, F: 189.9, P: 112.7, S: 89.0,
  T: 116.1, W: 227.8, Y: 193.6, V: 140.0
};
const ORDER = ['T', 'C', 'A', 'G'];
const STOP_COLOR = '#e8eef4';
const CODONS = Object.keys(CODON_TABLE);
const aaColor = aa => aa === '*' ? STOP_COLOR : (CLASS_COLOR[AA_CLASS[aa]] || PAL.ink3);
const synonyms = aa => CODONS.filter(c => CODON_TABLE[c] === aa).length;

/* A bevelled cube. A plain BoxGeometry reads as a diagram under the reflective
   probe — the bevel is what catches a highlight along every edge. */
function roundedBox(size = 1.5, radius = 0.3, depth = 1.1, bevel = 0.16) {
  const h = size / 2 - radius;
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
    depth, bevelEnabled: true, bevelThickness: bevel, bevelSize: bevel,
    bevelSegments: 3, curveSegments: 4
  });
  g.center();
  return g;
}

/* local click-picking (kit only ships hover) */
function onPick(api, ctx, getTargets, cb) {
  const ray = new THREE.Raycaster(), ptr = new THREE.Vector2();
  const dom = api.renderer.domElement;
  let down = null;
  const pd = e => { down = [e.clientX, e.clientY]; };
  const pu = e => {
    if (!down) return;
    const moved = Math.hypot(e.clientX - down[0], e.clientY - down[1]);
    down = null;
    if (moved > 5) return;
    const r = dom.getBoundingClientRect();
    ptr.x = ((e.clientX - r.left) / r.width) * 2 - 1;
    ptr.y = -((e.clientY - r.top) / r.height) * 2 + 1;
    ray.setFromCamera(ptr, api.camera);
    const hits = ray.intersectObjects(getTargets() || [], true);
    cb(hits.length ? hits[0] : null);
  };
  dom.addEventListener('pointerdown', pd);
  dom.addEventListener('pointerup', pu);
  ctx.onCleanup(() => { dom.removeEventListener('pointerdown', pd); dom.removeEventListener('pointerup', pu); });
}

/* a deterministic synthetic test sequence with one planted reading frame */
function testSequence() {
  const r = rng(20240115), b = 'ACGT';
  const pick = () => b[Math.floor(r() * 4)];
  let s = '';
  for (let i = 0; i < 48; i++) s += pick();
  s += 'ATG';
  for (let i = 0; i < 62; i++) {
    let c;
    do { c = pick() + pick() + pick(); } while (CODON_TABLE[c] === '*');
    s += c;
  }
  s += 'TAA';
  for (let i = 0; i < 40; i++) s += pick();
  return s;
}

export default {
  title: 'The genetic code',
  lede: 'Sixty-four three-letter words map onto twenty amino acids and a stop signal. The mapping is not arbitrary: its structure determines which mutations are harmless, which are catastrophic, and how much a sequence model can infer from a single base change.',
  questions: ['Why three bases?', 'Why are so many mutations silent?', 'Is the code optimal, or frozen?', 'How do you find a gene in raw sequence?'],

  async render(root, ctx) {
    /* ====================== 1 · why three ====================== */
    const s1 = el('section', { class: 'band' });
    const w1 = el('div', { class: 'wrap' });
    s1.append(w1);
    w1.append(el('div', { class: 'prose' },
      el('h2', { text: 'Three bases, because two will not do' }),
      el('p', { html: 'A protein is a chain drawn from twenty amino acids; a gene is a chain drawn from four bases. Some fixed-length block of bases has to name an amino acid. One base names four things, two name sixteen — not enough. Three name sixty-four, comfortably more than twenty. The code is therefore a <strong>triplet code</strong>: non-overlapping, read in fixed steps of three from a defined start, with no punctuation between words. That last property is why the <strong>reading frame</strong> matters so much. There is nothing in the chemistry marking where one codon ends and the next begins; the frame exists only because the ribosome started counting at a particular base.' }),
      el('p', { html: 'The assignments were worked out in the 1960s by feeding synthetic RNAs to cell-free extracts: poly(U) produced polyphenylalanine, which fixed UUU&nbsp;=&nbsp;Phe, and systematic variants filled in the rest. Of the 64 codons, 61 specify amino acids and three — TAA, TAG, TGA (UAA, UAG, UGA in RNA) — specify <strong>stop</strong>. ATG doubles as the start codon and as methionine, which is why nearly every nascent protein begins with methionine even when the mature protein does not.' }),
      el('p', { html: 'Because 61 sense codons share 20 meanings, the code is <strong>degenerate</strong>: most amino acids have several codons. The redundancy is not spread evenly. It is concentrated almost entirely in the third base — and that single fact does more work in genomics than any other property of the code.' })));

    /* ---- figure 1: the codon cube ---- */
    const f1 = fig({
      title: 'The code as a 4 × 4 × 4 cube',
      hint: 'orbit · hover a codon · click one to mutate it',
      legend: [
        [CLASS_COLOR.hydrophobic, 'hydrophobic'], [CLASS_COLOR.aromatic, 'aromatic'],
        [CLASS_COLOR.polar, 'polar'], [CLASS_COLOR.acidic, 'acidic (−)'],
        [CLASS_COLOR.basic, 'basic (+)'], [CLASS_COLOR.special, 'G / P / C'], [STOP_COLOR, 'stop']
      ],
      note: 'Each cell is one codon, placed by its three bases along the three axes in the conventional T·C·A·G order. Colour is the chemical class of the amino acid it specifies. Everything here is computed from the standard genetic code table in the browser — nothing is hand-placed.'
    });
    w1.append(f1.root);

    const cubeOut = readout();
    f1.stage.append(el('div', { class: 'overlay', style: 'inset:10px auto auto 10px;width:auto' }, cubeOut));

    let collapsed = false, mutateMode = true, selected = null;
    const cells = [];
    let linksGroup = null, cubeApi = null;

    const view1 = makeViewer(ctx, f1.stage, {
      camera: [16, 12, 20], autoRotate: true, autoRotateSpeed: 0.5,
      build(api) {
        cubeApi = api;
        const S = 3.1, G = new THREE.Group();
        const geo = roundedBox(1.75, 0.36, 1.45, 0.18);
        ORDER.forEach((b1, i) => ORDER.forEach((b2, j) => ORDER.forEach((b3, k) => {
          const codon = b1 + b2 + b3, aa = CODON_TABLE[codon];
          const m = new THREE.Mesh(geo, mat(aaColor(aa), { rough: 0.3, metal: 0.04, physical: true, clearcoat: 0.5 }));
          const home = new THREE.Vector3((i - 1.5) * S, -(j - 1.5) * S, (k - 1.5) * S);
          m.position.copy(home);
          m.userData = { codon, aa, home, i, j, k };
          G.add(m); cells.push(m);
        })));
        api.scene.add(G);

        // axis labels, pinned to the front-lower-left corner of the cube
        const E = 1.5 * S + 1.7, F = 1.5 * S + 1.7;
        ORDER.forEach((b, i) => {
          const p = (i - 1.5) * S;
          const a = label(b, { color: BASE_COLOR[b], size: 1.25 }); a.position.set(p, -E, F); G.add(a);
          const c = label(b, { color: BASE_COLOR[b], size: 1.25 }); c.position.set(-E, -p, F); G.add(c);
          const d = label(b, { color: BASE_COLOR[b], size: 1.25 }); d.position.set(E, -E, p); G.add(d);
        });
        const t1 = label('position 1', { color: PAL.ink3, size: 1.0 }); t1.position.set(0, -E - 1.9, F); G.add(t1);
        const t2 = label('position 2', { color: PAL.ink3, size: 1.0 }); t2.position.set(-E - 3.1, 0, F); G.add(t2);
        const t3 = label('position 3 · wobble', { color: PAL.ink3, size: 1.0 }); t3.position.set(E + 2.6, -E - 1.9, 0); G.add(t3);

        linksGroup = new THREE.Group();
        api.scene.add(linksGroup);

        api.hover(() => cells, hit => {
          const d = hit.object.userData;
          if (!d.codon) return null;
          const aa = d.aa;
          return `${d.codon}  (${d.codon.replace(/T/g, 'U')} in mRNA)\n` +
            (aa === '*' ? 'STOP' : `${aa} · ${AA_NAME[aa]}\n${AA_CLASS[aa]} · ${synonyms(aa)} codons · KD ${HYDRO[aa].toFixed(1)}`);
        });
        onPick(api, ctx, () => cells, hit => {
          if (!mutateMode) return;
          select(hit ? hit.object : null);
        });
        G.position.y = 1.3;
        fitView(api, 21, 21, 1.02);
        const d = api.camera.position.length();
        api.camera.position.set(0.58, 0.45, 0.75).setLength(d);
        api.controls.update();
        api.setHome();
        summary();
      },
      tick(api, dt) {
        const t = collapsed ? 0 : 1;
        cells.forEach(m => {
          m.position.z += (m.userData.home.z * t - m.position.z) * Math.min(1, dt * 6);
          const s = collapsed ? 1 + (m.userData.k === 0 ? 0 : -0.02) : 1;
          m.scale.setScalar(m.scale.x + (s - m.scale.x) * Math.min(1, dt * 6));
        });
      }
    });

    function clearLinks() {
      if (!linksGroup) return;
      [...linksGroup.children].forEach(c => { c.geometry?.dispose?.(); c.material?.dispose?.(); linksGroup.remove(c); });
    }
    function select(mesh) {
      selected = mesh;
      clearLinks();
      cells.forEach(m => {
        m.material.opacity = 1; m.material.transparent = false;
        m.material.emissiveIntensity = 0.06;
      });
      if (!mesh) { summary(); return; }
      const { codon, aa } = mesh.userData;
      const counts = { syn: 0, cons: 0, rad: 0, stop: 0 };
      const neighbours = [];
      for (let p = 0; p < 3; p++) for (const b of 'ACGT') {
        if (b === codon[p]) continue;
        const nc = codon.slice(0, p) + b + codon.slice(p + 1);
        const na = CODON_TABLE[nc];
        let kind;
        if (na === aa) kind = 'syn';
        else if (na === '*') kind = 'stop';
        else if (aa === '*') kind = 'rad';
        else kind = AA_CLASS[na] === AA_CLASS[aa] ? 'cons' : 'rad';
        counts[kind]++;
        neighbours.push({ nc, na, kind, pos: p });
      }
      cells.forEach(m => {
        const keep = m === mesh || neighbours.some(n => n.nc === m.userData.codon);
        if (!keep) { m.material.transparent = true; m.material.opacity = 0.12; }
        else m.material.emissiveIntensity = 0.5;
      });
      const COL = { syn: PAL.accent, cons: PAL.accent3, rad: PAL.accent2, stop: STOP_COLOR };
      neighbours.forEach(n => {
        const target = cells.find(m => m.userData.codon === n.nc);
        const g = new THREE.BufferGeometry().setFromPoints([mesh.position.clone(), target.position.clone()]);
        linksGroup.add(new THREE.Line(g, new THREE.LineBasicMaterial({ color: COL[n.kind], transparent: true, opacity: 0.85 })));
      });
      const thirdOnly = neighbours.filter(n => n.pos === 2 && n.kind === 'syn').length;
      cubeOut.set(
        `${codon} → ${aa === '*' ? 'STOP' : aa + ' (' + AA_NAME[aa] + ')'}\n` +
        `9 single-base neighbours:\n` +
        `  ${counts.syn} silent · ${counts.cons} same chemical class\n` +
        `  ${counts.rad} class-changing · ${counts.stop} nonsense\n` +
        `third-base changes that are silent: ${thirdOnly}/3`);
    }
    function summary() {
      // how much of the code's redundancy lives in the third position
      let fourfold = 0, thirdSilent = 0, thirdTotal = 0;
      CODONS.forEach(c => {
        const fam = ['T', 'C', 'A', 'G'].map(b => CODON_TABLE[c.slice(0, 2) + b]);
        if (new Set(fam).size === 1) fourfold++;
        for (const b of 'TCAG') {
          if (b === c[2]) continue;
          thirdTotal++;
          if (CODON_TABLE[c.slice(0, 2) + b] === CODON_TABLE[c]) thirdSilent++;
        }
      });
      cubeOut.set(
        `64 codons · 61 sense · 3 stop\n` +
        `${fourfold} codons sit in families where all four\nthird bases mean the same amino acid\n` +
        `third-base changes that are silent: ${(100 * thirdSilent / thirdTotal).toFixed(0)}%\n` +
        `first-base: ${(100 * posSilent(0)).toFixed(0)}% · second-base: ${(100 * posSilent(1)).toFixed(0)}%`);
    }
    function posSilent(p) {
      let silent = 0, total = 0;
      CODONS.forEach(c => {
        for (const b of 'ACGT') {
          if (b === c[p]) continue;
          total++;
          if (CODON_TABLE[c.slice(0, p) + b + c.slice(p + 1)] === CODON_TABLE[c]) silent++;
        }
      });
      return silent / total;
    }

    f1.controls.append(
      el('div', { class: 'ctl' }, el('span', { class: 'lab', text: 'View' }),
        toggle({
          label: 'Collapse the third base', value: false,
          onchange: v => { collapsed = v; if (!v) select(selected); }
        }),
        toggle({
          label: 'Spin', value: true,
          onchange: v => { if (view1.api) view1.api.controls.autoRotate = v; }
        })),
      el('div', { class: 'ctl' }, el('span', { class: 'lab', text: 'Mutation explorer' }),
        toggle({ label: 'Click a codon to see its 9 neighbours', value: true, onchange: v => { mutateMode = v; if (!v) select(null); } }),
        el('div', { class: 'btn-row' }, button('Clear selection', () => select(null)))));

    w1.append(el('div', { class: 'prose' },
      el('h3', { text: 'The third base is a shock absorber' }),
      el('p', { html: 'Collapse the cube along the third axis and most of the colour survives: for eight amino acids — Ala, Gly, Pro, Thr, Val, Ser, Leu, Arg in part — all four third-base variants mean the same thing. Overall, about two-thirds of possible third-position changes are <strong>synonymous</strong>: the protein is unchanged. Compare that with the second position, where almost nothing is silent. A random point mutation in coding sequence is therefore far more likely to be tolerated than naive counting suggests, and this is why <strong>dN/dS</strong> — the ratio of protein-changing to silent substitutions — works as a measure of selection. Silent sites drift; replacement sites are watched.' }),
      el('p', { html: 'The physical reason is <strong>wobble</strong>: the pairing between the third base of the codon and the first base of the tRNA anticodon is geometrically loose, and modified bases such as inosine in the anticodon can pair with U, C or A. One tRNA therefore reads several codons, so the cell needs far fewer than 61 tRNA species. You will see the consequence in <a href="#/translation">Translation</a>.' }),
      el('h3', { text: 'And the second base sorts chemistry' }),
      el('p', { html: 'Rotate the cube so the second-base axis faces you. Every codon with <span class="m">T</span> in the middle is hydrophobic (Phe, Leu, Ile, Met, Val); every codon with <span class="m">A</span> in the middle is polar or charged (Tyr, His, Gln, Asn, Lys, Asp, Glu) or a stop. That means a single-base error in the middle position tends to substitute a chemically <em>similar</em> residue — damaging, but often survivable. The code looks arranged to soften its own errors.' })));

    /* ====================== 2 · is the code optimal? ====================== */
    const s2 = el('section', { class: 'band', style: 'padding-top:0' });
    const w2 = el('div', { class: 'wrap' });
    s2.append(w2);

    const f2 = fig({
      title: 'Is the real code unusually error-tolerant? Test it.',
      hint: 'resample to rerun the comparison',
      aspect: '16/8',
      note: 'Computed live in your browser. Random codes are built the standard way: the block structure of the real code is kept and the 20 amino acids are permuted between blocks, so degeneracy is held constant and only the <em>assignment</em> varies. The statistic is the mean change in the chosen property over all single-base substitutions among sense codons (changes to or from stop are excluded). Classic analyses using Woese\'s polar requirement place the natural code in roughly the top 0.01–1% of such permutations; the exact percentile depends on the metric and on which mutations are weighted.'
    });
    w2.append(f2.root);

    let metric = 'hydro', nRandom = 600, shuffleSeed = 7;
    let hist = null;
    const robOut = readout();
    f2.stage.append(el('div', { style: 'position:absolute;top:10px;right:10px;max-width:60%' }, robOut));

    const senseCodons = CODONS.filter(c => CODON_TABLE[c] !== '*');
    const prop = (aa, m) => m === 'hydro' ? HYDRO[aa] : VOL[aa] / 20; // volume scaled to a comparable range
    function codeCost(mapFn, m) {
      let sum = 0, n = 0;
      for (const c of senseCodons) {
        const a1 = mapFn(c);
        if (a1 === '*') continue;
        for (let p = 0; p < 3; p++) for (const b of 'ACGT') {
          if (b === c[p]) continue;
          const nc = c.slice(0, p) + b + c.slice(p + 1);
          const a2 = mapFn(nc);
          if (a2 === '*') continue;
          sum += Math.abs(prop(a1, m) - prop(a2, m)); n++;
        }
      }
      return sum / n;
    }
    function runRobustness() {
      const aas = [...new Set(senseCodons.map(c => CODON_TABLE[c]))];
      const real = codeCost(c => CODON_TABLE[c], metric);
      const r = rng(shuffleSeed);
      const costs = [];
      for (let k = 0; k < nRandom; k++) {
        const perm = aas.slice();
        for (let i = perm.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [perm[i], perm[j]] = [perm[j], perm[i]]; }
        const map = new Map(aas.map((a, i) => [a, perm[i]]));
        costs.push(codeCost(c => { const a = CODON_TABLE[c]; return a === '*' ? '*' : map.get(a); }, metric));
      }
      const better = costs.filter(c => c > real).length;
      hist = { real, costs, pct: 100 * better / costs.length };
      robOut.set(`real code: ${hist.real.toFixed(3)}\nrandom codes: ${nRandom}\nthe real code is gentler than ${hist.pct.toFixed(1)}% of them`);
      c2.render();
    }
    const c2 = canvas2d(ctx, f2.stage, (c, w, h) => {
      if (!hist) return;
      const pad = { l: 46, r: 18, t: 20, b: 36 };
      const W = w - pad.l - pad.r, H = h - pad.t - pad.b;
      const all = hist.costs.concat([hist.real]);
      const lo = Math.min(...all) * 0.97, hi = Math.max(...all) * 1.03;
      const nb = 42, bins = new Array(nb).fill(0);
      hist.costs.forEach(v => bins[Math.min(nb - 1, Math.floor((v - lo) / (hi - lo) * nb))]++);
      const maxB = Math.max(...bins);
      const x = v => pad.l + (v - lo) / (hi - lo) * W;
      c.fillStyle = '#7aa2ff';
      bins.forEach((b, i) => {
        const bw = W / nb, bh = (b / maxB) * H;
        c.globalAlpha = 0.75;
        c.fillRect(pad.l + i * bw + 0.5, pad.t + H - bh, bw - 1, bh);
      });
      c.globalAlpha = 1;
      // real code marker
      c.strokeStyle = PAL.accent; c.lineWidth = 2.5;
      c.beginPath(); c.moveTo(x(hist.real), pad.t - 6); c.lineTo(x(hist.real), pad.t + H); c.stroke();
      c.fillStyle = PAL.accent; c.font = "600 12px Inter, sans-serif"; c.textAlign = 'center';
      c.fillText('the real code', x(hist.real), pad.t - 10);
      // axes
      c.strokeStyle = '#1e2832'; c.lineWidth = 1;
      c.beginPath(); c.moveTo(pad.l, pad.t + H); c.lineTo(pad.l + W, pad.t + H); c.stroke();
      c.fillStyle = PAL.ink3; c.font = "500 11px 'IBM Plex Mono', monospace";
      c.textAlign = 'center';
      for (let i = 0; i <= 4; i++) {
        const v = lo + (hi - lo) * i / 4;
        c.fillText(v.toFixed(2), pad.l + W * i / 4, pad.t + H + 16);
      }
      // count axis, so the histogram reads as a distribution rather than a shape
      c.beginPath(); c.moveTo(pad.l, pad.t); c.lineTo(pad.l, pad.t + H); c.stroke();
      c.textAlign = 'right'; c.fillStyle = PAL.ink3; c.font = "500 11px 'IBM Plex Mono', monospace";
      [0, 0.5, 1].forEach(f => c.fillText(String(Math.round(maxB * f)), pad.l - 6, pad.t + H - f * H + 4));
      c.fillStyle = PAL.ink2; c.font = "500 12px Inter, sans-serif"; c.textAlign = 'center';
      c.fillText(metric === 'hydro' ? 'mean hydropathy change per single-base mutation (lower = gentler)'
        : 'mean residue-volume change per single-base mutation (lower = gentler)', pad.l + W / 2, h - 6);
      c.save(); c.translate(13, pad.t + H / 2); c.rotate(-Math.PI / 2);
      c.textAlign = 'center'; c.fillStyle = PAL.ink3; c.font = "500 11px 'IBM Plex Mono', monospace";
      c.fillText('random codes per bin', 0, 0); c.restore();
    });
    f2.controls.append(
      segmented({
        label: 'Chemical property', value: 'hydro',
        options: [['hydro', 'Hydropathy'], ['vol', 'Residue volume']],
        onchange: v => { metric = v; runRobustness(); }
      }),
      slider({
        label: 'Random codes', min: 200, max: 2000, step: 100, value: 600,
        format: v => v.toFixed(0), oninput: v => { nRandom = v; runRobustness(); }
      }),
      button('Resample', () => { shuffleSeed = (shuffleSeed * 1103515245 + 12345) >>> 0; runRobustness(); }));
    runRobustness();

    w2.append(el('div', { class: 'prose' },
      el('p', { html: 'Two explanations compete for that result, and they are not exclusive. The <strong>frozen accident</strong> view says the code was fixed very early because any change would mistranslate every protein at once — so it is whatever it happened to be. The <strong>adaptive</strong> view says early codes that buffered mutation and mistranslation outcompeted the rest. The permutation test above is the main quantitative evidence for the second: the natural assignment really is unusually gentle. A third force, <strong>expansion</strong>, explains the block structure: amino acids were probably added to a smaller code in stages, with new residues taking codons from chemically similar incumbents.' }),
      el('p', { html: 'The code is also not quite universal. Mitochondria read TGA as tryptophan rather than stop, and AGA/AGG as stop; some ciliates read TAA and TAG as glutamine; and in many organisms — humans included — specific TGA codons are read as selenocysteine, or TAG as pyrrolysine in some archaea, directed by a dedicated element in the mRNA rather than by the codon alone. These are rare, but they matter: annotation pipelines need the right table, and a variant caller using the wrong code will mislabel a benign change as a nonsense mutation.' })));

    w2.append(el('div', { class: 'grid', style: 'margin:18px 0 6px' },
      card('61 + 3', 'sense and stop codons', 'Two amino acids have a single codon (Met, Trp); three have six (Leu, Ser, Arg).'),
      card('~67%', 'third-base changes that are silent', 'Computed from the standard table in the figure above — it is why synonymous sites are the baseline for measuring selection.'),
      card('1 in 4', 'random mutations in coding DNA that change nothing', 'Averaged over all three positions, 24% of single-base changes in the standard table are synonymous — before any filtering by selection.'),
      card('~4 ×', 'translation cost per residue', 'Each amino acid added costs about four high-energy phosphates. Codon choice also affects speed and folding — see Translation.')));

    /* ====================== 3 · frames and ORFs ====================== */
    const s3 = el('section', { class: 'band', style: 'padding-top:0' });
    const w3 = el('div', { class: 'wrap' });
    s3.append(w3);
    w3.append(el('div', { class: 'prose' },
      el('h2', { text: 'Finding the message in raw sequence' }),
      el('p', { html: 'Hand a computer an unannotated stretch of DNA and it does not know where a gene starts, which strand it is on, or where the frame begins. There are six possibilities to consider: three frames on the forward strand and three on the reverse complement. An <strong>open reading frame</strong> is a run in one frame from a start codon to the next in-frame stop. In bacteria that is close to a gene-finder on its own. In humans it is not: coding exons are interrupted by introns (<a href="#/gene">Anatomy of a gene</a>), so a genomic ORF is usually a fragment, and the real signal is the combination of splice sites, codon statistics and conservation.' }),
      el('p', { html: 'Start selection is also not simply "the first ATG". The ribosome scans from the 5′ cap and recognises ATG in a favourable <strong>Kozak context</strong> — gccRccATGG, with a purine at −3 and G at +4 mattering most. A weak context lets the ribosome slip past, producing a shorter protein from a downstream ATG, which is one way a single gene makes two proteins.' })));

    const f3 = fig({
      title: 'Six frames, one sequence',
      hint: 'forward frames above the sequence, reverse below · edit it · try a frameshift',
      legend: [[PAL.accent, 'ATG (start)'], [PAL.accent2, 'stop codon'], ['#7aa2ff', 'open reading frame'], [PAL.warn, 'longest ORF']],
      note: 'The sequence is synthetic — generated deterministically in this page with a planted reading frame — so the ORF structure is clean in a way real genomic DNA never is. Reverse-strand frames are drawn at the coordinate of the forward strand, the convention used by genome browsers. ORFs shorter than the minimum length set in the controls (30 nt by default) are not drawn.'
    });
    w3.append(f3.root);

    let seq = testSequence();
    let minOrf = 30;
    let frames = [];
    let orfGroup = null, orfApi = null;

    const orfOut = readout();
    f3.stage.append(el('div', { class: 'overlay' }, orfOut));

    function computeFrames(s) {
      const n = s.length, rc = revComp(s), out = [];
      for (let f = 0; f < 6; f++) {
        const fwd = f < 3, src = fwd ? s : rc, off = f % 3;
        const feats = [];
        const codons = [];
        for (let i = off; i + 2 < n; i += 3) {
          const c = src.slice(i, i + 3);
          codons.push({ c, i, x0: fwd ? i : n - 3 - i });
          if (c === 'ATG') feats.push({ kind: 'start', x0: fwd ? i : n - 3 - i });
          if (CODON_TABLE[c] === '*') feats.push({ kind: 'stop', x0: fwd ? i : n - 3 - i });
        }
        // ORFs: ATG … in-frame stop
        const orfs = [];
        let open = null;
        codons.forEach(cd => {
          if (!open && cd.c === 'ATG') open = cd;
          else if (open && CODON_TABLE[cd.c] === '*') {
            const a = Math.min(open.x0, cd.x0), b = Math.max(open.x0, cd.x0) + 3;
            if (b - a >= minOrf) orfs.push({ a, b, aaLen: (b - a) / 3 - 1, start: open.i, stop: cd.i, fwd, off });
            open = null;
          }
        });
        out.push({ f, fwd, off, feats, orfs, src });
      }
      return out;
    }

    const proteinBox = el('div', { class: 'seq', style: 'display:flex;flex-wrap:wrap;gap:1px;margin-top:8px' });
    const proteinLab = el('p', { class: 'fig-note', style: 'border-top:1px solid var(--line);margin:0' });
    f3.root.append(proteinLab, el('div', { style: 'padding:0 16px 14px' }, proteinBox));

    function longestOrf() {
      let best = null;
      frames.forEach(fr => fr.orfs.forEach(o => { if (!best || (o.b - o.a) > (best.b - best.a)) best = { ...o, f: fr.f }; }));
      return best;
    }
    function paintProtein() {
      const best = longestOrf();
      proteinBox.innerHTML = '';
      if (!best) { proteinLab.textContent = 'No open reading frame of 30 nt or more in any frame.'; return; }
      const src = frames[best.f].src;
      let aaStr = '';
      for (let i = best.start; i <= best.stop; i += 3) aaStr += CODON_TABLE[src.slice(i, i + 3)] || 'X';
      proteinLab.innerHTML = `Longest ORF: frame <strong>${best.fwd ? '+' : '−'}${best.off + 1}</strong>, ` +
        `${best.b - best.a} nt, ${aaStr.length - 1} amino acids, at sequence position ${best.a + 1}–${best.b}.`;
      [...aaStr].forEach(a => proteinBox.append(el('span', {
        text: a, title: AA_NAME[a] || '',
        style: `color:${aaColor(a)};padding:1px 2px`
      })));
      orfOut.set(`${seq.length} nt · 6 frames\nORFs ≥ ${minOrf} nt: ${frames.reduce((t, f) => t + f.orfs.length, 0)}\n` +
        `longest: ${best.b - best.a} nt in frame ${best.fwd ? '+' : '−'}${best.off + 1}`);
    }

    function buildOrfScene(api) {
      if (orfGroup) {
        orfGroup.traverse(o => { o.geometry?.dispose?.(); o.material?.dispose?.(); });
        api.scene.remove(orfGroup);
      }
      orfGroup = new THREE.Group();
      const n = seq.length, SX = 0.34;
      const PANEL = 13;                            // vertical space per wrapped row
      const aspect = Math.max(0.6, api.camera.aspect || 1.6);
      // choose a wrap width that makes the whole block roughly fill the viewport
      const rows = Math.max(1, Math.round(Math.sqrt(n * SX / (aspect * PANEL))));
      const chunk = Math.ceil(n / rows);
      const W = chunk * SX, H = rows * PANEL;
      const rowY = r => H / 2 - PANEL / 2 - r * PANEL;
      const pos = i => {
        const r = Math.floor(i / chunk);
        return { r, x: (i - r * chunk - chunk / 2) * SX + SX / 2, y: rowY(r) };
      };
      const TRACK = [2.0, 3.2, 4.4, -2.0, -3.2, -4.4];

      // sequence bar, one instanced mesh for every base
      const inst = new THREE.InstancedMesh(new THREE.BoxGeometry(SX * 0.86, 0.7, 0.7), mat(0xffffff, { rough: 0.5 }), n);
      const dummy = new THREE.Object3D(), col = new THREE.Color();
      for (let i = 0; i < n; i++) {
        const p = pos(i);
        dummy.position.set(p.x, p.y, 0); dummy.updateMatrix();
        inst.setMatrixAt(i, dummy.matrix);
        inst.setColorAt(i, col.set(BASE_COLOR[seq[i]] || PAL.N));
      }
      inst.instanceMatrix.needsUpdate = true;
      orfGroup.add(inst);

      // one rail per frame per row, plus frame tags on the first row
      const railMat = mat(0x1e2832, { rough: 0.9 });
      for (let r = 0; r < rows; r++) {
        const last = r === rows - 1;
        const wR = last ? (n - r * chunk) * SX : W;
        const xR = last ? -W / 2 + wR / 2 : 0;
        TRACK.forEach((ty, f) => {
          const rail = new THREE.Mesh(new THREE.BoxGeometry(wR, 0.09, 0.18), railMat);
          rail.position.set(xR, rowY(r) + ty, f < 3 ? 0 : -1.4);
          orfGroup.add(rail);
        });
        const nt = label(`${r * chunk + 1}`, { color: PAL.ink3, size: 0.8 });
        nt.position.set(-W / 2 - 1.7, rowY(r), 0); orfGroup.add(nt);
        frames.forEach(fr => {
          const tag = label(`${fr.fwd ? '+' : '−'}${fr.off + 1}`, { color: fr.fwd ? PAL.accent : PAL.accent3, size: 0.8 });
          tag.position.set(-W / 2 - 1.7, rowY(r) + TRACK[fr.f], fr.fwd ? 0 : -1.4);
          orfGroup.add(tag);
        });
      }

      const best = longestOrf();
      const markGeo = new THREE.BoxGeometry(SX * 2.6, 0.85, 0.5);
      frames.forEach(fr => {
        const ty = TRACK[fr.f], z = fr.fwd ? 0 : -1.4;
        fr.orfs.forEach(o => {
          const isBest = best && o.a === best.a && o.b === best.b && fr.f === best.f;
          const m = mat(isBest ? PAL.warn : 0x7aa2ff, { rough: 0.4, transparent: true, opacity: isBest ? 0.95 : 0.5 });
          const text = `${fr.fwd ? '+' : '−'}${fr.off + 1} frame ORF\n${o.b - o.a} nt · ${o.aaLen} aa\nposition ${o.a + 1}–${o.b}`;
          // split across wrapped rows
          for (let a = o.a; a < o.b;) {
            const r = Math.floor(a / chunk);
            const rowEnd = Math.min(o.b, (r + 1) * chunk);
            const len = (rowEnd - a) * SX;
            const bar = new THREE.Mesh(new THREE.BoxGeometry(len, 0.7, 0.85), m);
            const p = pos(a);
            bar.position.set(p.x - SX / 2 + len / 2, p.y + ty, z);
            bar.userData = { kind: 'orf', text };
            orfGroup.add(bar);
            a = rowEnd;
          }
        });
        fr.feats.forEach(ft => {
          const p = pos(ft.x0);
          const mk = new THREE.Mesh(markGeo, mat(ft.kind === 'start' ? PAL.accent : PAL.accent2, { rough: 0.3 }));
          mk.position.set(p.x + SX, p.y + ty, z + 0.45);
          mk.userData = { kind: ft.kind, text: `${ft.kind === 'start' ? 'ATG start' : 'stop codon'}\nframe ${fr.fwd ? '+' : '−'}${fr.off + 1} · position ${ft.x0 + 1}` };
          orfGroup.add(mk);
        });
      });
      api.scene.add(orfGroup);
      fitNow(api);
      refit = 2;
    }

    function refresh() {
      frames = computeFrames(seq);
      paintProtein();
      if (orfApi) buildOrfScene(orfApi);
    }

    refresh();
    let refit = 2;
    const fitNow = api => {
      fitObject(api, orfGroup, 1.09);
      /* leave the bottom strip clear: the readout overlay is anchored there */
      api.camera.position.y -= 1.9; api.controls.target.y -= 1.9;
      api.controls.update(); api.setHome();
    };                 // the stage has its final aspect only after the first resize
    makeViewer(ctx, f3.stage, {
      build(api) {
        orfApi = api;
        refresh();
        api.hover(() => orfGroup ? orfGroup.children : [], hit => hit.object.userData?.text || null);
      },
      tick(api) {
        if (refit > 0 && orfGroup) { refit--; fitNow(api); }
      }
    });

    const seqBox = el('textarea', { rows: 3, spellcheck: 'false', 'aria-label': 'Sequence to scan' });
    seqBox.value = seq;
    seqBox.addEventListener('input', () => {
      const v = cleanSeq(seqBox.value).slice(0, 600);
      if (v.length < 30) return;
      seq = v; refresh();
    });
    let shiftPos = 80;
    f3.controls.append(
      el('div', { class: 'ctl', style: 'flex:1 1 300px' }, el('span', { class: 'lab', text: 'Sequence (5′→3′, forward strand)' }), seqBox),
      slider({
        label: 'Frameshift at', min: 10, max: 240, step: 1, value: 80,
        format: v => 'nt ' + v, oninput: v => { shiftPos = v; }
      }),
      el('div', { class: 'ctl' }, el('span', { class: 'lab', text: 'Break the frame' }),
        el('div', { class: 'btn-row' },
          button('Insert a G', () => { seq = seq.slice(0, shiftPos) + 'G' + seq.slice(shiftPos); seqBox.value = seq; refresh(); }),
          button('Delete a base', () => { seq = seq.slice(0, shiftPos) + seq.slice(shiftPos + 1); seqBox.value = seq; refresh(); }),
          button('Reset', () => { seq = testSequence(); seqBox.value = seq; refresh(); }))),
      slider({
        label: 'Minimum ORF', min: 15, max: 150, step: 3, value: 30,
        format: v => v + ' nt', oninput: v => { minOrf = v; refresh(); }
      }));

    w3.append(el('div', { class: 'callout warn' },
      el('h4', { text: 'Why a frameshift is worse than a substitution' }),
      el('p', { html: 'Insert or delete one base and every downstream codon is read from the wrong offset. The protein is not slightly wrong — it is a different, usually meaningless sequence that terminates at the first out-of-frame stop, typically within a few dozen codons. Try the insert button above and watch the longest ORF collapse. This is also why indels of 3, 6 or 9 bases are far better tolerated than indels of 1, 2 or 4: multiples of three preserve the frame.' })));

    /* ====================== 4 · codon usage ====================== */
    const s4 = el('section', { class: 'band', style: 'padding-top:0' });
    s4.append(el('div', { class: 'wrap' },
      el('div', { class: 'prose' },
        el('h2', { text: 'Synonymous does not mean invisible' }),
        el('p', { html: 'Two codons can specify the same amino acid and still behave differently. Cells use synonymous codons at very unequal frequencies — <strong>codon usage bias</strong> — roughly matching the abundance of the matching tRNAs. Common codons are translated faster; rare ones slow the ribosome. That changes protein yield, and it changes <em>folding</em>, because a pause gives the nascent chain time to fold before the next domain emerges from the exit tunnel. Synonymous changes also affect mRNA secondary structure, splicing enhancers that sit inside exons, and mRNA stability.' }),
        el('p', { html: 'The practical consequences are everywhere. Heterologous expression in <em>E. coli</em> often fails until the gene is codon-optimised. Synonymous variants in human genetics are not automatically benign — several disease variants act by disrupting an exonic splicing enhancer. And mRNA vaccine design is partly a codon-and-structure optimisation problem: the sequence encoding the antigen is chosen for stability and translation efficiency, not just for the protein it specifies.' }),
        el('p', { html: 'Keep that in mind for Track 4. A model that is only shown the protein sequence throws away codon identity, and with it real signal about expression, speed and splicing. Models that read nucleotides — <a href="#/alphagenome">AlphaGenome</a> and its relatives — can in principle use it.' }))));

    /* ====================== quiz ====================== */
    const s5 = el('section', { class: 'band', style: 'padding-top:0' });
    s5.append(el('div', { class: 'wrap' }, quiz(ctx, [
      {
        q: 'A single base substitution changes GGA to GGG. What is the most likely consequence for the protein?',
        options: ['A different amino acid with similar chemistry', 'A premature stop', 'No change at all', 'A frameshift'],
        answer: 2,
        why: 'Both codons specify glycine — a synonymous change at the wobble position, the most redundant position in the code. "No effect on the protein sequence" is not the same as "no effect": the change can still alter translation speed, mRNA structure or a splicing enhancer.'
      },
      {
        q: 'Why does deleting two bases from a coding exon usually destroy the protein, while deleting three often does not?',
        options: ['Two bases remove more amino acids than three', 'Three bases delete exactly one codon and keep the frame; two shift every downstream codon', 'Two-base deletions are harder for repair enzymes to fix', 'The ribosome cannot bind sequences of even length'],
        answer: 1,
        why: 'The code has no punctuation, so the frame is purely positional. A multiple-of-three indel removes or adds whole codons and leaves the downstream reading intact; any other length re-reads everything after it, usually hitting an out-of-frame stop within a few dozen codons and triggering nonsense-mediated decay.'
      },
      {
        q: 'The permutation test in this chapter keeps the block structure of the code and only swaps which amino acid each block encodes. Why not just assign amino acids to codons completely at random?',
        options: ['It would be too slow to compute', 'Because degeneracy itself buffers mutations, so a fully random code would be compared on two variables at once', 'Because random codes are not biologically possible', 'Because the standard table has no block structure'],
        answer: 1,
        why: 'Holding the block structure fixed isolates the question being asked — is the *assignment* of amino acids unusually error-tolerant? — from the separate fact that degeneracy exists at all. Controlling the comparison this way is what makes the resulting percentile meaningful rather than a restatement of wobble.'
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
