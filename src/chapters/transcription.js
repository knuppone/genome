import {
  el, fig, makeViewer, fitView, slider, segmented, toggle, button, readout,
  canvas2d, quiz, mat, label, rng, PAL, BASE_COLOR, THREE
} from '../kit.js';
import { buildHelix, B_DNA } from '../lib/helix.js';

/* A 110 bp model locus: core promoter (TATA at −21), TSS at index 25, then gene body. */
const LOCUS =
  'GCGCTATAAA' + 'AGGCGCCAAT' + 'CAGCGATGGC' + 'GAAGCTTCAG' + 'GTACGCATTG' +
  'CCTGAGGTCA' + 'ACGTTCCGAT' + 'GCATTGCAGC' + 'TTGAACCGTA' + 'GCCTTAGGAC' + 'ATCGTTACGG';
/* A closed irregular surface — one sphere displaced by a few angular gaussians.
   A protein drawn as a ball is the clearest sign of an untouched primitive, and a
   translucent ball shows its own far side, which reads as glass rather than enzyme. */
function blobGeometry(THREE, radius, bumps = [], squash = [1, 1, 1], seg = 48) {
  const geo = new THREE.SphereGeometry(radius, seg, Math.round(seg * 0.7));
  const pos = geo.attributes.position;
  const v = new THREE.Vector3(), n = new THREE.Vector3();
  const bs = bumps.map(b => ({ dir: new THREE.Vector3(...b.dir).normalize(), amp: b.amp, s: b.s }));
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i);
    n.copy(v).normalize();
    let f = 1;
    for (const b of bs) { const d = n.angleTo(b.dir); f += b.amp * Math.exp(-(d * d) / (2 * b.s * b.s)); }
    v.multiplyScalar(f);
    pos.setXYZ(i, v.x * squash[0], v.y * squash[1], v.z * squash[2]);
  }
  geo.computeVertexNormals();
  return geo;
}
const wet = (color, o = {}) => mat(color, { rough: 0.3, metal: 0.04, physical: true, clearcoat: 0.6, ...o });

/* the bounding box of what is actually visible — Box3.setFromObject counts hidden
   children too, and this figure hides most of its contents on the early steps */
function visibleBox(THREE, obj) {
  const box = new THREE.Box3(), tmp = new THREE.Box3();
  /* ancestors too: at build time the parent group's rotation has not been baked
     into a world matrix yet, and the box comes back unrotated */
  obj.updateWorldMatrix(true, true);
  (function walk(o) {
    if (o.visible === false) return;
    if (o.geometry) {
      if (!o.geometry.boundingBox) o.geometry.computeBoundingBox();
      tmp.copy(o.geometry.boundingBox).applyMatrix4(o.matrixWorld);
      box.union(tmp);
    }
    o.children.forEach(walk);
  })(obj);
  return box;
}

/* Fill the frame with a box, solving for the distance by projection rather than
   guessing from its size: perspective makes the near end of a long object much
   bigger than the far one, which is what left these figures at about 60% height. */
function fitBox(api, box, pad = 1.04) {
  if (box.isEmpty()) return;
  const c = box.getCenter(new THREE.Vector3());
  const cam = api.camera;
  const r = api.mount.getBoundingClientRect();
  if (r.width && r.height) { cam.aspect = r.width / r.height; cam.updateProjectionMatrix(); }
  const corners = [];
  for (const x of [box.min.x, box.max.x])
    for (const y of [box.min.y, box.max.y])
      for (const z of [box.min.z, box.max.z]) corners.push(new THREE.Vector3(x, y, z));
  let d = Math.max(1e-3, box.getSize(new THREE.Vector3()).length());
  const probe = new THREE.Vector3();
  for (let it = 0; it < 40; it++) {
    cam.position.set(c.x, c.y, c.z + d);
    cam.lookAt(c);
    cam.updateMatrixWorld(true);
    let m = 0;
    for (const q of corners) m = Math.max(m, Math.abs(probe.copy(q).project(cam).x), Math.abs(probe.y));
    if (!isFinite(m) || m <= 0) break;
    if (Math.abs(m - 1) < 0.004) break;
    d *= 1 + (m - 1) * 0.85;
  }
  cam.position.set(c.x, c.y, c.z + d * pad);
  cam.lookAt(c);
  api.controls.target.copy(c);
  api.controls.update();
  api.setHome();
}

const TSS = 25;
const PAUSE_OFFSET = 40;      // promoter-proximal pause, +40 from the TSS
const ELONG_RATE = 33;        // nt/s in vivo ≈ 2 kb/min — used for the model clock

export default {
  title: 'Transcription',
  lede: 'A gene is not read by being opened like a book. A 0.5-megadalton machine clamps onto the duplex, melts seventeen base pairs, and walks along the template copying it into RNA — pausing, proofreading and being regulated at every step.',
  questions: ['What is actually copied — which strand?', 'Why does Pol II stop just after it starts?', 'What makes RNA different from DNA?', 'Why is expression noisy in single cells?'],

  async render(root, ctx) {

    /* ===================== 1. RNA, and which strand ====================== */
    const s1 = el('section', { class: 'band' });
    const w1 = el('div', { class: 'wrap' });
    s1.append(w1);
    w1.append(el('div', { class: 'prose' },
      el('h2', { text: 'A disposable copy, in a different chemistry' }),
      el('p', { html: 'Transcription makes <strong>RNA</strong>, and the three differences from DNA all matter. The sugar is ribose, which carries a 2′ hydroxyl: chemically reactive, so RNA hydrolyses in hours rather than persisting for millennia — exactly what you want from a working copy. <strong>Uracil</strong> replaces thymine (uracil is thymine without a methyl group, and cheaper to make; DNA keeps the methyl so that cytosine deamination to uracil can be recognised as damage and repaired). And RNA leaves the polymerase single-stranded, free to fold back on itself into hairpins and complex tertiary structures. That is why RNA can be a message, a scaffold, a guide and an enzyme, while DNA is only ever an archive.' }),
      el('p', { html: 'Only one strand of the duplex is copied at a given gene. Pol II reads the <strong>template strand</strong> 3′→5′ and therefore builds RNA 5′→3′, base-pairing A↔U, T↔A, G↔C. The consequence worth internalising: the RNA sequence is identical to the <em>other</em> strand — the <strong>coding strand</strong> — with U in place of T. When a genome browser shows you "the sequence of a gene", it is showing the coding strand, which is why you can read codons straight off it. Which strand is template depends on the gene, not on the chromosome: neighbouring genes routinely point in opposite directions.' })));

    const f1 = fig({
      title: 'A polymerase walking a gene',
      hint: 'play · drag to orbit · the bubble follows the enzyme',
      aspect: '21/9',
      legend: [[PAL.accent3, 'RNA Pol II'], [PAL.U, 'nascent RNA (U for T)'], [PAL.accent, 'coding strand'], ['#2b6f8f', 'template strand'], [PAL.warn, 'paused']],
      note: 'Pol II is drawn as a transparent blob at roughly a third of its true size, so the DNA underneath stays visible — the real enzyme protects a ~30 bp footprint. The melted bubble is ~14 bp here against ~17 bp measured in vivo. Backbone tubes do not separate inside the bubble; only the bases do. Model clock assumes 33 nt/s (≈2 kb/min), the measured mammalian elongation rate.'
    });
    w1.append(f1.root);

    const BUB = 7;
    let polBp = TSS - 6;       // position in bp along the locus
    let playing = true, rate = 9, pauseOn = true, released = false, modelTime = 0;
    let helix = null, pol = null, rnaSpheres = [], rnaN = 0, activeGlow = null;
    const rnaSeq = [];

    const v1 = makeViewer(ctx, f1.stage, {
      camera: [0, 0, 150], minDistance: 20, maxDistance: 420, noPan: false,
      /* the default exposure pushes the helix over the bloom threshold and the whole
         duplex haloes; this keeps the highlight on the forms instead */
      exposure: 1.2, bloom: { strength: 0.13, threshold: 1.9 },
      build(api) {
        const rootG = new THREE.Group();
        rootG.rotation.z = -Math.PI / 2;            // lay the helix along world X
        api.scene.add(rootG);

        /* 110 bp is a lot of geometry for one figure, and at this zoom the low
           detail preset is indistinguishable from the standard one */
        helix = buildHelix(THREE, LOCUS, { style: 'ball', detail: 'low' });
        rootG.add(helix);

        // markers on the locus
        // sprites are billboards: the parent's −90° roll does not turn them,
        // so "above the helix" is local −x.
        const tataMark = label('TATA box', { color: PAL.warn, size: 3.6 });
        tataMark.position.set(-9, 6 * B_DNA.rise, 0);
        helix.add(tataMark);
        const tssMark = label('TSS +1', { color: PAL.accent, size: 3.6 });
        tssMark.position.set(-9, TSS * B_DNA.rise, 0);
        helix.add(tssMark);

        // polymerase
        pol = new THREE.Group();
        /* the enzyme as a moulded, lobed surface with a clamp and a cleft, still
           translucent so the DNA running through it stays readable */
        const body = new THREE.Mesh(blobGeometry(THREE, 7.2, [
          { dir: [0, 1, 0.25], amp: 0.2, s: 0.4 },          // the clamp
          { dir: [-0.6, 0.3, -0.8], amp: 0.16, s: 0.45 },
          { dir: [0.9, -0.3, 0.4], amp: 0.14, s: 0.4 },
          { dir: [0, 0, 1], amp: -0.14, s: 0.32 }           // the cleft, facing the reader
        ], [1.0, 1.25, 1.08], 36),
          mat(0x7aa2ff, { transparent: true, opacity: 0.34, rough: 0.22, metal: 0.08, env: 1.4 }));
        activeGlow = new THREE.Mesh(new THREE.SphereGeometry(1.2, 18, 14), mat(PAL.accent2, { emissive: 0xff4fa3, emissiveIntensity: 1.2 }));
        activeGlow.position.set(0, 0, 2.2);
        const tag = label('RNA Pol II', { color: PAL.accent3, size: 3.4 });
        tag.position.set(-11.5, 0, 0);
        pol.add(body, activeGlow, tag);
        helix.add(pol);

        // nascent RNA: a reused pool of spheres
        const rnaGeo = new THREE.SphereGeometry(0.98, 13, 10);
        const rnaMat = {
          A: wet(PAL.A, { clearcoat: 0.7 }), C: wet(PAL.C, { clearcoat: 0.7 }),
          G: wet(PAL.G, { clearcoat: 0.7 }), U: wet(PAL.U, { clearcoat: 0.7 })
        };
        for (let j = 0; j < 60; j++) {
          const m = new THREE.Mesh(rnaGeo, rnaMat.U);
          m.visible = false;
          m.userData.rnaMat = rnaMat;
          helix.add(m);
          rnaSpheres.push(m);
        }

        fitView(api, 26, LOCUS.length * B_DNA.rise + 10, 1.04);
        updateScene(0);
      },
      tick(api, dt) {
        if (!playing) { updateScene(0); return; }
        const held = pauseOn && !released && polBp >= TSS + PAUSE_OFFSET;
        const step = held ? 0 : rate * dt;
        polBp += step;
        modelTime += step / ELONG_RATE;
        if (polBp > LOCUS.length + 4) { polBp = TSS - 6; rnaN = 0; rnaSeq.length = 0; modelTime = 0; released = false; relBtn.disabled = false; }
        updateScene(step);
      }
    });

    function updateScene() {
      if (!helix) return;
      const i = Math.max(0, Math.min(LOCUS.length - 1, polBp));
      pol.position.set(0, i * B_DNA.rise, 0);

      // transcript length: one nucleotide per base pair past the TSS
      const want = Math.max(0, Math.floor(polBp - TSS));
      while (rnaSeq.length < want) {
        const b = LOCUS[Math.min(LOCUS.length - 1, TSS + rnaSeq.length)];
        rnaSeq.push(b === 'T' ? 'U' : b);          // RNA copies the coding strand, U for T
      }
      if (rnaSeq.length > want) rnaSeq.length = want;
      rnaN = rnaSeq.length;

      const shown = Math.min(rnaSpheres.length, rnaN);
      for (let j = 0; j < rnaSpheres.length; j++) {
        const m = rnaSpheres[j];
        if (j >= shown) { m.visible = false; continue; }
        m.visible = true;
        const base = rnaSeq[rnaN - 1 - j];
        m.material = m.userData.rnaMat[base] || m.userData.rnaMat.U;
        const t = j * 0.85;
        m.position.set(
          8.5 + t * 0.26 + Math.sin(t * 0.42) * 1.4,
          i * B_DNA.rise + 1.0 - t * 0.8,
          3.0 + Math.sin(t * 0.3) * 1.6
        );
      }

      const held = pauseOn && !released && polBp >= TSS + PAUSE_OFFSET;
      activeGlow.material.color.set(held ? PAL.warn : PAL.accent2);
      activeGlow.material.emissive.set(held ? PAL.warn : PAL.accent2);

      // melt the bubble under the enzyme
      const centre = polBp;
      const pairs = helix.userData.pairs;
      for (let k = 0; k < pairs.length; k++) {
        const d = Math.abs(k - centre);
        const open = (polBp > TSS - 4 && d < BUB) ? 1 - d / BUB : 0;
        const pg = pairs[k];
        if (pg.userData.openState !== undefined && Math.abs(pg.userData.openState - open) < 0.03) continue;
        pg.userData.openState = open;
        for (const ch of pg.children) {
          if (!ch.userData.rest) ch.userData.rest = ch.position.clone();
          const role = ch.userData.role;
          if (role === 'hbond') ch.visible = open < 0.06;
          else if (role === 'glyco') ch.visible = open < 0.35;
          else if (role === 'base') {
            const rest = ch.userData.rest;
            const rad = Math.hypot(rest.x, rest.z) || 1;
            ch.position.set(rest.x * (1 + open * 0.75 / rad * 3.2), rest.y, rest.z * (1 + open * 0.75 / rad * 3.2));
          }
        }
      }

      out1.set(
        `position  ${polBp < TSS ? 'promoter' : '+' + Math.round(polBp - TSS)} bp from TSS\n` +
        `transcript  ${rnaN} nt   ${held ? '— PAUSED (NELF/DSIF)' : ''}\n` +
        `model time  ${modelTime.toFixed(1)} s at 33 nt/s`
      );
    }

    const out1 = readout();
    f1.stage.append(el('div', { class: 'overlay' }, out1));

    const playBtn = button('Pause', () => {
      playing = !playing;
      playBtn.textContent = playing ? 'Pause' : 'Play';
    }, { primary: true });
    const relBtn = button('Release P-TEFb', () => { released = true; relBtn.disabled = true; });
    f1.controls.append(
      el('div', { class: 'ctl' }, el('span', { class: 'lab', text: 'Run' }),
        el('div', { class: 'btn-row' }, playBtn,
          button('Restart', () => { polBp = TSS - 6; rnaSeq.length = 0; rnaN = 0; modelTime = 0; released = false; relBtn.disabled = false; updateScene(); }))),
      slider({ label: 'Playback speed', min: 2, max: 30, step: 1, value: 9, format: v => v + ' bp/s', oninput: v => { rate = v; } }),
      el('div', { class: 'ctl' }, el('span', { class: 'lab', text: 'Promoter-proximal pause' }),
        toggle({ label: 'Pause at +40', value: true, onchange: v => { pauseOn = v; if (!v) released = false; } }),
        relBtn));

    w1.append(el('div', { class: 'prose' },
      el('h3', { text: 'The cycle has four acts, and three of them are regulated' }),
      el('ol', { class: 'steps' },
        el('li', { html: '<strong>Initiation.</strong> General factors assemble on the core promoter (TFIID recognises the TATA box or equivalent, bending the DNA almost 90°), TFIIH uses ATP to melt the duplex, and Pol II loads with the template threaded into its active-site cleft.' }),
        el('li', { html: '<strong>Promoter escape.</strong> The first ~10 nt are repeatedly synthesised and released — abortive initiation — until the enzyme breaks its grip on the general factors and commits.' }),
        el('li', { html: '<strong>Promoter-proximal pausing.</strong> Twenty to sixty bases in, NELF and DSIF stall the polymerase. It sits there, loaded and ready, until the kinase P-TEFb phosphorylates NELF, DSIF and the Pol II C-terminal domain. Most human genes are regulated here, not at recruitment: the polymerase is already waiting.' }),
        el('li', { html: '<strong>Elongation and termination.</strong> The phosphorylated CTD becomes a landing strip for capping, splicing and polyadenylation factors, so the transcript is processed while it is still being made. After the poly(A) signal is transcribed, cleavage releases the mRNA and the polymerase is eventually knocked off.' }))));

    /* ===================== 2. the machine that loads ====================== */
    const s2 = el('section', { class: 'band', style: 'padding-top:0' });
    const w2 = el('div', { class: 'wrap' });
    s2.append(w2);

    const f2 = fig({
      title: 'Assembling the pre-initiation complex',
      hint: 'step through the assembly',
      aspect: '21/9',
      legend: [[PAL.warn, 'TBP / TFIID'], [PAL.accent3, 'Pol II'], [PAL.accent2, 'Mediator'], ['#c678ff', 'enhancer-bound activators'], ['#ffd34d', 'phosphate']],
      note: 'Shapes are schematic blobs at roughly correct relative volumes, not structures. The real complex contains over 50 polypeptides; TFIIA, TFIIB, TFIIE and TFIIF are omitted. Enhancers shown adjacent are typically tens to hundreds of kilobases away — see the 3D genome chapter.'
    });
    w2.append(f2.root);

    const STEPS = [
      ['Core promoter', 'Naked DNA. The core promoter is just a sequence — a TATA box about 30 bp upstream, or in most human genes a looser CpG-island promoter with no TATA at all. Nothing happens until proteins arrive.'],
      ['TFIID binds', 'TBP, the TATA-binding subunit of TFIID, inserts two pairs of phenylalanines into the minor groove and kinks the DNA by about 90°. That bend is the platform everything else is measured from.'],
      ['Pol II loads', 'General transcription factors position Pol II with the TSS in its active-site cleft. TFIIH then melts ~11–15 bp with its ATP-dependent translocase, creating the open complex.'],
      ['Mediator + activators', 'Mediator is the adaptor: a 26-subunit complex that physically bridges distant enhancer-bound activators to the polymerase. This is the step that makes a promoter cell-type specific.'],
      ['CTD phosphorylated', 'Kinases in TFIIH and P-TEFb phosphorylate the 52 heptad repeats of the Pol II CTD. The pattern of marks along that tail is a code that recruits capping, splicing and cleavage factors in order.']
    ];
    let stepIx = 0;
    const picGroups = {};

    makeViewer(ctx, f2.stage, {
      camera: [0, 0, 120], autoRotateSpeed: 0.3, exposure: 1.2, bloom: { strength: 0.13, threshold: 1.9 },
      build(api) {
        const rootG = new THREE.Group();
        rootG.rotation.z = -Math.PI / 2;
        api.scene.add(rootG);
        const dna = buildHelix(THREE, LOCUS.slice(0, 70), { style: 'ladder' });
        rootG.add(dna);
        const at = bp => bp * B_DNA.rise;

        /* irregular closed surfaces, so a complex of them does not read as a pile
           of billiard balls — the small ones stay spherical, they are phosphates */
        const bumpSets = [
          [{ dir: [0.2, 1, 0.3], amp: 0.18, s: 0.45 }, { dir: [-0.9, -0.2, 0.4], amp: 0.14, s: 0.4 }],
          [{ dir: [-0.4, 0.9, -0.3], amp: 0.2, s: 0.4 }, { dir: [0.8, -0.4, 0.5], amp: 0.15, s: 0.45 }],
          [{ dir: [0.7, 0.6, 0.4], amp: 0.17, s: 0.42 }, { dir: [-0.5, -0.8, -0.3], amp: 0.13, s: 0.42 }]
        ];
        let blobN = 0;
        const blob = (r, color, opacity, scale) => {
          const geo = r < 1.2
            ? new THREE.SphereGeometry(r, 18, 14)
            : blobGeometry(THREE, r, bumpSets[blobN++ % bumpSets.length], [1, 1, 1], 36);
          const m = new THREE.Mesh(geo,
            wet(color, { transparent: opacity < 1, opacity, rough: 0.26, clearcoat: 0.7 }));
          if (scale) m.scale.set(...scale);
          return m;
        };
        // local −x is screen-up after the parent's −90° roll
        const tag = (text, color, bp, up) => {
          const sp = label(text, { color, size: 3.2 });
          sp.position.set(-up, at(bp), 0);
          return sp;
        };

        // TFIID sits on the DNA; everything else is stacked "above" it,
        // which after the parent's −90° roll means local −x.
        const g1 = new THREE.Group();
        const tbp = blob(4.2, PAL.warn, 0.5, [1, 1.1, 1]);
        tbp.position.set(0, at(21), 3.4);
        g1.add(tbp, tag('TFIID / TBP', PAL.warn, 21, 9));
        // Pol II
        const g2 = new THREE.Group();
        const polB = blob(7.4, 0x7aa2ff, 0.3, [1, 1.2, 1.05]);
        polB.position.set(0, at(48), 0);
        const ctd = new THREE.Group();
        for (let k = 0; k < 8; k++) {
          const sph = blob(0.8, 0x9fc0ff, 0.9);
          sph.position.set(9 + k * 1.1, at(48) - 7 - k * 2.0, Math.sin(k) * 1.2);
          ctd.add(sph);
        }
        g2.add(polB, ctd, tag('Pol II', PAL.accent3, 48, 12));
        // Mediator bridging an enhancer
        const g3 = new THREE.Group();
        const med = blob(6.4, 0xff4fa3, 0.32, [1, 1.15, 1]);
        med.position.set(-13, at(40), 0);
        const enh = blob(3.6, 0xc678ff, 0.6);
        enh.position.set(-15, at(4), 0);
        const curve = new THREE.QuadraticBezierCurve3(
          new THREE.Vector3(-15, at(4), 0), new THREE.Vector3(-31, at(22), 0), new THREE.Vector3(-13, at(40), 0));
        const arc = new THREE.Mesh(new THREE.TubeGeometry(curve, 48, 0.45, 8, false),
          mat(0xc678ff, { transparent: true, opacity: 0.7 }));
        const stalk = new THREE.Mesh(new THREE.TubeGeometry(
          new THREE.LineCurve3(new THREE.Vector3(-13, at(40), 0), new THREE.Vector3(-2, at(46), 0)), 8, 0.35, 8, false),
          mat(0xff4fa3, { transparent: true, opacity: 0.6 }));
        g3.add(med, enh, arc, stalk, tag('Mediator', PAL.accent2, 40, 22), tag('enhancer', '#c678ff', 4, 21));
        // phosphates on the CTD
        const g4 = new THREE.Group();
        for (let k = 0; k < 8; k++) {
          const p = blob(0.6, 0xffd34d, 1);
          p.position.set(9 + k * 1.1 + 1.2, at(48) - 7 - k * 2.0 + 0.9, Math.sin(k) * 1.2 + 0.8);
          g4.add(p);
        }
        g4.add(tag('CTD phosphorylated', '#ffd34d', 22, -23));

        picGroups.g1 = g1; picGroups.g2 = g2; picGroups.g3 = g3; picGroups.g4 = g4;
        picGroups.root = dna;
        picGroups.api = api;
        dna.add(g1, g2, g3, g4);   // children of the centred helix group
        applyStep();
      }
    });

    function applyStep() {
      if (!picGroups.g1) return;
      picGroups.g1.visible = stepIx >= 1;
      picGroups.g2.visible = stepIx >= 2;
      picGroups.g3.visible = stepIx >= 3;
      picGroups.g4.visible = stepIx >= 4;
      /* refit on every step: the first step is a bare duplex and the last is a
         complex three times as tall, so one fixed framing leaves most of them small */
      if (picGroups.api) fitBox(picGroups.api, visibleBox(THREE, picGroups.root), 1.03);
      out2.set(`${stepIx + 1}/5  ${STEPS[stepIx][0]}`);
      stepText.textContent = STEPS[stepIx][1];
    }
    const out2 = readout();
    f2.stage.append(el('div', { class: 'overlay' }, out2));
    const stepSeg = segmented({
      label: 'Assembly step', value: 0,
      options: STEPS.map((s, i) => [i, s[0]]),
      onchange: v => { stepIx = v; applyStep(); }
    });
    f2.controls.append(stepSeg,
      el('div', { class: 'ctl' }, el('span', { class: 'lab', text: ' ' }),
        el('div', { class: 'btn-row' },
          button('Next step', () => { stepIx = (stepIx + 1) % STEPS.length; stepSeg.select(stepIx); applyStep(); }, { primary: true }))));
    const stepText = el('figcaption', { class: 'fig-note', text: STEPS[0][1] });
    f2.root.append(stepText);

    /* ===================== 3. bursting ==================================== */
    const s3 = el('section', { class: 'band', style: 'padding-top:0' });
    const w3 = el('div', { class: 'wrap' });
    s3.append(w3);
    w3.append(el('div', { class: 'prose' },
      el('h2', { text: 'Genes fire in bursts' }),
      el('p', { html: 'Single-molecule imaging and single-cell counting both show the same thing: a promoter is not a tap running at a steady rate. It flips between an <strong>ON</strong> state, during which polymerases load every few seconds, and an <strong>OFF</strong> state that can last minutes to hours. Transcription therefore arrives in <strong>bursts</strong>, and the mRNA count in any one cell is a random sample of that process convolved with mRNA decay.' }),
      el('p', { html: 'This is not noise in the measurement; it is noise in the biology, and it has structure. Two promoters with the <em>same</em> mean expression can differ completely in burst size (how many transcripts per ON episode, ≈ k<sub>tx</sub>/k<sub>off</sub>) and burst frequency (how often ON happens, ≈ k<sub>on</sub>). Regulators generally change burst frequency; core promoter architecture tends to set burst size. Play with the sliders until you can hold the mean fixed while the distribution goes from nearly Poisson to wildly over-dispersed.' })));

    const f3 = fig({
      title: 'Two-state promoter: same mean, different noise',
      hint: 'drag the rate constants',
      aspect: '16/9',
      note: 'A simplified telegraph-model simulation (240 cells, Euler steps of 0.2 min; decay approximated per step rather than drawn exactly). Rates are in min⁻¹ and are illustrative, though the defaults sit in the range measured for mammalian genes. Analytic mean and Fano factor for the telegraph model are shown for comparison with the simulation.'
    });
    w3.append(f3.root);

    let kOn = 0.1, kOff = 1.0, kTx = 20, kDeg = 0.07, seed = 7;
    let sim = null;
    function simulate() {
      const r = rng(seed);
      const CELLS = 240, dt = 0.2, T = 600, steps = Math.round(T / dt);
      const m = new Float64Array(CELLS), on = new Uint8Array(CELLS);
      const trace = new Float64Array(steps), traceOn = new Uint8Array(steps);
      for (let s = 0; s < steps; s++) {
        for (let c = 0; c < CELLS; c++) {
          if (on[c]) { if (r() < kOff * dt) on[c] = 0; } else if (r() < kOn * dt) on[c] = 1;
          if (on[c]) m[c] += Math.floor(kTx * dt + r());
          const dec = m[c] * kDeg * dt;
          m[c] = Math.max(0, m[c] - Math.floor(dec + r()));
        }
        trace[s] = m[0]; traceOn[s] = on[0];
      }
      let sum = 0, sum2 = 0, max = 0;
      for (let c = 0; c < CELLS; c++) { sum += m[c]; sum2 += m[c] * m[c]; max = Math.max(max, m[c]); }
      const mean = sum / CELLS, varr = sum2 / CELLS - mean * mean;
      const bins = new Array(26).fill(0);
      const binW = Math.max(1, Math.ceil((max + 1) / 25));
      for (let c = 0; c < CELLS; c++) bins[Math.min(25, Math.floor(m[c] / binW))]++;
      sim = { trace, traceOn, bins, binW, mean, varr, dt, T, cells: CELLS };
    }
    simulate();

    const c3 = canvas2d(ctx, f3.stage, (c, w, h) => drawBurst(c, w, h));
    const out3 = readout();
    f3.stage.append(el('div', { style: 'position:absolute;right:10px;top:10px;max-width:min(94%,420px)' }, out3));

    function drawBurst(c, w, h) {
      if (!sim) return;
      const pad = 46, gap = 26;
      const topH = (h - gap - 58) * 0.56, botH = (h - gap - 58) * 0.44;
      const x0 = pad, x1 = w - 16;
      // ---- trace
      let mx = 1; for (let i = 0; i < sim.trace.length; i++) mx = Math.max(mx, sim.trace[i]);
      const ty = v => 18 + topH * (1 - v / (mx * 1.1));
      c.fillStyle = '#0d141b'; c.fillRect(x0, 18, x1 - x0, topH);
      // ON shading
      c.fillStyle = 'rgba(46,230,194,.14)';
      let runStart = -1;
      for (let i = 0; i < sim.traceOn.length; i++) {
        const on = sim.traceOn[i];
        if (on && runStart < 0) runStart = i;
        if ((!on || i === sim.traceOn.length - 1) && runStart >= 0) {
          const xa = x0 + (x1 - x0) * runStart / sim.traceOn.length;
          const xb = x0 + (x1 - x0) * i / sim.traceOn.length;
          c.fillRect(xa, 18, Math.max(1, xb - xa), topH);
          runStart = -1;
        }
      }
      c.strokeStyle = PAL.accent3; c.lineWidth = 1.6; c.beginPath();
      for (let i = 0; i < sim.trace.length; i++) {
        const X = x0 + (x1 - x0) * i / sim.trace.length, Y = ty(sim.trace[i]);
        i ? c.lineTo(X, Y) : c.moveTo(X, Y);
      }
      c.stroke();
      c.fillStyle = PAL.ink3; c.font = "500 11px 'IBM Plex Mono', monospace";
      c.textAlign = 'right'; c.textBaseline = 'middle';
      c.fillText(Math.round(mx * 1.1), x0 - 6, ty(mx * 1.1));
      c.fillText('0', x0 - 6, ty(0));
      c.textAlign = 'left';
      c.fillStyle = PAL.ink2; c.font = '500 11.5px Inter, sans-serif';
      c.fillText('one cell over 10 h — shaded = promoter ON', x0 + 6, 30);
      c.fillStyle = PAL.ink3; c.font = "500 11px 'IBM Plex Mono', monospace";
      c.textAlign = 'center'; c.fillText('time →', (x0 + x1) / 2, 18 + topH + 13);

      // ---- histogram
      const hy0 = 18 + topH + gap;
      let hmax = 1; sim.bins.forEach(b => hmax = Math.max(hmax, b));
      const bw = (x1 - x0) / sim.bins.length;
      sim.bins.forEach((b, i) => {
        const bh = botH * b / hmax;
        c.fillStyle = i * sim.binW <= sim.mean && (i + 1) * sim.binW > sim.mean ? PAL.accent : '#2b6f8f';
        c.fillRect(x0 + i * bw + 1, hy0 + botH - bh, Math.max(1, bw - 2), bh);
      });
      c.strokeStyle = '#1e2832'; c.beginPath(); c.moveTo(x0, hy0 + botH); c.lineTo(x1, hy0 + botH); c.stroke();
      c.fillStyle = PAL.ink2; c.font = '500 11.5px Inter, sans-serif'; c.textAlign = 'left';
      c.fillText(`${sim.cells} cells at steady state — mRNA per cell`, x0 + 6, hy0 + 12);
      c.fillStyle = PAL.ink3; c.font = "500 11px 'IBM Plex Mono', monospace";
      c.textAlign = 'center';
      for (let i = 0; i <= sim.bins.length; i += 5) c.fillText(i * sim.binW, x0 + i * bw, hy0 + botH + 14);

      const aMean = kTx * kOn / ((kOn + kOff) * kDeg);
      const aFano = 1 + (kTx * kOff) / ((kOn + kOff) * (kOn + kOff + kDeg));
      out3.set(
        `burst size ≈ ${(kTx / kOff).toFixed(1)} mRNA   frequency ≈ ${(kOn / kDeg).toFixed(1)} per mRNA lifetime\n` +
        `simulated mean ${sim.mean.toFixed(1)}   Fano ${(sim.varr / Math.max(1e-9, sim.mean)).toFixed(1)}   CV ${(Math.sqrt(sim.varr) / Math.max(1e-9, sim.mean)).toFixed(2)}\n` +
        `analytic   mean ${aMean.toFixed(1)}   Fano ${aFano.toFixed(1)}   (Poisson would be 1.0)`
      );
    }
    const redo = () => { simulate(); c3.render(); };
    f3.controls.append(
      slider({ label: 'k_on  (OFF→ON)', min: 0.02, max: 2, step: 0.02, value: kOn, format: v => v.toFixed(2) + '/min', oninput: v => { kOn = v; redo(); } }),
      slider({ label: 'k_off (ON→OFF)', min: 0.05, max: 5, step: 0.05, value: kOff, format: v => v.toFixed(2) + '/min', oninput: v => { kOff = v; redo(); } }),
      slider({ label: 'k_tx (loading)', min: 1, max: 40, step: 1, value: kTx, format: v => v + '/min', oninput: v => { kTx = v; redo(); } }),
      slider({ label: 'k_deg (decay)', min: 0.01, max: 0.3, step: 0.01, value: kDeg, format: v => `${v.toFixed(2)}/min · t½ ${(Math.LN2 / v).toFixed(0)}m`, oninput: v => { kDeg = v; redo(); } }),
      el('div', { class: 'ctl' }, el('span', { class: 'lab', text: 'Sampling' }),
        el('div', { class: 'btn-row' }, button('New run', () => { seed = (seed * 7 + 13) % 99991; redo(); }))));

    w3.append(el('div', { class: 'callout' },
      el('h4', { text: 'What this means downstream' }),
      el('p', { html: 'When you see a single-cell dataset where a gene is "expressed in 40% of cells", that is usually not two cell types — it is one promoter caught ON or OFF. Burst kinetics, not measurement dropout, set the floor on how confidently you can call a gene off in one cell. The <code>singlecell</code> chapter deals with the statistics, and <code>regulation</code> with what moves k<sub>on</sub>.' })));

    w3.append(el('div', { class: 'grid', style: 'margin:22px 0 6px' },
      stat('~2 kb/min', 'elongation rate', 'Measured in mammalian cells. A 2.2 Mb gene such as DMD therefore takes about 16 hours to transcribe once.'),
      stat('~17 bp', 'transcription bubble', 'The melted region inside Pol II, with an 8–9 bp RNA:DNA hybrid at its core.'),
      stat('52', 'CTD heptad repeats', 'YSPTSPS, repeated 52 times in humans. Their phosphorylation pattern times capping, splicing and cleavage.'),
      stat('most', 'active promoters are paused', 'Estimates range from a third of genes in early GRO-seq to most active promoters in later PRO-seq work, depending on assay and threshold. Either way, release rather than recruitment is a common control point.')));

    /* ===================== 4. processing =================================== */
    const s4 = el('section', { class: 'band', style: 'padding-top:0' });
    s4.append(el('div', { class: 'wrap' },
      el('div', { class: 'prose' },
        el('h2', { text: 'The transcript is finished before it is finished' }),
        el('p', { html: 'Three modifications turn a nascent transcript into an mRNA, and all three happen <strong>co-transcriptionally</strong>, on the CTD, while the polymerase is still moving. A <strong>7-methylguanosine cap</strong> is added to the 5′ end after only ~25 nt; it protects against exonucleases and is the handle the ribosome uses. <strong>Introns are spliced out</strong> by the spliceosome as they emerge. At the end, recognition of the poly(A) signal triggers <strong>cleavage and polyadenylation</strong> — a ~200 nt A tail that sets mRNA stability and export competence.' }),
        el('p', { html: 'Because this is all one coupled process, slowing the polymerase changes which splice sites get used: a weak upstream site that would have been skipped has time to be recognised. Transcription speed is therefore part of the splicing code, which is one reason purely sequence-based splice predictors have a ceiling. The <code>gene</code> chapter takes splicing apart in detail, and <code>alphagenome</code> shows what a model can and cannot recover from sequence alone.' }),
        el('h3', { text: 'Where this leaves us' }),
        el('p', { html: 'You now have the first half of the central dogma as a physical process with rates, footprints and control points. The next chapter reads the transcript: how 61 sense codons map onto 20 amino acids, and why that mapping is redundant in a very particular pattern.' })),
      quiz(ctx, [
        {
          q: 'An mRNA reads <code>5′-AUGGCGUAA-3′</code>. What was the template strand at that position?',
          options: ['5′-ATGGCGTAA-3′', '3′-TACCGCATT-5′', '5′-TACCGCATT-3′', 'Either strand — both are copied'],
          answer: 1,
          why: 'RNA is built antiparallel and complementary to the template, so the template reads 3′-TACCGCATT-5′. Note that the <em>coding</em> strand, 5′-ATGGCGTAA-3′, matches the mRNA with T for U — which is why browsers show you the coding strand. Only one strand is template at a given gene, but which one depends on the gene\'s orientation.'
        },
        {
          q: 'A drug blocks P-TEFb kinase activity. What is the most direct consequence at most human genes?',
          options: ['Pol II never reaches the promoter', 'Pol II initiates but stays stalled 20–60 bp downstream', 'mRNAs are made without caps', 'Transcription speeds up because pausing is relieved'],
          answer: 1,
          why: 'P-TEFb phosphorylates NELF, DSIF and the CTD to release paused polymerase. Blocking it leaves initiation and the paused complex intact but prevents productive elongation — which is exactly why P-TEFb inhibitors hit short-lived, highly-paused transcripts such as MYC hardest, and why they were pursued as cancer drugs.'
        },
        {
          q: 'Two genes have identical mean mRNA counts, but gene A has Fano factor 1.1 and gene B has 15. What differs?',
          options: ['Gene B is transcribed faster', 'Gene B is expressed in more cells', 'Gene B fires in rare large bursts; gene A trickles near-constitutively', 'Gene A has a longer mRNA half-life'],
          answer: 2,
          why: 'A Fano factor near 1 is Poisson — what you get when each transcription event is independent, i.e. an almost always-ON promoter. Over-dispersion at fixed mean means the same transcripts arrive in clumps: large burst size, low burst frequency. Half-life does affect noise (longer-lived mRNA averages over bursts and lowers the Fano factor), but it cannot be inferred from the mean alone.'
        }
      ])));

    root.append(s1, s2, s3, s4);
  }
};

function stat(n, title, body) {
  return el('article', { class: 'card' },
    el('span', { class: 'stat', text: n }), el('h4', { text: title }), el('p', { text: body }));
}
