import {
  el, fig, makeViewer, fitView, slider, segmented, toggle, button, readout,
  canvas2d, quiz, mat, label, PAL, THREE
} from '../kit.js';
import { loadStructure, basePairs, baseFrame, nucleicCartoon, NUC_COLOR } from '../lib/pdb.js';



/* ---------------------------------------------------------------------------
   Reference data used in this chapter.
   - TRNA_SEQ: the 76-nt yeast tRNA-Phe sequence, written with unmodified parent
     bases. It matches PDB 1EHZ residue-for-residue (position i = residue i).
   - CLOVERLEAF: the accepted secondary structure of yeast tRNA-Phe, 21 pairs.
   - ARMS: standard tRNA numbering for the four cloverleaf arms.
   - TPP: the 26 heavy atoms of the thiamine pyrophosphate ligand of PDB 2GDI,
     chain X, copied from the coordinate file shipped in data/pdb/ (the parser
     keeps nucleotides and amino acids only, so the ligand is carried here).
--------------------------------------------------------------------------- */
const TRNA_SEQ = 'GCGGAUUUAGCUCAGUUGGGAGAGCGCCAGACUGAAGAUCUGGAGGUCCUGUGUUCGAUCCACAGAAUUCGCACCA';
const CLOVERLEAF = [
  [1, 72], [2, 71], [3, 70], [4, 69], [5, 68], [6, 67], [7, 66],
  [10, 25], [11, 24], [12, 23], [13, 22],
  [27, 43], [28, 42], [29, 41], [30, 40], [31, 39],
  [49, 65], [50, 64], [51, 63], [52, 62], [53, 61]
];
const ARMS = [
  { key: 'acceptor', name: 'acceptor stem + CCA', color: PAL.accent, spans: [[1, 7], [66, 76]] },
  { key: 'darm', name: 'D arm', color: PAL.accent2, spans: [[10, 25]] },
  { key: 'ac', name: 'anticodon arm', color: PAL.accent3, spans: [[27, 43]] },
  { key: 'tarm', name: 'T arm', color: PAL.warn, spans: [[49, 65]] }
];
const MODNAME = {
  '2MG': '2-methylguanosine', 'H2U': 'dihydrouridine', 'M2G': 'N2,N2-dimethylguanosine',
  'OMC': "2'-O-methylcytidine", 'OMG': "2'-O-methylguanosine", 'PSU': 'pseudouridine',
  '5MC': '5-methylcytidine', '7MG': '7-methylguanosine', '5MU': 'ribothymidine',
  '1MA': '1-methyladenosine', 'YYG': 'wybutosine', 'CCC': "2',3'-cyclic cytidine"
};
const TPP = [
  ["N1'", -15.033, -8.896, 0.594, 'N'], ["C2'", -13.757, -8.951, 0.140, 'C'],
  ['CM2', -13.020, -7.679, -0.181, 'C'], ["N3'", -13.138, -10.140, -0.028, 'N'],
  ["C4'", -13.780, -11.295, 0.252, 'C'], ["N4'", -13.140, -12.476, 0.073, 'N'],
  ["C5'", -15.084, -11.258, 0.718, 'C'], ["C6'", -15.698, -10.023, 0.884, 'C'],
  ["C7'", -15.823, -12.542, 1.055, 'C'], ['N3', -17.264, -12.304, 1.139, 'N'],
  ['C2', -17.858, -11.774, 2.244, 'C'], ['S1', -19.571, -11.627, 2.005, 'S'],
  ['C5', -19.512, -12.262, 0.408, 'C'], ['C4', -18.096, -12.604, 0.104, 'C'],
  ['CM4', -17.643, -13.196, -1.204, 'C'], ['C6', -20.812, -12.376, -0.343, 'C'],
  ['C7', -21.815, -13.116, 0.528, 'C'], ['O7', -21.374, -14.461, 0.668, 'O'],
  ['PA', -21.948, -15.396, 1.843, 'P'], ['O1A', -21.624, -14.739, 3.159, 'O'],
  ['O2A', -21.398, -16.773, 1.606, 'O'], ['O3A', -23.555, -15.351, 1.637, 'O'],
  ['PB', -24.454, -16.292, 0.670, 'P'], ['O1B', -24.031, -17.708, 0.914, 'O'],
  ['O2B', -25.855, -16.105, 1.149, 'O'], ['O3B', -24.240, -15.771, -0.725, 'O']
];
const ELCOL = { C: 0x9fb3c2, N: 0x5b8dff, O: 0xff5a6a, P: 0xffa23a, S: 0xffd24a };

/* ---- small geometry helpers -------------------------------------------- */
const byNum = list => { const m = new Map(); list.forEach(r => m.set(r.resSeq, r)); return m; };
const armOf = n => ARMS.find(a => a.spans.some(([s, e]) => n >= s && n <= e));

/* Helical parameters of a stem, measured from real coordinates.
   Axis: consecutive base-pair long axes (C1'→C1') rotate about the helix axis,
   so the normalised sum of their cross products points along it. Rise is the
   axial component of the step between pair centres; twist is the angle between
   consecutive long axes projected perpendicular to the axis. */
function helixGeometry(pairRes) {
  const C = [], L = [];
  for (const [a, b] of pairRes) {
    const p = a.atoms["C1'"], q = b.atoms["C1'"];
    if (!p || !q) return null;
    C.push(p.clone().add(q).multiplyScalar(0.5));
    L.push(q.clone().sub(p));
  }
  if (C.length < 3) return null;
  const span = C[C.length - 1].clone().sub(C[0]);
  const axis = new THREE.Vector3();
  for (let i = 0; i < L.length - 1; i++) {
    const c = new THREE.Vector3().crossVectors(L[i], L[i + 1]).normalize();
    if (c.dot(span) < 0) c.negate();
    axis.add(c);
  }
  axis.normalize();
  if (axis.dot(span) < 0) axis.negate();
  const centre = C.reduce((s, c) => s.add(c), new THREE.Vector3()).divideScalar(C.length);
  const perp = v => { const u = v.clone(); u.addScaledVector(axis, -u.dot(axis)); return u.normalize(); };
  let rise = 0, twist = 0, radial = 0;
  for (let i = 0; i < C.length - 1; i++) rise += C[i + 1].clone().sub(C[i]).dot(axis);
  for (let i = 0; i < L.length - 1; i++) {
    const a = perp(L[i]), b = perp(L[i + 1]);
    twist += THREE.MathUtils.radToDeg(Math.atan2(new THREE.Vector3().crossVectors(a, b).dot(axis), a.dot(b)));
  }
  for (const c of C) radial += c.clone().sub(centre).addScaledVector(axis, -c.clone().sub(centre).dot(axis)).length();
  rise /= (C.length - 1); twist /= (L.length - 1); radial /= C.length;
  return { rise, twist, bpTurn: 360 / twist, radial, axis, centre, n: C.length };
}

/* stand a group upright on its helix axis and centre it on the origin */
function standUp(group, geo) {
  group.position.sub(geo.centre);
  const q = new THREE.Quaternion().setFromUnitVectors(geo.axis.clone(), new THREE.Vector3(0, 1, 0));
  const wrap = new THREE.Group();
  wrap.add(group);
  wrap.quaternion.copy(q);
  return wrap;
}

/* Turn a tRNA so the L lies in the screen plane: anticodon arm pointing down,
   acceptor arm pointing right, elbow at the corner. */
function orientL(resByNum) {
  const cen = ns => {
    const pts = ns.map(n => resByNum.get(n)).filter(Boolean).map(r => r.atoms["C4'"]).filter(Boolean);
    return pts.length ? pts.reduce((s, p) => s.add(p.clone()), new THREE.Vector3()).divideScalar(pts.length) : null;
  };
  const anti = cen([34, 35, 36]), cca = cen([73, 74, 75, 76]), elbow = cen([8, 9, 19, 26, 44, 45, 56, 58]);
  if (!anti || !cca || !elbow) return new THREE.Quaternion();
  const u = anti.clone().sub(elbow).normalize();
  const v = cca.clone().sub(elbow);
  v.addScaledVector(u, -v.dot(u)).normalize();
  const n = new THREE.Vector3().crossVectors(u, v);
  const q = new THREE.Quaternion()
    .setFromRotationMatrix(new THREE.Matrix4().makeBasis(u, v, n)).invert();
  // u → +X, v → +Y; turn a further −135° so the two arms splay down-left and
  // down-right, which spreads the L across a wide figure instead of up the middle
  return new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), -3 * Math.PI / 4).multiply(q);
}

/* Centre a group and pull the camera back just far enough that every drawn
   vertex is inside the frustum. Framing on the bounding box instead would
   pad for box corners the molecule never reaches, and for depth twice over. */
function frameGroup(api, group, pad = 1.06) {
  const box = new THREE.Box3().setFromObject(group);
  const c = new THREE.Vector3();
  box.getCenter(c);
  group.position.sub(c);
  group.updateMatrixWorld(true);
  const t = Math.tan(THREE.MathUtils.degToRad(api.camera.fov) / 2);
  const a = Math.max(0.4, api.camera.aspect || 1);
  const v = new THREE.Vector3();
  let d = 1;
  const need = (x, y, z) => { d = Math.max(d, z + Math.abs(y) / t, z + Math.abs(x) / (t * a)); };
  group.traverse(o => {
    if (o.isSprite) {                       // labels: allow for their drawn size
      o.getWorldPosition(v);
      need(Math.abs(v.x) + o.scale.x * 0.55, Math.abs(v.y) + o.scale.y * 0.6, v.z);
      return;
    }
    const pos = o.isMesh && o.geometry && o.geometry.attributes.position;
    if (!pos) return;
    for (let i = 0; i < pos.count; i += 7) {
      v.fromBufferAttribute(pos, i).applyMatrix4(o.matrixWorld);
      need(v.x, v.y, v.z);
    }
  });
  fitView(api, 2 * t * d, 0, pad);
}

function disposeTree(g) {
  g.traverse(o => { o.geometry?.dispose?.(); const m = o.material; Array.isArray(m) ? m.forEach(x => x.dispose?.()) : m?.dispose?.(); });
}

/* rods between the paired bases of a rendered nucleotide list */
function pairRods(res, pairs, { wc = PAL.accent, other = PAL.warn, radius = 0.3 } = {}) {
  const g = new THREE.Group();
  const mats = {
    wc: mat(wc, { rough: 0.28, metal: 0.04, physical: true, clearcoat: 0.5 }),
    other: mat(other, { rough: 0.28, metal: 0.04, physical: true, clearcoat: 0.5 })
  };
  for (const p of pairs) {
    const fa = baseFrame(res[p.a]), fb = baseFrame(res[p.b]);
    if (!fa || !fb) continue;
    const dir = fb.centroid.clone().sub(fa.centroid);
    const m = new THREE.Mesh(new THREE.CapsuleGeometry(radius, Math.max(0.01, dir.length() - 2 * radius), 2, 12), mats[p.kind === 'WC' ? 'wc' : 'other']);
    m.position.copy(fa.centroid).add(fb.centroid).multiplyScalar(0.5);
    m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize());
    g.add(m);
  }
  return g;
}

/* ---- Nussinov-style base-pair maximisation ------------------------------ */
const CANPAIR = (a, b, gu) => {
  const k = a + b;
  return k === 'GC' || k === 'CG' || k === 'AU' || k === 'UA' ||
    (gu && (k === 'GU' || k === 'UG'));
};
function foldNussinov(seq, { gu = true, minStem = 2, minLoop = 3 } = {}) {
  const s = seq.replace(/T/g, 'U');
  const n = s.length;
  const M = new Int16Array(n * n);
  const at = (i, j) => M[i * n + j];
  for (let len = minLoop + 1; len < n; len++) {
    for (let i = 0; i + len < n; i++) {
      const j = i + len;
      let best = at(i + 1, j);
      if (at(i, j - 1) > best) best = at(i, j - 1);
      if (j - i > minLoop && CANPAIR(s[i], s[j], gu)) {
        const v = at(i + 1, j - 1) + 1;
        if (v > best) best = v;
      }
      for (let k = i + 1; k < j; k++) {
        const v = at(i, k) + at(k + 1, j);
        if (v > best) best = v;
      }
      M[i * n + j] = best;
    }
  }
  // traceback
  const pairs = [];
  const stack = [[0, n - 1]];
  while (stack.length) {
    const [i, j] = stack.pop();
    if (i >= j) continue;
    // prefer the pairing branch among co-optimal tracebacks: counting pairs alone
    // leaves ties, and taking the pair keeps stems intact instead of fraying them
    if (j - i > minLoop && CANPAIR(s[i], s[j], gu) && at(i, j) === at(i + 1, j - 1) + 1) {
      pairs.push([i, j]); stack.push([i + 1, j - 1]); continue;
    }
    if (at(i, j) === at(i + 1, j)) { stack.push([i + 1, j]); continue; }
    if (at(i, j) === at(i, j - 1)) { stack.push([i, j - 1]); continue; }
    let split = false;
    for (let k = i + 1; k < j; k++) {
      if (at(i, j) === at(i, k) + at(k + 1, j)) { stack.push([i, k], [k + 1, j]); split = true; break; }
    }
    if (!split) stack.push([i + 1, j - 1]);
  }
  // keep only pairs inside a stacked run of at least minStem
  const set = new Set(pairs.map(([i, j]) => i + ':' + j));
  const keep = pairs.filter(([i, j]) => {
    let run = 1;
    for (let k = 1; k < minStem; k++) if (set.has((i - k) + ':' + (j + k))) run++; else break;
    for (let k = 1; k < minStem; k++) if (set.has((i + k) + ':' + (j - k))) run++; else break;
    return run >= minStem;
  });
  return keep.sort((a, b) => a[0] - b[0]);
}
function dotBracket(n, pairs) {
  const d = new Array(n).fill('.');
  pairs.forEach(([i, j]) => { d[i] = '('; d[j] = ')'; });
  return d.join('');
}

export default {
  title: 'RNA in its own right',
  lede: 'RNA is usually introduced as a disposable copy of a gene. It is also the only molecule known to carry information and catalyse chemistry at the same time — and one extra hydroxyl group on the sugar is most of the reason.',
  questions: ['What does the 2′-OH actually change?', 'Why does RNA fold instead of pairing with a partner?', 'How does a tRNA get its shape?', 'Can RNA regulate a gene with no protein involved?'],

  async render(root, ctx) {

    /* =================== 1. the extra hydroxyl ========================== */
    const s1 = el('section', { class: 'band' });
    const w1 = el('div', { class: 'wrap' });
    s1.append(w1);
    w1.append(el('div', { class: 'prose' },
      el('h2', { text: 'One hydroxyl, three consequences' }),
      el('p', { html: 'Chemically, RNA differs from DNA in two places: the sugar carries a <strong>2′-hydroxyl</strong>, and thymine is replaced by <strong>uracil</strong>. Neither looks dramatic on paper. Both are decisive.' }),
      el('p', { html: 'The 2′-OH is a nucleophile sitting two bonds away from the backbone phosphate of its own strand. Line it up correctly and it attacks that phosphate, cutting the chain and leaving a 2′,3′-cyclic phosphate. This is why RNA is destroyed by mild alkali and DNA is not, why cellular RNA has a half-life of minutes to hours while genomic DNA persists for a lifetime, and — read the other way round — why RNA can be a catalyst at all. Every known natural ribozyme that cuts a phosphodiester bond uses an in-line attack of exactly this kind. DNA is the archive precisely because it threw the reactive group away.' }),
      el('p', { html: 'The 2′-OH also changes the shape of the double helix. It makes the <strong>C3′-endo</strong> sugar pucker the favoured one, and a helix of C3′-endo sugars cannot be B-form. RNA duplexes adopt <strong>A-form</strong> instead: the base pairs tilt and slide off the helix axis, which shortens the rise, adds about one base pair per turn, and carves a major groove so deep and narrow that proteins can barely reach into it. Compare that with the wide, readable major groove of B-DNA from <a href="#/dna">The double helix</a>, which is where almost every sequence-specific DNA-binding protein in <a href="#/regulation">Gene regulation</a> does its reading. The figure below measures both from deposited coordinates rather than quoting them.' }),
      el('p', { html: 'Uracil is a cost-saving measure that DNA declines to make. Cytosine spontaneously deaminates to uracil a few hundred times per cell per day; because DNA normally contains thymine (5-methyluracil), any uracil found in DNA is unambiguously damage and is excised. RNA, which is replaced constantly anyway, does not need that signal and saves the methylation.' })));

    const f1 = fig({
      title: 'A-form RNA and B-form DNA, measured from deposited coordinates',
      hint: 'drag to orbit · switch to the axial view',
      legend: [[PAL.A, 'A'], [PAL.U, 'U'], [PAL.T, 'T'], [PAL.G, 'G'], [PAL.C, 'C'], ['#7f93a3', 'helix axis']],
      aspect: '2/1',
      note: 'Left: the 7-base-pair acceptor stem of yeast tRNA-Phe (PDB 1EHZ, residues 1–7 paired with 66–72) — a real A-form RNA duplex. Right: the Dickerson–Drew dodecamer (PDB 1BNA), the canonical B-form DNA structure. Rise, twist, base pairs per turn and the radial offset of the base pairs from the helix axis are all computed live from the C1′ atoms of each pair; the helix axis is estimated from the rotation of consecutive base-pair long axes. Groove widths are not measured here — the values quoted in the text are published averages.'
    });
    w1.append(f1.root);

    const out1 = readout('loading…');
    f1.stage.append(el('div', { class: 'overlay' }, out1));

    let view1Mode = 'side', showAxis = true, duplexShown = 'both';
    let g1 = null, geoRNA = null, geoDNA = null, labels1 = [];

    const v1 = makeViewer(ctx, f1.stage, {
      camera: [0, 0, 70], minDistance: 12, maxDistance: 300,
      async build(api) { await drawDuplexes(api); }
    });

    async function drawDuplexes(api) {
      if (!api) return;
      const [trna, bdna] = await Promise.all([loadStructure('1EHZ'), loadStructure('1BNA')]);
      const tm = byNum(trna.na.A);
      const stem = [];
      for (let i = 1; i <= 7; i++) stem.push([tm.get(i), tm.get(73 - i)]);
      geoRNA = helixGeometry(stem);
      const am = byNum(bdna.na.A), bm = byNum(bdna.na.B);
      const dpairs = [];
      for (let i = 1; i <= 12; i++) dpairs.push([am.get(i), bm.get(25 - i)]);
      geoDNA = helixGeometry(dpairs);

      if (g1) { api.scene.remove(g1); disposeTree(g1); }
      g1 = new THREE.Group();
      labels1 = [];

      const topY = Math.max(geoRNA.rise * geoRNA.n, geoDNA.rise * geoDNA.n) * 0.5;
      const makeOne = (res, geo, xoff, title, sub) => {
        const inner = new THREE.Group();
        inner.add(nucleicCartoon(res, { radius: 0.78, slabWidth: 2.8, slabThick: 0.8, detail: 'hero' }));
        if (showAxis) {
          const h = geo.rise * (geo.n + 1.6);
          const ax = new THREE.Mesh(new THREE.CapsuleGeometry(0.2, h, 2, 12), mat(0x7f93a3, { rough: 0.35, metal: 0.05, physical: true, clearcoat: 0.4 }));
          ax.position.copy(geo.centre);
          ax.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), geo.axis.clone());
          inner.add(ax);
        }
        const wrap = standUp(inner, geo);
        wrap.position.x = xoff;
        const t = label(title, { color: PAL.ink, size: 2.6 });
        const t2 = label(sub, { color: PAL.ink3, size: 2.0 });
        g1.add(wrap, t, t2);
        // radius of this duplex, used to park the labels in the axial view
        const box = new THREE.Box3().setFromObject(wrap);
        const sz = new THREE.Vector3(); box.getSize(sz);
        labels1.push({ t, t2, xoff, topY, r: Math.max(sz.x, sz.z) / 2 });
        return wrap;
      };

      const gap = 17;
      const rnaRes = [];
      for (let i = 1; i <= 7; i++) rnaRes.push(tm.get(i));
      for (let i = 66; i <= 72; i++) rnaRes.push(tm.get(i));
      const dnaRes = [...bdna.na.A, ...bdna.na.B];

      if (duplexShown !== 'dna') makeOne(rnaRes, geoRNA, duplexShown === 'both' ? -gap : 0, 'A-form RNA', '1EHZ acceptor stem · 7 bp');
      if (duplexShown !== 'rna') makeOne(dnaRes, geoDNA, duplexShown === 'both' ? gap : 0, 'B-form DNA', '1BNA dodecamer · 12 bp');

      api.scene.add(g1);
      applyView(api);
      stats1();
    }

    function applyView(api) {
      if (!api || !g1) return;
      // labels are sprites, so keep them at the depth of the molecule they name
      labels1.forEach(({ t, t2, xoff, topY, r }) => {
        if (view1Mode === 'side') { t.position.set(xoff, topY + 5.2, 0); t2.position.set(xoff, topY + 2.8, 0); }
        else { t.position.set(xoff, 0, -(r + 4.4)); t2.position.set(xoff, 0, -(r + 2.2)); }
      });
      if (view1Mode === 'side') { frameGroup(api, g1, 1.02); return; }
      // look straight down the helix axis, which standUp put along +Y.
      // frame on the duplexes alone — the title sprites sit behind them and would
      // otherwise drag the centre of the shot backwards
      const box = new THREE.Box3();
      g1.updateMatrixWorld(true);
      g1.traverse(o => { if (o.isMesh) box.expandByObject(o); });
      const size = new THREE.Vector3(), c = new THREE.Vector3();
      box.getSize(size); box.getCenter(c);
      g1.position.sub(c);
      g1.position.z += 2.6;     // room at the top of the shot for the two titles
      const t = Math.tan(THREE.MathUtils.degToRad(api.camera.fov) / 2);
      const a = Math.max(0.4, api.camera.aspect || 1);
      const d = Math.max((size.x / 2) / (t * a), (size.z / 2 + 5.4) / t) * 1.03;
      api.camera.position.set(0, d, 0.001);
      api.controls.target.set(0, 0, 0);
      api.controls.update();
      api.setHome();
    }

    function stats1() {
      if (!geoRNA || !geoDNA) return;
      const row = (n, g) => `${n}  rise ${g.rise.toFixed(2)} Å  twist ${g.twist.toFixed(1)}°  ${g.bpTurn.toFixed(1)} bp/turn  offset ${g.radial.toFixed(1)} Å`;
      out1.set(row('A-RNA', geoRNA) + '\n' + row('B-DNA', geoDNA) +
        `\npairs sit ${(geoRNA.radial - geoDNA.radial).toFixed(1)} Å further off axis in the RNA`);
    }

    f1.controls.append(
      segmented({
        label: 'Show', value: 'both',
        options: [['both', 'Both'], ['rna', 'A-RNA'], ['dna', 'B-DNA']],
        onchange: v => { duplexShown = v; drawDuplexes(v1.api); }
      }),
      segmented({
        label: 'Camera', value: 'side',
        options: [['side', 'From the side'], ['axial', 'Down the axis']],
        onchange: v => { view1Mode = v; applyView(v1.api); }
      }),
      el('div', { class: 'ctl' }, el('span', { class: 'lab', text: 'Overlay' }),
        toggle({ label: 'Helix axis', value: true, onchange: v => { showAxis = v; drawDuplexes(v1.api); } })));

    w1.append(el('div', { class: 'prose' },
      el('p', { html: 'Switch the camera to look down the axis. B-DNA is solid in the middle: its base pairs sit almost on the axis, about 3 Å off it. A-form RNA is a tube — the pairs are displaced around 5 Å, leaving a hole down the centre and pushing the major groove into a narrow slot. Published groove dimensions make the same point: the A-form major groove is roughly 3 Å wide and 13 Å deep, against about 12 Å wide and 9 Å deep in B-DNA, while the minor grooves swap round. A protein that reads DNA bases through the major groove has nothing comparable to grip on an RNA duplex, which is one reason RNA-binding proteins mostly recognise loops, ends and backbone shape rather than sequence in a helix.' })));

    /* =================== 2. folding ===================================== */
    const s2 = el('section', { class: 'band', style: 'padding-top:0' });
    const w2 = el('div', { class: 'wrap' });
    s2.append(w2);
    w2.append(el('div', { class: 'prose' },
      el('h2', { text: 'A single strand pairs with itself' }),
      el('p', { html: 'DNA in a cell is almost always double-stranded, so its pairing problem is solved before it starts. Most RNA is single-stranded, which means every base is free to look for a partner inside the same molecule. The result is not a helix but a <strong>secondary structure</strong>: stems of stacked pairs separated by hairpin loops, bulges, internal loops and multiloops. On top of Watson–Crick pairing, RNA routinely uses the <strong>G·U wobble</strong>, a geometrically acceptable pair that costs little and roughly doubles the number of ways a sequence can fold.' }),
      el('p', { html: 'What actually holds a stem together is not the hydrogen bonds between the paired bases but the <strong>stacking</strong> of one pair on the next. That is why the standard thermodynamic model is a <em>nearest-neighbour</em> one: free energy is summed over dinucleotide steps, with a measured value for each — from about −0.9 kcal/mol for the weakest Watson–Crick stack to about −3.4 for the strongest — plus positive penalties for the loops that interrupt them. Folding programs in the Zuker/Mfold lineage take those tables and find the minimum-free-energy structure by dynamic programming.' }),
      el('p', { html: 'They work, up to a point. On benchmarks of short sequences, minimum-free-energy prediction recovers roughly 70% of known pairs — far better than chance, far short of reliable. The model has no pseudoknots (pairs between a loop and a region outside it, which the dynamic program cannot represent), no kinetics, no co-transcriptional folding even though RNA begins folding while it is still being made in <a href="#/transcription">Transcription</a>, no magnesium ions, and no bound proteins. For long natural RNAs those omissions dominate.' })));

    const f2 = fig({
      title: 'Fold a sequence by maximising base pairs — and watch it miss',
      hint: 'edit the sequence · change the rules',
      legend: [[PAL.accent, 'G·C'], [PAL.accent2, 'A·U'], [PAL.warn, 'G·U'], ['#4a5a68', 'known structure (below the line)']],
      aspect: '2/1',
      note: 'This is a Nussinov base-pair-maximising fold, not a thermodynamic one: it counts pairs instead of summing free energies, so it has no idea that a G·C stack is worth three times an A·U stack, and it cannot score loops at all. Pairs surviving in a stacked run shorter than the minimum are discarded afterwards. Real tools (Mfold, RNAfold, RNAstructure) minimise free energy with measured nearest-neighbour parameters and do substantially better. The reference arcs drawn below the baseline for the tRNA preset are the accepted cloverleaf of yeast tRNA-Phe (21 pairs).'
    });
    w2.append(f2.root);

    const PRESETS = {
      hairpin: { name: 'UUCG hairpin', seq: 'GGGAGAUCGCUUCGGCGAUCUCCC', ref: null, note: 'A designed 10-bp stem closed by the UUCG tetraloop, the most stable RNA tetraloop known. Base-pair maximisation gets this exactly right — which is the point: easy structures are easy.' },
      trna: { name: 'tRNA-Phe (yeast)', seq: TRNA_SEQ, ref: CLOVERLEAF, note: 'The real 76-nt sequence of the molecule in the next figure. Compare the arcs above the line with the known cloverleaf below it.' },
      riboswitch: { name: 'TPP riboswitch aptamer', seq: 'GACUCGGGGUGCCCUUCUGCGUGAAGGCUGAGAAAUACCCGUAUCACCUGAUCUGGAUAAUGCCAGCGUAGGGAAGUUC', ref: null, note: 'Residues 11–89 of PDB 2GDI, the structure in the last figure. Its real fold includes a pseudoknot-like tertiary arrangement that no nested model of this kind can represent.' }
    };
    let preset = 'trna', useGU = true, minStem = 3;
    let fseq = PRESETS.trna.seq, fpairs = [];

    const area = el('textarea', {
      spellcheck: 'false',
      style: 'width:100%;min-height:68px;background:var(--panel);color:var(--ink);border:1px solid var(--line);border-radius:8px;padding:8px 10px;font:12px/1.6 var(--mono);resize:vertical'
    });
    area.value = fseq;

    const out2 = readout();
    const note2 = el('figcaption', { class: 'fig-note', style: 'border-top:1px solid var(--line)' });

    const cv2 = canvas2d(ctx, f2.stage, (c, w, h) => {
      c.fillStyle = '#070a0e'; c.fillRect(0, 0, w, h);
      const n = fseq.length;
      if (!n) return;
      const ref = PRESETS[preset].ref;
      const padX = 18, padB = ref ? 0.46 : 0.18;
      const baseY = Math.round(h * (ref ? 0.52 : 0.82));
      const X = i => padX + (w - 2 * padX) * (n === 1 ? 0.5 : i / (n - 1));
      const maxUp = baseY - 26, maxDn = (h - baseY) * (ref ? 0.72 : 0.5);

      // baseline
      c.strokeStyle = '#1e2832'; c.lineWidth = 1;
      c.beginPath(); c.moveTo(padX, baseY + 0.5); c.lineTo(w - padX, baseY + 0.5); c.stroke();

      // arcs
      const drawArc = (i, j, up, color, lw) => {
        const x1 = X(i), x2 = X(j), span = (j - i) / n;
        const r = (up ? maxUp : maxDn) * Math.min(1, 0.22 + 1.15 * span);
        c.strokeStyle = color; c.lineWidth = lw;
        c.beginPath();
        c.moveTo(x1, baseY);
        c.bezierCurveTo(x1, baseY + (up ? -r : r), x2, baseY + (up ? -r : r), x2, baseY);
        c.stroke();
      };
      const pcol = (i, j) => {
        const k = fseq[i] + fseq[j];
        if (/^(GC|CG)$/.test(k)) return PAL.accent;
        if (/^(AU|UA|AT|TA)$/.test(k)) return PAL.accent2;
        return PAL.warn;
      };
      fpairs.forEach(([i, j]) => drawArc(i, j, true, pcol(i, j), 1.7));
      if (ref) ref.forEach(([a, b]) => drawArc(a - 1, b - 1, false, '#4a5a68', 1.5));

      // sequence letters, or ticks when crowded
      const step = (w - 2 * padX) / Math.max(1, n - 1);
      const paired = new Set(fpairs.flat());
      if (step > 6.5) {
        c.font = '600 10px ui-monospace, monospace';
        c.textAlign = 'center'; c.textBaseline = 'middle';
        for (let i = 0; i < n; i++) {
          c.fillStyle = paired.has(i) ? (NUC_COLOR[fseq[i]] || '#73848f') : '#4e5c68';
          c.fillText(fseq[i], X(i), baseY + 9);
        }
      } else {
        for (let i = 0; i < n; i++) {
          c.fillStyle = paired.has(i) ? (NUC_COLOR[fseq[i]] || '#73848f') : '#2a3540';
          c.fillRect(X(i) - 1, baseY + 3, 2, 7);
        }
      }
      // axis hints
      c.font = '500 9px ui-monospace, monospace';
      c.fillStyle = '#73848f'; c.textAlign = 'left'; c.textBaseline = 'top';
      c.fillText('predicted', padX, 6);
      c.textAlign = 'right';
      c.fillText(`5′ → 3′  ·  ${n} nt`, w - padX, 6);
      if (ref) { c.textBaseline = 'bottom'; c.fillText('known structure', w - padX, h - 6); }
    });

    function refold() {
      fseq = (area.value || '').toUpperCase().replace(/[^ACGTU]/g, '').slice(0, 300);
      if (area.value.toUpperCase().replace(/[^ACGTU]/g, '').length > 300) area.value = fseq;
      fpairs = fseq.length > 5 ? foldNussinov(fseq, { gu: useGU, minStem }) : [];
      cv2.render();
      const ref = PRESETS[preset].ref;
      const got = new Set(fpairs.map(([i, j]) => i + ':' + j));
      const lines = [
        `${fseq.length} nt   ${fpairs.length} pairs   ${(100 * 2 * fpairs.length / Math.max(1, fseq.length)).toFixed(0)}% of bases paired`,
        `G·U wobble ${useGU ? 'allowed' : 'forbidden'}   ·   stems ≥ ${minStem} bp`
      ];
      if (ref) {
        const hit = ref.filter(([a, b]) => got.has((a - 1) + ':' + (b - 1))).length;
        lines.push(`recovered ${hit} of the ${ref.length} cloverleaf pairs  (${(100 * hit / ref.length).toFixed(0)}%)`);
        lines.push(`${fpairs.length - hit} predicted pairs are not in the real structure`);
      }
      out2.set(lines.join('\n'));
      note2.textContent = PRESETS[preset].note;
    }

    f2.stage.append(el('div', { class: 'overlay' }, out2));
    f2.controls.append(
      segmented({
        label: 'Sequence', value: 'trna',
        options: Object.entries(PRESETS).map(([k, p]) => [k, p.name]),
        onchange: v => { preset = v; area.value = PRESETS[v].seq; refold(); }
      }),
      slider({ label: 'Minimum stem', min: 1, max: 5, step: 1, value: 3, format: v => v + ' bp', oninput: v => { minStem = v; refold(); } }),
      el('div', { class: 'ctl' }, el('span', { class: 'lab', text: 'Rules' }),
        toggle({ label: 'Allow G·U', value: true, onchange: v => { useGU = v; refold(); } })));
    f2.root.append(note2);
    w2.append(el('div', { style: 'margin-top:12px' },
      el('span', { class: 'lab', style: 'font:600 11px/1 var(--head);letter-spacing:.1em;text-transform:uppercase;color:var(--ink-3)', text: 'Sequence (editable)' }),
      area));
    area.addEventListener('input', refold);
    refold();

    /* =================== 3. tRNA ======================================== */
    const s3 = el('section', { class: 'band', style: 'padding-top:0' });
    const w3 = el('div', { class: 'wrap' });
    s3.append(w3);
    w3.append(el('div', { class: 'prose' },
      el('h2', { text: 'tRNA: the shape the cloverleaf is not' }),
      el('p', { html: 'Drawn flat, a tRNA is a cloverleaf: an acceptor stem, a D arm, an anticodon arm, a T arm, and a 3′ tail ending in the universal CCA that the amino acid is loaded onto. That diagram is a true account of the base pairing and a misleading account of the molecule. In three dimensions the acceptor stem stacks coaxially on the T stem, and the D stem stacks on the anticodon stem, folding the cloverleaf into an <strong>L</strong> about 70 Å across the diagonal — with the anticodon at one end and the amino acid at the other, which is exactly the geometry the ribosome in <a href="#/translation">Translation</a> needs when it reads a codon in one place and makes a peptide bond in another.' }),
      el('p', { html: 'What holds the L together is a set of pairs the cloverleaf never shows. The clearest is G19·C56, a Watson–Crick pair between a nucleotide in the D loop and one in the T loop — two loops that the flat diagram puts at opposite corners. The geometric pair-finder used in this figure picks it up alongside the cloverleaf stems, and also finds the sheared G26·A44 and A9·G45 pairs that wedge the two halves together. Tertiary interactions like these are the part of RNA folding that free-energy minimisation cannot see.' }),
      el('p', { html: 'Yeast tRNA-Phe also carries <strong>14 modified nucleotides</strong>, and the chemistry runs much wider than the four letters suggest: dihydrouridine with a saturated ring that will not stack, pseudouridine attached through carbon instead of nitrogen, a scatter of methyl groups on bases and on the 2′ position of the sugar, and at position 37 — immediately 3′ of the anticodon — the hypermodified wybutosine, a tricyclic base carrying an amino-acid-derived side chain. Modifications are not decoration: they tune stacking, rigidity and the accuracy of codon reading, and a bulky base at 37 is there to stop the anticodon slipping frame. The figure draws each of them as its parent base, which is why one nucleotide in the T loop renders in the thymine colour — the T of "TΨC loop" is literally ribothymidine, a methylated uracil.' })));

    const f3 = fig({
      title: 'Yeast tRNA-Phe at 1.93 Å (PDB 1EHZ)',
      hint: 'hover a base · drag to orbit',
      aspect: '2/1',
      note: 'Every atom is from the deposited structure. Base pairs are found geometrically — the pairing ring nitrogens within 3.4 Å with the bases roughly coplanar — not read from an annotation, so the count below is what that rule actually finds. All 76 nucleotides are drawn, the 14 modified ones as their parent base — hover any of them to see what it really is. The anticodon-to-CCA distance in the readout is measured C4′–C4′ between residue 35 and the 3′-terminal adenosine of this structure.'
    });
    w3.append(f3.root);

    const out3 = readout('loading…');
    f3.stage.append(el('div', { class: 'overlay' }, out3));

    let colorMode3 = 'arm', showPairs3 = true, highlight3 = 'none';
    let g3 = null, trnaRes = null, trnaPairs = null, slabs3 = [];

    const v3 = makeViewer(ctx, f3.stage, {
      camera: [0, 0, 110], minDistance: 20, maxDistance: 400,
      bloom: { strength: 0.16, threshold: 1.3 },   // no DOF here: the highlight labels are sprites
      async build(api) {
        await drawTrna(api);
        api.hover(() => slabs3, hit => {
          const r = hit.object.userData.res;
          if (!r) return null;
          const arm = armOf(r.resSeq);
          const partner = trnaPairs.find(p => trnaRes[p.a] === r || trnaRes[p.b] === r);
          const other = partner ? trnaRes[trnaRes[partner.a] === r ? partner.b : partner.a] : null;
          return `${r.aa1}${r.resSeq}` +
            (MODNAME[r.resName] ? `\n${MODNAME[r.resName]} (${r.resName})` : '') +
            (arm ? `\n${arm.name}` : '\nlinker / variable loop') +
            (other ? `\npaired with ${other.aa1}${other.resSeq} · ${partner.kind === 'WC' ? 'Watson–Crick' : 'non-canonical'}` : '\nunpaired');
        });
      }
    });

    async function drawTrna(api) {
      if (!api) return;
      const s = await loadStructure('1EHZ');
      trnaRes = s.na.A;
      trnaPairs = basePairs(trnaRes);
      const pairedIdx = new Map();
      trnaPairs.forEach(p => { pairedIdx.set(p.a, p); pairedIdx.set(p.b, p); });

      if (g3) { api.scene.remove(g3); disposeTree(g3); }
      const inner3 = new THREE.Group();
      g3 = new THREE.Group();
      g3.add(inner3);
      g3.quaternion.copy(orientL(byNum(trnaRes)));
      const C = new THREE.Color();
      const colorFn = (r, i) => {
        if (colorMode3 === 'base') return C.set(NUC_COLOR[r.aa1] || '#9fb3c2').clone();
        if (colorMode3 === 'arm') { const a = armOf(r.resSeq); return C.set(a ? a.color : '#55646f').clone(); }
        const p = pairedIdx.get(i);
        return C.set(!p ? '#55646f' : p.kind === 'WC' ? PAL.accent : PAL.warn).clone();
      };
      const cart = nucleicCartoon(trnaRes, { colorFn, radius: 0.86, slabWidth: 3.1, slabThick: 0.8, detail: 'hero' });
      inner3.add(cart);
      slabs3 = [];
      cart.traverse(o => { if (o.userData.res) slabs3.push(o); });
      if (showPairs3) inner3.add(pairRods(trnaRes, trnaPairs));

      // highlights
      const mk = (resSeqs, color, text) => {
        const m = byNum(trnaRes);
        const pts = resSeqs.map(n => m.get(n)).filter(Boolean).map(r => r.atoms["C4'"] || r.atoms.P).filter(Boolean);
        if (!pts.length) return;
        const c = pts.reduce((s, p) => s.add(p.clone()), new THREE.Vector3()).divideScalar(pts.length);
        const ball = new THREE.Mesh(new THREE.SphereGeometry(5.2, 20, 16),
          mat(color, { transparent: true, opacity: 0.16, rough: 0.6, emissive: color, emissiveIntensity: 0.3 }));
        ball.position.copy(c);
        inner3.add(ball);
        // the sprite should sit above the ball on screen, so offset along world +Y
        // expressed in this group's own (rotated) frame
        const t = label(text, { color, size: 2.8 });
        const up = new THREE.Vector3(0, 8.4, 0).applyQuaternion(g3.quaternion.clone().invert());
        t.position.copy(c).add(up);
        inner3.add(t);
      };
      if (highlight3 === 'ends' || highlight3 === 'anticodon') mk([34, 35, 36], PAL.accent3, 'anticodon GAA');
      if (highlight3 === 'ends' || highlight3 === 'cca') mk([74, 75, 76], PAL.accent, 'CCA · amino acid');
      if (highlight3 === 'tertiary') mk([19, 56], PAL.accent2, 'G19·C56');

      api.scene.add(g3);
      frameGroup(api, g3, 1.02);
      stats3();
    }

    function stats3() {
      const m = byNum(trnaRes);
      const a = m.get(35)?.atoms["C4'"], b = m.get(76)?.atoms["C4'"];
      const wc = trnaPairs.filter(p => p.kind === 'WC').length;
      const mods = trnaRes.filter(r => MODNAME[r.resName]).length;
      out3.set(
        `${trnaRes.length} nucleotides · ${mods} of them modified\n` +
        `${trnaPairs.length} pairs found: ${wc} Watson–Crick, ${trnaPairs.length - wc} non-canonical\n` +
        (a && b ? `anticodon GAA → CCA end  ${a.distanceTo(b).toFixed(0)} Å` : '')
      );
    }

    f3.controls.append(
      segmented({
        label: 'Colour by', value: 'arm',
        options: [['arm', 'Cloverleaf arm'], ['base', 'Base'], ['pair', 'Paired or not']],
        onchange: v => { colorMode3 = v; drawTrna(v3.api); }
      }),
      segmented({
        label: 'Highlight', value: 'none',
        options: [['none', 'Nothing'], ['ends', 'Both ends'], ['tertiary', 'G19·C56']],
        onchange: v => { highlight3 = v; drawTrna(v3.api); }
      }),
      el('div', { class: 'ctl' }, el('span', { class: 'lab', text: 'Overlay' }),
        toggle({ label: 'Base pairs', value: true, onchange: v => { showPairs3 = v; drawTrna(v3.api); } })));
    f3.root.append(el('div', { class: 'legend' },
      ARMS.map(a => el('span', {}, el('i', { style: `background:${a.color}` }), a.name)),
      el('span', {}, el('i', { style: 'background:#55646f' }), 'variable loop / linkers')));

    /* =================== 4. RNA that acts =============================== */
    const s4 = el('section', { class: 'band', style: 'padding-top:0' });
    const w4 = el('div', { class: 'wrap' });
    s4.append(w4);
    w4.append(el('div', { class: 'prose' },
      el('h2', { text: 'RNA that does chemistry' }),
      el('p', { html: 'In 1982 Cech found that an intron in a <em>Tetrahymena</em> rRNA precursor spliced itself out with no protein present; in 1983 Altman\'s group showed that the catalytic subunit of RNase P — the enzyme that trims the 5′ end of every pre-tRNA — is its RNA, acting with full multiple turnover. Both results broke the assumption that enzymes are proteins. The decisive case came in 2000, when the first atomic structures of the large ribosomal subunit showed that there is no protein within about 18 Å of the site where the peptide bond is made. <strong>The ribosome is a ribozyme</strong>, and every protein you have ever had was made by RNA catalysis.' }),
      el('p', { html: 'The chemistry is usually the in-line attack described at the start of this chapter. In the <strong>hammerhead ribozyme</strong>, a small self-cleaving motif found in plant viroid satellites, the 2′-OH immediately 5′ of the scissile phosphate is held in line with the leaving oxygen; the strand cuts, leaving a 2′,3′-cyclic phosphate and a free 5′-OH. The conserved core that does this is barely a dozen nucleotides. Metal ions help by organising the fold and stabilising charge rather than by doing the chemistry themselves.' }),
      el('h3', { text: 'A gene switched by its own transcript' }),
      el('p', { html: 'A <strong>riboswitch</strong> goes further: the mRNA regulates itself. The 5′ leader of the transcript folds into an aptamer that binds a small metabolite with nanomolar-to-micromolar affinity, and the conformational change propagates into the adjacent expression platform, either sequestering the ribosome binding site or completing a transcription terminator. No transcription factor, no signalling cascade — a gene reading its own product. The thiamine pyrophosphate class below is the most widespread riboswitch known and the only one established in eukaryotes, where it regulates thiamine biosynthesis genes in plants and fungi through alternative splicing rather than termination.' })));

    const f4 = fig({
      title: 'A TPP riboswitch gripping its metabolite (PDB 2GDI)',
      hint: 'drag to orbit · colour by contact distance',
      legend: [[PAL.accent, 'contacts the ligand (< 4.5 Å)'], [PAL.accent3, 'aminopyrimidine end'], [PAL.warn, 'pyrophosphate end'], ['#55646f', 'rest of the aptamer']],
      aspect: '2/1',
      note: 'The RNA is chain X of 2GDI, residues 11–89. The deposited construct begins with a 5′ GTP, which the parser does not treat as a chain residue — that name is a free cofactor far more often than a terminal nucleotide — so the drawn chain starts at residue 11. The ligand is the 26 heavy atoms of thiamine pyrophosphate from the same chain of the same file, carried in this chapter because the structure parser keeps nucleotides and amino acids only; ligand bonds are inferred from interatomic distance. Contacts are the minimum distance from any atom of a residue to any ligand atom, computed live — no annotation is read.'
    });
    w4.append(f4.root);

    const out4 = readout('loading…');
    f4.stage.append(el('div', { class: 'overlay' }, out4));

    let colorMode4 = 'contact', showLig = true, showContacts = true;
    let g4 = null, rsRes = null, ligPos = null, minDist = null;

    const v4 = makeViewer(ctx, f4.stage, {
      camera: [0, 0, 110], minDistance: 20, maxDistance: 400,
      dof: { aperture: 0.00022, maxblur: 0.003 }, bloom: { strength: 0.18, threshold: 1.3 },
      async build(api) {
        await drawRiboswitch(api);
        api.hover(() => g4 ? g4.children.filter(o => o.userData.res) : [], hit => {
          const r = hit.object.userData.res;
          if (!r) return null;
          const d = minDist.get(r.resSeq);
          return `${r.aa1}${r.resSeq}\n${d < 99 ? `${d.toFixed(1)} Å from the ligand` : 'no ligand contact'}`;
        });
      }
    });

    async function drawRiboswitch(api) {
      if (!api) return;
      const s = await loadStructure('2GDI');
      rsRes = s.na.X;
      ligPos = TPP.map(a => new THREE.Vector3(a[1], a[2], a[3]));
      // the two ends of the ligand: atoms with a prime belong to the aminopyrimidine ring
      const pyr = TPP.map((a, i) => [a, i]).filter(([a]) => a[0].includes("'") || a[0] === 'CM2').map(([, i]) => ligPos[i]);
      const ppi = TPP.map((a, i) => [a, i]).filter(([a]) => /^(PA|PB|O1A|O2A|O3A|O1B|O2B|O3B)$/.test(a[0])).map(([, i]) => ligPos[i]);

      minDist = new Map();
      const endOf = new Map();
      for (const r of rsRes) {
        let dAll = 1e9, dP = 1e9, dQ = 1e9;
        for (const at of r.list) {
          for (const l of ligPos) dAll = Math.min(dAll, at.pos.distanceTo(l));
          for (const l of pyr) dP = Math.min(dP, at.pos.distanceTo(l));
          for (const l of ppi) dQ = Math.min(dQ, at.pos.distanceTo(l));
        }
        minDist.set(r.resSeq, dAll);
        endOf.set(r.resSeq, dP < dQ ? 'pyr' : 'ppi');
      }

      if (g4) { api.scene.remove(g4); disposeTree(g4); }
      g4 = new THREE.Group();
      const C = new THREE.Color();
      const colorFn = r => {
        if (colorMode4 === 'base') return C.set(NUC_COLOR[r.aa1] || '#9fb3c2').clone();
        const d = minDist.get(r.resSeq);
        if (d > 4.5) return C.set('#55646f').clone();
        if (colorMode4 === 'ends') return C.set(endOf.get(r.resSeq) === 'pyr' ? PAL.accent3 : PAL.warn).clone();
        return C.set(PAL.accent).clone();
      };
      g4.add(nucleicCartoon(rsRes, { colorFn, radius: 0.82, slabWidth: 3.0, slabThick: 0.8, detail: 'hero' }));

      if (showLig) {
        const sph = new THREE.SphereGeometry(1, 22, 16);
        TPP.forEach((a, i) => {
          const m = new THREE.Mesh(sph, mat(ELCOL[a[4]] || 0x9fb3c2, { rough: 0.24, metal: 0.05, physical: true, clearcoat: 0.7, emissive: ELCOL[a[4]] || 0x9fb3c2, emissiveIntensity: 0.16 }));
          m.position.copy(ligPos[i]);
          m.scale.setScalar(a[4] === 'C' ? 1.35 : 1.5);
          g4.add(m);
        });
        for (let i = 0; i < ligPos.length; i++) for (let j = i + 1; j < ligPos.length; j++) {
          const d = ligPos[i].distanceTo(ligPos[j]);
          if (d > 1.95) continue;
          const dir = ligPos[j].clone().sub(ligPos[i]);
          const b = new THREE.Mesh(new THREE.CapsuleGeometry(0.48, Math.max(0.01, d - 0.96), 2, 12), mat(0xcbd7e2, { rough: 0.25, metal: 0.05, physical: true, clearcoat: 0.6 }));
          b.position.copy(ligPos[i]).add(ligPos[j]).multiplyScalar(0.5);
          b.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize());
          g4.add(b);
        }
      }
      if (showContacts) {
        for (const r of rsRes) {
          if (minDist.get(r.resSeq) > 4.5) continue;
          let best = null, bd = 1e9, bl = null;
          for (const at of r.list) for (const l of ligPos) {
            const d = at.pos.distanceTo(l);
            if (d < bd) { bd = d; best = at.pos; bl = l; }
          }
          if (!best) continue;
          const dir = bl.clone().sub(best);
          const m = new THREE.Mesh(new THREE.CapsuleGeometry(0.15, Math.max(0.01, dir.length() - 0.3), 2, 10), mat(0x8fa2b2, { rough: 0.35, metal: 0.03, physical: true, clearcoat: 0.4, transparent: true, opacity: 0.75 }));
          m.position.copy(best).add(bl).multiplyScalar(0.5);
          m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize());
          g4.add(m);
        }
      }

      api.scene.add(g4);
      frameGroup(api, g4, 1.03);
      const near = [...minDist.entries()].filter(([, d]) => d < 4.5);
      const pyrN = near.filter(([n]) => endOf.get(n) === 'pyr');
      out4.set(
        `${rsRes.length} nt aptamer · thiamine pyrophosphate, ${TPP.length} heavy atoms\n` +
        `${near.length} residues within 4.5 Å of it\n` +
        `aminopyrimidine end: ${pyrN.map(([n]) => n).join(' ')}\n` +
        `pyrophosphate end: ${near.filter(([n]) => endOf.get(n) !== 'pyr').map(([n]) => n).join(' ')}`
      );
    }

    f4.controls.append(
      segmented({
        label: 'Colour by', value: 'contact',
        options: [['contact', 'Ligand contact'], ['ends', 'Which end'], ['base', 'Base']],
        onchange: v => { colorMode4 = v; drawRiboswitch(v4.api); }
      }),
      el('div', { class: 'ctl' }, el('span', { class: 'lab', text: 'Show' }),
        el('div', { style: 'display:flex;gap:16px;flex-wrap:wrap' },
          toggle({ label: 'Ligand', value: true, onchange: v => { showLig = v; drawRiboswitch(v4.api); } }),
          toggle({ label: 'Contacts', value: true, onchange: v => { showContacts = v; drawRiboswitch(v4.api); } }))));

    w4.append(el('div', { class: 'prose' },
      el('p', { html: 'Switch the colouring to "which end" and the architecture becomes obvious: the aminopyrimidine ring is read by one part of the fold and the pyrophosphate tail by another, with two separate parts of the fold clamping opposite ends of a ligand only about 15 Å across. Specificity comes from requiring both grips at once — which is how a 79-nucleotide piece of untranslated leader manages to tell thiamine pyrophosphate from everything else in the cell.' })));

    /* =================== 5. the rest of the RNA world =================== */
    const s5 = el('section', { class: 'band', style: 'padding-top:0' });
    const w5 = el('div', { class: 'wrap' });
    s5.append(w5);
    w5.append(el('div', { class: 'prose' },
      el('h2', { text: 'Most RNA is not messenger RNA' }),
      el('p', { html: 'By mass, the overwhelming majority of RNA in any cell is ribosomal and transfer RNA — structural and catalytic machinery, not message. mRNA is a small and short-lived minority. Between them sits a zoo of non-coding RNAs with real jobs: the five spliceosomal snRNAs that recognise splice sites in <a href="#/gene">Anatomy of a gene</a>, the snoRNAs that guide chemical modification of rRNA by base-pairing to their targets, microRNAs of about 22 nucleotides that silence mRNAs through partial complementarity, and long non-coding RNAs such as the 17-kb XIST, which coats one X chromosome and recruits the silencing machinery described in <a href="#/epigenome">The epigenome</a>.' })));

    w5.append(el('div', { class: 'grid' },
      el('div', { class: 'card' }, el('div', { class: 'stat', text: '~80%' }), el('p', { html: 'of cellular RNA by mass is <strong>ribosomal RNA</strong>. Add tRNA and the structural fraction is around 95%; mRNA is a few per cent.' })),
      el('div', { class: 'card' }, el('div', { class: 'stat', text: '18 Å' }), el('p', { html: 'minimum distance from the ribosome\'s peptidyl transferase centre to the nearest protein atom. The catalyst is <strong>rRNA</strong>.' })),
      el('div', { class: 'card' }, el('div', { class: 'stat', text: '~22 nt' }), el('p', { html: 'length of a mature <strong>microRNA</strong>. Around two thousand are annotated in human, and a single one can tune hundreds of transcripts.' })),
      el('div', { class: 'card' }, el('div', { class: 'stat', text: '~20,000' }), el('p', { html: 'annotated human <strong>lncRNA</strong> loci — comparable to the protein-coding count, with function demonstrated for only a small minority.' }))));

    w5.append(el('div', { class: 'callout' },
      el('h4', { text: 'Be careful with "functional"' }),
      el('p', { html: 'Transcription is pervasive: most of the genome is transcribed somewhere, at some level. That is not the same as most of the genome being functional. A great many annotated lncRNAs are detected at under one copy per cell, show no conservation of sequence beyond the promoter, and have no phenotype when deleted — all of which is consistent with transcriptional noise or with the act of transcription mattering while the transcript does not. A few, XIST among them, are unambiguously essential. The honest position is that the class is heterogeneous and mostly untested, and any model trained to call "functional RNA" from sequence is learning from labels that carry that uncertainty with them.' })));

    w5.append(el('div', { class: 'prose' },
      el('h3', { text: 'The RNA world, and what it does not explain' }),
      el('p', { html: 'If RNA can both store information and catalyse reactions, a single polymer could in principle have run early life on its own. That is the <strong>RNA world</strong> hypothesis, and its best evidence is not a hypothetical fossil but the ribosome: the most conserved machine in biology, in every organism, with RNA at its catalytic heart and protein relegated to the periphery. Add the fact that central metabolism is full of ribonucleotide cofactors — ATP, NAD, FAD, coenzyme A, SAM — and the picture of a protein world built on top of an RNA one is hard to dismiss.' }),
      el('p', { html: 'It does not explain where the RNA came from. Ribose is unstable and is not produced selectively by prebiotic sugar chemistry, and getting a base attached to it non-enzymatically is harder still; the most convincing prebiotic routes build activated pyrimidine nucleotides without ever passing through free ribose. Nor has anyone found or built a ribozyme that copies RNA as long as itself with useful fidelity, which is what a self-replicating RNA world would require. "RNA before protein" is well supported. "RNA first" is not settled.' }),
      el('h3', { text: 'Why this is still the hard case for prediction' }),
      el('p', { html: 'Protein structure prediction was effectively transformed in a single CASP round, as <a href="#/alphafold">AlphaFold</a> describes. RNA has not had that moment. The reasons are structural as much as algorithmic: there are far fewer RNA structures to train on, RNA folds depend on magnesium and on kinetics in a way proteins mostly do not, and the same sequence can populate several functional conformations by design — a riboswitch that had one structure would be useless. In CASP15, the first round with a substantial RNA category, the best predictions were reasonable for small motifs and poor for larger natural RNAs, and the community blind trial RNA-Puzzles tells a similar story. The sequence models in <a href="#/ml">Learning from sequence</a> and <a href="#/languagemodels">Language models of life</a> are now being pointed at RNA, and <a href="#/alphafold">AlphaFold 3</a> predicts nucleic acid complexes, but the gap to protein-level accuracy is still wide.' }),
      el('p', { html: 'The practical stakes are no longer academic. An mRNA therapeutic is an engineering problem in exactly these terms: choose synonymous codons for the amino acid sequence you want, as in <a href="#/code">The genetic code</a>, shape the untranslated regions so the ribosome initiates well, avoid structures that make the molecule a target, and substitute modified nucleosides — N1-methylpseudouridine in the approved vaccines — so that innate immune sensors do not treat the transcript as an infection. Every one of those choices is a prediction about RNA structure and stability, which is why <a href="#/proteindesign">Designing proteins</a> has an RNA-shaped sibling problem that is, if anything, less solved.' })));

    /* =================== quiz ========================================== */
    const s6 = el('section', { class: 'band', style: 'padding-top:0' });
    const w6 = el('div', { class: 'wrap' });
    s6.append(w6);
    w6.append(quiz(ctx, [
      {
        q: 'RNA is hydrolysed by mild alkali and DNA is not. The same chemical feature explains both that instability and RNA\'s ability to catalyse strand cleavage. Which feature?',
        options: [
          'Uracil in place of thymine',
          'The 2′-hydroxyl on the ribose',
          'Being single-stranded rather than double-stranded',
          'The A-form helical geometry'
        ],
        answer: 1,
        why: 'The 2′-OH is an internal nucleophile positioned to attack the neighbouring phosphate, giving a 2′,3′-cyclic phosphate. Base deprotonates it and the strand cuts at random; a ribozyme does the same reaction deliberately by holding the 2′-OH, phosphorus and leaving oxygen in line. DNA lacks the group, which is exactly why it is the archive.'
      },
      {
        q: 'A minimum-free-energy folding program predicts a structure for a 300-nucleotide natural RNA and gets roughly half the pairs wrong. Which limitation is <em>not</em> a plausible contributor?',
        options: [
          'The dynamic program cannot represent pseudoknots',
          'The molecule folds as it is transcribed, 5′ end first',
          'Magnesium ions and bound proteins are not in the model',
          'Watson–Crick pairing rules are different in long RNAs'
        ],
        answer: 3,
        why: 'The pairing rules do not change with length — that is the one thing the model gets right. Everything else on the list is a genuine gap: nested dynamic programming structurally cannot express pseudoknots, co-transcriptional folding means the real molecule may be kinetically trapped in a structure that is not the global minimum, and ions and proteins change the energy landscape the model is minimising.'
      },
      {
        q: 'The cloverleaf diagram of tRNA puts the D loop and the T loop at opposite corners, yet G19 and C56 form a Watson–Crick pair in the crystal structure. What does that tell you?',
        options: [
          'The cloverleaf diagram is wrong about the base pairing',
          'Secondary-structure diagrams omit tertiary pairs, which are what fold the cloverleaf into an L',
          'G19·C56 is a crystallisation artefact',
          'tRNA has two alternative secondary structures'
        ],
        answer: 1,
        why: 'The cloverleaf is a correct but partial account: it shows the nested stem pairs and nothing else. G19·C56 is one of a handful of long-range pairs — with the sheared G26·A44 and A9·G45 — that staple the two coaxial stacks together into the L shape. Those interactions are the part of folding that nested secondary-structure prediction is blind to by construction, and the reason an accurate secondary structure can still leave you ignorant of the molecule.'
      }
    ]));

    root.append(s1, s2, s3, s4, s5, s6);
  }
};
