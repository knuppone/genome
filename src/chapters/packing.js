import {
  el, fig, makeViewer, fitView, slider, segmented, toggle, readout, canvas2d, quiz,
  mat, label, rng, showcase, contactShadow, PAL, THREE
} from '../kit.js';
import { buildHelix } from '../lib/helix.js';

/* ---------------------------------------------------------------------------
   Geometry helpers. Throughout this chapter 1 world unit = 1 nanometre,
   except in the "bare duplex" level, where the shared helix builder uses
   its own scale (1 unit ≈ 3 Å) and the group is scaled to match.
--------------------------------------------------------------------------- */

/* ---------------------------------------------------------------------------
   Opening showcase: the nucleus, cut open.

   Every chromosome is a self-avoiding walk confined to its own territory, with
   territory volume scaled to that chromosome's real length in megabases. It is a
   model, not data — but the thing it is showing (that chromosomes occupy separate
   territories rather than mixing) is one of the firmest results in nuclear biology.
--------------------------------------------------------------------------- */

/* Mb per chromosome, GRCh38, chromosomes 1–22 then X. */
const CHR_MB = [248, 242, 198, 190, 181, 171, 159, 145, 138, 134, 135, 133,
  114, 107, 102, 90, 83, 80, 59, 64, 47, 51, 156];

const TERRITORY_COL = [
  '#2ee6c2', '#7aa2ff', '#ff4fa3', '#ffb02e', '#c678ff', '#35c46a', '#ff7a5e',
  '#4fd8e8', '#b4d33a', '#ff5e8f', '#6fb5ff', '#f0a6ff', '#59e0a8', '#ffd166',
  '#8f7aff', '#ff9ec4', '#3fc9a7', '#9ec9ff', '#e86ab0', '#ffc48a', '#7ee0c4',
  '#a88bff', '#5fb0ff'
];

/* Lay the territories out with a Fibonacci sphere so they are evenly spread,
   then pull the gene-poor big ones outward: large, gene-poor chromosomes really
   do sit nearer the nuclear periphery, small gene-rich ones nearer the middle. */
function territorySites(THREE, R) {
  const n = CHR_MB.length;
  const gold = Math.PI * (3 - Math.sqrt(5));
  const maxMb = Math.max(...CHR_MB);
  return CHR_MB.map((mb, i) => {
    const y = 1 - (i / (n - 1)) * 2;
    const rad = Math.sqrt(Math.max(0, 1 - y * y));
    const th = gold * i;
    const dir = new THREE.Vector3(Math.cos(th) * rad, y, Math.sin(th) * rad);
    const peripheral = 0.34 + 0.30 * (mb / maxMb);     // big → further out
    return {
      i, mb,
      centre: dir.multiplyScalar(R * peripheral),
      radius: R * (0.17 + 0.13 * (mb / maxMb)),
      color: TERRITORY_COL[i % TERRITORY_COL.length]
    };
  });
}

/* A confined random walk: each step is nudged back toward the territory centre,
   which is what keeps the chain compact instead of diffusing away. */
function territoryWalk(THREE, site, rnd, steps) {
  const pts = [];
  const p = site.centre.clone();
  const dir = new THREE.Vector3(rnd() - 0.5, rnd() - 0.5, rnd() - 0.5).normalize();
  const step = site.radius * 0.33;
  for (let i = 0; i < steps; i++) {
    dir.x += (rnd() - 0.5) * 1.5;
    dir.y += (rnd() - 0.5) * 1.5;
    dir.z += (rnd() - 0.5) * 1.5;
    const out = p.clone().sub(site.centre);
    const d = out.length();
    if (d > site.radius * 0.72) dir.addScaledVector(out.normalize(), -(d / site.radius) * 1.9);
    dir.normalize();
    p.addScaledVector(dir, step);
    pts.push(p.clone());
  }
  return pts;
}

/* The envelope: a bowl, so the reader is looking into the nucleus rather than at it.
   The pores are a texture rather than geometry — at this scale they read the same
   and cost nothing. */
function envelopeTexture() {
  const cv = document.createElement('canvas');
  cv.width = 640; cv.height = 320;
  const c = cv.getContext('2d');
  c.fillStyle = '#8a95a1'; c.fillRect(0, 0, 640, 320);
  c.fillStyle = '#141a21';
  for (let i = 0; i < 520; i++) {
    const x = Math.random() * 640, y = Math.random() * 320;
    const r = 2.2 + Math.random() * 1.1;
    c.beginPath(); c.arc(x, y, r, 0, Math.PI * 2); c.fill();
  }
  const t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

const HIST = { H3: 0x7aa2ff, H4: 0x5fd3a6, H2A: 0xff4fa3, H2B: 0xffb02e };
const DNA_C = 0x2ee6c2;
const BP_NM = 0.34;

/* points of a left-handed superhelix: R = superhelical radius, pitch per turn */
function superhelix(THREE, turns, R = 4.3, pitch = 2.5, steps = 26) {
  const pts = [];
  const n = Math.max(6, Math.round(turns * steps));
  for (let i = 0; i <= n; i++) {
    const f = (i / n) * turns;                 // turns completed
    const a = -f * Math.PI * 2;                // negative = left-handed wrap
    pts.push(new THREE.Vector3(Math.cos(a) * R, (f - turns / 2) * pitch, Math.sin(a) * R));
  }
  return pts;
}

/* A rounded disc, built as a lathe so the rim is a true bevel instead of the hard
   edge of a cylinder. This is the shape of the histone core particle, and of the
   beads in the crowd levels. */
function discGeometry(THREE, r = 2.9, h = 2.4, bevel = 0.95, seg = 44) {
  const pts = [];
  const n = 7;
  pts.push(new THREE.Vector2(0.0001, -h));
  for (let i = 0; i <= n; i++) {                 // bottom rim
    const a = (i / n) * Math.PI / 2;
    pts.push(new THREE.Vector2(r - bevel + Math.sin(a) * bevel, -h + bevel - Math.cos(a) * bevel));
  }
  for (let i = 0; i <= n; i++) {                 // top rim
    const a = (i / n) * Math.PI / 2;
    pts.push(new THREE.Vector2(r - bevel + Math.cos(a) * bevel, h - bevel + Math.sin(a) * bevel));
  }
  pts.push(new THREE.Vector2(0.0001, h));
  return new THREE.LatheGeometry(pts, seg);
}

/* A tube with its ends closed off. An open tube end is the single clearest sign
   of an untouched primitive, and every DNA path in this chapter has two of them. */
function cappedTube(THREE, curve, radius, material, { tubular = 160, radial = 14, group = null } = {}) {
  const g = group || new THREE.Group();
  g.add(new THREE.Mesh(new THREE.TubeGeometry(curve, tubular, radius, radial, false), material));
  const cap = new THREE.SphereGeometry(radius, Math.max(10, radial), Math.max(8, radial - 4));
  [0, 1].forEach(t => {
    const m = new THREE.Mesh(cap, material);
    m.position.copy(curve.getPoint(t));
    g.add(m);
  });
  return g;
}

/* a nucleosome: histone octamer + wrapped DNA + optional tails, H1, unwrapping */
function buildNucleosome(THREE, { unwrap = 0, tails = true, h1 = false, detail = 'high' } = {}) {
  const g = new THREE.Group();
  const turns = 1.65 * (1 - unwrap) + 0.25 * unwrap;   // 1.65 → 0.25 turns
  const R = 4.3, pitch = 2.5;
  const pts = superhelix(THREE, turns, R, pitch, detail === 'high' ? 26 : 10);

  /* DNA released from the core leaves as straight linkers, so total contour
     length stays constant: 147 bp of core DNA + 2 × 25 bp of linker. */
  const arcPerTurn = Math.sqrt((2 * Math.PI * R) ** 2 + pitch ** 2);
  const freed = (1.65 - turns) * arcPerTurn;
  /* drawn linker is kept short so the particle, not the free DNA, fills the frame */
  const linker = Math.min(9, 18 * BP_NM + freed / 2);

  const tangentAt = (a, b) => new THREE.Vector3().subVectors(a, b).normalize();
  const head = pts[0].clone().add(tangentAt(pts[0], pts[1]).multiplyScalar(linker));
  const tail = pts[pts.length - 1].clone().add(tangentAt(pts[pts.length - 1], pts[pts.length - 2]).multiplyScalar(linker));
  const path = [head, ...pts, tail];

  const hi = detail === 'high';
  /* The duplex is drawn fat and glossy: a thin matte tube reads as a diagram line,
     and the real thing is 2 nm of wet polymer. */
  const dnaMat = mat(DNA_C, { rough: 0.24, metal: 0.03, physical: true, clearcoat: 0.7 });
  const curve = new THREE.CatmullRomCurve3(path);
  const dna = cappedTube(THREE, curve, 1.25, dnaMat, { tubular: hi ? 150 : 48, radial: hi ? 14 : 8 });
  dna.traverse(o => { o.userData.role = 'dna'; });
  g.add(dna);

  /* The core particle itself: a bevelled disc, with the eight subunits moulded onto
     its faces and rim rather than floating as separate balls. */
  const core = new THREE.Mesh(discGeometry(THREE, 2.0, 1.55, 0.7, hi ? 44 : 18),
    mat(0x2f3a49, { rough: 0.26, metal: 0.04, physical: true, clearcoat: 0.9 }));
  core.userData = { role: 'core' };
  g.add(core);

  /* octamer: (H3–H4)2 tetramer in the middle, two H2A–H2B dimers above and below */
  const sph = new THREE.SphereGeometry(1, hi ? 22 : 8, hi ? 16 : 6);
  const octamer = [
    ['H3', 1.3, 0.9, 0], ['H3', -1.3, -0.9, 0], ['H4', 0.2, 0.9, 1.6], ['H4', -0.2, -0.9, -1.6],
    ['H2A', 2.0, 0.4, -1.6], ['H2A', -2.0, -0.4, 1.6], ['H2B', 0.4, 1.9, -1.4], ['H2B', -0.4, -1.9, 1.4]
  ];
  const tailCap = new THREE.SphereGeometry(0.3, 10, 8);
  octamer.forEach(([name, x, y, z]) => {
    const m = new THREE.Mesh(sph, mat(HIST[name], { rough: 0.3, metal: 0.03, physical: true, clearcoat: 0.6 }));
    m.position.set(x * 0.62, y, z * 0.62);
    m.scale.set(1.45, 1.25, 1.45);
    m.userData = { role: 'histone', name };
    g.add(m);
    if (tails) {
      const dir = new THREE.Vector3(x, y * 0.4, z).normalize();
      const t0 = dir.clone().multiplyScalar(2.4);
      const t1 = dir.clone().multiplyScalar(4.4).add(new THREE.Vector3(0, (y > 0 ? 1 : -1) * 1.5, 0));
      const t2 = dir.clone().multiplyScalar(5.9).add(new THREE.Vector3(0, (y > 0 ? 1 : -1) * 2.8, 0));
      const tc = new THREE.CatmullRomCurve3([t0, t1, t2]);
      const tMat = mat(HIST[name], { rough: 0.45, physical: true, clearcoat: 0.4 });
      const tm = new THREE.Mesh(new THREE.TubeGeometry(tc, 16, 0.3, 9, false), tMat);
      tm.userData = { role: 'tail', name };
      const tip = new THREE.Mesh(tailCap, tMat);
      tip.position.copy(t2);
      tip.userData = { role: 'tail', name };
      g.add(tm, tip);
    }
  });

  if (h1) {
    const m = new THREE.Mesh(sph, mat(0xc678ff, { rough: 0.3, physical: true, clearcoat: 0.6 }));
    m.position.set(R * 0.95, -turns * pitch / 2 - 0.6, 0);
    m.scale.set(1.9, 1.6, 1.9);
    m.userData = { role: 'histone', name: 'H1' };
    g.add(m);
  }
  g.userData = { turns, linker };
  return g;
}

/* frame the scene, then lift the camera off the equator so helical pitch reads */
function angleView(api, size, elev = 0.38, azim = 0.55, pad = 1.04) {
  fitView(api, size, size * Math.min(1.35, Math.max(1, api.camera.aspect)), pad);
  const d = api.camera.position.z;
  api.camera.position.set(
    d * Math.cos(elev) * Math.sin(azim),
    d * Math.sin(elev),
    d * Math.cos(elev) * Math.cos(azim));
  api.controls.update();
  api.setHome();
}

/* Centre a group on its own bounding box and fill the frame with it. Fitting to a
   guessed size left most of these figures at about 60% of the available height, and
   left the unwrapping nucleosome hanging out of the bottom of its stage. Returns the
   offset applied, so a figure that rebuilds its contents can keep the same framing. */
function frameGroup(api, g, { elev = 0.38, azim = 0.55, pad = 1.06, offset = null } = {}) {
  g.updateMatrixWorld(true);
  const bb = new THREE.Box3().setFromObject(g);
  if (!isFinite(bb.min.x)) return new THREE.Vector3();
  const c = offset || bb.getCenter(new THREE.Vector3());
  g.position.sub(c);
  if (offset) return offset;
  /* Solve for the distance by projecting the eight corners of the box through the
     camera that will actually be used. Estimating from the box size alone ignores
     perspective — the near end of a long object is much closer than the centre — and
     that is what was pushing the ends of the fibre out of frame. */
  g.updateMatrixWorld(true);
  const b2 = new THREE.Box3().setFromObject(g);
  const corners = [];
  for (const x of [b2.min.x, b2.max.x])
    for (const y of [b2.min.y, b2.max.y])
      for (const z of [b2.min.z, b2.max.z]) corners.push(new THREE.Vector3(x, y, z));
  const dir = new THREE.Vector3(
    Math.cos(elev) * Math.sin(azim), Math.sin(elev), Math.cos(elev) * Math.cos(azim));
  const cam = api.camera;
  api.controls.target.set(0, 0, 0);
  let d = Math.max(1e-3, b2.getSize(new THREE.Vector3()).length());
  const probe = new THREE.Vector3();
  for (let it = 0; it < 40; it++) {
    cam.position.copy(dir).multiplyScalar(d);
    cam.lookAt(0, 0, 0);
    cam.updateMatrixWorld(true);
    let m = 0;
    for (const q of corners) m = Math.max(m, Math.abs(probe.copy(q).project(cam).x), Math.abs(probe.y));
    if (!isFinite(m) || m <= 0) break;
    if (Math.abs(m - 1) < 0.004) break;
    d *= 1 + (m - 1) * 0.85;
  }
  cam.position.copy(dir).multiplyScalar(d * pad);
  cam.lookAt(0, 0, 0);
  api.controls.update();
  api.setHome();
  return c;
}

/* cheap nucleosome for crowd scenes: a disc with a DNA torus around it */
function miniNucleosome(THREE, geos, mats) {
  const g = new THREE.Group();
  const core = new THREE.Mesh(geos.core, mats.core);
  core.rotation.x = Math.PI / 2;
  const ring = new THREE.Mesh(geos.ring, mats.dna);
  ring.rotation.x = Math.PI / 2;
  g.add(core, ring);
  return g;
}

export default {
  title: 'Packing a genome',
  lede: 'Two metres of DNA has to fit inside a nucleus about six micrometres across — and stay readable. The solution is a hierarchy of folding that is also the cell\'s primary system for deciding which genes can be reached at all.',
  questions: [
    'How do 2 m of DNA fit in 6 µm?',
    'What is a nucleosome really?',
    'Is the 30 nm fibre real?',
    'Why is packing also regulation?'
  ],

  async render(root, ctx) {

    /* ===================== 0. showcase: the nucleus ====================== */
    {
      const R = 30;
      const sites = territorySites(THREE, R);
      const groups = [];
      let envTexture = null;
      let chrom = null;
      /* the scene turns slowly, so a pin anchored to a fixed local point has to be
         pushed through the group's world matrix or the label drifts off its subject */
      const atSite = i => () => chrom ? chrom.localToWorld(sites[i].centre.clone()) : sites[i].centre;
      const between = (a, b) => () => chrom
        ? chrom.localToWorld(sites[a].centre.clone().lerp(sites[b].centre, 0.5))
        : sites[a].centre;

      const sc = showcase(ctx, {
        kicker: 'Where all of this ends up',
        title: 'Two metres of DNA, folded into a sphere six microns across',
        lede: 'Before the levels of packing, the result. This is a nucleus cut open: every chromosome is a separate chain, confined to its own patch of space. Scroll to move through it.',
        viewer: {
          camera: [0, 22, 84], target: [0, -2, 0], envTint: 'cool',
          dof: { aperture: 0.00042, maxblur: 0.0038 }, bloom: { strength: 0.13, threshold: 1.9 },
          minDistance: 24, maxDistance: 220,
          build(api) {
            const rnd = rng(90210);

            /* chromosomes */
            chrom = new THREE.Group();
            sites.forEach(site => {
              const steps = Math.round(26 + site.mb / 9);
              const pts = territoryWalk(THREE, site, rnd, steps);
              const curve = new THREE.CatmullRomCurve3(pts, false, 'centripetal', 0.5);
              const geo = new THREE.TubeGeometry(curve, steps * 4, R * 0.026, 7, false);
              /* standard rather than physical: twenty-three of these fill the frame, and a
                 clearcoat lobe on each costs more frame time than it returns */
              const m = new THREE.Mesh(geo, mat(site.color, { rough: 0.26, metal: 0.05, env: 1.35 }));
              m.userData.site = site;
              chrom.add(m);
              groups.push(m);
            });
            api.scene.add(chrom);

            /* the envelope, opened toward the camera */
            envTexture = envelopeTexture();
            const shell = new THREE.Mesh(
              // the lower part of a sphere: a bowl open toward the viewer, so the
              // chromosomes inside it are the subject and the envelope is the frame
              // a sphere with a quarter wedge taken out of the front and the crown
              // removed. three's phi runs from -X at 0 through +Z at a half turn, so a
              // gap centred on the camera means starting the surface three quarters round.
              new THREE.SphereGeometry(R * 1.15, 72, 44, Math.PI * 0.75, Math.PI * 1.5, Math.PI * 0.18, Math.PI * 0.82),
              /* Phong, not physical: this surface covers most of the frame, and the
                 image-based lighting in the standard shader is sampled per fragment —
                 on a software rasteriser it was costing more frame time than the
                 twenty-three chromosomes in front of it put together. */
              new THREE.MeshPhongMaterial({
                color: 0x39424e, map: envTexture, specular: 0x202830, shininess: 18,
                side: THREE.BackSide
              })
            );
            shell.position.y = 0;
            shell.rotation.set(0, 0, 0.06);
            shell.userData.noShadow = true;
            api.scene.add(shell);

            const sh = contactShadow(R * 2.0, { opacity: 0.45 });
            sh.position.y = -R * 1.3;
            api.scene.add(sh);
            fitView(api, R * 2.5, R * 2.5, 1.0);
          }
        },
        steps: [
          {
            title: 'One chain per chromosome',
            body: 'Twenty-three chains here, one per human chromosome, each drawn with a volume proportional to its real length in megabases. Chromosome 1 is about 248 Mb; chromosome 21 about 47 Mb. In a diploid cell there are two of each.',
            camera: [0, 22, 84], target: [0, -2, 0],
            pins: () => [
              { at: atSite(0), label: 'Chromosome 1', detail: '248 Mb · ~8% of the genome', tone: '1' },
              { at: atSite(20), label: 'Chromosome 21', detail: '47 Mb · the smallest', tone: '4' }
            ]
          },
          {
            title: 'They do not mix',
            body: 'Chromosomes are not a tangle. Each occupies its own <strong>territory</strong> — a roughly convex patch of nuclear volume that overlaps its neighbours only at the edges. Paint two chromosomes in different colours in a real nucleus and you see exactly this: two blobs, touching but distinct.',
            camera: [40, 22, 70], target: [0, -2, 0],
            pins: () => [
              { at: atSite(4), label: 'A territory', detail: 'one chromosome, one patch', tone: '3' },
              { at: between(4, 11), label: 'The interface', detail: 'where neighbours meet and loops can cross', tone: '2' }
            ]
          },
          {
            title: 'Position is not random',
            body: 'Gene-poor chromosomes sit nearer the nuclear envelope, gene-rich ones nearer the middle — a tendency, not a rule, and it varies by cell type. The lamina at the periphery is a repressive environment, which is why where a gene sits is part of whether it is read at all.',
            camera: [-34, 18, 74], target: [0, -2, 0],
            pins: () => [
              { at: atSite(17), label: 'Toward the centre', detail: 'small, gene-rich', tone: '1' },
              { at: atSite(3), label: 'Toward the lamina', detail: 'large, gene-poor, quieter', tone: '4' }
            ]
          },
          {
            title: 'The envelope is perforated',
            body: 'The grey shell is the nuclear envelope, and the holes in it are <strong>nuclear pore complexes</strong> — around 2,000–5,000 of them, each a ~100 MDa assembly of about thirty different proteins. Every mRNA leaving and every polymerase arriving goes through one.',
            camera: [4, -16, 80], target: [0, -8, 0],
            pins: () => [
              { at: new THREE.Vector3(0, -R * 1.22, R * 0.3), label: 'Nuclear pore complexes', detail: '~2,000–5,000 per nucleus', tone: '3' }
            ]
          }
        ]
      });
      /* the showcase's full-bleed margins at narrow widths assume it sits inside a
         .band, which is what supplies the page gutter they cancel */
      root.append(el('section', { class: 'band', style: 'padding-bottom:0' },
        el('div', { class: 'wrap' }, sc.root)));
      ctx.onCleanup(() => envTexture?.dispose());
    }

    /* ===================== 1. the scale problem ========================== */
    const s1 = el('section', { class: 'band' });
    const w1 = el('div', { class: 'wrap' });
    s1.append(w1);

    w1.append(el('div', { class: 'prose' },
      el('h2', { text: 'A packing problem with a reading requirement' }),
      el('p', { html: 'A single human diploid cell contains about <strong>2 metres</strong> of DNA, distributed over 46 chromosomes, inside a nucleus roughly <strong>6 µm</strong> in diameter. The ratio is the same as stuffing roughly 20 km of fishing line into a tennis ball. Any packing scheme would solve the volume problem; what makes chromatin interesting is the second requirement — polymerases, repair enzymes and transcription factors must still reach specific 10 bp sites, on demand, within seconds.' }),
      el('p', { html: 'Evolution\'s answer is a nested hierarchy. The levels buy very different amounts — the nucleosome only about sixfold, loop and mitotic folding three orders of magnitude between them — but each level is <strong>locally reversible</strong>: the cell can open one patch without unpacking the chromosome. That reversibility is why packing is not just architecture but the cell\'s default regulatory layer — the subject of <em>Gene regulation</em> and <em>The epigenome</em> later in the course.' })));

    /* --- figure 1: the scale ladder --- */
    const LEVELS = [
      {
        id: 'duplex', name: 'Bare duplex',
        shown: '60 bp', contour: '20 nm', compaction: '1×',
        text: 'Naked B-form DNA: 0.34 nm per base pair. At this density the genome in one cell would be a 2 m thread.'
      },
      {
        id: 'nucleosome', name: 'Nucleosome',
        shown: '147 bp + linkers', contour: '50 nm of DNA', compaction: '≈ 6×',
        text: '147 bp wrapped 1.65 left-handed turns around a histone octamer, giving a particle about 11 nm across and 5.5 nm high.'
      },
      {
        id: 'fibre', name: '10 nm fibre',
        shown: '≈ 2.4 kb', contour: '0.8 µm of DNA', compaction: '≈ 7×',
        text: 'Nucleosomes every ~200 bp — 147 wrapped plus ~50 bp of linker — giving the classic "beads on a string". Linker histone H1 clamps the entry/exit DNA.'
      },
      {
        id: 'loop', name: 'Loop domain',
        shown: '≈ 200 kb', contour: '68 µm of DNA', compaction: '≈ 1 000×',
        text: 'Cohesin extrudes the fibre into loops of tens to hundreds of kilobases, anchored at CTCF sites. This is the interphase state of most of the genome.'
      },
      {
        id: 'mitotic', name: 'Mitotic chromosome',
        shown: 'chromosome 1, 248 Mb', contour: '8.4 cm of DNA', compaction: '≈ 10 000×',
        text: 'Condensin II and I build nested loop arrays around a central scaffold, producing a ~10 µm rod — compact enough to be dragged apart by spindle fibres without tangling.'
      }
    ];

    const f1 = fig({
      title: 'The compaction ladder',
      hint: 'pick a level · drag to orbit',
      legend: [['#2ee6c2', 'DNA / chromatin fibre'], ['#7aa2ff', 'H3'], ['#5fd3a6', 'H4'], ['#ff4fa3', 'H2A'], ['#ffb02e', 'H2B'], ['#c678ff', 'cohesin / H1']],
      note: 'Each level is drawn at its own scale — the readout gives the real dimensions. Nucleosome geometry follows the crystal structure (147 bp, 1.65 turns, 11 nm particle); the loop and mitotic levels are schematic renderings of models from Hi-C and imaging, not measured coordinates.'
    });
    w1.append(f1.root);

    let level = 1;
    let levelGroup = null;
    const out1 = readout();
    f1.stage.append(el('div', { class: 'overlay' }, out1));

    const v1 = makeViewer(ctx, f1.stage, {
      autoRotate: true, autoRotateSpeed: 0.8,
      /* the chromatin teal sits above the bloom threshold at the default exposure,
         and a glowing halo round every tube loses the moulded look */
      exposure: 1.2, bloom: { strength: 0.13, threshold: 1.9 },
      build(api) { setLevel(api, level); }
    });

    function clearGroup(api) {
      if (!levelGroup) return;
      api.scene.remove(levelGroup);
      levelGroup.traverse(o => {
        o.geometry?.dispose?.();
        const m = o.material;
        if (Array.isArray(m)) m.forEach(x => x.dispose?.()); else m?.dispose?.();
      });
      levelGroup = null;
    }

    function setLevel(api, i) {
      if (!api) return;
      clearGroup(api);
      const L = LEVELS[i];
      let g, elev = 0.3;
      if (L.id === 'duplex') {
        g = new THREE.Group();
        const dup = buildHelix(THREE, 'ATGGCGCATTAGCCGTTAGCATCGGATCCGTAACGTTACGGATCAGCTAGGCATCGATTA', { style: 'ball' });
        g.add(dup);
        g.scale.setScalar(0.34 / 1.13);            // helix builder units → nm
        g.rotation.z = -Math.PI / 2;               // lay it along the wide axis of the stage
        elev = 0.22;
      } else if (L.id === 'nucleosome') {
        g = buildNucleosome(THREE, { unwrap: 0, tails: true, h1: true });
        elev = 0.8;
      } else if (L.id === 'fibre') {
        g = buildFibre(THREE);
        elev = 0.3;
      } else if (L.id === 'loop') {
        g = buildLoopDomain(THREE);
        elev = 0.16;
      } else {
        g = buildMitotic(THREE);
        elev = 0.12;
      }
      levelGroup = g;
      api.scene.add(g);
      frameGroup(api, g, { elev, azim: 0.5, pad: 1.05 });
      out1.set(`${L.name}\nDNA shown: ${L.shown}\ncontour length: ${L.contour}\nlinear compaction: ${L.compaction}`);
      lvlNote.textContent = L.text;
    }

    const lvlNote = el('p', { class: 'fig-note', style: 'border-top:1px solid var(--line);margin:0', text: LEVELS[1].text });

    const lvlSeg = segmented({
      label: 'Level', value: 'nucleosome',
      options: LEVELS.map(L => [L.id, L.name]),
      onchange: id => { level = LEVELS.findIndex(L => L.id === id); lvlSlider.set(level); setLevel(v1.api, level); }
    });
    const lvlSlider = slider({
      label: 'Zoom out', min: 0, max: 4, step: 1, value: 1,
      format: v => LEVELS[v].name,
      oninput: v => { level = v; lvlSeg.select(LEVELS[v].id); setLevel(v1.api, v); }
    });
    f1.controls.append(lvlSlider, lvlSeg,
      el('div', { class: 'ctl' }, el('span', { class: 'lab', text: 'Display' }),
        toggle({ label: 'Spin', value: true, onchange: v => { if (v1.api) v1.api.controls.autoRotate = v; } })));
    f1.root.append(lvlNote);

    /* --- builders for the crowd levels --- */
    function sharedGeos() {
      return {
        core: discGeometry(THREE, 5.4, 2.9, 1.5, 28),
        ring: new THREE.TorusGeometry(6.4, 1.5, 12, 30)
      };
    }
    function sharedMats() {
      return {
        core: mat(0x4a6fa5, { rough: 0.3, metal: 0.04, physical: true, clearcoat: 0.7 }),
        dna: mat(DNA_C, { rough: 0.24, metal: 0.03, physical: true, clearcoat: 0.7 })
      };
    }

    function buildFibre(THREE) {
      const g = new THREE.Group();
      const geos = sharedGeos(), mats = sharedMats();
      const r = rng(7);
      const n = 12, pts = [];
      for (let i = 0; i < n; i++) {
        // irregular zig-zag: nucleosomes alternate sides of a meandering axis
        const x = (i - (n - 1) / 2) * 13;
        const y = (i % 2 ? 1 : -1) * 9 + (r() - 0.5) * 5;
        const z = (r() - 0.5) * 12;
        const p = new THREE.Vector3(x, y, z);
        pts.push(p);
        const nuc = miniNucleosome(THREE, geos, mats);
        nuc.position.copy(p);
        nuc.rotation.set(r() * 3, r() * 3, r() * 3);
        g.add(nuc);
      }
      const curve = new THREE.CatmullRomCurve3(pts);
      g.add(cappedTube(THREE, curve, 1.6, mats.dna, { tubular: 150, radial: 12 }));
      const lab = label('≈ 10 nm fibre — irregular in vivo, not a tidy solenoid', { color: PAL.ink2, size: 5.5 });
      lab.position.set(0, 30, 0);
      g.add(lab);
      return g;
    }

    function buildLoopDomain(THREE) {
      const g = new THREE.Group();
      const fibreMat = mat(DNA_C, { rough: 0.26, metal: 0.04, physical: true, clearcoat: 0.65 });
      const r = rng(11);
      /* three loops of chromatin emerging from one anchor */
      const anchor = new THREE.Vector3(0, -72, 0);
      for (let k = 0; k < 3; k++) {
        const pts = [anchor.clone()];
        const spread = 38 + k * 13;
        const top = 90 + k * 22;
        for (let i = 1; i < 9; i++) {
          const f = i / 9;
          pts.push(new THREE.Vector3(
            Math.sin(f * Math.PI) * spread * (k % 2 ? 1 : -1) + (r() - 0.5) * 22,
            -72 + Math.sin(f * Math.PI) * top + f * 18,
            Math.cos(f * Math.PI * 1.4) * spread * 0.7 + (r() - 0.5) * 22));
        }
        pts.push(anchor.clone().add(new THREE.Vector3(5, 0, 5)));
        const curve = new THREE.CatmullRomCurve3(pts, true);
        g.add(new THREE.Mesh(new THREE.TubeGeometry(curve, 180, 6.0, 12, true), fibreMat));
      }
      /* cohesin ring at the base, holding the two anchors together */
      const ring = new THREE.Mesh(new THREE.TorusGeometry(16, 4.2, 16, 48),
        mat(0xc678ff, { rough: 0.28, metal: 0.04, physical: true, clearcoat: 0.8 }));
      ring.position.copy(anchor);
      ring.rotation.x = Math.PI / 2.2;
      g.add(ring);
      const l1 = label('cohesin ring at the CTCF anchors', { color: '#c678ff', size: 9 });
      l1.position.set(0, -92, 0); g.add(l1);
      const l2 = label('≈ 200 kb loop', { color: PAL.ink2, size: 11 });
      l2.position.set(0, 74, 0); g.add(l2);
      return g;
    }

    function buildMitotic(THREE) {
      const g = new THREE.Group();
      const loopMat = mat(0x2ee6c2, { rough: 0.26, metal: 0.04, physical: true, clearcoat: 0.7 });
      const axisMat = mat(0xff4fa3, { rough: 0.3, metal: 0.04, physical: true, clearcoat: 0.7 });
      /* a closed torus, not an arc: an arc of tube leaves two open ends per loop,
         and there are a hundred of them */
      const loopGeo = new THREE.TorusGeometry(26, 5.4, 9, 24);
      for (const side of [-1, 1]) {
        const chromatid = new THREE.Group();
        const H = 460, N = 54;
        for (let i = 0; i < N; i++) {
          const f = i / (N - 1);
          const y = (f - 0.5) * H;
          const pinch = Math.abs(f - 0.38) < 0.045 ? 0.35 : 1;   // centromeric constriction
          const a = f * Math.PI * 7.5;
          const loop = new THREE.Mesh(loopGeo, loopMat);
          loop.position.set(0, y, 0);
          loop.rotation.y = a;
          loop.rotation.z = Math.PI / 2;
          loop.scale.setScalar(pinch);
          chromatid.add(loop);
        }
        const axis = new THREE.Mesh(new THREE.CapsuleGeometry(6, H, 8, 20), axisMat);
        chromatid.add(axis);
        chromatid.position.x = side * 34;
        g.add(chromatid);
      }
      const l = label('two sister chromatids · condensin loop arrays', { color: PAL.ink2, size: 30 });
      l.position.set(0, 275, 0);
      g.add(l);
      return g;
    }

    /* ===================== 2. the nucleosome ============================= */
    const s2 = el('section', { class: 'band', style: 'padding-top:0' });
    const w2 = el('div', { class: 'wrap' });
    s2.append(w2);

    w2.append(el('div', { class: 'prose' },
      el('h2', { text: 'The nucleosome is the unit that matters' }),
      el('p', { html: 'The first level of packing is also the most consequential. An octamer of histone proteins — two copies each of <strong>H2A, H2B, H3 and H4</strong> — forms a wedge-shaped disc, and 147 bp of DNA wraps 1.65 left-handed turns around it. Contact is made every ten base pairs, where the minor groove faces the core, through more than a hundred mostly electrostatic interactions between the positively charged histones and the DNA backbone.' }),
      el('p', { html: 'Two consequences follow. First, DNA on a nucleosome is <strong>bent sharply</strong> — a radius of curvature far below DNA\'s natural persistence length of ~50 nm — so sequences that bend easily (periodic AA/TT/TA dinucleotides every 10 bp) are favoured positions. Second, DNA on the core is <strong>occluded</strong>: most transcription factors cannot bind their motif while it faces the histone surface. The nucleosome is therefore the ground state of repression, and gene activation usually begins by moving or evicting one.' })));

    const f2 = fig({
      title: 'One nucleosome, unwrapping',
      hint: 'orbit · drag the unwrap slider',
      legend: [['#2ee6c2', 'DNA (and H4)'], ['#7aa2ff', 'H3'], ['#ff4fa3', 'H2A'], ['#ffb02e', 'H2B'], ['#c678ff', 'linker histone H1']],
      note: 'Octamer subunits are drawn as lobes moulded onto a disc-shaped core, in approximately their crystallographic arrangement — (H3–H4)₂ tetramer in the middle, H2A–H2B dimers at the faces — not as real protein surfaces. Wrap length here is 1.65 turns of a 4.3 nm superhelix; the real particle holds 147 bp over that path. Released DNA is drawn truncated so the particle stays in frame — in reality it continues as linker into the next nucleosome.'
    });
    w2.append(f2.root);

    let unwrap = 0, showTails = true, showH1 = true, nucGroup = null, framedNuc = false, nucOffset = null;
    const out2 = readout();
    f2.stage.append(el('div', { class: 'overlay' }, out2));

    const v2 = makeViewer(ctx, f2.stage, {
      autoRotate: true, autoRotateSpeed: 0.7,
      exposure: 1.2, bloom: { strength: 0.13, threshold: 1.9 },
      build(api) {
        rebuildNuc(api);
        api.hover(() => nucGroup ? nucGroup.children : [], hit => {
          const d = hit.object.userData;
          if (d.role === 'histone') return d.name === 'H1' ? 'Linker histone H1\nclamps entry and exit DNA' : `Histone ${d.name}\npart of the octamer core`;
          if (d.role === 'tail') return `${d.name} tail\nunstructured, protrudes between DNA gyres —\nthis is what carries acetylation and methylation marks`;
          if (d.role === 'dna') return '147 bp of DNA\nminor groove faces the core every ~10 bp';
          if (d.role === 'core') return 'Histone octamer core\na wedge-shaped disc ~6.5 nm across,\n11 nm with the DNA wrapped on it';
          return null;
        });
      }
    });

    function rebuildNuc(api) {
      if (!api) return;
      if (nucGroup) {
        api.scene.remove(nucGroup);
        nucGroup.traverse(o => { o.geometry?.dispose?.(); const m = o.material; Array.isArray(m) ? m.forEach(x => x.dispose?.()) : m?.dispose?.(); });
      }
      nucGroup = buildNucleosome(THREE, { unwrap, tails: showTails, h1: showH1 });
      api.scene.add(nucGroup);
      if (!framedNuc) { nucOffset = frameGroup(api, nucGroup, { elev: 0.8, azim: 0.35, pad: 1.05 }); framedNuc = true; }
      else frameGroup(api, nucGroup, { offset: nucOffset });
      const bpOn = Math.round(147 * (nucGroup.userData.turns / 1.65));
      const state = unwrap < 0.12 ? 'fully wrapped — site occluded'
        : unwrap < 0.45 ? 'outer turn breathing — spontaneous, happens constantly'
          : unwrap < 0.8 ? 'past the dyad — needs a remodeller or a pioneer factor'
            : 'effectively evicted — H2A–H2B dimers would leave first';
      out2.set(`DNA on the core: ~${bpOn} bp\nexposed: ~${147 - bpOn} bp\n${state}`);
    }

    f2.controls.append(
      slider({
        label: 'Unwrap', min: 0, max: 1, step: 0.02, value: 0,
        format: v => (v * 100).toFixed(0) + '%',
        oninput: v => { unwrap = v; rebuildNuc(v2.api); }
      }),
      el('div', { class: 'ctl' }, el('span', { class: 'lab', text: 'Show' }),
        toggle({ label: 'Histone tails', value: true, onchange: v => { showTails = v; rebuildNuc(v2.api); } }),
        toggle({ label: 'Linker histone H1', value: true, onchange: v => { showH1 = v; rebuildNuc(v2.api); } })));

    w2.append(el('div', { class: 'prose' },
      el('h3', { text: 'Breathing, remodelling, eviction' }),
      el('p', { html: 'Nucleosomes are not static. The outer ~25 bp at each end peel off and re-bind spontaneously many times a second — <strong>site exposure</strong> or breathing — which is why a motif near the edge of a nucleosome is much more accessible than one at the dyad in the middle. Getting past the dyad takes work: ATP-dependent <strong>remodellers</strong> (SWI/SNF, ISWI, CHD, INO80 families) slide, eject or exchange nucleosomes, and <strong>pioneer factors</strong> such as FOXA1 and SOX2 can bind their motif on nucleosomal DNA and recruit that machinery.' }),
      el('p', { html: 'The protruding histone tails are the chemical substrate for the marks covered in <em>The epigenome</em> — acetylation loosens the DNA–histone grip and recruits readers, methylation does not change the charge but creates binding sites. Note what this means for sequence models: the same 10 bp motif can be functional in one cell type and invisible in another, with no change in sequence. Any model that predicts regulation from sequence alone has to infer that context.' })));

    /* ============== 3. occupancy track (2D) + scale cards ================ */
    const s3 = el('section', { class: 'band', style: 'padding-top:0' });
    const w3 = el('div', { class: 'wrap' });
    s3.append(w3);

    const f3 = fig({
      title: 'Nucleosome occupancy across a promoter',
      hint: 'move the remodeller slider',
      aspect: '16/7',
      note: 'Simulated occupancy in the style of an MNase-seq track, generated deterministically for this figure — illustrative, not measured data. The pattern it reproduces is real and highly reproducible: a nucleosome-depleted region just upstream of the transcription start site, a strongly positioned +1 nucleosome, and a downstream array whose phasing decays with distance.'
    });
    w3.append(f3.root);

    let activity = 0.6, tfBound = true;
    const c3 = canvas2d(ctx, f3.stage, (c, w, h) => drawOccupancy(c, w, h));
    f3.controls.append(
      slider({
        label: 'Remodeller activity', min: 0, max: 1, step: 0.02, value: 0.6,
        format: v => v < 0.2 ? 'closed' : v < 0.65 ? 'moderate' : 'high',
        oninput: v => { activity = v; c3.render(); }
      }),
      el('div', { class: 'ctl' }, el('span', { class: 'lab', text: 'Overlay' }),
        toggle({ label: 'Transcription factor site', value: true, onchange: v => { tfBound = v; c3.render(); } })));

    function drawOccupancy(c, w, h) {
      const pad = { l: 46, r: 16, t: 20, b: 36 };
      const W = w - pad.l - pad.r, H = h - pad.t - pad.b;
      const bpMin = -600, bpMax = 1200;
      const X = bp => pad.l + ((bp - bpMin) / (bpMax - bpMin)) * W;
      const Y = v => pad.t + H * (1 - v);
      const ndrWidth = 90 + activity * 160;      // remodellers widen the depleted region
      const occ = bp => {
        let v = 0.12;
        for (let k = -3; k <= 7; k++) {
          if (k === 0) continue;
          const centre = k > 0 ? ndrWidth / 2 + (k - 0.5) * 190 : -ndrWidth / 2 + (k + 0.5) * 190;
          const phase = k > 0 ? Math.exp(-(k - 1) / 4.5) : Math.exp(k / 1.6) * 0.8;
          const amp = (k === 1 ? 0.92 : 0.42 + 0.46 * phase) * (1 - 0.18 * activity * (k > 1 ? 1 : 0));
          v += amp * Math.exp(-((bp - centre) ** 2) / (2 * 62 ** 2));
        }
        return Math.min(1, v);
      };
      /* grid + axis */
      c.strokeStyle = '#1e2832'; c.lineWidth = 1;
      c.font = "500 11px 'IBM Plex Mono', monospace"; c.fillStyle = PAL.ink3;
      c.textAlign = 'center'; c.textBaseline = 'top';
      for (let bp = bpMin; bp <= bpMax; bp += 300) {
        c.beginPath(); c.moveTo(X(bp), pad.t); c.lineTo(X(bp), pad.t + H); c.stroke();
        c.fillText((bp > 0 ? '+' : '') + bp, X(bp), pad.t + H + 8);
      }
      c.fillText('position relative to transcription start site (bp)', pad.l + W / 2, h - 14);
      /* filled occupancy curve */
      c.beginPath();
      c.moveTo(X(bpMin), Y(0));
      for (let bp = bpMin; bp <= bpMax; bp += 6) c.lineTo(X(bp), Y(occ(bp)));
      c.lineTo(X(bpMax), Y(0)); c.closePath();
      const grad = c.createLinearGradient(0, pad.t, 0, pad.t + H);
      grad.addColorStop(0, 'rgba(46,230,194,.55)'); grad.addColorStop(1, 'rgba(46,230,194,.06)');
      c.fillStyle = grad; c.fill();
      c.strokeStyle = PAL.accent; c.lineWidth = 2;
      c.beginPath();
      for (let bp = bpMin; bp <= bpMax; bp += 6) { const x = X(bp), y = Y(occ(bp)); bp === bpMin ? c.moveTo(x, y) : c.lineTo(x, y); }
      c.stroke();
      /* TSS marker and NDR span */
      c.strokeStyle = PAL.accent2; c.setLineDash([4, 4]); c.lineWidth = 1.6;
      c.beginPath(); c.moveTo(X(0), pad.t); c.lineTo(X(0), pad.t + H); c.stroke(); c.setLineDash([]);
      c.fillStyle = PAL.accent2; c.textAlign = 'left';
      c.fillText('TSS', X(0) + 6, pad.t + 2);
      c.strokeStyle = PAL.warn; c.lineWidth = 2;
      c.beginPath(); c.moveTo(X(-ndrWidth / 2), Y(0.06)); c.lineTo(X(ndrWidth / 2), Y(0.06)); c.stroke();
      c.fillStyle = PAL.warn; c.textAlign = 'center';
      c.fillText(`nucleosome-depleted region ≈ ${Math.round(ndrWidth)} bp`, X(0), Y(0.06) - 26);
      /* a TF motif that is only reachable when the NDR is wide enough */
      if (tfBound) {
        const motif = -70;
        const covered = occ(motif) > 0.45;
        c.fillStyle = covered ? PAL.ink3 : PAL.accent3;
        c.beginPath(); c.arc(X(motif), Y(occ(motif)) - 14, 6, 0, 7); c.fill();
        c.textAlign = 'center'; c.font = "500 11px 'IBM Plex Mono', monospace";
        c.fillText(covered ? 'motif buried' : 'motif accessible', X(motif), Y(occ(motif)) - 36);
      }
      /* y axis */
      c.save(); c.translate(14, pad.t + H / 2); c.rotate(-Math.PI / 2);
      c.fillStyle = PAL.ink3; c.textAlign = 'center'; c.textBaseline = 'middle';
      c.fillText('nucleosome occupancy', 0, 0); c.restore();
    }

    w3.append(el('div', { class: 'grid', style: 'margin:22px 0 4px' },
      card('147 bp', 'per nucleosome', 'Plus ~50 bp of linker: the repeat length is about 200 bp, so a diploid genome carries roughly 30 million nucleosomes.'),
      card('≈ 6 µm', 'nuclear diameter', 'Holding 2 m of DNA. Chromosomes occupy distinct territories inside it rather than mixing freely.'),
      card('10⁴ ×', 'mitotic compaction', 'Chromosome 1 is 8.4 cm of DNA condensed into a ~10 µm rod so that a spindle can pull it apart intact.'),
      card('~50 nm', 'persistence length', 'DNA resists bending below this scale, which is why wrapping it round a histone needs more than a hundred contacts to hold.')));

    w3.append(el('div', { class: 'prose' },
      el('h2', { text: 'Above the nucleosome: what is actually known' }),
      el('p', { html: 'Textbooks go from the 10 nm fibre to a <strong>30 nm fibre</strong> — a regular solenoid or zig-zag — and from there to 120 nm and 300 nm fibres. Purified chromatin at low salt does form 30 nm fibres, and the structures are real. But cryo-electron tomography and super-resolution imaging of intact nuclei largely fail to find them: interphase chromatin in situ looks like an irregular, variable chain of 5–24 nm "clutches" at a range of densities. The tidy ladder above 10 nm is best treated as in-vitro behaviour, not the in-vivo state.' }),
      el('p', { html: 'What replaced it is a model built from Hi-C contact maps and live imaging: <strong>loop extrusion</strong>. Cohesin, a ring-shaped SMC complex, loads onto chromatin and reels fibre through itself, growing a loop until it is blocked — usually by CTCF bound in a convergent orientation. Condensin does the same job more aggressively in mitosis, building nested loop arrays around a central scaffold. <em>3D genome</em> covers the evidence and what the resulting structures do to gene expression.' })));

    w3.append(el('div', { class: 'callout' },
      el('h4', { text: 'Topology is a real constraint' }),
      el('p', { html: 'Because the two strands are wound around each other, every process that separates them changes the linking number of the molecule. A polymerase moving along a fixed-length domain generates positive supercoils ahead of it and negative behind, at roughly one supercoil per 10 bp transcribed. Topoisomerases cut, pass and reseal strands to relieve this — topoisomerase I nicking one strand, topoisomerase II passing a whole duplex through a break. Both are major drug targets (camptothecins, etoposide, fluoroquinolones in bacteria) precisely because a cell that cannot manage topology cannot replicate.' })));

    /* ============================== quiz ================================= */
    const s4 = el('section', { class: 'band', style: 'padding-top:0' });
    s4.append(el('div', { class: 'wrap' }, quiz(ctx, [
      {
        q: 'A transcription factor motif sits 15 bp from the edge of a positioned nucleosome; an identical motif sits at the dyad of another. Which is more likely to be bound, and why?',
        options: [
          'The dyad one — the DNA is held most stably there, so proteins bind more tightly',
          'The edge one — the outer turns spontaneously peel off and re-bind, transiently exposing the site',
          'Neither — nucleosomal DNA is completely inaccessible until a remodeller acts',
          'Both equally — nucleosomes do not affect binding, only transcription elongation'
        ],
        answer: 1,
        why: 'Nucleosomes "breathe": the terminal ~25 bp unwrap and rewrap many times a second, so edge-proximal motifs are exposed a measurable fraction of the time. Dyad-proximal sites essentially require ATP-dependent remodelling or a pioneer factor. This gradient of accessibility along a single nucleosome is one reason the same motif has different functional strength at different genomic positions.'
      },
      {
        q: 'What is the best-supported statement about the 30 nm chromatin fibre?',
        options: [
          'It is the dominant form of chromatin in interphase nuclei',
          'It does not exist in any system',
          'It forms readily from purified chromatin in vitro, but is largely absent from intact nuclei, where chromatin is irregular',
          'It only forms during mitosis, built by condensin'
        ],
        answer: 2,
        why: 'Both things are true at once: the in-vitro structures are genuine and well characterised, and cryo-ET and super-resolution imaging of intact cells mostly show irregular 5–24 nm chromatin instead. This is a good example of a textbook hierarchy that survived because it is tidy — worth remembering when a model or diagram assumes regular higher-order structure.'
      },
      {
        q: 'Why does a cell need topoisomerases at all?',
        options: [
          'To cut DNA into chromosomes before mitosis',
          'Because unwinding the duplex anywhere changes the linking number, generating supercoils that would otherwise stall replication and transcription',
          'To add nucleosomes to newly replicated DNA',
          'To join Okazaki fragments together'
        ],
        answer: 1,
        why: 'The two strands are topologically interlinked, so local unwinding has to go somewhere: polymerases generate positive supercoils ahead and negative behind, about one per 10 bp. Topoisomerases transiently break and reseal DNA to release that torsional stress — and because stalling them kills dividing cells, they are the target of several major chemotherapy and antibiotic classes.'
      }
    ])));

    root.append(s1, s2, s3, s4);
  }
};

function card(stat, title, body) {
  return el('article', { class: 'card' },
    el('span', { class: 'stat', text: stat }),
    el('h4', { text: title }),
    el('p', { text: body }));
}
