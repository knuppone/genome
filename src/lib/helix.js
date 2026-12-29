/* helix.js — a parameterised B-DNA model shared by several chapters.
   Units: 1 unit ≈ 3 Å, so radius 3.3 ≈ 10 Å and rise 1.13 ≈ 3.4 Å/bp. */
import { BASE_COLOR, COMPLEMENT, mat, label, PAL } from '../kit.js';

export const B_DNA = { radius: 3.3, rise: 1.13, twist: 34.3, minorOffset: 140 };

/* position of the backbone phosphate for base i on strand (0|1) */
export function backbonePoint(THREE, i, strand, o = B_DNA) {
  const a = THREE.MathUtils.degToRad(i * o.twist + (strand ? o.minorOffset : 0));
  return new THREE.Vector3(Math.cos(a) * o.radius, i * o.rise, Math.sin(a) * o.radius);
}

/* buildHelix(THREE, seq, opts) -> THREE.Group
   opts: radius, rise, twist, style('ball'|'stick'|'ladder'|'spacefill'),
         backbone(bool), backboneColor, center(bool), labels(bool), pairGap */
export function buildHelix(THREE, seq, opts = {}) {
  const o = { ...B_DNA, ...opts };
  const style = opts.style || 'ball';
  const n = seq.length;
  const g = new THREE.Group();
  const pairs = [];

  /* --- backbones as tubes through the phosphate positions --- */
  if (opts.backbone !== false) {
    for (const s of [0, 1]) {
      const pts = [];
      for (let i = 0; i < n; i += 1) pts.push(backbonePoint(THREE, i, s, o));
      if (pts.length > 1) {
        const curve = new THREE.CatmullRomCurve3(pts);
        const tube = new THREE.Mesh(
          new THREE.TubeGeometry(curve, Math.max(8, n * 4), opts.backboneRadius ?? 0.42, 10, false),
          mat(s ? (opts.backboneColor2 ?? 0x2b6f8f) : (opts.backboneColor ?? 0x2ee6c2), { rough: 0.3, metal: 0.25 })
        );
        tube.userData.role = 'backbone';
        tube.userData.strand = s;
        g.add(tube);
      }
    }
  }

  /* --- base pairs --- */
  const sphereGeo = new THREE.SphereGeometry(1, 18, 14);
  const stickGeo = new THREE.CylinderGeometry(1, 1, 1, 10, 1, false);
  const up = new THREE.Vector3(0, 1, 0);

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
      // flat rungs: one cylinder per half, meeting in the middle
      [[p1, t1, b1], [p2, t2, b2]].forEach(([from, to, base]) => {
        const dir = new THREE.Vector3().subVectors(to, from);
        const m = new THREE.Mesh(stickGeo, mat(BASE_COLOR[base] || PAL.N, { rough: 0.45 }));
        m.scale.set(0.26, dir.length(), 0.26);
        m.position.copy(from).add(to).multiplyScalar(0.5);
        m.quaternion.setFromUnitVectors(up, dir.clone().normalize());
        m.userData = { i, base, role: 'base' };
        pair.add(m);
      });
    } else {
      [[t1, b1, p1], [t2, b2, p2]].forEach(([at, base, from]) => {
        const m = new THREE.Mesh(sphereGeo, mat(BASE_COLOR[base] || PAL.N, { rough: 0.34 }));
        m.position.copy(at);
        m.scale.setScalar(r * (base === 'A' || base === 'G' ? 1.12 : 0.95)); // purines are bigger
        m.userData = { i, base, role: 'base' };
        pair.add(m);
        if (style !== 'spacefill') {
          const dir = new THREE.Vector3().subVectors(at, from);
          const stick = new THREE.Mesh(stickGeo, mat(0x4a5a68, { rough: 0.5 }));
          stick.scale.set(0.16, dir.length(), 0.16);
          stick.position.copy(from).add(at).multiplyScalar(0.5);
          stick.quaternion.setFromUnitVectors(up, dir.clone().normalize());
          stick.userData = { i, role: 'glyco' };
          pair.add(stick);
        }
      });
      if (style !== 'spacefill') {
        // hydrogen bonds: 2 for A–T, 3 for G–C
        const nh = (b1 === 'G' || b1 === 'C') ? 3 : 2;
        const axis = new THREE.Vector3().subVectors(t2, t1);
        const perp = new THREE.Vector3(0, 1, 0).cross(axis).normalize().multiplyScalar(0.3);
        for (let k = 0; k < nh; k++) {
          const off = perp.clone().multiplyScalar(k - (nh - 1) / 2);
          const a = t1.clone().add(off), b = t2.clone().add(off);
          const dir = new THREE.Vector3().subVectors(b, a);
          const hb = new THREE.Mesh(stickGeo, mat(0xcfe6ff, { rough: 0.9, transparent: true, opacity: 0.45 }));
          hb.scale.set(0.055, dir.length(), 0.055);
          hb.position.copy(a).add(b).multiplyScalar(0.5);
          hb.quaternion.setFromUnitVectors(up, dir.clone().normalize());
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
  const make = (offset, color) => {
    const pts = [];
    for (let i = 0; i < n; i += 0.5) {
      const a = THREE.MathUtils.degToRad(i * o.twist + offset);
      pts.push(new THREE.Vector3(Math.cos(a) * (o.radius + 0.9), i * o.rise, Math.sin(a) * (o.radius + 0.9)));
    }
    const curve = new THREE.CatmullRomCurve3(pts);
    const m = new THREE.Mesh(new THREE.TubeGeometry(curve, n * 6, 0.9, 8, false),
      mat(color, { transparent: true, opacity: 0.22, rough: 0.9 }));
    return m;
  };
  group.add(make(o.minorOffset / 2 + 180, 0x7aa2ff)); // wide face = major groove
  group.add(make(o.minorOffset / 2, 0xff4fa3));
  return group;
}
