/* pdb.js — minimal PDB parser plus cartoon / backbone / atom renderers.
   Written for this course: no external structure library. */
import { THREE, AA_CLASS, CLASS_COLOR, HYDRO } from '../kit.js';

export const AA3to1 = {
  ALA: 'A', ARG: 'R', ASN: 'N', ASP: 'D', CYS: 'C', GLN: 'Q', GLU: 'E', GLY: 'G', HIS: 'H',
  ILE: 'I', LEU: 'L', LYS: 'K', MET: 'M', PHE: 'F', PRO: 'P', SER: 'S', THR: 'T', TRP: 'W',
  TYR: 'Y', VAL: 'V', MSE: 'M', SEC: 'U', HSD: 'H', HSE: 'H'
};
/* nucleotides: RNA (A/U/G/C) and DNA (DA/DT/DG/DC), plus modified bases seen in tRNA */
export const NUC = {
  A: 'A', U: 'U', G: 'G', C: 'C', I: 'I',
  DA: 'A', DT: 'T', DG: 'G', DC: 'C', DU: 'U',
  '1MA': 'A', '2MG': 'G', 'M2G': 'G', '7MG': 'G', 'OMG': 'G', 'OMC': 'C',
  '5MC': 'C', '5MU': 'T', 'H2U': 'U', 'PSU': 'U', 'YG': 'G', 'YYG': 'G', '4SU': 'U', '1MG': 'G',
  'CCC': 'C'
};
/* Deliberately absent: GTP, ATP and the other free nucleoside triphosphates. They are
   genuine 5'-terminal residues in a few transcripts (2GDI) but free ligands far more often,
   so mapping the name globally would pull cofactors into chains that do not contain them. */
const ELEM_COLOR = { C: 0x9fb3c2, N: 0x5b8dff, O: 0xff5a6a, S: 0xffd24a, P: 0xffa23a, H: 0xdddddd };
const VDW = { C: 1.7, N: 1.55, O: 1.52, S: 1.8, P: 1.8, H: 1.1 };

/* ---------- parsing ---------- */
export function parsePDB(text) {
  const chains = new Map();
  const helices = [], sheets = [];
  let title = '', header = '';
  for (const line of text.split('\n')) {
    const rec = line.slice(0, 6);
    if (rec === 'TITLE ') title += line.slice(10).trim() + ' ';
    else if (rec === 'HEADER') header = line.slice(10, 50).trim();
    else if (rec === 'HELIX ') helices.push({ chain: line[19], start: +line.slice(21, 25), end: +line.slice(33, 37) });
    else if (rec === 'SHEET ') sheets.push({ chain: line[21], start: +line.slice(22, 26), end: +line.slice(33, 37) });
    else if (rec === 'ATOM  ' || rec === 'HETATM') {
      const alt = line[16];
      if (alt !== ' ' && alt !== 'A') continue;
      const resName = line.slice(17, 20).trim();
      const nt = NUC[resName];
      const aa1 = AA3to1[resName] || nt;
      if (!aa1) continue;
      const chainId = line[21] || 'A';
      const resSeq = +line.slice(22, 26);
      const iCode = line[26] === ' ' ? '' : (line[26] || '');
      const name = line.slice(12, 16).trim();
      const pos = new THREE.Vector3(+line.slice(30, 38), +line.slice(38, 46), +line.slice(46, 54));
      const b = parseFloat(line.slice(60, 66)) || 0;
      const el = (line.slice(76, 78).trim() || name[0]).toUpperCase();
      if (!chains.has(chainId)) chains.set(chainId, []);
      const list = chains.get(chainId);
      let res = list[list.length - 1];
      if (!res || res.resSeq !== resSeq || res.iCode !== iCode) {
        // insertion codes (Kabat 100, 100A, 100B…) are distinct residues, not one
        res = { resSeq, iCode, resName, aa1, chain: chainId, atoms: {}, list: [], ss: 'C', idx: list.length, nt: !!nt };
        list.push(res);
      }
      res.atoms[name] = pos;
      res.list.push({ name, el, pos, b });
      if (name === 'CA') res.b = b;
    }
  }
  const out = { title: title.trim(), header, chains: {}, order: [], na: {}, naOrder: [] };
  for (const [id, list] of chains) {
    const resList = list.filter(r => r.atoms.CA && !r.nt);
    const ntList = list.filter(r => r.nt && (r.atoms["C4'"] || r.atoms.P));
    if (resList.length) {
      assignSS(resList, helices.filter(h => h.chain === id), sheets.filter(s => s.chain === id));
      resList.forEach((r, i) => { r.idx = i; });
      out.chains[id] = resList;
      out.order.push(id);
    }
    if (ntList.length) {
      ntList.forEach((r, i) => { r.idx = i; });
      out.na[id] = ntList;
      out.naOrder.push(id);
    }
  }
  return out;
}

/* secondary structure from records, or a CA-geometry fallback (used for models without them) */
function assignSS(res, helices, sheets) {
  if (helices.length || sheets.length) {
    for (const h of helices) for (const r of res) if (r.resSeq >= h.start && r.resSeq <= h.end) r.ss = 'H';
    for (const s of sheets) for (const r of res) if (r.resSeq >= s.start && r.resSeq <= s.end) r.ss = 'E';
    return;
  }
  // fallback: i→i+3 CA distance ≈ 5.0–6.4 Å marks a helix; long i→i+2 spacing marks extended strand
  for (let i = 0; i < res.length; i++) {
    const a = res[i].atoms.CA;
    const d3 = res[i + 3] ? a.distanceTo(res[i + 3].atoms.CA) : 99;
    const d2 = res[i + 2] ? a.distanceTo(res[i + 2].atoms.CA) : 0;
    if (d3 > 4.6 && d3 < 6.6) for (let k = 0; k < 4 && res[i + k]; k++) res[i + k].ss = 'H';
    else if (d2 > 6.4 && res[i].ss === 'C') res[i].ss = 'E';
  }
  // strands of one residue are noise
  for (let i = 0; i < res.length; i++)
    if (res[i].ss === 'E' && res[i - 1]?.ss !== 'E' && res[i + 1]?.ss !== 'E') res[i].ss = 'C';
}

export function sequenceOf(res) { return res.map(r => r.aa1).join(''); }

export function centerOf(res) {
  const c = new THREE.Vector3();
  res.forEach(r => c.add(r.atoms.CA));
  return c.divideScalar(res.length || 1);
}
export function radiusOf(res, center) {
  return res.reduce((m, r) => Math.max(m, r.atoms.CA.distanceTo(center)), 0);
}

/* ---------- colouring ---------- */
export const COLOR_MODES = {
  chain: (r, i, n, chainIdx) => new THREE.Color(['#2ee6c2', '#ff4fa3', '#7aa2ff', '#ffb02e'][chainIdx % 4]),
  ss: r => new THREE.Color(r.ss === 'H' ? '#ff4fa3' : r.ss === 'E' ? '#ffb02e' : '#7f93a3'),
  rainbow: (r, i, n) => new THREE.Color().setHSL(0.62 - 0.62 * (i / Math.max(1, n - 1)), 0.75, 0.55),
  hydrophobicity: r => {
    const t = ((HYDRO[r.aa1] ?? 0) + 4.5) / 9;
    return new THREE.Color().lerpColors(new THREE.Color('#3d8bff'), new THREE.Color('#ffb02e'), t);
  },
  class: r => new THREE.Color(CLASS_COLOR[AA_CLASS[r.aa1]] || '#9fb3c2'),
  bfactor: (r, i, n, c, range) => {
    const [lo, hi] = range || [0, 60];
    const t = Math.max(0, Math.min(1, ((r.b ?? 0) - lo) / (hi - lo)));
    return new THREE.Color().lerpColors(new THREE.Color('#2ee6c2'), new THREE.Color('#ff4d5e'), t);
  }
};

/* ---------- cartoon ribbon ----------
   Builds a quad-strip ribbon along the CA trace with per-residue width and colour.
   Widths: helix 2.0 Å, strand 2.4 Å (tapering into an arrow), coil 0.55 Å. */
export function ribbon(res, { colorFn, samplesPerRes = 8, thickness = 0.45, scale = 1 } = {}) {
  const n = res.length;
  if (n < 4) return new THREE.Group();
  const P = res.map(r => r.atoms.CA.clone());
  // reference normals from the peptide plane (CA→O), flipped to stay continuous
  const N = [];
  for (let i = 0; i < n; i++) {
    const ca = res[i].atoms.CA, o = res[i].atoms.O || res[i].atoms.C;
    const next = P[i + 1] || P[i - 1];
    const t = new THREE.Vector3().subVectors(next, ca).normalize();
    let nn = o ? new THREE.Vector3().subVectors(o, ca) : new THREE.Vector3(0, 1, 0);
    nn.sub(t.clone().multiplyScalar(nn.dot(t))).normalize();
    if (i && nn.dot(N[i - 1]) < 0) nn.negate();
    N.push(nn);
  }
  const curveP = new THREE.CatmullRomCurve3(P);
  const total = (n - 1) * samplesPerRes;
  const verts = [], cols = [], idx = [], norms = [];
  const col = new THREE.Color();
  const widthAt = i => {
    const r = res[Math.min(n - 1, Math.max(0, Math.round(i)))];
    if (r.ss === 'H') return 2.0;
    if (r.ss === 'E') {
      // arrowhead: widen then taper over the last residue of the strand
      const after = res[Math.round(i) + 1];
      if (!after || after.ss !== 'E') {
        const f = Math.round(i) + 1 - i;
        return 0.4 + 3.2 * f;
      }
      return 2.4;
    }
    return 0.55;
  };
  for (let s = 0; s <= total; s++) {
    const u = s / total;
    const fi = u * (n - 1);
    const i0 = Math.floor(fi), f = fi - i0;
    const pos = curveP.getPoint(u).multiplyScalar(scale);
    const tan = curveP.getTangent(u).normalize();
    const nA = N[i0], nB = N[Math.min(n - 1, i0 + 1)];
    const nrm = nA.clone().lerp(nB, f).normalize();
    nrm.sub(tan.clone().multiplyScalar(nrm.dot(tan))).normalize();
    const bin = new THREE.Vector3().crossVectors(tan, nrm).normalize();
    const w = (widthAt(fi) * (1 - f) + widthAt(Math.min(n - 1, i0 + 1)) * f) * 0.5 * scale;
    const th = thickness * 0.5 * scale * (res[i0].ss === 'C' ? 0.75 : 1);
    const c = colorFn ? colorFn(res[i0], i0, n) : col.set('#2ee6c2');
    // 4 corners: ±binormal*w ±normal*th
    const pts = [
      pos.clone().addScaledVector(bin, w).addScaledVector(nrm, th),
      pos.clone().addScaledVector(bin, -w).addScaledVector(nrm, th),
      pos.clone().addScaledVector(bin, -w).addScaledVector(nrm, -th),
      pos.clone().addScaledVector(bin, w).addScaledVector(nrm, -th)
    ];
    for (const p of pts) {
      verts.push(p.x, p.y, p.z);
      cols.push(c.r, c.g, c.b);
      norms.push(0, 0, 0);
    }
    if (s > 0) {
      const a = (s - 1) * 4, b = s * 4;
      for (let k = 0; k < 4; k++) {
        const k2 = (k + 1) % 4;
        idx.push(a + k, b + k, b + k2, a + k, b + k2, a + k2);
      }
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(cols, 3));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  const mesh = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({
    vertexColors: true, roughness: 0.42, metalness: 0.12, side: THREE.DoubleSide,
    flatShading: false
  }));
  mesh.userData.kind = 'ribbon';
  return mesh;
}

/* CA trace as a thin tube — cheap, good for big structures */
export function trace(res, { colorFn, radius = 0.32, scale = 1 } = {}) {
  const g = new THREE.Group();
  for (let i = 0; i < res.length - 1; i++) {
    const a = res[i].atoms.CA.clone().multiplyScalar(scale);
    const b = res[i + 1].atoms.CA.clone().multiplyScalar(scale);
    if (a.distanceTo(b) > 5 * scale) continue; // chain break
    const dir = new THREE.Vector3().subVectors(b, a);
    const m = new THREE.Mesh(
      new THREE.CylinderGeometry(radius, radius, dir.length(), 6, 1),
      new THREE.MeshStandardMaterial({ color: colorFn ? colorFn(res[i], i, res.length) : 0x2ee6c2, roughness: 0.4 }));
    m.position.copy(a).add(b).multiplyScalar(0.5);
    m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize());
    m.userData.res = res[i];
    g.add(m);
  }
  return g;
}

/* all atoms as instanced spheres: mode 'spacefill' (vdW) or 'ball' (0.35×) */
export function atomSpheres(res, { mode = 'ball', scale = 1, colorFn, sideChainsOnly = false } = {}) {
  const atoms = [];
  for (const r of res) for (const a of r.list) {
    if (sideChainsOnly && ['N', 'CA', 'C', 'O'].includes(a.name)) continue;
    atoms.push({ a, r });
  }
  const geo = new THREE.SphereGeometry(1, 12, 10);
  const matl = new THREE.MeshStandardMaterial({ roughness: 0.35, metalness: 0.05 });
  const mesh = new THREE.InstancedMesh(geo, matl, atoms.length);
  const m4 = new THREE.Matrix4(), col = new THREE.Color();
  atoms.forEach(({ a, r }, i) => {
    const rad = (mode === 'spacefill' ? (VDW[a.el] || 1.6) : (VDW[a.el] || 1.6) * 0.3) * scale;
    m4.makeScale(rad, rad, rad).setPosition(a.pos.x * scale, a.pos.y * scale, a.pos.z * scale);
    mesh.setMatrixAt(i, m4);
    mesh.setColorAt(i, colorFn ? colorFn(r) : col.setHex(ELEM_COLOR[a.el] || 0x9fb3c2));
  });
  mesh.instanceMatrix.needsUpdate = true;
  if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  mesh.userData.atoms = atoms;
  return mesh;
}

/* ---------- nucleic acids ---------- */
export const NUC_COLOR = { A: '#35c46a', T: '#ff4d5e', U: '#c678ff', C: '#3d8bff', G: '#ffb02e', I: '#9fb3c2' };
const RING = ['N1', 'C2', 'N3', 'C4', 'C5', 'C6', 'N7', 'C8', 'N9'];

/* geometry of one nucleotide's base: ring centroid, plane normal, and the C1' anchor */
export function baseFrame(r) {
  const c1 = r.atoms["C1'"];
  const ring = RING.map(n => r.atoms[n]).filter(Boolean);
  if (!c1 || ring.length < 3) return null;
  const centroid = new THREE.Vector3();
  ring.forEach(p => centroid.add(p));
  centroid.divideScalar(ring.length);
  // plane normal by Newell's method over the ring atoms (robust to atom order)
  const nrm = new THREE.Vector3();
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i], b = ring[(i + 1) % ring.length];
    nrm.x += (a.y - b.y) * (a.z + b.z);
    nrm.y += (a.z - b.z) * (a.x + b.x);
    nrm.z += (a.x - b.x) * (a.y + b.y);
  }
  if (nrm.lengthSq() < 1e-9) return null;
  nrm.normalize();
  return { c1, centroid, normal: nrm };
}

export function naCenterOf(res) {
  const c = new THREE.Vector3();
  let k = 0;
  res.forEach(r => { const p = r.atoms["C4'"] || r.atoms.P; if (p) { c.add(p); k++; } });
  return c.divideScalar(k || 1);
}
export function naRadiusOf(res, center) {
  return res.reduce((m, r) => {
    const p = r.atoms["C4'"] || r.atoms.P;
    return p ? Math.max(m, p.distanceTo(center)) : m;
  }, 0);
}

/* cartoon for RNA/DNA: a tube through the sugar-phosphate backbone plus a flat slab per base.
   colorFn(r, i, n) overrides the per-base palette. */
export function nucleicCartoon(res, { colorFn, radius = 0.6, scale = 1, bases = true, slabWidth = 2.6 } = {}) {
  const g = new THREE.Group();
  const col = new THREE.Color();
  const colorOf = (r, i) => colorFn ? colorFn(r, i, res.length) : col.set(NUC_COLOR[r.aa1] || '#9fb3c2').clone();

  // backbone: smooth tube through C4' (falls back to P), split at chain breaks
  const runs = [];
  let run = [];
  for (let i = 0; i < res.length; i++) {
    const p = res[i].atoms["C4'"] || res[i].atoms.P;
    if (!p) { if (run.length) runs.push(run); run = []; continue; }
    const prev = run[run.length - 1];
    if (prev && prev.p.distanceTo(p) > 9) { runs.push(run); run = []; }
    run.push({ p, r: res[i], i });
  }
  if (run.length) runs.push(run);

  for (const r0 of runs) {
    if (r0.length < 2) continue;
    const curve = new THREE.CatmullRomCurve3(r0.map(x => x.p.clone().multiplyScalar(scale)));
    const segs = Math.max(8, r0.length * 6);
    const geo = new THREE.TubeGeometry(curve, segs, radius * scale, 8, false);
    // colour each ring of the tube by the nearest nucleotide
    const pos = geo.attributes.position;
    const cols = new Float32Array(pos.count * 3);
    const ringCount = segs + 1, perRing = pos.count / ringCount;
    for (let s = 0; s < ringCount; s++) {
      const x = r0[Math.min(r0.length - 1, Math.round((s / segs) * (r0.length - 1)))];
      const c = colorOf(x.r, x.i);
      for (let k = 0; k < perRing; k++) {
        const o = (s * perRing + k) * 3;
        cols[o] = c.r; cols[o + 1] = c.g; cols[o + 2] = c.b;
      }
    }
    geo.setAttribute('color', new THREE.BufferAttribute(cols, 3));
    g.add(new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.45, metalness: 0.1 })));
  }

  if (!bases) return g;
  const slabGeo = new THREE.BoxGeometry(1, 1, 1);
  const stemGeo = new THREE.CylinderGeometry(0.16, 0.16, 1, 6, 1);
  for (let i = 0; i < res.length; i++) {
    const r = res[i];
    const f = baseFrame(r);
    if (!f) continue;
    const c = colorOf(r, i);
    const matl = new THREE.MeshStandardMaterial({ color: c, roughness: 0.4, metalness: 0.08 });
    const axis = new THREE.Vector3().subVectors(f.centroid, f.c1);
    const len = axis.length();
    axis.normalize();
    const side = new THREE.Vector3().crossVectors(f.normal, axis).normalize();
    const basis = new THREE.Matrix4().makeBasis(axis, side, f.normal);
    const slab = new THREE.Mesh(slabGeo, matl);
    slab.scale.set(len * 1.9 * scale, slabWidth * scale, 0.45 * scale);
    slab.quaternion.setFromRotationMatrix(basis);
    slab.position.copy(f.c1).add(f.centroid).multiplyScalar(0.5 * scale)
      .addScaledVector(axis, len * 0.42 * scale);
    slab.userData.res = r;
    g.add(slab);
    // short stem from the sugar to the slab
    const anchor = r.atoms["C4'"] || r.atoms.P;
    if (anchor) {
      const a = anchor.clone().multiplyScalar(scale);
      const b = f.c1.clone().multiplyScalar(scale);
      const dir = new THREE.Vector3().subVectors(b, a);
      const stem = new THREE.Mesh(stemGeo, matl);
      stem.scale.set(scale, dir.length() || 0.01, scale);
      stem.position.copy(a).add(b).multiplyScalar(0.5);
      stem.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize());
      g.add(stem);
    }
  }
  return g;
}

/* Watson–Crick-ish pairing: the pairing ring nitrogens (N1 of a purine, N3 of a pyrimidine)
   within `cutoff` Å with the two bases roughly coplanar. Pass residues from several chains
   concatenated to find pairs across strands of a duplex.
   Returns [{a, b, pair, kind}] with kind 'WC' for A·U / A·T / G·C and 'other' for the rest. */
export function basePairs(res, { cutoff = 3.4 } = {}) {
  const frames = res.map(r => baseFrame(r));
  const key = r => (r.aa1 === 'A' || r.aa1 === 'G' || r.aa1 === 'I') ? 'N1' : 'N3';
  const out = [];
  for (let i = 0; i < res.length; i++) {
    const fi = frames[i], ai = res[i].atoms[key(res[i])];
    if (!fi || !ai) continue;
    for (let j = i + 1; j < res.length; j++) {
      // neighbours in the same strand cannot pair with each other
      if (res[j].chain === res[i].chain && j - i < 2) continue;
      const fj = frames[j], aj = res[j].atoms[key(res[j])];
      if (!fj || !aj) continue;
      if (ai.distanceTo(aj) > cutoff) continue;
      if (Math.abs(fi.normal.dot(fj.normal)) < 0.7) continue; // bases must be roughly coplanar
      const pair = [res[i].aa1, res[j].aa1].sort().join('');
      const wc = pair === 'AU' || pair === 'AT' || pair === 'CG';
      out.push({ a: i, b: j, kind: wc ? 'WC' : 'other', pair, d: ai.distanceTo(aj) });
    }
  }
  // one partner per base: take the closest, Watson–Crick first
  out.sort((x, y) => (x.kind === y.kind ? x.d - y.d : x.kind === 'WC' ? -1 : 1));
  const taken = new Set();
  const kept = [];
  for (const q of out) {
    if (taken.has(q.a) || taken.has(q.b)) continue;
    taken.add(q.a); taken.add(q.b);
    kept.push(q);
  }
  kept.sort((x, y) => x.a - y.a || x.b - y.b);
  return kept;
}

/* contact map: |CA_i − CA_j| < cutoff (Å) */
export function contactMap(res, cutoff = 8) {
  const n = res.length;
  const m = new Uint8Array(n * n);
  const d = new Float32Array(n * n);
  for (let i = 0; i < n; i++) {
    for (let j = i; j < n; j++) {
      const dist = res[i].atoms.CA.distanceTo(res[j].atoms.CA);
      d[i * n + j] = d[j * n + i] = dist;
      const hit = dist < cutoff ? 1 : 0;
      m[i * n + j] = m[j * n + i] = hit;
    }
  }
  return { n, contacts: m, dist: d };
}

/* fetch + cache (files live in /data/pdb) */
const cache = new Map();
export async function loadStructure(id, base = '../../data/pdb/') {
  if (!cache.has(id)) {
    cache.set(id, fetch(new URL(`${base}${id}.pdb`, import.meta.url)).then(r => {
      if (!r.ok) throw new Error(`could not load ${id}.pdb (${r.status})`);
      return r.text();
    }).then(parsePDB));
  }
  return cache.get(id);
}
