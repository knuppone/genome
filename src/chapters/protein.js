import {
  el, fig, makeViewer, slider, segmented, toggle, readout, canvas2d, quiz,
  showcase, mat, PAL, THREE, HYDRO, AA_NAME, AA_CLASS, CLASS_COLOR
} from '../kit.js';
import { loadStructure, ribbon, trace, atomSpheres, COLOR_MODES, sequenceOf, centerOf, fitObject } from '../lib/pdb.js';

/* The direction a set of points looks widest from: the axis of least spread. Used to
   put a β-sheet face-on and a helix side-on without hand-tuning a camera per step. */
function flatView(points) {
  const c = points.reduce((a, p) => a.add(p), new THREE.Vector3()).divideScalar(points.length || 1);
  const rel = points.map(p => p.clone().sub(c));
  let best = new THREE.Vector3(0, 0, 1), bv = Infinity;
  const gold = Math.PI * (3 - Math.sqrt(5));
  for (let i = 0; i < 160; i++) {
    const y = 1 - (i / 159) * 2;
    const r = Math.sqrt(Math.max(0, 1 - y * y)), th = gold * i;
    const d = new THREE.Vector3(Math.cos(th) * r, y, Math.sin(th) * r);
    let s = 0;
    for (const p of rel) s += (p.dot(d)) ** 2;
    if (s < bv) { bv = s; best = d; }
  }
  // a view straight down the world up-axis gimbal-locks the orbit controls
  if (Math.abs(best.y) > 0.9) best.setY(Math.sign(best.y) * 0.9).normalize();
  return best;
}

const STRUCTURES = {
  '1CRN': { name: 'Crambin', note: '46 residues from Abyssinian kale (Crambe abyssinica). Small, rigid, 1.5 Å resolution — the standard test case.' },
  '1UBQ': { name: 'Ubiquitin', note: '76 residues. The β-grasp fold: a five-strand sheet wrapped round one helix. Tags proteins for destruction.' },
  '4PTI': { name: 'BPTI', note: '58 residues, three disulfide bonds. The classic model system for how disulfides form as a chain folds.' },
  '1MBN': { name: 'Myoglobin', note: '153 residues, all-α globin fold. The first protein structure ever solved (Kendrew, 1958).' },
  '2HHB': { name: 'Haemoglobin', note: 'Four chains (2α, 2β) — quaternary structure, and the classic example of allostery.' },
  '1XQ8': { name: 'α-synuclein', note: 'Intrinsically disordered in solution; this NMR model is the micelle-bound helical state. Keep in mind it is one snapshot of an ensemble.' }
};

export default {
  title: 'Protein structure',
  lede: 'A gene\'s output is a linear chain that folds, in milliseconds to seconds, into a specific three-dimensional shape — and the shape is what does the work. These are real atomic coordinates from the Protein Data Bank, with every number on screen computed from them in your browser.',
  questions: ['What are the four levels?', 'Why does a chain fold at all?', 'What holds the core together?', 'What does a structure not tell you?'],

  async render(root, ctx) {
    /* ============ 0. showcase: one real protein, taken apart ============ */
    const s0 = el('section', { class: 'band' });
    const w0 = el('div', { class: 'wrap' });
    s0.append(w0);
    root.append(s0);
    await buildShowcase(w0, ctx);

    /* ====================== 1. the four levels ========================== */
    const s1 = el('section', { class: 'band', style: 'padding-top:0' });
    const w1 = el('div', { class: 'wrap' });
    s1.append(w1);
    w1.append(el('div', { class: 'prose' },
      el('h2', { text: 'Four levels, one chain' }),
      el('p', { html: 'The chain the ribosome hands over is the <strong>primary structure</strong>: amino acids joined by peptide bonds, N-terminus to C-terminus. Everything above it is a consequence. The peptide bond is planar and rigid, so the backbone has only two free rotations per residue — φ around N–Cα and ψ around Cα–C — and the whole conformational problem lives in those two angles, repeated along the chain. Locally repeating φ/ψ patterns give the <strong>secondary structure</strong> above; both the helix and the sheet exist because they satisfy the backbone\'s hydrogen-bonding capacity while it is buried away from water. One chain\'s full three-dimensional arrangement is its <strong>tertiary structure</strong>; several chains assembling into one functional unit is <strong>quaternary structure</strong> — haemoglobin\'s four subunits being the textbook case.' })));

    const f1 = fig({
      title: 'A structure viewer, running on real PDB coordinates',
      hint: 'orbit · hover a residue · change representation',
      note: 'Coordinates downloaded from the RCSB Protein Data Bank and shipped with this page. The cartoon is drawn from the Cα trace with secondary structure taken from the file\'s HELIX/SHEET records; it is a smoothed ribbon, not an exact Richardson diagram. Everything in the readout is measured from the file.'
    });
    w1.append(f1.root);

    let pdbId = '1UBQ', rep = 'cartoon', colorMode = 'ss', showSide = false;
    let struct = null, current = null;
    const out = readout('loading…');
    f1.stage.append(el('div', { class: 'overlay' }, out));

    const view = makeViewer(ctx, f1.stage, {
      camera: [0, 0, 60], minDistance: 8, maxDistance: 400,
      dof: true,
      async build(api) {
        await draw(api);
        api.hover(() => current ? [current] : [], hit => {
          const r = pickResidue(hit);
          if (!r) return null;
          return `${r.resName} ${r.resSeq}  (${r.aa1})\n${AA_NAME[r.aa1]} · ${AA_CLASS[r.aa1]}\nhydropathy ${HYDRO[r.aa1] ?? 0}  ·  ${r.ss === 'H' ? 'α-helix' : r.ss === 'E' ? 'β-strand' : 'coil/turn'}`;
        });
      }
    });

    function pickResidue(hit) {
      if (hit.object.userData.res) return hit.object.userData.res;
      const atoms = hit.object.userData.atoms;
      if (atoms && hit.instanceId != null) return atoms[hit.instanceId].r;
      // ribbon: map the hit point back to the nearest Cα
      if (!struct) return null;
      let best = null, bd = 1e9;
      const p = hit.point.clone().divideScalar(SCALE).add(centerOf0);
      for (const id of struct.order) for (const r of struct.chains[id]) {
        const d = r.atoms.CA.distanceTo(p);
        if (d < bd) { bd = d; best = r; }
      }
      return bd < 6 ? best : null;
    }

    const COOL = new THREE.Color('#3d8bff'), WARM = new THREE.Color('#ffb02e');
    const SCALE = 1;
    let centerOf0 = new THREE.Vector3();

    async function draw(api) {
      if (!api) return;
      struct = await loadStructure(pdbId);
      if (current) { api.scene.remove(current); disposeTree(current); }
      const g = new THREE.Group();
      const allRes = struct.order.flatMap(id => struct.chains[id]);
      centerOf0 = centerOf(allRes);
      const bRange = [Math.min(...allRes.map(r => r.b ?? 0)), Math.max(...allRes.map(r => r.b ?? 0))];
      struct.order.forEach((id, ci) => {
        const res = struct.chains[id];
        const colorFn = (r, i, n) => COLOR_MODES[colorMode](r, i, n, ci, bRange);
        if (rep === 'cartoon') g.add(ribbon(res, { colorFn }));
        else if (rep === 'trace') g.add(trace(res, { colorFn, radius: 0.35 }));
        else if (rep === 'ball') g.add(atomSpheres(res, { mode: 'ball', colorFn: colorMode === 'ss' ? null : colorFn }));
        else if (rep === 'spacefill') g.add(atomSpheres(res, { mode: 'spacefill', colorFn: colorMode === 'ss' ? null : colorFn }));
        if (showSide && rep !== 'spacefill' && rep !== 'ball')
          g.add(atomSpheres(res, { mode: 'ball', sideChainsOnly: true, colorFn }));
      });
      g.position.sub(centerOf0);
      const wrap = new THREE.Group();
      wrap.add(g);
      api.scene.add(wrap);
      current = wrap;
      fitObject(api, wrap, 1.03);
      stats();
    }
    function disposeTree(g) {
      g.traverse(o => { o.geometry?.dispose?.(); const m = o.material; if (Array.isArray(m)) m.forEach(x => x.dispose?.()); else m?.dispose?.(); });
    }
    function stats() {
      const allRes = struct.order.flatMap(id => struct.chains[id]);
      const nH = allRes.filter(r => r.ss === 'H').length, nE = allRes.filter(r => r.ss === 'E').length;
      const atoms = allRes.reduce((s, r) => s + r.list.length, 0);
      out.set(`${STRUCTURES[pdbId].name} · PDB ${pdbId}\n${struct.order.length} chain${struct.order.length > 1 ? 's' : ''} · ${allRes.length} residues · ${atoms} atoms\nα-helix ${(100 * nH / allRes.length).toFixed(0)}% · β-strand ${(100 * nE / allRes.length).toFixed(0)}% · coil ${(100 * (allRes.length - nH - nE) / allRes.length).toFixed(0)}%`);
      noteEl.textContent = STRUCTURES[pdbId].note;
      seqEl.innerHTML = '';
      const allSeq = struct.order.map(id => sequenceOf(struct.chains[id])).join(' / ');
      [...allSeq].forEach(c => seqEl.append(el('span', {
        text: c, style: `color:${CLASS_COLOR[AA_CLASS[c]] || 'var(--ink-3)'}`
      })));
    }

    const seqEl = el('div', { class: 'seq', style: 'line-height:1.7;margin-top:6px' });
    const noteEl = el('p', { class: 'fig-note', style: 'border-top:1px solid var(--line);margin:0' });

    f1.controls.append(
      segmented({
        label: 'Structure', value: '1UBQ',
        options: Object.entries(STRUCTURES).map(([id, s]) => [id, s.name]),
        onchange: v => { pdbId = v; draw(view.api); }
      }),
      segmented({
        label: 'Representation', value: 'cartoon',
        options: [['cartoon', 'Cartoon'], ['trace', 'Cα trace'], ['ball', 'Atoms'], ['spacefill', 'Space-fill']],
        onchange: v => { rep = v; draw(view.api); }
      }),
      segmented({
        label: 'Colour by', value: 'ss',
        options: [['ss', 'Structure'], ['rainbow', 'N→C'], ['hydrophobicity', 'Hydropathy'], ['class', 'Chemistry'], ['chain', 'Chain'], ['bfactor', 'B-factor']],
        onchange: v => { colorMode = v; draw(view.api); }
      }),
      el('div', { class: 'ctl' }, el('span', { class: 'lab', text: 'Detail' }),
        toggle({ label: 'Side chains', value: false, onchange: v => { showSide = v; draw(view.api); } })));
    f1.root.append(noteEl);
    w1.append(el('div', { style: 'margin-top:14px' },
      el('span', { class: 'lab', style: 'font:600 11px/1 var(--head);letter-spacing:.1em;text-transform:uppercase;color:var(--ink-3)', text: 'Sequence (coloured by chemistry)' }),
      seqEl));

    /* ====================== 2. why it folds ============================= */
    const s2 = el('section', { class: 'band', style: 'padding-top:0' });
    const w2 = el('div', { class: 'wrap' });
    s2.append(w2);
    w2.append(el('div', { class: 'prose' },
      el('h2', { text: 'Why a chain folds at all' }),
      el('p', { html: 'Anfinsen showed in the 1960s that a denatured, reduced protein can refold to full activity in a test tube with nothing but buffer. The information is in the sequence: the native state is (usually) the thermodynamic minimum. But Levinthal pointed out the paradox — a 100-residue chain sampling even three states per residue has 3<sup>100</sup> conformations, so a random search would outlast the universe. Folding is fast because the energy landscape is <strong>funnelled</strong>: almost every downhill step in energy is also a step towards the native state, so the chain never has to search blindly.' }),
      el('p', { html: 'The dominant force is not an attraction between the amino acids. It is water. Non-polar side chains disrupt the hydrogen-bond network of the solvent around them, so burying them together frees water molecules and raises the entropy of the system. That is the <strong>hydrophobic effect</strong>, and it means a folded protein is essentially an oil drop with a polar skin. Hydrogen bonds, salt bridges and disulfides then fine-tune a structure the hydrophobic collapse has already roughed out — and the whole thing is only marginally stable, typically 3–10 kcal/mol, which is the energy of a few hydrogen bonds. Proteins are built to be taken apart again.' })));

    const f2 = fig({
      title: 'The core really is hydrophobic — measured, not asserted',
      hint: 'peel the surface away',
      note: 'Burial is computed here as the number of other Cα atoms within 10 Å — a cheap proxy for solvent accessibility, not a real accessible-surface calculation. The scatter plot is every residue of the loaded structure and the correlation coefficient is computed live; expect a clear trend in a globular protein like ubiquitin or myoglobin and a much weaker one in a small, disulfide-stapled protein like crambin.'
    });
    w2.append(f2.root);

    let burialCut = 0, coreId = '1UBQ';
    let coreGroup = null, coreStruct = null, burials = [];
    const coreOut = readout();
    f2.stage.append(el('div', { class: 'overlay' }, coreOut));

    const coreView = makeViewer(ctx, f2.stage, {
      camera: [0, 0, 60], minDistance: 8, maxDistance: 300,
      dof: { aperture: 0.00035, maxblur: 0.0035 }, exposure: 1.0, envIntensity: 1.15,
      async build(api) { await drawCore(api); }
    });

    async function drawCore(api) {
      if (!api) return;
      coreStruct = await loadStructure(coreId);
      const res = coreStruct.order.flatMap(id => coreStruct.chains[id]);
      // burial = neighbour count within 10 Å
      burials = res.map(r => res.reduce((s, q) => s + (q !== r && r.atoms.CA.distanceTo(q.atoms.CA) < 10 ? 1 : 0), 0));
      const maxB = Math.max(...burials);
      if (coreGroup) { api.scene.remove(coreGroup); disposeTree(coreGroup); }
      const c = centerOf(res);
      const g = new THREE.Group();
      const geo = new THREE.SphereGeometry(1, 22, 16);
      const shown = [];
      res.forEach((r, i) => {
        if (burials[i] < burialCut * maxB) return;
        shown.push({ r, i });
      });
      const mesh = new THREE.InstancedMesh(geo, new THREE.MeshPhysicalMaterial({
        roughness: 0.33, metalness: 0.03, clearcoat: 0.45, clearcoatRoughness: 0.3,
        envMapIntensity: 0.85
      }), shown.length);
      const m4 = new THREE.Matrix4(), col = new THREE.Color();
      shown.forEach(({ r, i }, k) => {
        const h = HYDRO[r.aa1] ?? 0;
        const t = (h + 4.5) / 9;
        col.lerpColors(COOL, WARM, t);
        const rad = 1.5 + 1.6 * t;
        m4.makeScale(rad, rad, rad).setPosition(r.atoms.CA.x - c.x, r.atoms.CA.y - c.y, r.atoms.CA.z - c.z);
        mesh.setMatrixAt(k, m4);
        mesh.setColorAt(k, col);
      });
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
      g.add(mesh);
      api.scene.add(g);
      coreGroup = g;
      fitObject(api, g, 1.03);
      // stats
      const shownHyd = shown.map(({ r }) => HYDRO[r.aa1] ?? 0);
      const mean = a => a.reduce((x, y) => x + y, 0) / (a.length || 1);
      coreOut.set(`${shown.length} / ${res.length} residues shown\nmean hydropathy of shown: ${mean(shownHyd).toFixed(2)}\nwhole protein: ${mean(res.map(r => HYDRO[r.aa1] ?? 0)).toFixed(2)}   (higher = more oily)`);
      scatter.render();
    }

    f2.controls.append(
      slider({
        label: 'Hide residues below burial', min: 0, max: 0.9, step: 0.02, value: 0,
        format: v => (v * 100).toFixed(0) + '%', oninput: v => { burialCut = v; drawCore(coreView.api); }
      }),
      segmented({
        label: 'Structure', value: '1UBQ',
        options: [['1UBQ', 'Ubiquitin'], ['1MBN', 'Myoglobin'], ['1CRN', 'Crambin']],
        onchange: v => { coreId = v; burialCut = 0; drawCore(coreView.api); }
      }));
    f2.root.append(el('div', { class: 'legend' },
      el('span', {}, el('i', { style: 'background:hsl(29,75%,52%)' }), 'oily (Ile, Val, Leu, Phe)'),
      el('span', {}, el('i', { style: 'background:hsl(209,75%,52%)' }), 'water-loving (Lys, Arg, Asp, Glu)'),
      el('span', {}, 'sphere size also tracks hydropathy')));

    const f2b = fig({ title: 'Hydropathy against burial, every residue', hint: 'live from the structure above', aspect: '16/7' });
    w2.append(f2b.root);
    const scatter = canvas2d(ctx, f2b.stage, (c, w, h) => {
      c.clearRect(0, 0, w, h);
      if (!coreStruct) return;
      const res = coreStruct.order.flatMap(id => coreStruct.chains[id]);
      const maxB = Math.max(...burials, 1);
      const pad = { l: 54, r: 18, t: 16, b: 34 };
      const W = w - pad.l - pad.r, H = h - pad.t - pad.b;
      c.strokeStyle = '#1e2832';
      for (let i = 0; i <= 4; i++) {
        const y = pad.t + H * i / 4;
        c.beginPath(); c.moveTo(pad.l, y); c.lineTo(w - pad.r, y); c.stroke();
      }
      c.fillStyle = PAL.ink3; c.font = "500 11px 'IBM Plex Mono', monospace";
      c.textAlign = 'right'; c.textBaseline = 'middle';
      [[-4.5, 'water'], [0, '0'], [4.5, 'oily']].forEach(([v, lab]) => {
        const y = pad.t + H * (1 - (v + 4.5) / 9);
        c.fillText(lab, pad.l - 8, y);
      });
      c.textAlign = 'center'; c.fillText('buried  →', pad.l + W / 2, h - 8);
      let sx = 0, sy = 0, sxy = 0, sxx = 0, syy = 0, n = res.length;
      res.forEach((r, i) => {
        const x = burials[i] / maxB, y = (HYDRO[r.aa1] ?? 0);
        sx += x; sy += y; sxy += x * y; sxx += x * x; syy += y * y;
        const px = pad.l + x * W, py = pad.t + H * (1 - (y + 4.5) / 9);
        c.fillStyle = CLASS_COLOR[AA_CLASS[r.aa1]] || '#9fb3c2';
        c.globalAlpha = 0.85;
        c.beginPath(); c.arc(px, py, 3.4, 0, 7); c.fill();
      });
      c.globalAlpha = 1;
      const rcoef = (n * sxy - sx * sy) / Math.sqrt(Math.max(1e-9, (n * sxx - sx * sx) * (n * syy - sy * sy)));
      // regression line
      const b = (n * sxy - sx * sy) / Math.max(1e-9, n * sxx - sx * sx), a = (sy - b * sx) / n;
      c.strokeStyle = PAL.accent; c.lineWidth = 2;
      c.beginPath();
      c.moveTo(pad.l, pad.t + H * (1 - (a + 4.5) / 9));
      c.lineTo(pad.l + W, pad.t + H * (1 - (a + b + 4.5) / 9));
      c.stroke();
      c.fillStyle = PAL.accent; c.textAlign = 'left'; c.font = "600 13px 'IBM Plex Mono', monospace";
      c.fillText(`r = ${rcoef.toFixed(2)}`, pad.l + 10, pad.t + 14);
    });

    /* ====================== 3. Ramachandran ============================= */
    const s3 = el('section', { class: 'band', style: 'padding-top:0' });
    const w3 = el('div', { class: 'wrap' });
    s3.append(w3);
    w3.append(el('div', { class: 'prose' },
      el('h3', { text: 'Only two angles, and most of them are forbidden' }),
      el('p', { html: 'Because the peptide bond is planar, each residue contributes exactly two torsions: φ (around N–Cα) and ψ (around Cα–C). Plot them against each other and almost all real residues land in two islands — one for right-handed α-helix, one for β-strand — because everything else makes atoms collide. This is the Ramachandran plot, and it is still the first sanity check applied to any experimental or predicted structure: a model with residues in the forbidden regions is probably wrong.' })));

    const f3 = fig({
      title: 'Ramachandran plot, computed from the coordinates',
      hint: 'switch structure',
      note: 'φ and ψ are computed here from the N, Cα and C atoms of consecutive residues in the PDB file; glycine (no side chain, so far more permissive) is drawn separately. Shaded regions are drawn by hand as rough guides to the favoured areas, not from a statistical density.',
      aspect: '1/1'
    });
    f3.root.style.maxWidth = '560px';
    w3.append(f3.root);
    let ramaId = '1MBN', ramaStruct = null;
    const ramaCanvas = canvas2d(ctx, f3.stage, (c, w, h) => drawRama(c, w, h));
    loadStructure(ramaId).then(s => { ramaStruct = s; ramaCanvas.render(); });
    f3.controls.append(segmented({
      label: 'Structure', value: '1MBN',
      options: [['1MBN', 'Myoglobin (α)'], ['1UBQ', 'Ubiquitin (α/β)'], ['2HHB', 'Haemoglobin'], ['1XQ8', 'α-synuclein']],
      onchange: async v => { ramaId = v; ramaStruct = await loadStructure(v); ramaCanvas.render(); }
    }));

    function dihedral(p1, p2, p3, p4) {
      const b1 = new THREE.Vector3().subVectors(p2, p1);
      const b2 = new THREE.Vector3().subVectors(p3, p2);
      const b3 = new THREE.Vector3().subVectors(p4, p3);
      const n1 = new THREE.Vector3().crossVectors(b1, b2);
      const n2 = new THREE.Vector3().crossVectors(b2, b3);
      const m = new THREE.Vector3().crossVectors(n1, b2.clone().normalize());
      return -Math.atan2(m.dot(n2), n1.dot(n2)) * 180 / Math.PI;
    }
    function drawRama(c, w, h) {
      const pad = 54, S = Math.min(w, h) - pad * 1.5;
      const ox = (w - S) / 2, oy = (h - S) / 2;
      const X = a => ox + (a + 180) / 360 * S, Y = a => oy + (180 - a) / 360 * S;
      c.fillStyle = '#0b1016'; c.fillRect(ox, oy, S, S);
      // favoured regions (hand-drawn guides)
      c.fillStyle = 'rgba(46,230,194,.10)';
      c.fillRect(X(-180), Y(180), (X(-45) - X(-180)), (Y(75) - Y(180)));   // β region
      c.fillStyle = 'rgba(255,79,163,.12)';
      c.fillRect(X(-105), Y(5), (X(-35) - X(-105)), (Y(-75) - Y(5)));  // α-R
      c.fillStyle = 'rgba(122,162,255,.09)';
      c.fillRect(X(40), Y(80), (X(90) - X(40)), (Y(20) - Y(80)));          // α-L
      c.strokeStyle = '#1e2832'; c.lineWidth = 1;
      c.fillStyle = PAL.ink3; c.font = "500 10px 'IBM Plex Mono', monospace";
      for (let a = -180; a <= 180; a += 90) {
        c.beginPath(); c.moveTo(X(a), oy); c.lineTo(X(a), oy + S); c.stroke();
        c.beginPath(); c.moveTo(ox, Y(a)); c.lineTo(ox + S, Y(a)); c.stroke();
        c.textAlign = 'center'; c.textBaseline = 'top';
        if (a > -180) c.fillText(String(a), X(a), oy + S + 5);
        c.textAlign = 'right'; c.textBaseline = 'middle';
        if (a > -180) c.fillText(String(a), ox - 5, Y(a));
      }
      c.textBaseline = 'middle';
      c.strokeStyle = '#2a3744'; c.strokeRect(ox, oy, S, S);
      c.fillStyle = PAL.ink2; c.font = "600 12px 'IBM Plex Mono', monospace";
      c.textAlign = 'center'; c.fillText('φ', ox + S / 2, oy + S + 28);
      c.save(); c.translate(ox - 36, oy + S / 2); c.rotate(-Math.PI / 2);
      c.fillText('ψ', 0, 0); c.restore();
      if (!ramaStruct) return;
      let nPts = 0, nOut = 0;
      for (const id of ramaStruct.order) {
        const res = ramaStruct.chains[id];
        for (let i = 1; i < res.length - 1; i++) {
          const prev = res[i - 1], r = res[i], next = res[i + 1];
          if (!prev.atoms.C || !r.atoms.N || !r.atoms.CA || !r.atoms.C || !next.atoms.N) continue;
          const phi = dihedral(prev.atoms.C, r.atoms.N, r.atoms.CA, r.atoms.C);
          const psi = dihedral(r.atoms.N, r.atoms.CA, r.atoms.C, next.atoms.N);
          const gly = r.aa1 === 'G';
          c.fillStyle = gly ? '#c678ff' : r.ss === 'H' ? '#ff4fa3' : r.ss === 'E' ? '#ffb02e' : '#7aa2ff';
          c.globalAlpha = 0.8;
          c.beginPath(); c.arc(X(phi), Y(psi), gly ? 3.6 : 2.8, 0, 7); c.fill();
          nPts++;
          if (!gly && phi > 0 && !(phi > 40 && phi < 90 && psi > 10 && psi < 80)) nOut++;
        }
      }
      c.globalAlpha = 1;
      c.fillStyle = PAL.ink2; c.textAlign = 'left'; c.font = "500 12px 'IBM Plex Mono', monospace";
      c.fillText(`${nPts} residues · ${(100 * (1 - nOut / Math.max(1, nPts))).toFixed(1)}% with φ < 0 or in the α-L region`, ox, oy - 12);
    }
    f3.root.append(el('div', { class: 'legend' },
      el('span', {}, el('i', { style: 'background:#ff4fa3' }), 'α-helix'),
      el('span', {}, el('i', { style: 'background:#ffb02e' }), 'β-strand'),
      el('span', {}, el('i', { style: 'background:#7aa2ff' }), 'coil'),
      el('span', {}, el('i', { style: 'background:#c678ff' }), 'glycine')));

    /* ====================== 4. what structure buys ====================== */
    const s4 = el('section', { class: 'band', style: 'padding-top:0' });
    const w4 = el('div', { class: 'wrap' });
    s4.append(w4);
    w4.append(el('div', { class: 'prose' },
      el('h2', { text: 'What a structure does and does not tell you' })),
      el('div', { class: 'grid', style: 'margin:18px 0' },
        cardel('Active sites are small', 'A handful of residues, often far apart in sequence and brought together by the fold, do the chemistry. This is why a missense variant in a "boring" part of the protein can be harmless and one 30 residues away can be lethal — and why sequence conservation alone is a crude predictor.'),
        cardel('Shape implies partners', 'Surfaces evolved to touch other surfaces. Docking, protein–protein interface prediction and drug design all start from the structure, which is why complex prediction — AlphaFold-Multimer and its successors — matters as much as single-chain accuracy.'),
        cardel('Allostery is motion', 'Haemoglobin binds oxygen cooperatively because binding at one subunit shifts the quaternary arrangement of all four. A single static structure cannot show you that — you need at least two states, or a simulation.'),
        cardel('Disorder is normal', 'Roughly a third of human proteins contain long intrinsically disordered regions. They are functional, not broken: they mediate interactions, carry post-translational modifications and drive phase separation. A predicted structure of such a region is a confident-looking lie unless its confidence score says otherwise.')),
      el('div', { class: 'callout' },
        el('h4', { text: 'Why this chapter comes before AlphaFold' }),
        el('p', { html: 'The prediction problem is: given a string over 20 letters, output ~3N Cartesian coordinates that satisfy all of the above. Knowing what constrains a real fold — planar peptide bonds, two torsions, Ramachandran-allowed regions, a buried hydrophobic core, marginal stability, conformational ensembles — is what lets you read a predicted structure critically instead of trusting the picture.' })));

    /* ============================ quiz ================================= */
    const s5 = el('section', { class: 'band', style: 'padding-top:0' });
    s5.append(el('div', { class: 'wrap' }, quiz(ctx, [
      {
        q: 'Why does a 100-residue protein fold in milliseconds rather than longer than the age of the universe?',
        options: [
          'Chaperones place each residue in position',
          'The energy landscape is funnelled, so downhill moves in energy are also moves towards the native state',
          'There are only a few hundred possible conformations',
          'Folding is enzymatically catalysed base by base'
        ],
        answer: 1,
        why: 'Levinthal\'s paradox is resolved by the shape of the landscape, not by a search algorithm. Chaperones exist and matter — they prevent aggregation and rescue misfolds — but they do not specify the fold; Anfinsen showed the sequence does.'
      },
      {
        q: 'You slide the burial control and watch which residues survive. What should happen to the mean hydropathy of the displayed set?',
        options: ['It should fall', 'It should rise', 'It should not change', 'It depends on the resolution of the structure'],
        answer: 1,
        why: 'Buried residues are disproportionately hydrophobic — that is the hydrophobic effect made visible. The displayed mean rises as the surface is peeled away, and the scatter plot shows the same thing as a positive correlation between burial and hydropathy.'
      },
      {
        q: 'A predicted model places several non-glycine residues at φ ≈ +90°, ψ ≈ +120°. What is the right reaction?',
        options: [
          'Nothing — any φ/ψ combination occurs in real proteins',
          'Treat it as a red flag: that region is sterically strained and rare outside glycine',
          'Conclude the protein is disordered there',
          'Conclude the protein is a β-sheet there'
        ],
        answer: 1,
        why: 'Positive φ is strongly disfavoured for residues with a Cβ atom because of a clash with the backbone carbonyl. It is not proof of error — real structures contain a few such residues, often functionally important and strained — but it is exactly the kind of check a Ramachandran plot exists to catch.'
      }
    ])));

    root.append(s1, s2, s3, s4, s5);
  }
};

function cardel(title, body) {
  return el('article', { class: 'card' }, el('h4', { text: title }), el('p', { text: body }));
}

/* ---------------------------------------------------------------------------
   The opening showcase: ubiquitin, PDB 1UBQ, taken apart one feature at a time.
   Every pin is anchored to an atom read from the file, and every number in a pin
   is measured from those coordinates when the figure is built. Ubiquitin is the
   subject because it is the smallest structure in the set that contains all three
   things the chapter needs to show at once: a long α-helix, a real five-strand
   β-sheet, and a packed hydrophobic core between them.
--------------------------------------------------------------------------- */
async function buildShowcase(mount, ctx) {
  const st = await loadStructure('1UBQ');
  const res = st.chains[st.order[0]];
  const byNum = new Map(res.map(r => [r.resSeq, r]));
  const centre = centerOf(res);
  const W = v => v.clone().sub(centre);                 // file coordinates → world
  const arr = v => [v.x, v.y, v.z];
  const mean = a => a.reduce((x, y) => x + y, 0) / (a.length || 1);

  /* --- backbone hydrogen bonds, measured: N(i+k) within 3.5 Å of O(i) --- */
  const hbonds = [];
  for (let i = 0; i < res.length; i++) {
    const o = res[i].atoms.O;
    if (!o) continue;
    for (let j = 0; j < res.length; j++) {
      if (Math.abs(j - i) < 3) continue;
      const nAt = res[j].atoms.N;
      if (!nAt) continue;
      const d = o.distanceTo(nAt);
      if (d < 3.5) hbonds.push({ i, j, d, o, n: nAt });
    }
  }
  const helixRes = res.filter(r => r.ss === 'H' && r.resSeq >= 23 && r.resSeq <= 34);
  const helixHB = hbonds.filter(h => res[h.j].idx - res[h.i].idx === 4
    && res[h.i].ss === 'H' && res[h.j].ss === 'H');
  const sheetRes = res.filter(r => r.ss === 'E');
  const sheetHB = hbonds.filter(h => res[h.i].ss === 'E' && res[h.j].ss === 'E'
    && Math.abs(res[h.i].idx - res[h.j].idx) > 4);
  const helixRise = helixRes.length > 1
    ? helixRes[0].atoms.CA.distanceTo(helixRes[helixRes.length - 1].atoms.CA) / (helixRes.length - 1)
    : 0;

  /* --- burial, the same neighbour count the figures below use --- */
  const burial = res.map(r => res.reduce(
    (s, q) => s + (q !== r && r.atoms.CA.distanceTo(q.atoms.CA) < 10 ? 1 : 0), 0));
  const ranked = res.map((r, i) => ({ r, b: burial[i] })).sort((a, b) => b.b - a.b);
  const coreRes = ranked.filter(x => (HYDRO[x.r.aa1] ?? 0) > 1.5).slice(0, 12).map(x => x.r);
  const coreTop = coreRes.slice(0, 3);

  /* --- the groups the steps switch between --- */
  let G = null, ribbonMesh = null, ribHelix = null, ribSheet = null,
    hbHelixG = null, hbSheetG = null, coreG = null, tailG = null;
  const DIM = '#39434d';

  const hbondSticks = (list, color) => {
    const g = new THREE.Group();
    const m = mat(color, { rough: 0.3, metal: 0.02, physical: true, clearcoat: 0.4, emissive: color, emissiveIntensity: 0.25 });
    const up = new THREE.Vector3(0, 1, 0);
    for (const h of list) {
      const a = W(h.o), b = W(h.n);
      const dir = new THREE.Vector3().subVectors(b, a);
      const rod = new THREE.Mesh(new THREE.CapsuleGeometry(0.1, Math.max(0.01, dir.length() - 0.2), 3, 10), m);
      rod.position.copy(a).add(b).multiplyScalar(0.5);
      rod.quaternion.setFromUnitVectors(up, dir.clone().normalize());
      g.add(rod);
      for (const p of [a, b]) {
        const dot = new THREE.Mesh(new THREE.SphereGeometry(0.2, 10, 8), m);
        dot.position.copy(p);
        g.add(dot);
      }
    }
    g.visible = false;
    return g;
  };
  const fadeRibbon = v => {
    if (!ribbonMesh) return;
    const m = ribbonMesh.material;
    if (m.transparent !== (v < 1)) m.needsUpdate = true;   // blending is a compiled state
    m.opacity = v;
    m.transparent = v < 1;
    m.depthWrite = v >= 1;
  };
  /* one call per step says exactly what is on screen, so nothing leaks between them */
  const show = ({ rib = 'rainbow', fade = 1, helixHB: hh = false, sheetHB: sh = false,
    core = false, tail = false } = {}) => {
    if (!G) return;
    ribbonMesh.visible = rib === 'rainbow';
    ribHelix.visible = rib === 'helix';
    ribSheet.visible = rib === 'sheet';
    fadeRibbon(fade);
    hbHelixG.visible = hh; hbSheetG.visible = sh;
    coreG.visible = core; tailG.visible = tail;
  };

  /* Camera framings, all derived from the coordinates: look at the subject from the
     direction it looks widest from, then back off exactly far enough for its real
     extent across the screen — the showcase stage is square, so both axes agree. */
  const HALF_FOV = Math.tan(Math.PI / 8);                // 45° vertical field of view
  const camFor = (points, pad = 1.05, margin = 2.6) => {
    const pts = points.map(W);
    const c = pts.reduce((a, p) => a.add(p), new THREE.Vector3()).divideScalar(pts.length);
    const dir = flatView(pts);
    if (dir.dot(c) < 0) dir.negate();                    // look in from outside the protein
    let u = new THREE.Vector3(0, 1, 0).cross(dir);
    if (u.lengthSq() < 1e-6) u.set(1, 0, 0);
    u.normalize();
    const v = dir.clone().cross(u).normalize();
    const q = pts.map(p => {
      const w = p.clone().sub(c);
      return { off: Math.max(Math.abs(w.dot(u)), Math.abs(w.dot(v))) + margin, z: w.dot(dir) };
    });
    // the distance at which the widest point sits exactly on the frame edge. A point
    // z in front of the centre is only d − z away, so it needs more room than a flat
    // extent-over-tangent estimate gives it, which is why those framings came out loose
    const d = q.reduce((m, x) => Math.max(m, x.off / HALF_FOV + x.z), 0) * pad;
    return { cam: arr(c.clone().addScaledVector(dir, d)), tgt: arr(c) };
  };
  const allCA = res.map(r => r.atoms.CA);
  const wide = camFor(allCA, 1.0);
  const helixCam = camFor(helixRes.map(r => r.atoms.CA), 1.15);
  const sheetCam = camFor(sheetRes.map(r => r.atoms.CA), 1.0);
  const coreCam = camFor(coreRes.flatMap(r => r.list.map(a => a.pos)), 1.1);
  const tailRes = res.filter(r => r.resSeq >= 70);
  const tailCam = camFor(tailRes.flatMap(r => r.list.map(a => a.pos)), 1.2);

  const sc = showcase(ctx, {
    kicker: 'One protein, taken apart',
    title: 'Seventy-six amino acids, and not one of them is in the wrong place',
    lede: 'Ubiquitin, solved to 1.8 Å in 1987 and shipped with this page as PDB <span class="mono">1UBQ</span>. Everything below is drawn from those coordinates, and every distance quoted is measured from them. Scroll to move through it.',
    viewer: {
      camera: wide.cam, target: wide.tgt, minDistance: 8, maxDistance: 160,
      dof: { aperture: 0.0004, maxblur: 0.0038 },
      bloom: { strength: 0.1, radius: 0.5, threshold: 2.2 },
      exposure: 1.08, envIntensity: 1.1,
      build(api) {
        G = new THREE.Group();
        const mkRibbon = colorFn => {
          const m = ribbon(res, { colorFn, samplesPerRes: 10, profileSegments: 20 });
          m.position.sub(centre);
          G.add(m);
          return m;
        };
        ribbonMesh = mkRibbon((r, i, n) =>
          new THREE.Color().setHSL(0.6 - 0.6 * (i / Math.max(1, n - 1)), 0.72, 0.56));
        // two more passes over the same backbone, each pushing everything but one
        // feature back into the dark: the subject of a step has to be findable
        ribHelix = mkRibbon(r => new THREE.Color(r.ss === 'H' ? '#ff4fa3' : DIM));
        ribSheet = mkRibbon(r => new THREE.Color(r.ss === 'E' ? '#ffb02e' : DIM));
        ribHelix.visible = ribSheet.visible = false;

        hbHelixG = hbondSticks(helixHB, '#ffd166');
        hbSheetG = hbondSticks(sheetHB, '#7aa2ff');
        G.add(hbHelixG, hbSheetG);

        coreG = atomSpheres(coreRes, {
          mode: 'spacefill',
          colorFn: r => new THREE.Color(coreTop.includes(r) ? '#ffc45c' : '#c8801f')
        });
        coreG.material.roughness = 0.3;
        coreG.material.metalness = 0.03;
        coreG.position.sub(centre);
        coreG.visible = false;
        G.add(coreG);

        tailG = atomSpheres(tailRes, { mode: 'ball' });
        tailG.position.sub(centre);
        tailG.visible = false;
        G.add(tailG);

        api.scene.add(G);
        api.scene.fog = new THREE.FogExp2(0x070a0e, 0.004);
      }
    },
    steps: [
      {
        title: 'One chain, start to finish',
        body: 'A single unbranched chain of 76 residues, coloured from blue at the N-terminus to red at the C-terminus. Nothing crosses it, nothing is tied to anything else: the entire structure is this one thread arranged in space, and the arrangement is determined by the order of the amino acids along it.',
        camera: wide.cam, target: wide.tgt,
        pins: () => [
          { at: () => G.localToWorld(W(res[0].atoms.CA)), label: 'N-terminus', detail: `${res[0].resName} ${res[0].resSeq}`, tone: '3' },
          { at: () => G.localToWorld(W(res[res.length - 1].atoms.CA)), label: 'C-terminus', detail: `${res[res.length - 1].resName} ${res[res.length - 1].resSeq}`, tone: '2' }
        ],
        onEnter() { show(); }
      },
      {
        title: 'The helix is held by its own backbone',
        body: `Residues 23–34 form the one long α-helix. Every carbonyl oxygen points along the axis at the amide nitrogen four residues ahead — the <strong>i → i+4</strong> hydrogen bond, drawn here in amber. There are ${helixHB.length} of them in this structure, averaging ${mean(helixHB.map(h => h.d)).toFixed(2)} Å, and they are what make the helix a rod rather than a loop.`,
        camera: helixCam.cam, target: helixCam.tgt,
        pins: () => {
          const h = helixHB[Math.floor(helixHB.length / 2)];
          return [
            { at: () => G.localToWorld(W(h.o).lerp(W(h.n), 0.5)), label: 'i → i+4 hydrogen bond', detail: `${h.d.toFixed(2)} Å, O to N`, tone: '4' },
            { at: () => G.localToWorld(W(helixRes[0].atoms.CA)), label: `Helix start, ${helixRes[0].resName} ${helixRes[0].resSeq}`, detail: `rise ${helixRise.toFixed(2)} Å / residue`, tone: '1' }
          ];
        },
        onEnter() { show({ rib: 'helix', helixHB: true }); }
      },
      {
        title: 'The sheet is the same trick between strands',
        body: `The other half of the fold is a five-strand β-sheet wrapped around that helix — the <strong>β-grasp</strong>. The strands are extended rather than coiled, and the same backbone N–H and C=O groups hydrogen bond sideways to the strand alongside instead of along their own chain. ${sheetHB.length} such bonds are close enough to count here. Where two strands run in opposite directions the pairing is antiparallel; where they run the same way, parallel.`,
        camera: sheetCam.cam, target: sheetCam.tgt,
        pins: () => {
          const h = sheetHB[Math.floor(sheetHB.length / 2)];
          return [
            { at: () => G.localToWorld(W(h.o).lerp(W(h.n), 0.5)), label: 'Strand-to-strand bond', detail: `${h.d.toFixed(2)} Å, O to N`, tone: '3' },
            { at: () => G.localToWorld(W(byNum.get(4).atoms.CA)), label: 'β1', detail: 'residues 1–7', tone: '4' },
            { at: () => G.localToWorld(W(byNum.get(13).atoms.CA)), label: 'β2, antiparallel', detail: 'residues 10–17', tone: '2' }
          ];
        },
        onEnter() { show({ rib: 'sheet', sheetHB: true }); }
      },
      {
        title: 'And between them, an oil drop',
        body: 'Fade the backbone and what is left is the reason the fold holds: a cluster of oily side chains squeezed out of contact with water, packed against each other with almost no empty space. These are the twelve most buried hydrophobic residues of the chain, drawn at their van der Waals radii. A surface of charged and polar residues faces the solvent; this does not.',
        camera: coreCam.cam, target: coreCam.tgt,
        pins: () => coreTop.map((r, k) => ({
          at: () => G.localToWorld(W(r.atoms.CB || r.atoms.CA)),
          label: `${AA_NAME[r.aa1]} ${r.resSeq}`,
          detail: `hydropathy ${(HYDRO[r.aa1] ?? 0).toFixed(1)} · ${burial[res.indexOf(r)]} nbrs`,
          tone: ['4', '1', '2'][k]
        })),
        onEnter() { show({ fade: 0.12, core: true }); },
        onExit() { fadeRibbon(1); }
      },
      {
        title: 'The last four residues are the business end',
        body: 'Ubiquitin does its job with a tail. The C-terminal <strong>Leu-Arg-Gly-Gly</strong> sticks out of the compact body, and the carboxyl of that final Gly76 is what gets joined to a lysine side chain on a target protein, through an isopeptide bond. Chains of ubiquitin built this way are the signal that sends a protein to the proteasome — which is why a fold this small is in every eukaryotic cell, essentially unchanged.',
        camera: tailCam.cam, target: tailCam.tgt,
        pins: () => [
          { at: () => G.localToWorld(W(byNum.get(76).atoms.C || byNum.get(76).atoms.CA)), label: 'Gly76 carboxyl', detail: 'attachment point', tone: '2' },
          { at: () => G.localToWorld(W(byNum.get(73).atoms.CA)), label: 'Leu73', detail: 'LRGG motif', tone: '1' }
        ],
        onEnter() { show({ tail: true }); }
      }
    ]
  });
  mount.append(sc.root);
}
