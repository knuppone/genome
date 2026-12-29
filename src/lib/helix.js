/* helix.js — a parameterised B-DNA model shared by several chapters.
   Units: 1 unit ≈ 3 Å, so radius 3.3 ≈ 10 Å and rise 1.13 ≈ 3.4 Å/bp.

   Rendering notes: everything here is built from capped, rounded forms — tubes
   closed with spheres, sticks as capsules, ladder rungs as rounded slabs — so the
   model reads as a rendered object rather than a diagram of primitives. Geometry
   is cached per build (all the sticks of a regular helix are the same length), so
   the segment counts can be high without multiplying buffers. */
import { BASE_COLOR, COMPLEMENT, mat, label, PAL } from '../kit.js';

export const B_DNA = { radius: 3.3, rise: 1.13, twist: 34.3, minorOffset: 140 };

/* position of the backbone phosphate for base i on strand (0|1) */
export function backbonePoint(THREE, i, strand, o = B_DNA) {
  const a = THREE.MathUtils.degToRad(i * o.twist + (strand ? o.minorOffset : 0));
  return new THREE.Vector3(Math.cos(a) * o.radius, i * o.rise, Math.sin(a) * o.radius);
}

/* centre of the base attached to strand (0|1) at position i — where buildHelix
   actually draws it, so a label or pin anchored here lands on the model */
export function basePoint(THREE, i, strand, o = B_DNA) {
  const p1 = backbonePoint(THREE, i, 0, o);
  const p2 = backbonePoint(THREE, i, 1, o);
  return p1.clone().lerp(p2, strand ? 0.66 : 0.34);
}

/* midpoint between the two bases of pair i: the hydrogen-bond centre, and the
   point on the helix axis a pin for "this base pair" should hang from */
export function pairPoint(THREE, i, o = B_DNA) {
  return new THREE.Vector3(0, i * o.rise, 0);
}

/* detail presets: radial segments for tubes/sticks, sphere tessellation */
const DETAIL = {
  low: { tube: 8, stick: 8, sphereW: 12, sphereH: 10, cap: 10 },
  std: { tube: 14, stick: 12, sphereW: 20, sphereH: 15, cap: 14 },
  hero: { tube: 14, stick: 10, sphereW: 20, sphereH: 16, cap: 14 }
};

/* buildHelix(THREE, seq, opts) -> THREE.Group
   opts: radius, rise, twist, style('ball'|'stick'|'ladder'|'spacefill'),
         backbone(bool), backboneColor, center(bool), labels(bool),
         detail('low'|'std'|'hero') */
export function buildHelix(THREE, seq, opts = {}) {
  const o = { ...B_DNA, ...opts };
  const style = opts.style || 'ball';
  const D = DETAIL[opts.detail] || DETAIL.std;
  const hero = opts.detail === 'hero';
  const n = seq.length;
  const g = new THREE.Group();
  const pairs = [];
  const up = new THREE.Vector3(0, 1, 0);

  /* capsule cache: a regular helix repeats a handful of stick lengths */
  const capsules = new Map();
  const capsule = (r, len) => {
    const key = r.toFixed(3) + ':' + len.toFixed(2);
    let geo = capsules.get(key);
    if (!geo) {
      geo = new THREE.CapsuleGeometry(r, Math.max(0.001, len - 2 * r), 3, D.stick);
      capsules.set(key, geo);
    }
    return geo;
  };
  /* a rounded rod from a to b */
  const rod = (a, b, r, material, flatten = 1) => {
    const dir = new THREE.Vector3().subVectors(b, a);
    const m = new THREE.Mesh(capsule(r, dir.length()), material);
    m.position.copy(a).add(b).multiplyScalar(0.5);
    m.quaternion.setFromUnitVectors(up, dir.clone().normalize());
    if (flatten !== 1) m.scale.set(1, 1, flatten);
    return m;
  };

  /* --- backbones as capped tubes through the phosphate positions --- */
  if (opts.backbone !== false) {
    const capGeo = new THREE.SphereGeometry(1, D.cap, Math.round(D.cap * 0.75));
    for (const s of [0, 1]) {
      const pts = [];
      for (let i = 0; i < n; i += 1) pts.push(backbonePoint(THREE, i, s, o));
      if (pts.length > 1) {
        const col = s ? (opts.backboneColor2 ?? 0x2b6f8f) : (opts.backboneColor ?? 0x2ee6c2);
        const r = opts.backboneRadius ?? (hero ? 0.72 : 0.62);
        const bmat = mat(col, { rough: 0.26, metal: 0.05, physical: true, clearcoat: 0.65 });
        const curve = new THREE.CatmullRomCurve3(pts);
        const tube = new THREE.Mesh(
          new THREE.TubeGeometry(curve, Math.max(10, n * (hero ? 6 : 5)), r, D.tube, false), bmat);
        tube.userData.role = 'backbone';
        tube.userData.strand = s;
        g.add(tube);
        /* round both open ends of the tube */
        for (const end of [pts[0], pts[pts.length - 1]]) {
          const capM = new THREE.Mesh(capGeo, bmat);
          capM.position.copy(end);
          capM.scale.setScalar(r);
          capM.userData.role = 'backbone';
          capM.userData.strand = s;
          g.add(capM);
        }
      }
    }
  }

  /* --- base pairs --- */
  const sphereGeo = new THREE.SphereGeometry(1, D.sphereW, D.sphereH);

  for (let i = 0; i < n; i++) {
    const b1 = seq[i] || 'N';
    const b2 = opts.strand2 ? (opts.strand2[i] || 'N') : (COMPLEMENT[b1] || 'N');
    const p1 = backbonePoint(THREE, i, 0, o);
    const p2 = backbonePoint(THREE, i, 1, o);
    const pair = new THREE.Group();
    pair.userData = { i, b1, b2 };

    const t1 = p1.clone().lerp(p2, 0.34);
    const t2 = p1.clone().lerp(p2, 0.66);
    const r = style === 'spacefill' ? 1.15 : style === 'ladder' ? 0.3 : 0.62;

    if (style === 'ladder') {
      // rungs as rounded slabs: one per half pair, meeting in the middle
      [[p1, t1, b1], [p2, t2, b2]].forEach(([from, to, base]) => {
        const m = rod(from, to, 0.42, mat(BASE_COLOR[base] || PAL.N,
          { rough: 0.3, metal: 0.04, physical: true, clearcoat: 0.5 }), 0.46);
        m.userData = { i, base, role: 'base' };
        pair.add(m);
      });
    } else {
      [[t1, b1, p1], [t2, b2, p2]].forEach(([at, base, from]) => {
        const m = new THREE.Mesh(sphereGeo, mat(BASE_COLOR[base] || PAL.N,
          { rough: 0.28, metal: 0.04, physical: true, clearcoat: 0.55 }));
        m.position.copy(at);
        m.scale.setScalar(r * (base === 'A' || base === 'G' ? 1.12 : 0.95)); // purines are bigger
        m.userData = { i, base, role: 'base' };
        pair.add(m);
        if (style !== 'spacefill') {
          const stick = rod(from, at, 0.21, mat(0x4a5a68, { rough: 0.38, metal: 0.04, physical: true, clearcoat: 0.35 }));
          stick.userData = { i, role: 'glyco' };
          pair.add(stick);
        }
      });
      if (style !== 'spacefill') {
        // hydrogen bonds: 2 for A–T, 3 for G–C, as neat rounded rods
        const nh = (b1 === 'G' || b1 === 'C') ? 3 : 2;
        const axis = new THREE.Vector3().subVectors(t2, t1);
        const axisN = axis.clone().normalize();
        // spread the bonds across a direction tilted out of the base plane, so that
        // two or three of them are countable from the side as well as end-on
        const perp = new THREE.Vector3(0, 1, 0).cross(axis).normalize()
          .multiplyScalar(0.62).addScaledVector(new THREE.Vector3(0, 1, 0), 0.78)
          .normalize().multiplyScalar(0.36);
        // start and end at the surfaces of the two base spheres, not their centres
        const trim = (base, sign) => axisN.clone().multiplyScalar(sign * r * (base === 'A' || base === 'G' ? 1.12 : 0.95) * 0.82);
        const hmat = mat(0xe3f1ff, { rough: 0.3, metal: 0.02, physical: true, clearcoat: 0.7, transparent: true, opacity: 0.8 });
        for (let k = 0; k < nh; k++) {
          const off = perp.clone().multiplyScalar(k - (nh - 1) / 2);
          const hb = rod(t1.clone().add(off).add(trim(b1, 1)), t2.clone().add(off).add(trim(b2, -1)), 0.13, hmat);
          hb.userData = { i, role: 'hbond' };
          pair.add(hb);
        }
      }
    }
    g.add(pair);
    pairs.push(pair);
  }

  if (opts.labels) {
    const l1 = label("5'", { color: PAL.accent, size: 1.4 });
    l1.position.copy(backbonePoint(THREE, 0, 0, o)).add(new THREE.Vector3(0, -1.4, 0));
    const l2 = label("3'", { color: PAL.accent3, size: 1.4 });
    l2.position.copy(backbonePoint(THREE, n - 1, 0, o)).add(new THREE.Vector3(0, 1.4, 0));
    g.add(l1, l2);
  }

  g.userData.pairs = pairs;
  g.userData.opts = o;
  g.userData.seq = seq;
  if (opts.center !== false) g.position.y = -((n - 1) * o.rise) / 2;
  return g;
}

/* grooves: two ribbons that make the major/minor groove legible */
export function grooveRibbons(THREE, n, opts = {}) {
  const o = { ...B_DNA, ...opts };
  const group = new THREE.Group();
  const radius = opts.ribbonRadius ?? 1.1;
  const seg = opts.detail === 'hero' ? 16 : 12;
  const capGeo = new THREE.SphereGeometry(radius, seg, Math.round(seg * 0.75));
  const make = (offset, color) => {
    const pts = [];
    for (let i = 0; i < n; i += 0.5) {
      const a = THREE.MathUtils.degToRad(i * o.twist + offset);
      pts.push(new THREE.Vector3(Math.cos(a) * (o.radius + 0.9), i * o.rise, Math.sin(a) * (o.radius + 0.9)));
    }
    const curve = new THREE.CatmullRomCurve3(pts);
    const m = mat(color, { transparent: true, opacity: opts.opacity ?? 0.3, rough: 0.4, metal: 0.03, physical: true, clearcoat: 0.4 });
    const g = new THREE.Group();
    g.add(new THREE.Mesh(new THREE.TubeGeometry(curve, n * 6, radius, seg, false), m));
    for (const end of [pts[0], pts[pts.length - 1]]) {
      const c = new THREE.Mesh(capGeo, m);
      c.position.copy(end);
      g.add(c);
    }
    return g;
  };
  group.add(make(o.minorOffset / 2 + 180, 0x7aa2ff)); // wide face = major groove
  group.add(make(o.minorOffset / 2, 0xff4fa3));
  return group;
}
