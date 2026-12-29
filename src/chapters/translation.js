import {
  el, fig, makeViewer, fitView, slider, segmented, toggle, button, readout,
  canvas2d, quiz, label, mat, rng, showcase, contactShadow,
  CODON_TABLE, AA_NAME, AA_CLASS, CLASS_COLOR, BASE_COLOR,
  PAL, THREE
} from '../kit.js';

/* ---------------------------------------------------------------------------
   The ribosome model used by the opening showcase. 1 world unit = 1 nm, so the
   assembled particle is about 30 nm across, the exit tunnel about 10 nm long,
   and the three codons under the tRNAs really are 1 nm apart.
--------------------------------------------------------------------------- */

const RIBO = {
  small: '#2ee6c2', large: '#7aa2ff', rrna: '#c678ff', tunnel: '#243448',
  tA: '#ff9a21', tP: '#f6cf6a', tE: '#8d8371', chain: '#ff7a5e', mrna: '#7f93a6'
};

/* A closed, irregular surface instead of a ball — or a pile of balls, which is
   what a subunit built from primitives looks like, and which cannot be made
   translucent without showing its own insides. One sphere, displaced by a few
   angular gaussians, stays watertight and reads as something moulded. */
function blobGeometry(THREE, radius, bumps = [], squash = [1, 1, 1], seg = 56) {
  const geo = new THREE.SphereGeometry(radius, seg, Math.round(seg * 0.66));
  const pos = geo.attributes.position;
  const v = new THREE.Vector3(), n = new THREE.Vector3();
  const bs = bumps.map(b => ({ dir: new THREE.Vector3(...b.dir).normalize(), amp: b.amp, s: b.s }));
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i);
    n.copy(v).normalize();
    let f = 1;
    for (const b of bs) {
      const d = n.angleTo(b.dir);
      f += b.amp * Math.exp(-(d * d) / (2 * b.s * b.s));
    }
    v.multiplyScalar(f);
    pos.setXYZ(i, v.x * squash[0], v.y * squash[1], v.z * squash[2]);
  }
  geo.computeVertexNormals();
  return geo;
}

/* a thick tube with both ends closed */
function cappedTube(THREE, curve, radius, material, tubular = 90, radial = 14) {
  const g = new THREE.Group();
  g.add(new THREE.Mesh(new THREE.TubeGeometry(curve, tubular, radius, radial, false), material));
  const cap = new THREE.SphereGeometry(radius, radial, Math.max(8, radial - 4));
  [0, 1].forEach(t => {
    const m = new THREE.Mesh(cap, material);
    m.position.copy(curve.getPoint(t));
    g.add(m);
  });
  return g;
}

function setOpacity(obj, o) {
  obj.traverse(c => {
    if (!c.material || Array.isArray(c.material)) return;
    c.material.transparent = o < 1;
    c.material.opacity = o;
    c.material.depthWrite = o >= 0.98;
    c.material.needsUpdate = true;
  });
}

const skin = (color, o = {}) => mat(color, { rough: 0.3, metal: 0.03, physical: true, clearcoat: 0.6, ...o });

/* E, P and A codons, 5′→3′ left to right: …GCU AAG GUG… */
const SHOW_CODONS = ['GCU', 'AAG', 'GUG'];
const SHOW_PAIR = { A: 'U', U: 'A', G: 'C', C: 'G' };
const NT = 0.42;                   // drawn spacing between bases, nm
const SITE_X = { E: -3 * NT, P: 0, A: 3 * NT };

function ribosomeModel(THREE) {
  const g = new THREE.Group();
  const P = {};                                   // named points, model space

  /* ---- 60S: body, central protuberance, L1 and P stalks, interface dimple ---- */
  const largeMat = skin(RIBO.large, { rough: 0.32, clearcoat: 0.62 });
  const large = new THREE.Mesh(blobGeometry(THREE, 9.4, [
    { dir: [0, 1, -0.35], amp: 0.42, s: 0.30 },      // central protuberance
    { dir: [-1, 0.55, 0.25], amp: 0.44, s: 0.26 },   // L1 stalk
    { dir: [1, 0.45, 0.05], amp: 0.40, s: 0.24 },    // P stalk
    { dir: [0.2, 0.9, 0.7], amp: 0.16, s: 0.35 },
    { dir: [0, -1, 0.15], amp: -0.16, s: 0.5 },      // the interface is concave
    { dir: [-0.25, -0.3, -1], amp: 0.18, s: 0.5 },
    { dir: [0.9, -0.3, 0.5], amp: 0.14, s: 0.45 }
  ], [1.16, 0.94, 1.02], 56), largeMat);
  large.position.set(0, 8.2, 0);
  g.add(large);

  /* ---- 40S: body, head, platform, toe ---- */
  const smallMat = skin(RIBO.small, { rough: 0.34, clearcoat: 0.6 });
  const small = new THREE.Mesh(blobGeometry(THREE, 7.0, [
    { dir: [0.55, 1, -0.25], amp: 0.44, s: 0.30 },   // head
    { dir: [-0.75, 0.7, 0.45], amp: 0.34, s: 0.32 }, // platform
    { dir: [-1, -0.55, 0], amp: 0.30, s: 0.30 },     // toe
    { dir: [0.6, -0.6, 0.4], amp: 0.18, s: 0.4 },
    { dir: [0, 1, 0.45], amp: -0.16, s: 0.26 },      // the neck, between head and body
    { dir: [0.1, 0.4, -1], amp: 0.16, s: 0.45 }
  ], [1.28, 0.98, 0.98], 56), smallMat);
  small.position.set(0, -8.7, 0);
  g.add(small);

  /* ---- the message, threaded through the channel between them ---- */
  const mrnaMat = skin(RIBO.mrna, { rough: 0.55, clearcoat: 0.25 });
  const mPath = new THREE.CatmullRomCurve3([
    new THREE.Vector3(-13.5, -1.7, 3.6), new THREE.Vector3(-7, -2.1, 0.9),
    new THREE.Vector3(0, -2.0, 0.1), new THREE.Vector3(7, -2.1, 0.9),
    new THREE.Vector3(13.5, -1.7, 3.6)
  ]);
  const mrna = cappedTube(THREE, mPath, 0.5, mrnaMat, 90, 12);
  g.add(mrna);

  /* the three codons in the sites, one bead per base, sitting on the message */
  const baseGeo = new THREE.SphereGeometry(0.3, 14, 11);
  const bases = new THREE.Group();
  const antis = new THREE.Group();
  ['E', 'P', 'A'].forEach((site, ci) => {
    [...SHOW_CODONS[ci]].forEach((b, bi) => {
      const x = SITE_X[site] + (bi - 1) * NT;
      const m = new THREE.Mesh(baseGeo, skin(BASE_COLOR[b], { rough: 0.22, clearcoat: 0.8 }));
      m.position.set(x, -1.18, 0.6);
      bases.add(m);
      const a = new THREE.Mesh(baseGeo, skin(BASE_COLOR[SHOW_PAIR[b]], { rough: 0.22, clearcoat: 0.8 }));
      a.position.set(x, -0.48, 0.6);
      antis.add(a);
    });
  });
  g.add(bases, antis);
  P.codonA = new THREE.Vector3(SITE_X.A, -1.18, 0.6);
  P.decoding = new THREE.Vector3(SITE_X.A, -0.48, 0.9);
  P.mrnaIn = new THREE.Vector3(11.5, -1.8, 2.8);

  /* ---- three tRNAs: anticodon in the channel, elbow fanned out, CCA at the PTC ---- */
  const PTC = new THREE.Vector3(0, 4.4, -2.0);
  P.ptc = PTC.clone();
  const tCol = { E: RIBO.tE, P: RIBO.tP, A: RIBO.tA };
  const tRNA = {};
  ['E', 'P', 'A'].forEach(site => {
    const s = site === 'E' ? -1 : site === 'A' ? 1 : 0;
    const x0 = SITE_X[site];
    const pts = [
      new THREE.Vector3(x0, 0.75, 0.1),
      new THREE.Vector3(x0 + s * 1.1, 2.2, -0.5),
      new THREE.Vector3(x0 + s * 4.6, 6.2, -1.4),
      new THREE.Vector3(x0 + s * 3.0, 7.4, -3.4),
      new THREE.Vector3(x0 + s * 0.9, 5.2, -2.6)
    ];
    const curve = new THREE.CatmullRomCurve3(pts);
    const m = skin(tCol[site], { rough: 0.3, clearcoat: 0.6 });
    const t = cappedTube(THREE, curve, 0.95, m, 48, 12);
    g.add(t);
    tRNA[site] = t;
    P['elbow' + site] = pts[2].clone();
    P['cca' + site] = pts[4].clone();
    if (site !== 'E') {                              // E-site tRNA has given up its cargo
      const aa = new THREE.Mesh(new THREE.SphereGeometry(0.62, 20, 16),
        skin(RIBO.chain, { rough: 0.25, clearcoat: 0.8 }));
      aa.position.copy(pts[4]).add(new THREE.Vector3(s * 0.2, -0.5, 0.2));
      g.add(aa);
    }
  });

  /* ---- the peptidyl transferase centre: rRNA, not protein ---- */
  const ptcMat = skin(RIBO.rrna, { rough: 0.22, clearcoat: 0.85, emissive: 0xc678ff, emissiveIntensity: 0.22 });
  const ptcCoil = [];
  for (let i = 0; i <= 60; i++) {
    const t = i / 60, a = t * Math.PI * 4.2;
    ptcCoil.push(new THREE.Vector3(
      PTC.x + Math.cos(a) * (1.9 - t * 0.5),
      PTC.y - 1.1 + t * 2.4,
      PTC.z + Math.sin(a) * (1.9 - t * 0.5)));
  }
  const ptc = cappedTube(THREE, new THREE.CatmullRomCurve3(ptcCoil), 0.5, ptcMat, 100, 10);
  g.add(ptc);

  /* ---- exit tunnel: ~10 nm from the PTC to the back of the 60S ---- */
  const tunnelPath = new THREE.CatmullRomCurve3([
    PTC.clone().add(new THREE.Vector3(0, 0.4, -0.3)),
    new THREE.Vector3(0.9, 7.2, -4.6),
    new THREE.Vector3(0.2, 10.4, -7.4),
    new THREE.Vector3(-1.0, 13.0, -9.4)
  ]);
  const tunnel = new THREE.Mesh(
    new THREE.TubeGeometry(tunnelPath, 64, 1.05, 12, true),
    mat(RIBO.tunnel, { rough: 0.5, physical: true, clearcoat: 0.3, transparent: true, opacity: 0.85 }));
  g.add(tunnel);
  P.tunnelMouth = new THREE.Vector3(-1.0, 13.0, -9.4);
  P.tunnelMid = new THREE.Vector3(0.4, 9.0, -6.2);

  /* the nascent chain: inside the tunnel, then folding away outside it */
  const chainPath = new THREE.CatmullRomCurve3([
    PTC.clone(),
    new THREE.Vector3(0.9, 7.2, -4.6),
    new THREE.Vector3(0.2, 10.4, -7.4),
    new THREE.Vector3(-1.1, 13.4, -9.8),
    new THREE.Vector3(-2.6, 15.6, -12.4),
    new THREE.Vector3(-1.2, 17.6, -15.0),
    new THREE.Vector3(1.4, 18.2, -17.4)
  ]);
  const chainMat = skin(RIBO.chain, { rough: 0.26, clearcoat: 0.7 });
  const chain = new THREE.Group();
  const beadGeo = new THREE.SphereGeometry(0.56, 14, 11);
  const NB = 26;
  for (let i = 0; i < NB; i++) {
    const b = new THREE.Mesh(beadGeo, chainMat);
    b.position.copy(chainPath.getPoint(i / (NB - 1)));
    chain.add(b);
  }
  g.add(chain);
  P.chainOut = new THREE.Vector3(-1.5, 17.0, -14.0);
  P.largeFace = new THREE.Vector3(-7.5, 13.5, 4.0);
  P.smallFace = new THREE.Vector3(-6.5, -13.0, 4.0);

  return { group: g, parts: { large, small, mrna, bases, antis, tRNA, ptc, tunnel, chain }, P };
}

const rna = s => s.replace(/T/g, 'U');
const aaColor = aa => aa === '*' ? '#e8eef4' : (CLASS_COLOR[AA_CLASS[aa]] || PAL.ink3);
const pairOf = { A: 'U', U: 'A', G: 'C', C: 'G' };
const anticodon = codon => [...rna(codon)].map(b => pairOf[b]).join('');

const MESSAGES = {
  flag: { name: 'FLAG epitope', seq: 'GCCACCATGGACTACAAAGACGATGACGATAAAGGCTCCTAA' },
  model: { name: 'Model peptide', seq: 'GCCACCATGGCTAAGCTGGTTTCTGGCTTCAACGAAACCCGTTGGTAA' },
  rare: { name: 'Rare-codon run', seq: 'GCCACCATGGCTCGACGACGAAGGAGACTGAAGGTTTCCTAA' }
};
/* the low-frequency codons of the human codon-usage table (roughly 4–7 per thousand,
   against 20+ for the commonest synonyms) — used only to flag "rare" codons in the
   readout. Note that AGA/AGG are rare in E. coli but common in human. */
const RARE = new Set(['CGA', 'CGT', 'CTA', 'ATA', 'CCG', 'TCG', 'ACG', 'GCG']);

export default {
  title: 'Translation',
  lede: 'The ribosome is where a nucleic-acid world becomes a protein world. It is slower and sloppier than replication, it consumes more of the cell\'s energy than anything else it does, and the mapping it implements lives not in the ribosome at all but in twenty enzymes that charge tRNAs.',
  questions: ['What actually enforces the genetic code?', 'What happens in one elongation cycle?', 'Why is translation so error-prone?', 'Why does mRNA level not predict protein level?'],

  async render(root, ctx) {

    /* ============ 0 · showcase: the ribosome, mid-elongation ============ */
    {
      let model = null;
      const at = key => () => model
        ? model.group.localToWorld(model.P[key].clone())
        : new THREE.Vector3();
      /* the large subunit is opened up from step 2 onward, because everything
         worth naming after that is inside it */
      const xray = (o, so = Math.min(1, o + 0.25)) => () => { if (model) { setOpacity(model.parts.large, o); setOpacity(model.parts.small, so); } };

      const sc = showcase(ctx, {
        kicker: 'The machine at the centre of the cell',
        title: 'A ribosome, caught in the middle of making a protein',
        lede: 'Two subunits, one message and three tRNAs. The subunits are drawn a little apart, and the large one is made translucent from the second step on, so that the parts doing the work stay visible. Scroll to move through it.',
        viewer: {
          camera: [0, 3, 54], target: [0, 1.5, 0], envTint: 'cool',
          exposure: 1.12, envIntensity: 1.12, keyIntensity: 1.45,
          dof: { aperture: 0.00038, maxblur: 0.004 }, bloom: { strength: 0.13, threshold: 1.9 },
          minDistance: 6, maxDistance: 160,
          build(api) {
            model = ribosomeModel(THREE);
            api.scene.add(model.group);
            const sh = contactShadow(26, { opacity: 0.4 });
            sh.position.y = -19.5;
            api.scene.add(sh);
            api.scene.fog = new THREE.FogExp2(0x070a0e, 0.0055);
          },
          tick(api, dt, t) {
            /* the ratchet: the small subunit rotates a degree or two against the
               large one on every cycle, and it is the only motion here */
            if (model) model.parts.small.rotation.y = Math.sin(t * 0.55) * 0.035;
          }
        },
        steps: [
          {
            title: 'Two subunits close around the message',
            body: 'The human ribosome is built from a <strong>40S</strong> subunit (one rRNA, about 33 proteins) and a <strong>60S</strong> subunit (three rRNAs, about 47 proteins). They clamp the mRNA in a channel between them. Two-thirds of the mass is RNA, not protein.',
            camera: [0, 3, 54], target: [0, 1.5, 0],
            onEnter() { if (model) { setOpacity(model.parts.large, 1); setOpacity(model.parts.small, 1); } },
            pins: () => [
              { at: at('largeFace'), label: '60S subunit', detail: '3 rRNAs · ~47 proteins', tone: '3' },
              { at: at('smallFace'), label: '40S subunit', detail: '1 rRNA · ~33 proteins', tone: '1' },
              { at: at('mrnaIn'), label: 'mRNA', detail: 'enters 3′ side, read 5′→3′', tone: '2' }
            ]
          },
          {
            title: 'Three slots, in a row',
            body: 'The channel has three tRNA sites: <strong>A</strong> for arrival, <strong>P</strong> for the growing peptide, <strong>E</strong> for exit. Their anticodons sit on adjacent codons about a nanometre apart; the bodies fan out, so the elbows are five nanometres apart.',
            camera: [26, 11, 40], target: [0, 3, -1],
            onEnter: xray(0.15),
            pins: () => [
              { at: at('elbowA'), label: 'A site', detail: 'charged tRNA arrives here', tone: '4' },
              { at: at('elbowP'), label: 'P site', detail: 'holds the growing chain', tone: '2' },
              { at: at('elbowE'), label: 'E site', detail: 'deacylated tRNA, on its way out', tone: '3' }
            ]
          },
          {
            title: 'The decoding centre checks three bases',
            body: 'All the ribosome verifies is that the anticodon pairs with the codon in the A site. It never inspects the amino acid on the other end — which is why the code is really enforced one step earlier, by the enzymes that charge the tRNA.',
            camera: [3.0, 5.0, 12], target: [1.26, -0.8, 0.4],
            onEnter: xray(0.1, 0.22),
            pins: () => [
              { at: at('codonA'), label: 'Codon', detail: 'GUG, on the mRNA', tone: '1' },
              { at: at('decoding'), label: 'Anticodon', detail: '3′-CAC-5′, on the tRNA', tone: '4' }
            ]
          },
          {
            title: 'The catalyst is RNA',
            body: 'The <strong>peptidyl transferase centre</strong>, where the bond is actually made, contains no protein within reach of the reaction — it is built from 28S rRNA. The ribosome is a <strong>ribozyme</strong>, which is strong evidence that translation predates the proteins now decorating it.',
            camera: [11, 7.5, 17], target: [0, 4.4, -2],
            onEnter: xray(0.12),
            pins: () => [
              { at: at('ptc'), label: 'Peptidyl transferase centre', detail: '28S rRNA · no protein', tone: '2' },
              { at: at('ccaP'), label: 'P-site CCA end', detail: 'delivers the chain', tone: '4' }
            ]
          },
          {
            title: 'And the protein leaves through a tunnel',
            body: 'From the catalytic centre the chain threads a tunnel about 80–100 Å long, holding roughly 30–40 residues, and emerges on the far side of the 60S. Folding starts there, while the rest of the protein is still being made.',
            camera: [-18, 22, -30], target: [-1, 12, -9],
            onEnter: xray(0.26),
            pins: () => [
              { at: at('tunnelMid'), label: 'Exit tunnel', detail: '~80–100 Å · ~30–40 residues', tone: '3' },
              { at: at('chainOut'), label: 'Nascent chain', detail: 'folding begins here', tone: '2' }
            ]
          }
        ]
      });
      /* inside a band and a wrap: the full-bleed margins the stage uses at narrow
         widths cancel a page gutter, and without one the step column loses its edge */
      root.append(el('section', { class: 'band', style: 'padding-bottom:0' },
        el('div', { class: 'wrap' }, sc.root)));
    }

    /* ================= 1 · the adaptor ================= */
    const s1 = el('section', { class: 'band' });
    const w1 = el('div', { class: 'wrap' });
    s1.append(w1);
    w1.append(el('div', { class: 'prose' },
      el('h2', { text: 'The code is implemented by enzymes, not by the ribosome' }),
      el('p', { html: 'A codon and an amino acid have no chemical affinity for each other. Something has to physically hold them in correspondence, and that something is <strong>transfer RNA</strong>: a small folded RNA with an anticodon at one end and an amino acid attached at the other. Francis Crick predicted it before it was found, and called it the adaptor hypothesis.' }),
      el('p', { html: 'Which means the genetic code is really enforced one step earlier, by the twenty <strong>aminoacyl-tRNA synthetases</strong>. Each one recognises a set of tRNAs and the one amino acid they must carry, and welds them together at the cost of an ATP. Put alanine on a tRNA<sup>Cys</sup> and the ribosome will happily insert alanine wherever the message says cysteine — this was the classic experiment that proved the point. If you want to change the code, as synthetic biologists do when they add a non-natural amino acid, you engineer a synthetase and a tRNA, not a ribosome.' }),
      ));

    /* ---- figure 1: elongation cycle ---- */
    const f1 = fig({
      title: 'One elongation cycle, step by step',
      hint: 'orbit · step or play',
      legend: [
        [PAL.accent, 'small subunit (40S)'], ['#7aa2ff', 'large subunit (60S)'],
        [PAL.warn, 'tRNA'], [CLASS_COLOR.polar, 'nascent chain'], [PAL.accent2, 'A site']
      ],
      note: 'Shapes are stylised — real subunits are irregular and the tRNA is an L-shaped 76-nucleotide fold — but the geometry of the cycle is right: tRNAs enter at A, the chain is transferred onto the A-site tRNA, the whole assembly ratchets one codon, and the deacylated tRNA leaves from E. Each cycle costs two GTP, plus one ATP spent earlier charging the tRNA.'
    });
    w1.append(f1.root);

    const cycleOut = readout();
    f1.stage.append(el('div', { class: 'overlay' }, cycleOut));

    const BW = 0.62, CW = BW * 3;            // base width, codon width
    let msgKey = 'flag', seq = MESSAGES.flag.seq;
    let startIdx = seq.indexOf('ATG');
    let codonIdx = 0;                         // codons already fully in P site
    let phase = 0, prog = 0, playing = false, speed = 1;
    let chain = [];
    let scene1 = null, mrnaGroup = null, tRNAs = [], chainGroup = null, ribo = null;
    const PHASES = ['charged tRNA arrives at the A site', 'peptide bond forms — chain moves to the A-site tRNA',
      'ribosome translocates one codon', 'spent tRNA leaves E · A site open'];

    function codonAt(k) { return seq.slice(startIdx + k * 3, startIdx + k * 3 + 3); }
    function nCodons() { return Math.floor((seq.length - startIdx) / 3); }

    /* The tRNA is built from capsules rather than cylinders: an open cylinder end is
       the clearest sign of an untouched primitive, and at this size the reader is
       looking straight down two of them. */
    function makeTRNA(aa) {
      const g = new THREE.Group();
      const body = skin(PAL.warn, { rough: 0.32, clearcoat: 0.55 });
      const stem = new THREE.Mesh(new THREE.CapsuleGeometry(0.3, 2.2, 8, 18), body);
      stem.position.y = 1.35; g.add(stem);
      const arm = new THREE.Mesh(new THREE.CapsuleGeometry(0.27, 1.25, 8, 16), body);
      arm.position.set(0.6, 2.4, 0); arm.rotation.z = -Math.PI / 3; g.add(arm);
      const antiMat = skin('#ffd98a', { rough: 0.26, clearcoat: 0.7 });
      const antiGeo = new THREE.SphereGeometry(0.2, 16, 12);
      for (let k = -1; k <= 1; k++) {
        const b = new THREE.Mesh(antiGeo, antiMat);
        b.position.set(k * BW * 0.9, 0.08, 0.3);
        g.add(b);
      }
      if (aa) {
        const cargo = new THREE.Mesh(new THREE.SphereGeometry(0.48, 20, 16),
          skin(aaColor(aa), { rough: 0.24, clearcoat: 0.75 }));
        cargo.position.set(1.35, 3.0, 0); g.add(cargo);
        g.userData.cargo = cargo;
      }
      g.userData.aa = aa;
      return g;
    }

    function sitePos(site) { return { E: -CW, P: 0, A: CW }[site]; }

    function buildMessage(api) {
      if (mrnaGroup) { mrnaGroup.traverse(o => { o.geometry?.dispose?.(); o.material?.dispose?.(); }); api.scene.remove(mrnaGroup); }
      mrnaGroup = new THREE.Group();
      const geo = new THREE.SphereGeometry(0.27, 16, 12);
      for (let i = 0; i < seq.length; i++) {
        const m = new THREE.Mesh(geo, skin(BASE_COLOR[seq[i]] || PAL.N, { rough: 0.26, clearcoat: 0.7 }));
        m.position.set((i - startIdx) * BW, 0.08, 0.1);
        mrnaGroup.add(m);
      }
      /* a continuous backbone under the bases, capped at both ends */
      const bbCurve = new THREE.LineCurve3(
        new THREE.Vector3(-startIdx * BW - 0.3, -0.34, 0),
        new THREE.Vector3((seq.length - 1 - startIdx) * BW + 0.3, -0.34, 0));
      mrnaGroup.add(cappedTube(THREE, bbCurve, 0.2, skin('#7f93a6', { rough: 0.5, clearcoat: 0.3 }), 2, 12));
      const cap = new THREE.Mesh(new THREE.SphereGeometry(0.45, 18, 14), skin('#e8eef4', { rough: 0.25, clearcoat: 0.7 }));
      cap.position.set((-1 - startIdx) * BW, 0, 0); mrnaGroup.add(cap);
      const capL = label("5′ cap", { color: PAL.ink3, size: 0.6 });
      capL.position.set((-1 - startIdx) * BW, 0.9, 0); mrnaGroup.add(capL);
      api.scene.add(mrnaGroup);
    }

    function resetCycle(api) {
      startIdx = Math.max(0, seq.indexOf('ATG'));
      codonIdx = 0; phase = 3; prog = 0; chain = [];
      tRNAs.forEach(t => { t.group.traverse(o => { o.geometry?.dispose?.(); o.material?.dispose?.(); }); api.scene.remove(t.group); });
      tRNAs = [];
      if (chainGroup) { chainGroup.traverse(o => { o.geometry?.dispose?.(); o.material?.dispose?.(); }); api.scene.remove(chainGroup); chainGroup = null; }
      chainGroup = new THREE.Group(); api.scene.add(chainGroup);
      buildMessage(api);
      // initiator tRNA already in P with Met
      const t0 = makeTRNA('M');
      t0.position.set(sitePos('P'), -0.1, 0);
      api.scene.add(t0); tRNAs.push({ group: t0, site: 'P', aa: 'M' });
      chain = ['M'];
      mrnaGroup.position.x = 0;
      paintChain();
      report();
    }

    const chainPath = s => new THREE.Vector3(-0.55 - 0.16 * s, 3.5 + 0.52 * s, -0.4 - 0.12 * s + Math.sin(s * 0.8) * 0.35);
    function paintChain() {
      if (!chainGroup) return;
      [...chainGroup.children].forEach(c => { c.geometry?.dispose?.(); c.material?.dispose?.(); chainGroup.remove(c); });
      const show = chain.slice(-26);
      show.forEach((aa, k) => {
        const s = (show.length - 1 - k) * 0.62;
        const b = new THREE.Mesh(new THREE.SphereGeometry(0.34, 18, 14),
          skin(aaColor(aa), { rough: 0.24, clearcoat: 0.75 }));
        b.position.copy(chainPath(s));
        chainGroup.add(b);
      });
    }

    function dispose3(api, g) {
      g.traverse(o => { o.geometry?.dispose?.(); o.material?.dispose?.(); });
      api.scene.remove(g);
    }

    function report() {
      const pC = codonAt(codonIdx), aC = codonAt(codonIdx + 1);
      const pA = CODON_TABLE[pC], aA = CODON_TABLE[aC];
      const aLine = aA
        ? (aA === '*'
          ? `A site: ${rna(aC)} — STOP, a release factor binds here`
          : `A site: ${rna(aC)} · anticodon 3′-${anticodon(aC)}-5′ · ${aA} ${AA_NAME[aA]}${RARE.has(aC) ? ' (rare codon)' : ''}`)
        : 'A site: past the end of the message';
      cycleOut.set(
        `P site: codon ${codonIdx + 1} of ${nCodons()} · ${rna(pC)} · ${pA === '*' ? 'stop' : pA}\n` +
        aLine + '\n' +
        `chain: ${chain.length} aa\n` +
        `now: ${PHASES[phase]}`);
    }

    function advance(api) {
      if (!api) return;
      phase = (phase + 1) % 4;
      const nextC = codonAt(codonIdx + 1);
      const aa = CODON_TABLE[nextC];
      if (phase === 0) {
        if (aa && aa !== '*') {
          const g = makeTRNA(aa);
          g.position.set(sitePos('A') + 7, 6.9, 0);
          api.scene.add(g);
          tRNAs.push({ group: g, site: 'A', aa });
        } else { playing = false; }           // stop codon or end of message
      } else if (phase === 1) {
        if (aa && aa !== '*') {
          chain.push(aa); paintChain();
          const p = tRNAs.find(t => t.site === 'P');
          if (p?.group.userData.cargo) p.group.userData.cargo.visible = false;
        }
      } else if (phase === 3) {
        tRNAs.filter(t => t.site === 'E').forEach(t => { dispose3(api, t.group); tRNAs = tRNAs.filter(x => x !== t); });
        const a = tRNAs.find(t => t.site === 'A'), p = tRNAs.find(t => t.site === 'P');
        if (a) { if (p) p.site = 'E'; a.site = 'P'; codonIdx = Math.min(codonIdx + 1, nCodons() - 1); }
      }
      report();
    }

    const view1 = makeViewer(ctx, f1.stage, {
      camera: [0, 2, 20], exposure: 1.2, bloom: { strength: 0.13, threshold: 1.9 },
      build(api) {
        scene1 = api;
        // ribosome subunits
        ribo = new THREE.Group();
        /* the same irregular, closed surfaces used in the opening showcase, scaled to
           this diagram — a translucent ball shows its own far side and reads as glass */
        const small = new THREE.Mesh(blobGeometry(THREE, 1, [
          { dir: [0.5, 1, -0.2], amp: 0.26, s: 0.4 },
          { dir: [-0.8, 0.5, 0.4], amp: 0.2, s: 0.4 },
          { dir: [-1, -0.5, 0], amp: 0.16, s: 0.4 }
        ], [1, 1, 1], 56), skin(PAL.accent, { rough: 0.3, clearcoat: 0.6, transparent: true, opacity: 0.58 }));
        small.scale.set(3.6, 1.7, 2.6); small.position.y = -1.9;
        const large = new THREE.Mesh(blobGeometry(THREE, 1, [
          { dir: [0, 1, -0.3], amp: 0.3, s: 0.34 },
          { dir: [-1, 0.5, 0.2], amp: 0.26, s: 0.32 },
          { dir: [1, 0.45, 0], amp: 0.24, s: 0.3 },
          { dir: [0, -1, 0.2], amp: -0.12, s: 0.5 }
        ], [1, 1, 1], 56), skin('#7aa2ff', { rough: 0.3, clearcoat: 0.6, transparent: true, opacity: 0.5 }));
        large.scale.set(4.0, 2.5, 3.0); large.position.y = 3.1;
        ribo.add(small, large);
        ['E', 'P', 'A'].forEach(s => {
          const tag = label(s, { color: s === 'A' ? PAL.accent2 : PAL.ink3, size: 0.8 });
          tag.position.set(sitePos(s), -0.95, 1.6); ribo.add(tag);
        });
        const exit = label('exit tunnel', { color: PAL.ink3, size: 0.65 });
        exit.position.set(-3.4, 5.6, 0); ribo.add(exit);
        api.scene.add(ribo);
        resetCycle(api);
        fitView(api, 13.6, 19.5, 1.02);
        api.camera.position.y = 2.3;
        api.controls.target.set(0, 2.3, 0);
        api.controls.update();
        api.setHome();
      },
      tick(api, dt) {
        if (playing) {
          prog += dt * speed * 0.9;
          while (prog >= 1) { prog -= 1; advance(api); }
        }
        const p = playing ? prog : 1;
        tRNAs.forEach(t => {
          let x = sitePos(t.site), y = -0.1;
          if (phase === 0 && t.site === 'A') {            // swings in from upper right
            x = sitePos('A') + 7 * (1 - p); y = -0.1 + 7 * (1 - p);
          } else if (phase === 2) {                        // everything ratchets one codon left
            x -= CW * p;
          } else if (phase === 3 && t.site === 'E') {      // deacylated tRNA drifts away
            x -= 5 * p; y += 2.2 * p;
          }
          t.group.position.set(x, y, 0);
        });
        if (mrnaGroup) mrnaGroup.position.x = -codonIdx * CW - (phase === 2 ? CW * p : 0);
      }
    });

    f1.controls.append(
      segmented({
        label: 'Message', value: 'flag',
        options: Object.entries(MESSAGES).map(([k, v]) => [k, v.name]),
        onchange: k => { msgKey = k; seq = MESSAGES[k].seq; if (scene1) resetCycle(scene1); }
      }),
      el('div', { class: 'ctl' }, el('span', { class: 'lab', text: 'Cycle' }),
        el('div', { class: 'btn-row' },
          button('Step', () => { playing = false; advance(scene1); }),
          button('Play / pause', () => { playing = !playing; }, { primary: true }),
          button('Reset', () => { playing = false; if (scene1) resetCycle(scene1); }))),
      slider({ label: 'Speed', min: 0.25, max: 3, step: 0.05, value: 1, format: v => v.toFixed(2) + '×', oninput: v => { speed = v; } }));

    w1.append(el('div', { class: 'prose' },
      el('h3', { text: 'Fast, and deliberately imperfect' }),
      el('p', { html: 'A human ribosome adds roughly 5–9 amino acids per second (bacteria manage 15–20). The error rate is about <strong>one mistake in 10 000 codons</strong> — tens of thousands of times sloppier than DNA replication after proofreading. That is not an oversight. Getting below 10<sup>−4</sup> would require more proofreading steps, each costing time and GTP, and the payoff is small: a mistranslated protein is one defective molecule among thousands of copies, and it is degraded. A replication error is permanent and inherited. The cell spends its accuracy budget where mistakes last.' }),
      el('p', { html: 'Accuracy comes mostly from <strong>kinetic proofreading</strong> during delivery: EF-1A (EF-Tu in bacteria) holds the charged tRNA, and only a correct codon–anticodon match survives long enough for GTP hydrolysis and accommodation. Near-cognate tRNAs usually fall out during the delay. This is the same trick used by DNA polymerase and by T-cell receptors — buy specificity by spending time and energy on a reversible intermediate.' })));

    /* ================= 2 · polysomes ================= */
    const s2 = el('section', { class: 'band', style: 'padding-top:0' });
    const w2 = el('div', { class: 'wrap' });
    s2.append(w2);
    w2.append(el('div', { class: 'prose' },
      el('h2', { text: 'Messages are read by many ribosomes at once' }),
      el('p', { html: 'A single mRNA is rarely translated by one ribosome. Initiation fires repeatedly, and ribosomes queue along the message about one every 150–200 nucleotides, forming a <strong>polysome</strong>. Output is therefore set by initiation rate as long as the road is clear — and by congestion when it is not. A cluster of slow codons, a strong RNA structure, or a stalled ribosome creates a traffic jam behind it, exactly like a motorway.' })));

    const f2 = fig({
      title: 'A message under traffic',
      hint: 'orbit · change initiation and speed',
      legend: [['#7aa2ff', 'ribosome'], [PAL.warn, 'rare-codon stretch'], ['#2b6f8f', 'mRNA'], [PAL.accent, 'start codon']],
      note: 'The message is drawn as a closed loop because that is how it is usually held: eIF4G bridges the 5′ cap to the poly(A)-binding protein at the 3′ end, so a terminating ribosome is released next to the start. The traffic itself is a standard exclusion simulation (a TASEP), the usual starting model for ribosome traffic: ribosomes occupy a 10-codon footprint and cannot overtake. Rates are yours to set; the defaults are in the measured range for human cells.'
    });
    w2.append(f2.root);

    const LEN = 240, FOOT = 10, JAM_AT = [130, 150];
    const rInit = rng(4242);
    let initRate = 0.35, elong = 6, rareOn = true;
    let riboPos = [200, 160, 120, 80, 40], completed = 0, simTime = 0;
    let instRibo = null, initAcc = 0;

    const polyOut = readout();
    f2.stage.append(el('div', { class: 'overlay' }, polyOut));

    const R = 9.2;
    const ang = p => Math.PI / 2 - (p / LEN) * Math.PI * 1.88;   // start at top, run clockwise
    const ptAt = p => new THREE.Vector3(Math.cos(ang(p)) * R, Math.sin(ang(p)) * R, 0);

    makeViewer(ctx, f2.stage, {
      exposure: 1.2, bloom: { strength: 0.13, threshold: 1.9 },
      build(api) {
        const loop = new THREE.Mesh(new THREE.TorusGeometry(R, 0.44, 16, 220, Math.PI * 1.88), skin('#2b6f8f', { rough: 0.35, clearcoat: 0.55 }));
        loop.rotation.z = Math.PI / 2 - Math.PI * 1.88;          // align the gap with the top
        api.scene.add(loop);
        const arcLen = (JAM_AT[1] - JAM_AT[0]) / LEN * Math.PI * 1.88;
        const jam = new THREE.Mesh(new THREE.TorusGeometry(R, 0.66, 16, 48, arcLen), skin(PAL.warn, { rough: 0.3, clearcoat: 0.6 }));
        jam.rotation.z = ang(JAM_AT[1]);
        jam.name = 'jam';
        api.scene.add(jam);
        // the closed-loop bridge at the top
        const bridge = new THREE.Mesh(new THREE.SphereGeometry(0.95, 22, 16), skin('#e8eef4', { rough: 0.26, clearcoat: 0.7 }));
        bridge.position.set(0, R + 1.4, 0); api.scene.add(bridge);
        const bl = label('5′ cap — eIF4G — poly(A)', { color: PAL.ink3, size: 1.0 });
        bl.position.set(0, R + 2.6, 0); api.scene.add(bl);
        const sl = label('start', { color: PAL.accent, size: 0.95 });
        sl.position.copy(ptAt(0)).multiplyScalar(1.1).add(new THREE.Vector3(2.6, 0.2, 0)); api.scene.add(sl);
        const el3 = label('stop', { color: PAL.accent2, size: 0.95 });
        el3.position.copy(ptAt(LEN)).multiplyScalar(1.1).add(new THREE.Vector3(-2.4, 0.4, 0)); api.scene.add(el3);
        const jl = label('rare codons', { color: PAL.warn, size: 0.9 });
        jl.position.copy(ptAt((JAM_AT[0] + JAM_AT[1]) / 2)).multiplyScalar(1.3); jl.name = 'jamlab';
        api.scene.add(jl);
        /* one irregular surface, instanced — a perfect sphere per ribosome was the
           most primitive-looking thing in the chapter */
        instRibo = new THREE.InstancedMesh(blobGeometry(THREE, 1.3, [
          { dir: [0.4, 1, 0], amp: 0.22, s: 0.4 },
          { dir: [-0.8, -0.3, 0.3], amp: 0.16, s: 0.45 }
        ], [1, 0.92, 1], 32), skin(0xffffff, { rough: 0.3, clearcoat: 0.6 }), 42);
        instRibo.count = 0;
        api.scene.add(instRibo);
        fitView(api, 2 * R + 7.0, 2 * R + 5.8, 1.02);
      },
      tick(api, dt) {
        simTime += dt;
        const step = elong * dt;
        for (let i = riboPos.length - 1; i >= 0; i--) {
          const inJam = rareOn && riboPos[i] >= JAM_AT[0] && riboPos[i] <= JAM_AT[1];
          const v = step * (inJam ? 0.18 : 1);
          const ahead = i > 0 ? riboPos[i - 1] : Infinity;
          riboPos[i] = Math.min(riboPos[i] + v, ahead - FOOT);
          if (riboPos[i] >= LEN) { riboPos.splice(i, 1); completed++; }
        }
        // initiation: time-based, so the rate does not depend on frame rate
        initAcc += dt * initRate;
        while (initAcc >= 1) {
          initAcc -= 1;
          const last = riboPos[riboPos.length - 1];
          if ((last === undefined || last > FOOT) && riboPos.length < 42) riboPos.push(0);
        }
        riboPos.sort((a, b) => b - a);
        const dummy = new THREE.Object3D(), col = new THREE.Color();
        instRibo.count = riboPos.length;
        riboPos.forEach((p, i) => {
          dummy.position.copy(ptAt(p));
          dummy.position.z = 1.0;
          dummy.updateMatrix();
          instRibo.setMatrixAt(i, dummy.matrix);
          const inJam = rareOn && p >= JAM_AT[0] && p <= JAM_AT[1];
          instRibo.setColorAt(i, col.set(inJam ? PAL.warn : '#7aa2ff'));
        });
        instRibo.instanceMatrix.needsUpdate = true;
        if (instRibo.instanceColor) instRibo.instanceColor.needsUpdate = true;
        api.scene.getObjectByName('jam').visible = rareOn;
        api.scene.getObjectByName('jamlab').visible = rareOn;
        if (simTime > 0.25) {
          polyOut.set(
            `${riboPos.length} ribosomes on the message\n` +
            `${completed} proteins finished\n` +
            `output ≈ ${(completed / Math.max(1, simTime) * 60).toFixed(0)} per minute (model time)\n` +
            `transit time ≈ ${(LEN / elong).toFixed(0)} s at ${elong} aa/s`);
        }
      }
    });

    f2.controls.append(
      slider({ label: 'Initiation rate', min: 0.05, max: 2, step: 0.05, value: 0.35, format: v => v.toFixed(2) + '/s', oninput: v => { initRate = v; } }),
      slider({ label: 'Elongation rate', min: 1, max: 20, step: 0.5, value: 6, format: v => v + ' aa/s', oninput: v => { elong = v; } }),
      el('div', { class: 'ctl' }, el('span', { class: 'lab', text: 'Message' }),
        toggle({ label: 'Rare-codon cluster', value: true, onchange: v => { rareOn = v; } }),
        el('div', { class: 'btn-row' }, button('Clear', () => { riboPos = []; completed = 0; simTime = 0; initAcc = 0; }))));

    w2.append(el('div', { class: 'prose' },
      el('p', { html: 'Push initiation high enough and output stops rising: the message saturates and ribosomes stack behind the slow patch. This is why codon optimisation sometimes increases yield dramatically and sometimes does nothing — it only helps if elongation, not initiation, is the bottleneck. It is also the physical basis of <strong>ribosome profiling</strong>, which sequences the mRNA fragments protected by ribosomes and so measures, codon by codon, where ribosomes are sitting.' })));

    /* ================= 3 · cost ================= */
    const s3 = el('section', { class: 'band', style: 'padding-top:0' });
    const w3 = el('div', { class: 'wrap' });
    s3.append(w3);
    const f3 = fig({
      title: 'What a protein costs, and how long it takes',
      hint: 'set the elongation rate',
      aspect: '16/9',
      note: 'Lengths are the real mature/precursor lengths of these human proteins. Time is simply length ÷ elongation rate — real synthesis is slower in places and faster in others. The energy figure counts four high-energy phosphate bonds per residue: two for charging the tRNA (ATP → AMP + PPi), one GTP for delivery, one GTP for translocation. It excludes the cost of making the amino acids themselves.'
    });
    w3.append(f3.root);

    const PROTEINS = [
      ['Insulin (preproinsulin)', 110],
      ['GFP', 238],
      ['p53', 393],
      ['Actin (β)', 375],
      ['Albumin (preproprotein)', 609],
      ['Dystrophin', 3685],
      ['Titin', 34350]
    ];
    let rate3 = 6;
    const c3 = canvas2d(ctx, f3.stage, (c, w, h) => {
      const pad = { l: Math.min(190, w * 0.3), r: Math.min(150, w * 0.22), t: 22, b: 34 };
      const W = w - pad.l - pad.r, H = h - pad.t - pad.b;
      const rowH = H / PROTEINS.length;
      const maxT = 34350 / rate3;
      const lx = t => pad.l + (Math.log10(Math.max(1, t)) / Math.log10(maxT)) * W;
      c.font = "500 12.5px Inter, sans-serif"; c.textBaseline = 'middle';
      // log gridlines at 1s, 10s, 1min, 10min, 1h
      [[1, '1 s'], [10, '10 s'], [60, '1 min'], [600, '10 min'], [3600, '1 h']].forEach(([t, lab]) => {
        if (t > maxT) return;
        c.strokeStyle = '#1e2832'; c.lineWidth = 1;
        c.beginPath(); c.moveTo(lx(t), pad.t - 6); c.lineTo(lx(t), pad.t + H); c.stroke();
        c.fillStyle = PAL.ink3; c.textAlign = 'center'; c.font = "500 11px 'IBM Plex Mono', monospace";
        c.fillText(lab, lx(t), pad.t + H + 16);
      });
      PROTEINS.forEach(([name, len], i) => {
        const y = pad.t + i * rowH + rowH / 2;
        const t = len / rate3;
        c.fillStyle = PAL.ink2; c.textAlign = 'right'; c.font = "500 12.5px Inter, sans-serif";
        c.fillText(name, pad.l - 12, y);
        const x1 = lx(t);
        const g = c.createLinearGradient(pad.l, 0, x1, 0);
        g.addColorStop(0, '#7aa2ff'); g.addColorStop(1, PAL.accent);
        c.fillStyle = g;
        c.fillRect(pad.l, y - rowH * 0.28, Math.max(2, x1 - pad.l), rowH * 0.56);
        c.fillStyle = PAL.ink; c.textAlign = 'left'; c.font = "500 11.5px 'IBM Plex Mono', monospace";
        const secs = t < 90 ? `${t.toFixed(0)} s` : t < 5400 ? `${(t / 60).toFixed(1)} min` : `${(t / 3600).toFixed(1)} h`;
        const txt = `${secs}  ·  ${len} aa`;
        c.fillText(txt, Math.min(x1 + 8, w - c.measureText(txt).width - 6), y);
      });
      c.fillStyle = PAL.ink3; c.textAlign = 'left'; c.font = "500 12px Inter, sans-serif";
      c.fillText(`at ${rate3} amino acids per second · about ${(4).toFixed(0)} ATP-equivalents per residue`, pad.l, 12);
    });
    f3.controls.append(
      slider({ label: 'Elongation rate', min: 2, max: 20, step: 0.5, value: 6, format: v => v + ' aa/s', oninput: v => { rate3 = v; c3.render(); } }));

    w3.append(el('div', { class: 'grid', style: 'margin:18px 0 8px' },
      card('~4 ATP', 'per peptide bond', 'Two for charging the tRNA, two GTP during the cycle. Protein synthesis is the largest single energy expense of a growing cell.'),
      card('1 in 10⁴', 'translation error rate', 'Tens of thousands of times sloppier than replication after proofreading — and that is the right trade, because the mistake is not inherited.'),
      card('~2 h', 'to translate titin', '34 350 residues at a handful per second. The protein folds domain by domain as it emerges.'),
      card('30 nt', 'ribosome footprint', 'The fragment a ribosome protects from nuclease — the measurement unit of ribosome profiling.')));

    w3.append(el('div', { class: 'callout' },
      el('h4', { text: 'Why mRNA is a weak proxy for protein' }),
      el('p', { html: 'RNA-seq counts transcripts; cells run on proteins. Across a typical mammalian dataset, mRNA abundance explains only roughly 40% of the variance in protein abundance — the rest comes from initiation efficiency, uORFs in the 5′ UTR, IRES elements, m<sup>6</sup>A marks, ribosome availability, and above all from differences in protein half-life, which range from minutes to days. When you read a differential-expression result in <a href="#/expression">Measuring expression</a>, or a prediction of "expression" from a sequence model in <a href="#/alphagenome">AlphaGenome</a>, remember that the quantity being modelled is transcript, not function.' })));

    w3.append(el('div', { class: 'prose' },
      el('h3', { text: 'Folding starts before the protein is finished' }),
      el('p', { html: 'Beyond the exit tunnel the protein begins folding while the rest is still being made — <strong>co-translational folding</strong> — often with chaperones waiting at the tunnel mouth. Because folding happens in sequence order and under time pressure, the order in which a chain emerges matters, which is one reason synonymous codon changes that alter local speed can change the final structure or its yield. Structure prediction models such as <a href="#/alphafold">AlphaFold</a> ignore this entirely: they predict the equilibrium fold of a full-length sequence, not the path by which a ribosome gets there.' })));

    /* ================= quiz ================= */
    const s4 = el('section', { class: 'band', style: 'padding-top:0' });
    s4.append(el('div', { class: 'wrap' }, quiz(ctx, [
      {
        q: 'You chemically charge a tRNA carrying the anticodon for alanine with cysteine instead, and add it to a translation reaction. What appears in the protein at alanine codons?',
        options: ['Alanine — the ribosome corrects it', 'Cysteine', 'Nothing — translation stalls', 'A random amino acid'],
        answer: 1,
        why: 'The ribosome only verifies codon–anticodon pairing; it never checks the cargo. The classic version of this experiment (Chapeville, 1962) ran the other way round — cysteine already attached to tRNA<sup>Cys</sup> was chemically reduced to alanine, and alanine then appeared at cysteine codons — but the logic is the same: the code is implemented by the aminoacyl-tRNA synthetases. It is also why expanding the genetic code means engineering a synthetase/tRNA pair.'
      },
      {
        q: 'Translation makes about one error per 10 000 codons, while replication after proofreading makes about one per 10⁹ bases. Why is the sloppier process acceptable?',
        options: ['Proteins are less important than DNA', 'A mistranslated protein is one disposable copy; a replication error is permanent and inherited', 'Ribosomes are older than polymerases', 'Amino acids are chemically more similar than bases'],
        answer: 1,
        why: 'Accuracy costs time and energy at every step, so cells buy it where errors persist. A faulty protein is diluted among thousands of correct copies and degraded; a mutation is copied into every descendant cell. The same logic explains why transcription (~10⁻⁵) sits between the two.'
      },
      {
        q: 'In the traffic simulation, raising the initiation rate eventually stops increasing protein output. Why?',
        options: ['The mRNA is degraded faster', 'Ribosomes cannot overtake, so a slow stretch creates a queue that caps throughput', 'tRNAs run out', 'The stop codon becomes rate-limiting'],
        answer: 1,
        why: 'This is an exclusion process: throughput is limited by the slowest segment once the message is crowded. Practically, it means codon optimisation only helps when elongation is limiting — and that measured ribosome density is not the same thing as protein output.'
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
