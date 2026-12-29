import {
  el, fig, makeViewer, slider, segmented, toggle, button, readout, canvas2d, quiz,
  PAL, THREE, rng
} from '../kit.js';
import {
  loadStructure, contactMap, trace, ribbon, centerOf, COLOR_MODES,
  nucleicCartoon, basePairs, fitObject
} from '../lib/pdb.js';

export default {
  title: 'AlphaFold',
  lede: 'In 2020 a neural network predicted protein structures accurately enough that, for many proteins, the prediction became a reasonable substitute for an experiment — and a fifty-year-old problem stopped being the bottleneck. This chapter takes the method apart: where the signal comes from, what the architecture does with it, and — running live below — how much of a fold you can recover from nothing but a map of which residues touch.',
  questions: ['Where does the information come from?', 'What is the Evoformer doing?', 'How much does a contact map determine?', 'When should you distrust a prediction?'],

  async render(root, ctx) {
    /* ===================== 1. the problem and the signal ================= */
    const s1 = el('section', { class: 'band' });
    const w1 = el('div', { class: 'wrap' });
    s1.append(w1);
    w1.append(el('div', { class: 'prose' },
      el('h2', { text: 'The problem, stated precisely' }),
      el('p', { html: 'Input: a string over 20 letters. Output: three coordinates for every heavy atom — for a 300-residue protein, roughly 7000 numbers that must simultaneously satisfy bond geometry, Ramachandran preferences, a buried hydrophobic core and the chemistry of every side chain. Accuracy is scored by GDT_TS (the percentage of residues within a distance cut-off of the experimental positions after superposition) or by Cα RMSD in ångströms. The field benchmarked itself every two years at CASP, where targets are structures that have been solved but not yet published — a genuine blind test, which is rarer in biology machine learning than it should be.' }),
      el('p', { html: 'Progress was slow for decades and then abrupt. At CASP13 (2018) the best median GDT_TS on the hardest, template-free targets was in the high 50s; at <strong>CASP14 (2020) AlphaFold2 reached a median around 92 across all targets</strong> — and the high 80s on the template-free ones — which is close to the range where two experimental structures of the same protein disagree with each other. The AlphaFold Protein Structure Database now holds predictions for over 200 million sequences, essentially all of UniProt. AlphaFold3 (2024) extended the approach to complexes with nucleic acids, ligands and modifications using a diffusion-based structure head instead of the original one.' }),
      el('h3', { text: 'Where the information actually comes from' }),
      el('p', { html: 'The crucial input is not the single sequence. It is the <strong>multiple sequence alignment</strong>: thousands of homologues of your protein from across the tree of life. Evolution has been running a mutational experiment for billions of years, and the surviving variants carry a record of the constraints. If two residues are in contact, a destabilising mutation at one is often rescued by a compensating mutation at the other — so the two columns of the alignment <strong>co-vary</strong>. Extract those couplings and you have a noisy map of which parts of the chain touch.' }),
      el('p', { html: 'This was known before AlphaFold: direct-coupling analysis in the 2010s could already produce usable contact maps, and the critical statistical trick was to separate <em>direct</em> from <em>indirect</em> coupling. If A touches B and B touches C, then A and C will appear correlated even though they never touch. Plain correlation is full of such transitive ghosts; methods like DCA invert the covariance matrix to strip them out. AlphaFold learned to do the equivalent inside the network, and then went much further — it stopped predicting contacts as an intermediate output and trained end to end on the coordinates themselves.' })));

    const fCo = fig({
      title: 'Direct versus indirect coupling',
      hint: 'move the slider',
      note: 'A deliberately tiny illustration: three positions with known direct couplings (A–B and B–C), simulated 4000 times with a deterministic generator. The correlation between A and C appears purely because both are coupled to B. Partial correlation (correlation conditioned on B) removes it — the same idea that made contact prediction work before deep learning.',
      aspect: '16/7'
    });
    w1.append(fCo.root);
    let couple = 0.8;
    const coOut = readout();
    fCo.stage.append(el('div', { class: 'overlay' }, coOut));
    const coCanvas = canvas2d(ctx, fCo.stage, (c, w, h) => drawCoupling(c, w, h));
    fCo.controls.append(slider({
      label: 'Coupling strength A–B and B–C', min: 0, max: 0.98, step: 0.02, value: 0.8,
      format: v => v.toFixed(2), oninput: v => { couple = v; coCanvas.render(); }
    }));

    function drawCoupling(c, w, h) {
      // simulate a 3-variable chain A -> B -> C with a fixed seed
      const r = rng(7);
      const n = 4000;
      const A = [], B = [], C = [];
      const g = () => { let s = 0; for (let k = 0; k < 6; k++) s += r(); return (s - 3) / 1.22; };
      for (let i = 0; i < n; i++) {
        const a = g();
        const b = couple * a + Math.sqrt(1 - couple * couple) * g();
        const cc = couple * b + Math.sqrt(1 - couple * couple) * g();
        A.push(a); B.push(b); C.push(cc);
      }
      const corr = (X, Y) => {
        const m = Z => Z.reduce((s, v) => s + v, 0) / Z.length;
        const mx = m(X), my = m(Y);
        let sxy = 0, sxx = 0, syy = 0;
        for (let i = 0; i < X.length; i++) { const dx = X[i] - mx, dy = Y[i] - my; sxy += dx * dy; sxx += dx * dx; syy += dy * dy; }
        return sxy / Math.sqrt(sxx * syy);
      };
      const rAB = corr(A, B), rBC = corr(B, C), rAC = corr(A, C);
      // partial correlation of A,C given B
      const pAC = (rAC - rAB * rBC) / Math.sqrt((1 - rAB * rAB) * (1 - rBC * rBC));
      // draw: three nodes and the measured edges
      const cx = w / 2, cy = h / 2;
      const nodes = [[cx - w * 0.26, cy, 'A'], [cx, cy - h * 0.2, 'B'], [cx + w * 0.26, cy, 'C']];
      const edge = (i, j, val, dashed) => {
        c.lineWidth = 1 + Math.abs(val) * 9;
        c.strokeStyle = dashed ? '#ff4fa3' : '#2ee6c2';
        c.globalAlpha = 0.25 + 0.6 * Math.abs(val);
        c.setLineDash(dashed ? [6, 5] : []);
        c.beginPath(); c.moveTo(nodes[i][0], nodes[i][1]); c.lineTo(nodes[j][0], nodes[j][1]); c.stroke();
        c.setLineDash([]); c.globalAlpha = 1;
        c.fillStyle = dashed ? '#ff4fa3' : '#2ee6c2';
        c.font = "600 12px 'IBM Plex Mono', monospace"; c.textAlign = 'center';
        c.fillText(val.toFixed(2), (nodes[i][0] + nodes[j][0]) / 2, (nodes[i][1] + nodes[j][1]) / 2 - 8);
      };
      edge(0, 1, rAB); edge(1, 2, rBC); edge(0, 2, rAC, true);
      nodes.forEach(([x, y, lab]) => {
        c.fillStyle = '#0e141b'; c.strokeStyle = '#2a3744'; c.lineWidth = 2;
        c.beginPath(); c.arc(x, y, 26, 0, 7); c.fill(); c.stroke();
        c.fillStyle = PAL.ink; c.font = "700 16px 'Inter Tight', sans-serif"; c.textAlign = 'center'; c.textBaseline = 'middle';
        c.fillText(lab, x, y);
      });
      c.textBaseline = 'alphabetic';
      coOut.set(`observed correlation A–C: ${rAC.toFixed(2)}  (dashed — looks like contact)\npartial correlation A–C given B: ${pAC.toFixed(2)}  (the ghost disappears)`);
    }

    /* ============== 2. fold a protein from its contact map ============== */
    const s2 = el('section', { class: 'band', style: 'padding-top:0' });
    const w2 = el('div', { class: 'wrap' });
    s2.append(w2);
    w2.append(el('div', { class: 'prose' },
      el('h2', { text: 'How much does a contact map determine?' }),
      el('p', { html: 'Worth finding out for yourself. Below, a real structure is reduced to a binary matrix — 1 where two Cα atoms are closer than the cut-off, 0 otherwise. All coordinates are thrown away. Then a chain of beads starts from a random conformation and is pushed around by three rules only: consecutive residues stay 3.8 Å apart, contacting pairs are pulled below the cut-off, non-contacting pairs are pushed above it. No training, no evolutionary data, no physics beyond that.' })));

    const f2 = fig({
      title: 'Folding from contacts alone, live',
      hint: 'press run · orbit the result',
      legend: [['#2ee6c2', 'reconstructed from contacts'], ['#7aa2ff', 'experimental structure']],
      note: 'Gradient descent on Cα coordinates, running in your browser. While the experimental overlay is on, the reconstruction is superposed onto it each frame; RMSD is reported after that superposition, and the mirror image is tested too, because a contact map has no handedness. When the readout says the mirror fits better, the chain you are looking at is the reflected reconstruction — which is the point worth remembering about contact-based methods.'
    });
    w2.append(f2.root);

    let foldId = '1UBQ', cutoff = 8, noiseFrac = 0, running = false;
    let truth = null, cmap = null, coords = null, n = 0;
    let chainMesh = null, truthMesh = null, showTruth = true;
    const foldOut = readout('loading…');
    f2.stage.append(el('div', { class: 'overlay' }, foldOut));
    let step = 0;

    const foldView = makeViewer(ctx, f2.stage, {
      camera: [0, 0, 90], minDistance: 10, maxDistance: 400,
      dof: { aperture: 0.00032, maxblur: 0.0034 }, exposure: 1.06,
      bloom: { strength: 0.13, radius: 0.55, threshold: 1.9 },
      async build(api) { await setupFold(api); },
      tick(api) {
        if (!running || !coords) return;
        for (let k = 0; k < 6; k++) relax();
        step += 6;
        report();
        updateChain(api);
        if (step > 2400) running = false;
      }
    });

    async function setupFold(api) {
      if (!api) return;
      truth = await loadStructure(foldId);
      const res = truth.order.map(id => truth.chains[id])[0];
      n = res.length;
      const cm = contactMap(res, cutoff);
      cmap = cm.contacts;
      // optional noise: flip a fraction of the long-range cells, both ways
      if (noiseFrac > 0) {
        const r = rng(11);
        for (let i = 0; i < n; i++) for (let j = i + 4; j < n; j++) {
          if (r() < noiseFrac) {
            const v = cmap[i * n + j] ? 0 : 1;
            cmap[i * n + j] = cmap[j * n + i] = v;
          }
        }
      }
      resetChain();
      if (truthMesh) { foldView.api.scene.remove(truthMesh); dispose(truthMesh); }
      const c0 = centerOf(res);
      truthMesh = trace(res, { colorFn: () => 0x7aa2ff, radius: 0.34 });
      truthMesh.position.sub(c0);
      truthMesh.visible = showTruth;
      api.scene.add(truthMesh);
      trueCoords = res.map(r => r.atoms.CA.clone().sub(c0));
      report();
      updateChain(api);
      fitObject(api, api.scene, 1.08);
      mapCanvas.render();
      report();
    }
    let trueCoords = [];

    function resetChain() {
      const r = rng(3);
      coords = [];
      let p = new THREE.Vector3();
      for (let i = 0; i < n; i++) {
        p = p.clone().add(new THREE.Vector3(r() - 0.5, r() - 0.5, r() - 0.5).normalize().multiplyScalar(3.8));
        coords.push(p.clone());
      }
      step = 0;
    }

    /* one relaxation sweep: chain bonds, contacts, repulsion */
    const tmp = new THREE.Vector3();
    function relax() {
      const kBond = 0.35, kPull = 0.06, kPush = 0.035;
      for (let i = 0; i < n - 1; i++) {
        const d = coords[i].distanceTo(coords[i + 1]) || 1e-6;
        const corr = (d - 3.8) / d * kBond * 0.5;
        tmp.subVectors(coords[i + 1], coords[i]).multiplyScalar(corr);
        coords[i].add(tmp); coords[i + 1].sub(tmp);
      }
      for (let i = 0; i < n; i++) {
        for (let j = i + 2; j < n; j++) {
          const d = coords[i].distanceTo(coords[j]) || 1e-6;
          const isContact = cmap[i * n + j];
          let corr = 0;
          if (isContact && d > cutoff) corr = (d - cutoff) / d * kPull;
          else if (!isContact && d < cutoff) corr = (d - cutoff) / d * kPush;
          else continue;
          tmp.subVectors(coords[j], coords[i]).multiplyScalar(corr * 0.5);
          coords[i].add(tmp); coords[j].sub(tmp);
        }
      }
      // keep it centred
      const c = new THREE.Vector3();
      coords.forEach(p => c.add(p));
      c.divideScalar(n);
      coords.forEach(p => p.sub(c));
    }

    /* One smooth swept tube rather than a string of cylinders: it rebuilds every
       frame while the chain relaxes, and a single tube is both cheaper than 75
       separate meshes and free of the stepped joints they showed at every residue. */
    const CHAIN_MAT = new THREE.MeshPhysicalMaterial({
      color: 0x2ee6c2, roughness: 0.3, metalness: 0.04,
      clearcoat: 0.6, clearcoatRoughness: 0.28, envMapIntensity: 1.2
    });
    const CAP_GEO = new THREE.SphereGeometry(0.42, 16, 12);
    function updateChain(api) {
      if (chainMesh) { api.scene.remove(chainMesh); dispose(chainMesh, CHAIN_MAT, CAP_GEO); }
      const g = new THREE.Group();
      const draw = (showTruth && lastFit) ? lastFit.fit : coords;
      const curve = new THREE.CatmullRomCurve3(draw.map(p => p.clone()));
      g.add(new THREE.Mesh(
        new THREE.TubeGeometry(curve, Math.max(24, n * 4), 0.42, 12, false), CHAIN_MAT));
      for (const end of [draw[0], draw[draw.length - 1]]) {
        const cap = new THREE.Mesh(CAP_GEO, CHAIN_MAT);
        cap.position.copy(end);
        g.add(cap);
      }
      api.scene.add(g);
      chainMesh = g;
    }
    /* `keep` guards the shared material and cap geometry that updateChain reuses */
    function dispose(g, ...keep) {
      g.traverse(o => {
        if (o.geometry && !keep.includes(o.geometry)) o.geometry.dispose?.();
        const m = o.material;
        if (Array.isArray(m)) m.forEach(x => { if (!keep.includes(x)) x.dispose?.(); });
        else if (m && !keep.includes(m)) m.dispose?.();
      });
    }

    /* superposition + RMSD, mirror tested; returns the fitted copy too */
    function superpose(P, Q) {
      let best = null;
      for (const sign of [1, -1]) {
        const A = P.map(p => new THREE.Vector3(p.x * sign, p.y, p.z));
        const H = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
        for (let i = 0; i < A.length; i++) {
          H[0][0] += A[i].x * Q[i].x; H[0][1] += A[i].x * Q[i].y; H[0][2] += A[i].x * Q[i].z;
          H[1][0] += A[i].y * Q[i].x; H[1][1] += A[i].y * Q[i].y; H[1][2] += A[i].y * Q[i].z;
          H[2][0] += A[i].z * Q[i].x; H[2][1] += A[i].z * Q[i].y; H[2][2] += A[i].z * Q[i].z;
        }
        const R = bestRotation(H);
        const fit = A.map(a => new THREE.Vector3(
          R[0][0] * a.x + R[0][1] * a.y + R[0][2] * a.z,
          R[1][0] * a.x + R[1][1] * a.y + R[1][2] * a.z,
          R[2][0] * a.x + R[2][1] * a.y + R[2][2] * a.z));
        let acc = 0;
        for (let i = 0; i < fit.length; i++) acc += fit[i].distanceToSquared(Q[i]);
        const rms = Math.sqrt(acc / fit.length);
        if (!best || rms < best.rms) best = { rms, fit, mirrored: sign === -1 };
      }
      return best;
    }

    /* optimal PROPER rotation (det = +1) for the covariance matrix H, via the
       largest eigenvector of Horn's 4×4 quaternion matrix (power iteration).
       A reflection is never returned, so the mirror test above is meaningful. */
    function bestRotation(H) {
      const [[xx, xy, xz], [yx, yy, yz], [zx, zy, zz]] = H;
      const N = [
        [xx + yy + zz, yz - zy, zx - xz, xy - yx],
        [yz - zy, xx - yy - zz, xy + yx, zx + xz],
        [zx - xz, xy + yx, -xx + yy - zz, yz + zy],
        [xy - yx, zx + xz, yz + zy, -xx - yy + zz]
      ];
      let shift = 0;
      for (let i = 0; i < 4; i++) {
        let s = 0;
        for (let j = 0; j < 4; j++) s += Math.abs(N[i][j]);
        shift = Math.max(shift, s);
      }
      for (let i = 0; i < 4; i++) N[i][i] += shift;   // make it positive definite
      let v = [1, 0.3, -0.2, 0.1];
      for (let it = 0; it < 80; it++) {
        const u = [0, 0, 0, 0];
        for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) u[i] += N[i][j] * v[j];
        const m = Math.hypot(u[0], u[1], u[2], u[3]) || 1;
        v = u.map(x => x / m);
      }
      const [w, x, y, z] = v;
      return [
        [w * w + x * x - y * y - z * z, 2 * (x * y - w * z), 2 * (x * z + w * y)],
        [2 * (x * y + w * z), w * w - x * x + y * y - z * z, 2 * (y * z - w * x)],
        [2 * (x * z - w * y), 2 * (y * z + w * x), w * w - x * x - y * y + z * z]
      ];
    }

    function satisfaction() {
      let ok = 0, tot = 0;
      for (let i = 0; i < n; i++) for (let j = i + 4; j < n; j++) {
        if (!cmap[i * n + j]) continue;
        tot++;
        if (coords[i].distanceTo(coords[j]) < cutoff + 0.5) ok++;
      }
      return tot ? ok / tot : 0;
    }
    let lastFit = null;
    function report() {
      lastFit = trueCoords.length === n ? superpose(coords, trueCoords) : null;
      foldOut.set(`${n} residues · step ${step}\ncontacts satisfied: ${(satisfaction() * 100).toFixed(1)}%\n` +
        (lastFit ? `Cα RMSD after superposition: ${lastFit.rms.toFixed(1)} Å${lastFit.mirrored ? '  (mirror image fits better)' : ''}` : ''));
    }

    f2.controls.append(
      el('div', { class: 'btn-row' },
        button('Run', () => { running = true; }, { primary: true }),
        button('Pause', () => { running = false; }),
        button('Reset chain', () => { resetChain(); report(); updateChain(foldView.api); })),
      segmented({
        label: 'Structure', value: '1UBQ',
        options: [['1CRN', 'Crambin 46'], ['1UBQ', 'Ubiquitin 76'], ['4PTI', 'BPTI 58']],
        onchange: async v => { foldId = v; running = false; await setupFold(foldView.api); }
      }),
      slider({
        label: 'Contact cut-off', min: 6, max: 12, step: 0.5, value: 8, format: v => v + ' Å',
        oninput: async v => { cutoff = v; running = false; await setupFold(foldView.api); }
      }),
      slider({
        label: 'Noise in the map', min: 0, max: 0.08, step: 0.005, value: 0, format: v => (v * 100).toFixed(1) + '%',
        oninput: async v => { noiseFrac = v; running = false; await setupFold(foldView.api); }
      }),
      el('div', { class: 'ctl' }, el('span', { class: 'lab', text: 'Overlay' }),
        toggle({
          label: 'Experimental', value: true,
          onchange: v => { showTruth = v; if (truthMesh) truthMesh.visible = v; }
        })));

    const fMap = fig({
      title: 'The contact map it is working from',
      hint: 'the only input',
      note: 'Cells are Cα–Cα distances below the cut-off. The diagonal band is the chain itself; a line parallel to the diagonal is an α-helix, a line perpendicular to it is an antiparallel β-sheet pairing, and a parallel line off-diagonal is a parallel sheet. Learning to read this is a genuinely useful skill.',
      aspect: '1/1'
    });
    fMap.root.style.maxWidth = '520px';
    w2.append(fMap.root);
    const mapCanvas = canvas2d(ctx, fMap.stage, (c, w, h) => {
      c.clearRect(0, 0, w, h);
      if (!cmap) return;
      // leave room under the square for the axis label rather than centring the
      // square and then drawing the label past the bottom edge
      const S = Math.min(w, h - 30), ox = (w - S) / 2, oy = 6;
      c.fillStyle = '#0b1016'; c.fillRect(ox, oy, S, S);
      const cell = S / n;
      for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
        if (!cmap[i * n + j]) continue;
        const near = Math.abs(i - j) < 4;
        c.fillStyle = near ? '#2a3744' : '#2ee6c2';
        c.globalAlpha = near ? 0.9 : 0.85;
        c.fillRect(ox + j * cell, oy + i * cell, Math.max(1, cell), Math.max(1, cell));
      }
      c.globalAlpha = 1;
      c.strokeStyle = '#2a3744'; c.strokeRect(ox, oy, S, S);
      c.fillStyle = PAL.ink3; c.font = "500 11px 'IBM Plex Mono', monospace"; c.textAlign = 'center';
      c.fillText(`residue j  (1…${n})`, ox + S / 2, oy + S + 19);
    });

    w2.append(el('div', { class: 'prose' },
      el('p', { html: 'A clean map typically gets you to a recognisable fold — the topology is right, the secondary structure is right, and the RMSD lands somewhere in the 3–10 Å range depending on the protein and the starting conformation. That is roughly the state of the art <em>before</em> AlphaFold2: good enough to tell you what a protein looks like, not good enough to place a drug in its active site. Turn up the noise and watch it degrade, which is exactly what happens to real coevolution methods when a protein has few homologues.' }),
      el('p', { html: 'The gap between that and 1 Å accuracy is what the architecture buys.' })));

    /* ======================= 3. the architecture ======================== */
    const s3 = el('section', { class: 'band', style: 'padding-top:0' });
    const w3 = el('div', { class: 'wrap' });
    s3.append(w3);
    w3.append(el('div', { class: 'prose' },
      el('h2', { text: 'What AlphaFold2 actually does' }),
      el('p', { html: 'The network keeps two representations and spends most of its depth making them agree with each other.' })),
      el('ol', { class: 'steps' },
        stepli('Search and build the MSA. Query sequence databases (UniRef, BFD, MGnify) for homologues and stack them into an alignment, plus any structural templates found. This step is slow, often dominating runtime, and its quality sets the ceiling on everything after it.'),
        stepli('MSA representation (N<sub>seq</sub> × L × c) and pair representation (L × L × c). The first holds evolutionary information per sequence per position; the second holds a learned relationship between every pair of residues — effectively a soft, continuously-updated contact map.'),
        stepli('48 Evoformer blocks. Row-wise attention lets positions in one sequence talk to each other; column-wise attention lets homologues talk; and crucially, information flows both ways between the MSA and the pair representation.'),
        stepli('Triangle updates. The pair representation is forced to respect the fact that distances live in a metric space: if i–j and j–k are short, i–k cannot be long. Explicitly baking in this geometric consistency was one of the decisive architectural choices.'),
        stepli('Structure module with Invariant Point Attention. Each residue is treated as a rigid frame (a rotation plus a translation) and the module predicts those frames directly in 3D, in a way that is equivariant to rotating and translating the whole protein. Side-chain torsions come out alongside.'),
        stepli('Recycling. The whole prediction is fed back as input and run again, three times by default — a cheap form of iterative refinement that measurably improves hard targets.'),
        stepli('Training with FAPE loss (Frame-Aligned Point Error), plus auxiliary losses and self-distillation: the model predicts structures for hundreds of thousands of unlabelled sequences, keeps the confident ones, and trains on its own output.')),
      el('div', { class: 'prose' },
        el('h3', { text: 'The triangle constraint, in three dimensions' }),
        el('p', { html: 'Below is the geometric fact the triangle update enforces. Drag the slider to try to set a pairwise distance that no arrangement of points can satisfy; the figure shows the feasible band.' })));

    const f3 = fig({
      title: 'Why a pair map must obey the triangle inequality',
      hint: 'drag to break it',
      note: 'Three residues, two distances fixed, the third under your control. Outside the feasible band no set of 3D coordinates exists, so a pair representation that proposed it would be describing an impossible protein.'
    });
    w3.append(f3.root);
    let dIK = 9;
    const triOut = readout();
    f3.stage.append(el('div', { class: 'overlay' }, triOut));
    let triGroup = null;
    const triView = makeViewer(ctx, f3.stage, {
      camera: [0, 0, 40], minDistance: 12, maxDistance: 90,
      exposure: 1.08, bloom: { strength: 0.12, radius: 0.5, threshold: 2.0 },
      build(api) { drawTri(api); }
    });
    function drawTri(api) {
      if (!api) return;
      if (triGroup) { api.scene.remove(triGroup); dispose(triGroup); }
      const g = new THREE.Group();
      const dij = 7, djk = 6;
      const feasibleLo = Math.abs(dij - djk), feasibleHi = dij + djk;
      const ok = dIK >= feasibleLo && dIK <= feasibleHi;
      // place i and j, then solve for k
      const i = new THREE.Vector3(-dij / 2, -2, 0), j = new THREE.Vector3(dij / 2, -2, 0);
      let k;
      if (ok) {
        const x = (dIK * dIK - djk * djk + dij * dij) / (2 * dij);
        const y2 = Math.max(0, dIK * dIK - x * x);
        k = new THREE.Vector3(i.x + x, i.y + Math.sqrt(y2), 0);
      } else {
        k = new THREE.Vector3(i.x + dIK, i.y, 0); // drawn detached, to show it cannot close
      }
      const sphere = new THREE.SphereGeometry(1, 20, 16);
      [[i, '#2ee6c2', 'i'], [j, '#7aa2ff', 'j'], [k, ok ? '#ffb02e' : '#ff4d5e', 'k']].forEach(([p, col]) => {
        const m = new THREE.Mesh(sphere, new THREE.MeshPhysicalMaterial({
          color: col, roughness: 0.28, metalness: 0.04, clearcoat: 0.6,
          clearcoatRoughness: 0.26, envMapIntensity: 1.2
        }));
        m.position.copy(p); m.scale.setScalar(1.25); g.add(m);
      });
      const bar = (a, b, col, dashed) => {
        const dir = new THREE.Vector3().subVectors(b, a);
        const m = new THREE.Mesh(new THREE.CapsuleGeometry(0.2, dir.length(), 4, 14),
          new THREE.MeshPhysicalMaterial({
            color: col, roughness: 0.34, metalness: 0.03, clearcoat: 0.45,
            clearcoatRoughness: 0.3, transparent: dashed, opacity: dashed ? 0.45 : 1
          }));
        m.position.copy(a).add(b).multiplyScalar(0.5);
        m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.clone().normalize());
        g.add(m);
      };
      bar(i, j, 0x9fb3c2); bar(j, k, 0x9fb3c2); bar(i, k, ok ? 0x2ee6c2 : 0xff4d5e, !ok);
      api.scene.add(g);
      triGroup = g;
      fitObject(api, g, 1.3);
      // lift the content clear of the readout panel in the lower-left corner
      api.camera.position.y -= 1.6;
      api.controls.target.y -= 1.6;
      api.controls.update();
      api.setHome();
      triOut.set(`d(i,j) = 7 Å   d(j,k) = 6 Å\nd(i,k) = ${dIK.toFixed(1)} Å\nfeasible range: ${feasibleLo.toFixed(1)} – ${feasibleHi.toFixed(1)} Å\n${ok ? 'a 3D arrangement exists' : 'no 3D arrangement exists — the triangle update would suppress this'}`);
    }
    f3.controls.append(slider({
      label: 'Distance i–k', min: 0.5, max: 18, step: 0.1, value: 9, format: v => v.toFixed(1) + ' Å',
      oninput: v => { dIK = v; drawTri(triView.api); }
    }));

    /* ========================= 4. confidence ============================ */
    const s4 = el('section', { class: 'band', style: 'padding-top:0' });
    const w4 = el('div', { class: 'wrap' });
    s4.append(w4);
    w4.append(el('div', { class: 'prose' },
      el('h2', { text: 'Read the confidence before you read the structure' }),
      el('p', { html: '<strong>pLDDT</strong> is a per-residue score from 0 to 100 predicting how well that residue would score against an experimental structure. Above 90 means the backbone and usually the side chains are reliable; 70–90 means the backbone is probably right; 50–70 is low confidence; below 50 the model is telling you it does not know, and in practice a long run of sub-50 residues is a positive prediction of <em>disorder</em> rather than a failure. <strong>PAE</strong> — predicted aligned error — is the complementary matrix: it answers "if I align on domain A, how wrong is domain B?", which is how you tell whether the relative placement of two confident domains means anything. Two crisp domains joined by a flexible linker will have excellent pLDDT everywhere and terrible PAE between them.' })));

    const f4 = fig({
      title: 'Real confidence distributions from the AlphaFold database',
      hint: 'eight human proteins',
      note: 'Fetched from the AlphaFold DB API (alphafold.ebi.ac.uk) on 29 December 2026 and shipped with this page: the fraction of residues in each confidence band, and the mean pLDDT. These are the database\'s own numbers, not a simulation.',
      aspect: '16/9'
    });
    w4.append(f4.root);
    let afData = null;
    const afCanvas = canvas2d(ctx, f4.stage, (c, w, h) => drawAF(c, w, h));
    fetch(new URL('../../data/alphafold_confidence.json', import.meta.url))
      .then(r => r.json()).then(d => { afData = d; afCanvas.render(); })
      .catch(() => { });

    function drawAF(c, w, h) {
      c.clearRect(0, 0, w, h);
      if (!afData) { c.fillStyle = PAL.ink3; c.font = "12px 'IBM Plex Mono', monospace"; c.fillText('loading…', 16, 24); return; }
      const rows = [...afData.entries].sort((a, b) => b.mean_plddt - a.mean_plddt);
      const padL = Math.min(190, w * 0.3), padR = 70, padT = 30, padB = 22;
      const bh = Math.min(30, (h - padT - padB) / rows.length - 8);
      const W = w - padL - padR;
      const bands = [['very_high', '#2ee6c2', 'very high (>90)'], ['confident', '#7aa2ff', 'confident (70–90)'],
      ['low', '#ffb02e', 'low (50–70)'], ['very_low', '#ff4d5e', 'very low (<50)']];
      c.font = "500 11px 'IBM Plex Mono', monospace";
      let lx = padL;
      bands.forEach(([k, col, lab]) => {
        c.fillStyle = col; c.fillRect(lx, 10, 9, 9);
        c.fillStyle = PAL.ink3; c.textAlign = 'left'; c.fillText(lab, lx + 13, 18);
        lx += c.measureText(lab).width + 34;
      });
      rows.forEach((r, i) => {
        const y = padT + i * (bh + 8);
        c.fillStyle = PAL.ink2; c.font = "500 12px Inter, sans-serif"; c.textAlign = 'right'; c.textBaseline = 'middle';
        const nm = r.name.length > 24 ? r.name.slice(0, 23) + '…' : r.name;
        c.fillText(nm, padL - 10, y + bh / 2);
        let x = padL;
        bands.forEach(([k, col]) => {
          const ww = (r[k] || 0) * W;
          c.fillStyle = col; c.fillRect(x, y, ww, bh); x += ww;
        });
        c.fillStyle = PAL.ink; c.textAlign = 'left'; c.font = "600 12px 'IBM Plex Mono', monospace";
        c.fillText(r.mean_plddt.toFixed(0), padL + W + 10, y + bh / 2);
        c.fillStyle = PAL.ink3; c.font = "500 10px 'IBM Plex Mono', monospace";
        c.fillText(`${r.len} aa`, padL + W + 36, y + bh / 2);
      });
      c.textBaseline = 'alphabetic';
    }

    w4.append(el('div', { class: 'prose' },
      el('p', { html: 'Read that chart carefully, because each row is a different lesson. Haemoglobin β is a small, abundant, heavily-studied globin with thousands of homologues: 97% of it is in the top band. BRCA1 is the opposite — more than three-quarters of its 1863 residues score below 50, because most of the protein genuinely is an intrinsically disordered scaffold between two small folded domains. Insulin looks bad at first glance until you notice the model is of the <em>precursor</em>: the C-peptide that gets cut out during maturation is flexible, so it drags the average down. The score is doing its job in all three cases; the mistake would be to read a low mean as "the model failed".' })),
      el('div', { class: 'callout warn' },
        el('h4', { text: 'What a prediction is not' }),
        el('p', { html: 'It is one static conformation of a molecule that moves. AlphaFold2 does not model ligands, metals, cofactors, post-translational modifications or the membrane, it has no concept of concentration or pH, and it will happily return a confident structure for a sequence that would never fold in a cell. It is also, despite frequent misuse, <strong>not</strong> a reliable predictor of the effect of a point mutation: the network was trained to recover the native fold, so it tends to return the native fold regardless. Variant effect needs a model trained for that question — AlphaMissense, for instance, which is built on AlphaFold but trained differently.' })));


    /* ===================== 4b. AlphaFold 3 ============================= */
    const s4b = el('section', { class: 'band', style: 'padding-top:0' });
    const w4b = el('div', { class: 'wrap' });
    s4b.append(w4b);
    w4b.append(el('div', { class: 'prose' },
      el('h2', { text: 'AlphaFold 3: the same question, a different answer' }),
      el('p', { html: 'AlphaFold2 was built around the assumption that the thing being folded is a protein chain. Everything else in a biological structure — the DNA it binds, the zinc that holds its fingers together, the drug in its pocket, the phosphate on its serine — had to be handled by a separate tool or not at all. <strong>AlphaFold 3</strong> (2024) dropped that assumption, and the architecture changed in two places to allow it.' }),
      el('p', { html: 'First, the MSA stack shrank. Where AlphaFold2 spent 48 Evoformer blocks shuttling information between the alignment and the pair representation, AlphaFold 3 runs a much smaller MSA module and then hands the work to a <strong>pairformer</strong>: the same triangle updates and pair attention, but on the pair and single representations alone. Less of the computation is spent on evolution, which is necessary when half the input — a ligand, an ion — has no alignment to speak of.' }),
      el('p', { html: 'Second, the structure module was replaced outright by a <strong>diffusion head</strong> that generates raw atom coordinates. No residue frames, no Invariant Point Attention, no torsion angles, and no separate stereochemistry machinery: the model learns bond geometry from data, which is what lets the same output head emit a protein backbone, a nucleotide and a small molecule without special-casing any of them. Accuracy on protein–ligand and protein–nucleic-acid complexes improved substantially over the specialised docking tools of the time. Antibody–antigen interfaces improved markedly over AlphaFold-Multimer as well, but they are still the weakest category, and how well they come out depends strongly on how many random seeds you are willing to sample.' }),
      el('p', { html: 'The costs come from the same choice. A generative head can produce confident-looking spurious order in genuinely disordered regions, and because nothing enforces physics there is no guarantee of clean stereochemistry — AlphaFold2\'s frame-based module got both for free. Ranking is by the model\'s own confidence, which is not affinity: a confident ligand pose is a plausible geometry, not a measured binding constant. The practical advice that came with it is to sample multiple seeds and read confidence per interface rather than overall. The initial release, in May 2024, was a rate-limited web server with no weights released at all and no commercial use permitted; code and weights followed that November, for non-commercial academic use on request. <strong>Boltz-1</strong>, <strong>Boltz-2</strong> and <strong>Chai-1</strong> are open-weight models in the same family. <a href="#/proteindesign">Designing proteins</a> picks up what co-folding means when you are the one generating the molecule.' })));

    const fAF3 = fig({
      title: 'The kind of complex AlphaFold2 could not take as input',
      hint: 'orbit · recolour · hide the DNA',
      legend: [['#2ee6c2', 'protein'], ['#ff4fa3', 'residues touching the DNA'],
      ['#35c46a', 'A'], ['#ff4d5e', 'T'], ['#3d8bff', 'C'], ['#ffb02e', 'G']],
      note: 'Zif268, a three-finger Cys2His2 zinc-finger protein bound to its DNA site (PDB 1AAY). Protein drawn as a cartoon from the Cα trace, DNA as a backbone tube with one slab per base. Interface residues are those with any atom within 4 Å of any DNA atom, computed from the coordinates. Base pairs are called geometrically (N1–N3 within 3.4 Å, bases roughly coplanar), so the count can come out one short of the nominal length of the site when an end pair frays. The three zinc ions are genuinely present in the structure but were stripped from the trimmed file shipped here, so they are not drawn — they would be part of an AlphaFold 3 input. Finger boundaries are drawn as equal thirds of the chain, which is approximate.'
    });
    w4b.append(fAF3.root);

    let zifMode = 'chain', zifDNA = true;
    let zifGroup = null, zifStruct = null, zifStats = null;
    const zifOut = readout('loading…');
    fAF3.stage.append(el('div', { class: 'overlay' }, zifOut));

    const zifView = makeViewer(ctx, fAF3.stage, {
      camera: [0, 0, 90], minDistance: 12, maxDistance: 400, autoRotate: true, autoRotateSpeed: 0.45,
      dof: { aperture: 0.00042, maxblur: 0.004 }, exposure: 1.12, envIntensity: 1.25,
      bloom: { strength: 0.14, radius: 0.55, threshold: 1.9 },
      async build(api) { await drawZif(api); }
    });

    async function drawZif(api) {
      if (!api) return;
      zifStruct = await loadStructure('1AAY');
      const prot = zifStruct.order.flatMap(id => zifStruct.chains[id]);
      const dna = zifStruct.naOrder.flatMap(id => zifStruct.na[id]);
      if (!zifStats) {
        const dnaAtoms = dna.flatMap(r => r.list.map(a => a.pos));
        const contact = new Set();
        prot.forEach(r => {
          for (const a of r.list) {
            for (const d of dnaAtoms) if (a.pos.distanceToSquared(d) < 16) { contact.add(r); return; }
          }
        });
        zifStats = { contact, pairs: basePairs(dna).filter(p => p.kind === 'WC').length };
      }
      if (zifGroup) { api.scene.remove(zifGroup); dispose(zifGroup); }
      const all = [...prot.map(r => r.atoms.CA), ...dna.map(r => r.atoms["C4'"] || r.atoms.P)].filter(Boolean);
      const c = new THREE.Vector3();
      all.forEach(p => c.add(p));
      c.divideScalar(all.length || 1);
      const g = new THREE.Group();
      const FING = ['#2ee6c2', '#7aa2ff', '#c678ff'];
      zifStruct.order.forEach(id => {
        const res = zifStruct.chains[id];
        const colorFn = (r, i, n) => {
          if (zifMode === 'finger') return new THREE.Color(FING[Math.min(2, Math.floor(3 * i / n))]);
          if (zifMode === 'contact') return new THREE.Color(zifStats.contact.has(r) ? '#ff4fa3' : '#4a5a68');
          return new THREE.Color('#2ee6c2');
        };
        g.add(ribbon(res, { colorFn, samplesPerRes: 10, profileSegments: 20 }));
      });
      if (zifDNA) zifStruct.naOrder.forEach(id =>
        g.add(nucleicCartoon(zifStruct.na[id], { detail: 'hero' })));
      g.position.sub(c);
      api.scene.add(g);
      zifGroup = g;
      fitObject(api, g, 1.06);
      zifOut.set(
        `${prot.length} protein residues · ${dna.length} nucleotides in ${zifStruct.naOrder.length} strands\n` +
        `${zifStats.pairs} Watson–Crick base pairs found in the duplex\n` +
        `${zifStats.contact.size} residues within 4 Å of the DNA  (${(100 * zifStats.contact.size / prot.length).toFixed(0)}% of the chain)`);
    }

    fAF3.controls.append(
      segmented({
        label: 'Colour protein by', value: 'chain',
        options: [['chain', 'Chain'], ['finger', 'Finger (approx.)'], ['contact', 'DNA contact']],
        onchange: v => { zifMode = v; drawZif(zifView.api); }
      }),
      el('div', { class: 'ctl' }, el('span', { class: 'lab', text: 'Partner' }),
        toggle({ label: 'Show DNA', value: true, onchange: v => { zifDNA = v; drawZif(zifView.api); } })));

    const s5 = el('section', { class: 'band', style: 'padding-top:0' });
    const w5 = el('div', { class: 'wrap' });
    s5.append(w5);
    w5.append(el('div', { class: 'prose' },
      el('h3', { text: 'What changed downstream' })),
      el('div', { class: 'grid', style: 'margin:18px 0' },
        cardel('Structural biology re-prioritised', 'Experimentalists stopped solving structures that a model gets right and moved towards complexes, dynamics, and the cases where prediction fails. Cryo-EM map interpretation now routinely starts from a predicted model.'),
        cardel('Design became possible', 'If you can predict structure from sequence quickly, you can search sequence space for a sequence that folds to a shape you want. That inversion — with RFdiffusion, ProteinMPNN and relatives — is where much of the field\'s energy went next.'),
        cardel('The protein universe got annotated', 'Predicting 200 million structures surfaced folds in uncharacterised proteins, especially from metagenomes, and gave remote-homology search a structural axis (Foldseek) rather than only a sequence one.'),
        cardel('The lesson generalised', 'End-to-end training on the final geometric objective, a strong inductive bias from the problem\'s symmetry, and an architecture that enforces known constraints — that recipe is exactly what the next chapter applies to the regulatory genome.')));

    const s6 = el('section', { class: 'band', style: 'padding-top:0' });
    s6.append(el('div', { class: 'wrap' }, quiz(ctx, [
      {
        q: 'An AlphaFold model of a 900-residue protein has a mean pLDDT of 61, with two compact regions above 92 and everything between them below 40. What is the most likely interpretation?',
        options: [
          'The prediction failed and should be discarded',
          'Two confidently predicted domains joined by genuinely disordered linker, with their relative orientation unknown',
          'The protein does not exist',
          'The MSA was too deep'
        ],
        answer: 1,
        why: 'This is the single most common pattern in the database. The confident parts are usable; the linker is a prediction of disorder, not an error; and the relative placement of the two domains is meaningless unless the PAE matrix says otherwise. Always look at PAE before interpreting a multi-domain arrangement.'
      },
      {
        q: 'Why does a contact map alone not determine a structure uniquely?',
        options: [
          'Because contacts are symmetric',
          'Because a contact map has no handedness, so a structure and its mirror image produce the same map',
          'Because proteins contain glycine',
          'Because the cut-off is arbitrary'
        ],
        answer: 1,
        why: 'Reflecting all the coordinates leaves every pairwise distance unchanged, so the mirror image satisfies exactly the same contacts — which is why the folder above tests both. Real proteins are overwhelmingly right-handed α-helical, so chirality has to come from somewhere other than the contact map: from physics, from a knowledge-based potential, or from the training data.'
      },
      {
        q: 'A newly sequenced protein from an uncultured deep-sea organism has only four detectable homologues. What should you expect?',
        options: [
          'A better prediction, because there is less conflicting information',
          'A worse prediction, because the evolutionary signal the model depends on is thin',
          'The same accuracy, because AlphaFold2 uses only the single sequence',
          'A failure to run'
        ],
        answer: 1,
        why: 'AlphaFold2 accuracy degrades with MSA depth — it is, at bottom, reading evolution. This is the motivation for single-sequence language-model approaches (ESMFold and relatives), which trade some accuracy for speed and independence from alignment depth, and it is why orphan proteins and designed sequences remain harder cases.'
      }
    ])));

    root.append(s1, s2, s3, s4, s4b, s5, s6);
  }
};

function cardel(title, body) {
  return el('article', { class: 'card' }, el('h4', { text: title }), el('p', { text: body }));
}
function stepli(html) { return el('li', { html }); }
