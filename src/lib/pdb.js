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

/* ---------- framing ----------
   fitView() in kit.js fits a sphere of a stated size, which leaves a globular
   molecule at roughly 60% of the frame: its extent along the screen axes is well
   short of its largest radius, and the padding is applied to the radius as well.
   fitObject() measures the object that is actually on screen — sampled surface
   vertices, and one bounding sphere per instance of an InstancedMesh — and solves
   for the distance at which the outermost of them lands exactly on the frame edge,
   taking each point's own depth into account. Added for the structure chapters;
   nothing that already called fitView has to change. */
function sampleWorldPoints(obj, budget = 2000, sprites = true) {
  const out = [];
  obj.updateWorldMatrix(true, true);
  const p = new THREE.Vector3(), m = new THREE.Matrix4(), sc = new THREE.Vector3();
  obj.traverse(o => {
    if (o.visible === false) return;
    // A sprite carries no usable position attribute, but it occupies real screen space:
    // treat it as a point with half its world-space scale as a radius. Figures put their
    // outermost labels at the extremes, so leaving sprites out gets them framed off-edge.
    if (o.isSprite) {
      if (!sprites) return;
      o.getWorldScale(sc);
      // a caption sprite is wide and short: carry the two half-extents separately, or
      // its width inflates the vertical fit too and the subject shrinks for no reason
      out.push({ p: o.getWorldPosition(new THREE.Vector3()), r: 0, rx: sc.x * 0.5, ry: sc.y * 0.5 });
      return;
    }
    if (!o.isMesh && !o.isLine && !o.isPoints) return;
    const geo = o.geometry;
    const pos = geo && geo.attributes && geo.attributes.position;
    if (!pos) return;
    if (o.isInstancedMesh) {
      if (!geo.boundingSphere) geo.computeBoundingSphere();
      const r0 = geo.boundingSphere ? geo.boundingSphere.radius : 1;
      for (let i = 0; i < o.count; i++) {
        o.getMatrixAt(i, m);
        m.premultiply(o.matrixWorld);
        sc.setFromMatrixScale(m);
        out.push({ p: p.setFromMatrixPosition(m).clone(), r: r0 * Math.max(sc.x, sc.y, sc.z) });
      }
      return;
    }
    // Stride per geometry, never by a fixed step. A fixed stride of 11 over a box's 24
    // vertices picks the same three corners of every box, so the sampled extent is
    // nonsense and the solved distance came out around 30% too far on any figure built
    // from primitives. Small geometries are now sampled whole.
    const step = Math.max(1, Math.ceil(pos.count / budget));
    for (let i = 0; i < pos.count; i += step) {
      out.push({ p: p.fromBufferAttribute(pos, i).applyMatrix4(o.matrixWorld).clone(), r: 0 });
    }
  });
  return out;
}

/* Frames `obj` so its outermost on-screen point lands on the frame edge, which is what
   fitView's bounding sphere cannot do. Sprites count by default, because figures put
   their outermost labels at the extremes — but one long text sprite is wide enough to
   dominate the fit and shrink the subject, so pass {sprites:false} when a caption-length
   sprite is pushing everything else into the middle of the frame. */
export function fitObject(api, obj, pad = 1.04, { sprites = true } = {}) {
  const pts = sampleWorldPoints(obj, 2000, sprites);
  if (!pts.length) return;
  const lo = new THREE.Vector3(Infinity, Infinity, Infinity);
  const hi = new THREE.Vector3(-Infinity, -Infinity, -Infinity);
  for (const q of pts) {
    const { p, r } = q, ax = q.rx ?? r, ay = q.ry ?? r;
    lo.set(Math.min(lo.x, p.x - ax), Math.min(lo.y, p.y - ay), Math.min(lo.z, p.z - r));
    hi.set(Math.max(hi.x, p.x + ax), Math.max(hi.y, p.y + ay), Math.max(hi.z, p.z + r));
  }
  const c = lo.clone().add(hi).multiplyScalar(0.5);
  const t = Math.tan(THREE.MathUtils.degToRad(api.camera.fov) / 2);
  const tw = t * Math.max(0.4, api.camera.aspect || 1);
  let d = 0;
  for (const q of pts) {
    const { p, r } = q, ax = q.rx ?? r, ay = q.ry ?? r;
    const qx = Math.abs(p.x - c.x) + ax, qy = Math.abs(p.y - c.y) + ay, qz = p.z - c.z + r;
    d = Math.max(d, qy / t + qz, qx / tw + qz);
  }
  api.camera.position.set(c.x, c.y, c.z + d * pad);
  api.controls.target.copy(c);
  api.controls.update();
  api.setHome();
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
   A swept solid, not a quad strip. One superelliptical cross-section is carried along
   the smoothed Cα spline: wide and flat through helices and strands, round and narrow
   through coil, so a loop reads as a tube and a helix as a thick ribbon with chamfered
   edges. Normals come from the analytic surface gradient rather than from face
   averaging, which is what keeps the long edges crisp while the corners stay smooth,
   and both ends are closed with a dome so no open section is ever visible.

   Cross-section geometry (half-sizes, Å):
     helix   width 1.15, thickness ½·`thickness`
     strand  width 1.25, widening to 2.4× at the arrowhead and tapering to a point
     coil    a round tube of radius 0.38
*/
const SS_W = { H: 1.15, E: 1.25, C: 0.38 };
/* squareness of the cross-section: 2 is a circle, higher is a rounded rectangle */
const SS_SQ = { H: 4.5, E: 5.0, C: 2.0 };

/* one closed superellipse: |x/w|^q + |y/t|^q = 1, with the exact surface normal */
function sectionRing(segs, q) {
  const ring = [];
  for (let k = 0; k < segs; k++) {
    const th = (k / segs) * Math.PI * 2;
    const c = Math.cos(th), s = Math.sin(th);
    const e = 2 / q;
    const px = Math.sign(c) * Math.pow(Math.abs(c), e);
    const py = Math.sign(s) * Math.pow(Math.abs(s), e);
    ring.push({ px, py, q });
  }
  return ring;
}
const ringCache = new Map();
function ringFor(segs, q) {
  const key = segs + ':' + q.toFixed(2);
  if (!ringCache.has(key)) ringCache.set(key, sectionRing(segs, q));
  return ringCache.get(key);
}

export function ribbon(res, {
  colorFn, samplesPerRes = 8, thickness = 0.72, scale = 1, profileSegments = 16
} = {}) {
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

  /* arrowheads: one per strand run, placed in fractional-residue space so the flare
     and the taper land in the same place whatever the sampling rate */
  const arrows = [];
  for (let i = 0; i < n; i++) {
    if (res[i].ss !== 'E') continue;
    if (res[i + 1] && res[i + 1].ss === 'E') continue;
    const end = Math.min(n - 1, i + 0.35);
    arrows.push({ start: Math.max(0, end - 1.45), end });
  }

  const halfTh = thickness * 0.5;
  /* half-width, half-thickness and squareness at a fractional residue index */
  function sectionAt(x) {
    const i0 = Math.max(0, Math.min(n - 1, Math.floor(x)));
    const i1 = Math.min(n - 1, i0 + 1);
    const f = Math.max(0, Math.min(1, x - i0));
    const a = res[i0].ss, b = res[i1].ss;
    let w = SS_W[a] * (1 - f) + SS_W[b] * f;
    const q = SS_SQ[a] * (1 - f) + SS_SQ[b] * f;
    // coil is a round tube: thickness follows width so the section stays circular
    const tA = a === 'C' ? SS_W.C : halfTh, tB = b === 'C' ? SS_W.C : halfTh;
    const t = tA * (1 - f) + tB * f;
    for (const ar of arrows) {
      if (x < ar.start || x > ar.end) continue;
      const g = (x - ar.start) / (ar.end - ar.start);
      // flare over the first quarter, then a straight taper to a point
      w = g < 0.25
        ? SS_W.E * (1 + 5.6 * g)
        : SS_W.E * (2.4 - 2.28 * (g - 0.25) / 0.75);
    }
    return { w: Math.max(0.05, w), t, q };
  }

  /* every ring of the sweep, including the two end domes */
  const rings = [];
  const col = new THREE.Color();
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
    const sec = sectionAt(fi);
    const c = (colorFn ? colorFn(res[i0], i0, n) : col.set('#2ee6c2')).clone();
    rings.push({ pos, tan, nrm, bin, w: sec.w * scale, t: sec.t * scale, q: sec.q, c, k: 1, off: 0 });
  }
  // domes: three shrinking rings plus an apex at each end
  const CAP = 3;
  const capsAt = (ring, dir) => {
    const out = [];
    for (let j = 1; j <= CAP; j++) {
      const a = (j / (CAP + 1)) * Math.PI / 2;
      out.push({
        ...ring, c: ring.c,
        pos: ring.pos.clone().addScaledVector(ring.tan, dir * Math.sin(a) * ring.t),
        k: Math.cos(a), off: dir * Math.sin(a)
      });
    }
    return out;
  };
  const head = capsAt(rings[0], -1).reverse();
  const tail = capsAt(rings[rings.length - 1], 1);
  const apexA = rings[0].pos.clone().addScaledVector(rings[0].tan, -rings[0].t);
  const apexB = rings[rings.length - 1].pos.clone()
    .addScaledVector(rings[rings.length - 1].tan, rings[rings.length - 1].t);
  const apexAC = rings[0].c, apexBC = rings[rings.length - 1].c;
  const all = [...head, ...rings, ...tail];

  const PS = profileSegments;
  const verts = new Float32Array((all.length * PS + 2) * 3);
  const norms = new Float32Array((all.length * PS + 2) * 3);
  const cols = new Float32Array((all.length * PS + 2) * 3);
  const idx = [];
  const nv = new THREE.Vector3();
  all.forEach((r, s) => {
    const prof = ringFor(PS, r.q);
    for (let k = 0; k < PS; k++) {
      const p = prof[k];
      const a = r.w * p.px * r.k, b = r.t * p.py * r.k;
      const o = (s * PS + k) * 3;
      verts[o] = r.pos.x + r.bin.x * a + r.nrm.x * b;
      verts[o + 1] = r.pos.y + r.bin.y * a + r.nrm.y * b;
      verts[o + 2] = r.pos.z + r.bin.z * a + r.nrm.z * b;
      // gradient of the implicit superellipse, carried into the frame
      const gx = Math.sign(p.px) * Math.pow(Math.abs(p.px), r.q - 1) / r.w;
      const gy = Math.sign(p.py) * Math.pow(Math.abs(p.py), r.q - 1) / r.t;
      nv.set(0, 0, 0)
        .addScaledVector(r.bin, gx).addScaledVector(r.nrm, gy)
        .multiplyScalar(r.k).addScaledVector(r.tan, r.off * (Math.abs(gx) + Math.abs(gy)));
      nv.normalize();
      norms[o] = nv.x; norms[o + 1] = nv.y; norms[o + 2] = nv.z;
      cols[o] = r.c.r; cols[o + 1] = r.c.g; cols[o + 2] = r.c.b;
    }
    if (s > 0) {
      const a0 = (s - 1) * PS, b0 = s * PS;
      for (let k = 0; k < PS; k++) {
        const k2 = (k + 1) % PS;
        idx.push(a0 + k, b0 + k, b0 + k2, a0 + k, b0 + k2, a0 + k2);
      }
    }
  });
  // apex vertices close the two domes
  const iA = all.length * PS, iB = iA + 1;
  const setV = (i, p, nrm2, c) => {
    verts[i * 3] = p.x; verts[i * 3 + 1] = p.y; verts[i * 3 + 2] = p.z;
    norms[i * 3] = nrm2.x; norms[i * 3 + 1] = nrm2.y; norms[i * 3 + 2] = nrm2.z;
    cols[i * 3] = c.r; cols[i * 3 + 1] = c.g; cols[i * 3 + 2] = c.b;
  };
  setV(iA, apexA, rings[0].tan.clone().negate(), apexAC);
  setV(iB, apexB, rings[rings.length - 1].tan.clone(), apexBC);
  for (let k = 0; k < PS; k++) {
    const k2 = (k + 1) % PS;
    idx.push(iA, k, k2);
    const last = (all.length - 1) * PS;
    idx.push(iB, last + k2, last + k);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(verts, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(norms, 3));
  geo.setAttribute('color', new THREE.BufferAttribute(cols, 3));
  geo.setIndex(idx);
  geo.computeBoundingSphere();
  const mesh = new THREE.Mesh(geo, new THREE.MeshPhysicalMaterial({
    vertexColors: true, roughness: 0.33, metalness: 0.04,
    clearcoat: 0.55, clearcoatRoughness: 0.3, envMapIntensity: 1.2,
    // the sweep is a closed solid, so back faces are never wanted: culling them
    // halves the rasterised fragments, which matters on a software renderer
    side: THREE.FrontSide, flatShading: false
  }));
  mesh.userData.kind = 'ribbon';
  return mesh;
}

/* CA trace as a tube — cheap, good for big structures. Capsules rather than cylinders,
   so every segment joins its neighbour with a rounded shoulder and the two ends of the
   chain are domed instead of showing an open section. */
export function trace(res, { colorFn, radius = 0.32, scale = 1 } = {}) {
  const g = new THREE.Group();
  const mats = new Map();
  const up = new THREE.Vector3(0, 1, 0);
  for (let i = 0; i < res.length - 1; i++) {
    const a = res[i].atoms.CA.clone().multiplyScalar(scale);
    const b = res[i + 1].atoms.CA.clone().multiplyScalar(scale);
    if (a.distanceTo(b) > 5 * scale) continue; // chain break
    const dir = new THREE.Vector3().subVectors(b, a);
    const c = colorFn ? colorFn(res[i], i, res.length) : 0x2ee6c2;
    const key = (c && c.getHexString) ? c.getHexString() : String(c);
    let matl = mats.get(key);
    if (!matl) {
      matl = new THREE.MeshPhysicalMaterial({
        color: c, roughness: 0.34, metalness: 0.04, clearcoat: 0.5,
        clearcoatRoughness: 0.3, envMapIntensity: 1.2
      });
      mats.set(key, matl);
    }
    const m = new THREE.Mesh(
      new THREE.CapsuleGeometry(radius * scale, dir.length(), 4, 12), matl);
    m.position.copy(a).add(b).multiplyScalar(0.5);
    m.quaternion.setFromUnitVectors(up, dir.normalize());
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

/* A rounded slab, one unit in every axis, for the bases: a bare BoxGeometry catches
   no light along its edges under the studio probe and reads as a flat card. The
   extrusion is normalised to a unit cube so a caller's scale() means what it says.
   One per call, never shared: callers dispose the geometries they are handed. */
function roundedSlabGeometry(curveSegments = 5) {
  const r = 0.26, w = 0.5 - r;
  const sh = new THREE.Shape();
  sh.moveTo(-w - r, -w);
  sh.lineTo(w, -w - r); sh.absarc(w, -w, r, -Math.PI / 2, 0, false);
  sh.lineTo(w + r, w); sh.absarc(w, w, r, 0, Math.PI / 2, false);
  sh.lineTo(-w, w + r); sh.absarc(-w, w, r, Math.PI / 2, Math.PI, false);
  sh.lineTo(-w - r, -w); sh.absarc(-w, -w, r, Math.PI, Math.PI * 1.5, false);
  const geo = new THREE.ExtrudeGeometry(sh, {
    depth: 0.6, bevelEnabled: true, bevelThickness: 0.16, bevelSize: 0.13,
    bevelSegments: 3, curveSegments
  });
  geo.center();
  geo.computeBoundingBox();
  const sz = geo.boundingBox.getSize(new THREE.Vector3());
  geo.scale(1 / sz.x, 1 / sz.y, 1 / sz.z);
  geo.computeVertexNormals();
  return geo;
}

const naMaterial = (color, gloss) => new THREE.MeshPhysicalMaterial({
  ...(color === null ? { vertexColors: true } : { color }),
  roughness: gloss ? 0.28 : 0.34, metalness: 0.04,
  clearcoat: gloss ? 0.6 : 0.45, clearcoatRoughness: 0.29, envMapIntensity: 1.15
});

/* cartoon for RNA/DNA: a tube through the sugar-phosphate backbone plus a rounded
   slab per base, drawn as moulded forms rather than primitives — the tube is finely
   segmented and domed at both ends, the slabs are chamfered, the sugar-to-base stems
   are capsules, and everything is clearcoated.
   colorFn(r, i, n) overrides the per-base palette. `slabThick` is in ångström and is
   deliberately modest by default: looking straight down the axis of an A-form helix,
   the hole through the middle has to stay open. `detail: 'hero'` raises the segment
   counts for a figure the reader will look at closely. */
export function nucleicCartoon(res, {
  colorFn, radius = 0.72, scale = 1, bases = true, slabWidth = 2.8,
  slabThick = 0.6, detail = 'std'
} = {}) {
  const g = new THREE.Group();
  const col = new THREE.Color();
  const colorOf = (r, i) => colorFn ? colorFn(r, i, res.length) : col.set(NUC_COLOR[r.aa1] || '#9fb3c2').clone();
  const seg = detail === 'hero' ? 20 : 14;

  // backbone: one tube per unbroken run of residues, through C4' (falling back to P)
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

  const capGeo = new THREE.SphereGeometry(radius * scale, seg, Math.round(seg * 0.7));
  for (const r0 of runs) {
    if (r0.length < 2) continue;
    const curve = new THREE.CatmullRomCurve3(r0.map(x => x.p.clone().multiplyScalar(scale)));
    const segs = Math.max(10, r0.length * 7);
    const geo = new THREE.TubeGeometry(curve, segs, radius * scale, seg, false);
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
    g.add(new THREE.Mesh(geo, naMaterial(null, false)));
    // dome both open ends: a visible open cylinder section is the clearest tell of
    // an untouched primitive, and a strand terminus is usually in shot
    for (const end of [r0[0], r0[r0.length - 1]]) {
      const m = new THREE.Mesh(capGeo, naMaterial(colorOf(end.r, end.i), false));
      m.position.copy(end.p).multiplyScalar(scale);
      g.add(m);
    }
  }

  if (!bases) return g;
  const slabGeo = roundedSlabGeometry(detail === 'hero' ? 6 : 4);
  const stemGeo = new THREE.CapsuleGeometry(0.21 * scale, 1, 2, Math.max(8, seg - 4));
  const up = new THREE.Vector3(0, 1, 0);
  for (let i = 0; i < res.length; i++) {
    const r = res[i];
    const f = baseFrame(r);
    if (!f) continue;
    const matl = naMaterial(colorOf(r, i), true);
    const axis = new THREE.Vector3().subVectors(f.centroid, f.c1);
    const len = axis.length();
    axis.normalize();
    const side = new THREE.Vector3().crossVectors(f.normal, axis).normalize();
    const basis = new THREE.Matrix4().makeBasis(axis, side, f.normal);
    const slab = new THREE.Mesh(slabGeo, matl);
    slab.scale.set(len * 1.9 * scale, slabWidth * scale, slabThick * scale);
    slab.quaternion.setFromRotationMatrix(basis);
    slab.position.copy(f.c1).add(f.centroid).multiplyScalar(0.5 * scale)
      .addScaledVector(axis, len * 0.42 * scale);
    slab.userData.res = r;
    g.add(slab);
    // the stem from the sugar to the slab, a capsule so its ends are not open discs
    const anchor = r.atoms["C4'"] || r.atoms.P;
    if (anchor) {
      const a = anchor.clone().multiplyScalar(scale);
      const b = f.c1.clone().multiplyScalar(scale);
      const dir = new THREE.Vector3().subVectors(b, a);
      const stem = new THREE.Mesh(stemGeo, matl);
      stem.scale.set(1, Math.max(0.05, dir.length() - 0.42 * scale), 1);
      stem.position.copy(a).add(b).multiplyScalar(0.5);
      stem.quaternion.setFromUnitVectors(up, dir.clone().normalize());
      stem.userData.res = r;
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
