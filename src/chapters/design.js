import {
  el, fig, makeViewer, fitView, slider, segmented, button, readout, canvas2d, quiz,
  cleanSeq, revComp, translate, mat, label, rng, gauss, showcase, contactShadow,
  PAL, BASE_COLOR, THREE
} from '../kit.js';
import { fitObject } from '../lib/pdb.js';
import { buildHelix, backbonePoint, B_DNA } from '../lib/helix.js';

/* A model exon read in frame from index 0, so that every repair outcome has a
   consequence we can compute rather than assert. */
/* 20 codons, no stop in frame 0, carrying an AGG PAM at 27-29 and two decoy PAMs. */
const TARGET = 'ATGGCCACCGAGCTGAAGCGCATCTGCAGGTTCAACGTGCAGGACCTGATCAAGGCCTAC';
const GUIDE = 'CCGAGCTGAAGCGCATCTGC';
const SEED_LEN = 10;          // PAM-proximal positions that cannot tolerate mismatch
const RISE = B_DNA.rise;

/* ---------- target-site search, done on both strands ---------- */
function findSites(seq) {
  const sites = [];
  for (let p = 0; p + 2 < seq.length; p++) {
    if (seq[p + 1] === 'G' && seq[p + 2] === 'G' && p >= 20) {
      sites.push({ strand: 1, pam: p, proto: seq.slice(p - 20, p), cut: p - 3, pamSeq: seq.slice(p, p + 3) });
    }
    if (seq[p] === 'C' && seq[p + 1] === 'C' && p + 22 < seq.length) {
      sites.push({ strand: -1, pam: p, proto: revComp(seq.slice(p + 3, p + 23)), cut: p + 6, pamSeq: revComp(seq.slice(p, p + 3)) });
    }
  }
  return sites.sort((a, b) => a.cut - b.cut);
}
/* mismatch positions counted from the PAM-proximal end: 1 = next to the PAM */
function mismatches(guide, proto) {
  const out = [];
  for (let i = 0; i < 20; i++) if (guide[i] !== proto[i]) out.push(20 - i);
  return out;
}
/* Simplified cutting rule reflecting the published trend, not a trained model. */
function cuts(mm) {
  if (mm.some(p => p <= SEED_LEN)) return { cut: false, why: 'mismatch inside the PAM-proximal seed' };
  if (mm.length > 3) return { cut: false, why: 'too many PAM-distal mismatches' };
  return { cut: true, why: mm.length ? `${mm.length} PAM-distal mismatch${mm.length > 1 ? 'es' : ''} tolerated` : 'perfect match' };
}
const mutate = (s, i) => s.slice(0, i) + ({ A: 'C', C: 'A', G: 'T', T: 'G' }[s[i]]) + s.slice(i + 1);

function frameConsequence(before, after) {
  const d = after.length - before.length;
  const pBefore = translate(before), pAfter = translate(after);
  const stop = pAfter.indexOf('*');
  const frameshift = d % 3 !== 0;
  let verdict;
  if (d === 0) verdict = 'sequence unchanged';
  else if (frameshift) verdict = `frameshift (${d > 0 ? '+' : ''}${d} bp) — everything downstream is mistranslated`;
  else verdict = `in-frame (${d > 0 ? '+' : ''}${d} bp) — protein keeps its reading frame`;
  if (stop >= 0 && (pBefore.indexOf('*') < 0 || stop < pBefore.indexOf('*')))
    verdict += `; premature stop at codon ${stop + 1}`;
  return { verdict, pBefore, pAfter, d };
}

export default {
  title: 'Editing and design',
  lede: 'Reading a genome is now cheap. Writing one is the harder half: a nuclease can be aimed at a 20-base address, but what the cell does after the cut is a probability distribution, and getting the machine into the right tissue is still the limiting step.',
  questions: ['How does Cas9 find one site in 3 Gb?', 'Why are edits a distribution?', 'What do base and prime editors fix?', 'What is actually hard: cutting or delivery?'],

  async render(root, ctx) {

    /* ====================== 0. showcase: the cut itself ====================== */
    /* The first section of this chapter used to spend four paragraphs describing a
       sequence of events — PAM, R-loop, seed check, blunt cut — that is far easier to
       watch than to read. The showcase carries that narrative; the prose below it is
       now only what the picture cannot say. */
    {
      const WIN = 40;                               // bases of TARGET drawn here
      const SEQ = TARGET.slice(0, WIN);
      const PAM_I = 27;                             // AGG at 27–29
      const PROTO_FROM = 7, PROTO_TO = 26;
      const CUT_I = 24;                             // blunt break 3 bp from the PAM
      const RISE_S = B_DNA.rise;
      const yOfS = i => i * RISE_S - ((WIN - 1) * RISE_S) / 2;

      let axis = null, stage = 0, cutShift = 0;
      const hero = c => mat(c, { rough: 0.3, metal: 0.04, physical: true, clearcoat: 0.55 });

      /* local point on the duplex: base index, angle round the helix, radius */
      function local(i, deg, rad) {
        const a = THREE.MathUtils.degToRad(i * B_DNA.twist + deg);
        const shift = (stage >= 3 && i > CUT_I) ? cutShift : 0;
        return new THREE.Vector3(Math.cos(a) * rad, yOfS(i) + shift, Math.sin(a) * rad);
      }
      const anchor = (i, deg, rad) => () => axis
        ? axis.localToWorld(local(i, deg, rad))
        : new THREE.Vector3();

      /* A nuclease drawn as two lobes clamped round the duplex — the real enzyme is a
         bilobed clamp, so the shape is honest even though the surface is not. */
      function buildCas9() {
        const g = new THREE.Group();
        const body = hero(0x47596b);
        const lobe = (rx, ry, rz, x, y, z, m) => {
          const s = new THREE.Mesh(new THREE.SphereGeometry(1, 28, 20), m || body);
          s.scale.set(rx, ry, rz); s.position.set(x, y, z);
          return s;
        };
        g.add(lobe(4.6, 4.0, 4.2, 0, 1.4, 0));
        g.add(lobe(3.5, 3.1, 3.4, -0.5, -4.0, 0.4, hero(0x35465a)));
        g.add(lobe(2.3, 2.1, 2.3, 1.9, 5.0, -0.8, hero(0x5a7088)));
        /* the recognition lobe reaches round toward the PAM */
        g.add(lobe(1.8, 3.2, 1.8, -3.2, 2.6, -2.2, hero(0x3d5064)));
        return g;
      }

      /* the whole model, rebuilt per narrative stage */
      function buildStage(api) {
        if (axis) { api.scene.remove(axis.parent); disposeTree(axis.parent); }
        const root3 = new THREE.Group();
        axis = new THREE.Group();
        axis.rotation.z = -Math.PI / 2;              // lay the duplex along the wide axis
        root3.add(axis);
        root3.rotation.set(0.12, -0.34, -0.42);
        api.scene.add(root3);

        cutShift = stage === 3 ? 3.4 : stage === 4 ? 0.6 : 0;

        if (stage < 3) {
          const h = buildHelix(THREE, SEQ, { style: 'ball', detail: 'hero' });
          /* with the guide in place the non-target strand is pushed out of the duplex:
             that bulge is the R-loop, and without it the figure would only assert it */
          if (stage >= 1) {
            for (const pair of h.userData.pairs || []) {
              const i = pair.userData.i;
              if (i < PROTO_FROM || i > PROTO_TO) continue;
              const p1 = backbonePoint(THREE, i, 0, B_DNA);
              for (const ch of pair.children) {
                if (ch.userData.role === 'hbond') ch.visible = false;
                if (ch.userData.role === 'base' && ch.position.distanceTo(p1) > B_DNA.radius * 0.9) {
                  ch.position.x *= 1.95; ch.position.z *= 1.95;
                }
              }
            }
          }
          axis.add(h);
        } else {
          const left = SEQ.slice(0, CUT_I);
          const right = stage === 4 ? SEQ.slice(CUT_I + 1) : SEQ.slice(CUT_I);
          const hL = buildHelix(THREE, left, { style: 'ball', detail: 'hero', center: false });
          const hR = buildHelix(THREE, right, { style: 'ball', detail: 'hero', center: false });
          const base = -((WIN - 1) * RISE_S) / 2;
          hL.position.y = base;
          hR.position.y = base + CUT_I * RISE_S + cutShift;
          hR.rotation.y = THREE.MathUtils.degToRad(CUT_I * B_DNA.twist);
          axis.add(hL, hR);
        }

        /* PAM markers: every NGG, with the engaged one bright */
        for (const s of findSites(SEQ)) {
          const on = stage >= 1 && s.pam === PAM_I;
          const m = new THREE.Mesh(new THREE.SphereGeometry(on ? 1.6 : 1.1, 24, 18),
            mat(PAL.warn, {
              rough: 0.25, metal: 0.05, physical: true, clearcoat: 0.6,
              emissive: PAL.warn, emissiveIntensity: on ? 1.0 : 0.3
            }));
          m.position.copy(local(s.pam + 1, s.strand === 1 ? 0 : B_DNA.minorOffset, B_DNA.radius + 1.5));
          axis.add(m);
        }

        /* R-loop: guide RNA paired with the target strand, other strand pushed out */
        if (stage >= 1 && stage <= 3) {
          const pts = [];
          for (let i = PROTO_FROM; i <= PROTO_TO; i++) pts.push(local(i, B_DNA.minorOffset / 2, B_DNA.radius * 0.42));
          const curve = new THREE.CatmullRomCurve3(pts);
          const rna = new THREE.Mesh(new THREE.TubeGeometry(curve, 90, 0.62, 16, false),
            mat(PAL.accent2, { rough: 0.28, metal: 0.04, physical: true, clearcoat: 0.6 }));
          axis.add(rna);
          const capG = new THREE.SphereGeometry(0.62, 16, 12);
          [0, 1].forEach(t => {
            const c = new THREE.Mesh(capG, rna.material);
            c.position.copy(curve.getPoint(t));
            axis.add(c);
          });
          /* the sgRNA scaffold loops away from the duplex, gripped by the protein */
          const sc = [];
          for (let k = 0; k <= 10; k++) {
            const t = k / 10;
            sc.push(new THREE.Vector3(
              Math.cos(Math.PI * 2 * t) * 3.0 - 7.0 - 3.0,
              yOfS(PROTO_TO) + 2.0 + t * 1.4,
              Math.sin(Math.PI * 2 * t) * 3.0 + 2.0));
          }
          const scaf = new THREE.Mesh(
            new THREE.TubeGeometry(new THREE.CatmullRomCurve3(sc), 80, 0.55, 14, false),
            mat('#c678ff', { rough: 0.3, metal: 0.04, physical: true, clearcoat: 0.5 }));
          axis.add(scaf);
        }

        /* the break itself */
        if (stage === 3) {
          const ring = new THREE.Mesh(new THREE.TorusGeometry(B_DNA.radius + 1.1, 0.34, 16, 48),
            mat('#ff4d5e', { emissive: '#ff4d5e', emissiveIntensity: 1.6, rough: 0.3 }));
          ring.rotation.x = Math.PI / 2;
          ring.position.y = yOfS(CUT_I) + cutShift * 0.5;
          axis.add(ring);
        }
        if (stage === 4) {
          const scar = new THREE.Mesh(new THREE.SphereGeometry(1.6, 24, 18),
            mat(PAL.accent, { emissive: PAL.accent, emissiveIntensity: 0.8, rough: 0.3 }));
          scar.position.copy(local(CUT_I, 0, 0));
          axis.add(scar);
        }

        /* the enzyme */
        if (stage <= 3) {
          const cas = buildCas9();
          const at = stage === 0 ? 11 : PAM_I - 2;
          cas.position.copy(local(at, 0, 0));
          cas.position.x += B_DNA.radius + 1.2;
          cas.position.z -= 3.4;
          cas.rotation.z = -Math.PI / 2;
          axis.add(cas);
        }

        const sh = contactShadow(26, { opacity: 0.4, squash: 0.5 });
        sh.position.y = -9;
        root3.add(sh);
        return root3;
      }

      const sc = showcase(ctx, {
        kicker: 'How a nuclease finds one address in three billion',
        title: 'Two letters, a seed, and a blunt cut',
        lede: 'Cas9 carries a 20-nucleotide guide and cuts DNA that matches it. Getting from a collision with random DNA to a double-strand break at one chosen site takes four checks, in a fixed order. Scroll through them.',
        viewer: {
          camera: [0, 8, 64], target: [0, 0, 0],
          dof: { aperture: 0.00038, maxblur: 0.004 },
          minDistance: 12, maxDistance: 160,
          build(api) {
            buildStage(api);
            api.scene.fog = new THREE.FogExp2(0x070a0e, 0.0045);
          }
        },
        steps: [
          {
            title: 'It checks for a PAM first',
            body: 'Unwinding three billion base pairs to test each one would take longer than a cell cycle. Instead the enzyme collides with DNA and looks for a <strong>PAM</strong> — for <em>S. pyogenes</em> Cas9, the three bases 5′-NGG-3′ immediately 3′ of the target. Only where one is present does it invest energy in prying the duplex open. NGG occurs about every 8 bp in random sequence, so it dwells for microseconds at a few hundred million candidate sites rather than three billion.',
            camera: [2, 2, 60], target: [0, 0, 0],
            onEnter(api) { if (api && stage !== 0) { stage = 0; buildStage(api); } },
            pins: () => [
              { at: anchor(PAM_I + 1, 0, B_DNA.radius + 1.5), label: 'A PAM', detail: "5′-AGG-3′ · one of 5 here", tone: '4' },
              { at: anchor(11, 0, B_DNA.radius + 5.4), label: 'Cas9', detail: 'bilobed clamp, ~160 kDa', tone: '3' }
            ]
          },
          {
            title: 'Then it opens an R-loop',
            body: 'With a PAM engaged, the duplex is pried apart next to it and the guide invades. The guide pairs with the <strong>target strand</strong> while the other strand is displaced as a loop of single-stranded DNA — the <strong>R-loop</strong>. The twenty paired bases are the address; the structured scaffold behind them is the part the protein grips.',
            camera: [14, 6, 46], target: [8, 0, 0],
            onEnter(api) { if (api && stage !== 1) { stage = 1; buildStage(api); } },
            pins: () => [
              { at: anchor(16, B_DNA.minorOffset / 2, B_DNA.radius * 0.42), label: 'Guide RNA', detail: '20 nt spacer', tone: '2' },
              { at: anchor(PROTO_FROM + 4, B_DNA.minorOffset, B_DNA.radius * 1.6), label: 'Displaced strand', detail: 'the R-loop', tone: '3' }
            ]
          },
          {
            title: 'Pairing is checked from the PAM outward',
            body: 'The check is progressive, and it starts at the PAM end. The ten or so PAM-proximal bases are the <strong>seed</strong>: a mismatch there usually aborts the whole process. Mismatches at the far end are frequently tolerated. That asymmetry is the single most useful fact about off-targets — a site differing from your guide only at the PAM-distal end is a real risk; one differing inside the seed usually is not.',
            camera: [8, -6, 46], target: [3, 0, 0],
            onEnter(api) { if (api && stage !== 2) { stage = 2; buildStage(api); } },
            pins: () => [
              { at: anchor(22, B_DNA.minorOffset / 2, B_DNA.radius * 0.5), label: 'Seed', detail: '10 PAM-proximal bases', tone: '1' },
              { at: anchor(9, B_DNA.minorOffset / 2, B_DNA.radius * 0.5), label: 'PAM-distal end', detail: 'mismatches often tolerated', tone: '2' }
            ]
          },
          {
            title: 'Both nuclease domains fire',
            body: 'When the R-loop completes, the two nuclease domains cut their respective strands at the same position, leaving a <strong>blunt double-strand break three base pairs upstream of the PAM</strong>. The enzyme then stays bound to the cut ends for minutes — which matters, because it blocks the repair machinery it has just summoned.',
            camera: [9, 5, 40], target: [6, 0, 0],
            onEnter(api) { if (api && stage !== 3) { stage = 3; buildStage(api); } },
            pins: () => [
              { at: anchor(CUT_I, 0, B_DNA.radius + 1.1), label: 'Blunt break', detail: '3 bp from the PAM', tone: '2' }
            ]
          },
          {
            title: 'The cell, not you, writes the answer',
            body: 'Cas9 makes a break and nothing else. Everything after it is the cell\'s own repair: end joining that usually loses or gains a few bases, or — in dividing cells only — homology-directed repair from a template. You are choosing between <strong>distributions</strong> of outcomes, which is what the rest of this chapter is about.',
            camera: [-1, 6, 58], target: [2, 2, 0],
            onEnter(api) { if (api && stage !== 4) { stage = 4; buildStage(api); } },
            pins: () => [
              { at: anchor(CUT_I, 0, 0), label: 'Repaired, one base short', detail: 'a frameshift, here', tone: '1' }
            ]
          }
        ]
      });
      root.append(el('section', { class: 'band', style: 'padding-bottom:0' },
        el('div', { class: 'wrap' }, sc.root)));
    }

    /* ====================== 1. how Cas9 finds its target ===================== */
    const s1 = el('section', { class: 'band' });
    const w1 = el('div', { class: 'wrap' });
    s1.append(w1);
    w1.append(el('div', { class: 'prose' },
      el('h2', { text: 'An addressable nuclease' }),
      el('p', { html: 'Cas9 is a bacterial immune protein that carries a short RNA and cuts DNA matching it. In the lab form, that RNA is a <strong>single guide RNA</strong>: a 20-nucleotide <strong>spacer</strong> that specifies the address, fused to a structured scaffold that the protein grips. Change the 20 nucleotides and you have re-aimed the enzyme. That is the whole reason CRISPR displaced zinc fingers and TALENs — the targeting module is now a cheap oligonucleotide rather than a re-engineered protein.' }),
      el('p', { html: 'The figure below puts that search under your control. Move the mismatch slider into the seed and the enzyme scans the whole sequence without cutting; move it to the PAM-distal end and it cuts anyway. Then choose what the cell does with the break, and read the consequence for the protein off the translated sequence.' })));

    const f1 = fig({
      title: 'Aim a nuclease, then watch the cell repair it',
      hint: 'drag to orbit · press Run · move the mismatch slider',
      aspect: '2/1',
      legend: [[PAL.A, 'A'], [PAL.T, 'T'], [PAL.C, 'C'], [PAL.G, 'G'], [PAL.accent2, 'guide RNA / R-loop'], [PAL.warn, 'PAM'], ['#ff4d5e', 'cut']],
      note: 'The helix geometry is to scale for B-form DNA; Cas9 is drawn as a stylised body, not its real structure. Cutting uses a deliberately simple rule — no mismatch in the ten PAM-proximal bases and at most three elsewhere — which reproduces the published seed-sensitivity trend but is not a trained specificity model. Repair outcomes are applied as you choose them; in a real cell you would get a mixture, as the next figure shows.'
    });
    w1.append(f1.root);

    const st = {
      seq: TARGET, orig: TARGET, guide: GUIDE, mm: 0, repair: 'nhej-1',
      phase: 'idle', cas: 0, pamIdx: -1, pause: 0, site: null, timer: 0, scanned: 0, cutAt: null
    };
    const REPAIRS = {
      'nhej-1': { label: 'NHEJ −1 bp', apply: (s, c) => s.slice(0, c - 1) + s.slice(c), note: 'End-joining with loss of a single base — the most common class of outcome at many sites.' },
      'nhej+1': { label: 'NHEJ +1 bp', apply: (s, c) => s.slice(0, c) + 'A' + s.slice(c), note: 'A one-base insertion, templated by the staggered end Cas9 sometimes leaves. Very common at some targets.' },
      'nhej-3': { label: 'NHEJ −3 bp', apply: (s, c) => s.slice(0, c - 2) + s.slice(c + 1), note: 'A three-base deletion keeps the reading frame — which is why knockout screens never reach 100% loss of function.' },
      'hdr': { label: 'HDR + tag', apply: (s, c) => s.slice(0, c) + 'GAATTC' + s.slice(c), note: 'Homology-directed repair inserts whatever your donor template carries — here a six-base site. Only available in S/G2, and usually the minority outcome.' }
    };

    let gTarget = null, cas9 = null, helixL = null, helixR = null, axis = null;
    const out = readout('press Run');
    f1.stage.append(el('div', { class: 'overlay' }, out));

    function disposeTree(g) {
      g.traverse(o => { o.geometry?.dispose?.(); const m = o.material; if (Array.isArray(m)) m.forEach(x => x.dispose?.()); else m?.dispose?.(); });
    }
    const yOf = (i, n) => i * RISE - ((n - 1) * RISE) / 2;

    function markRloop(helix, from, to, lo) {
      for (const pair of helix.userData.pairs) {
        const i = pair.userData.i + lo;
        if (i < from || i > to) continue;
        const p1 = backbonePoint(THREE, pair.userData.i, 0, B_DNA);
        for (const ch of pair.children) {
          if (ch.userData.role === 'hbond') ch.visible = false;
          if (ch.userData.role === 'base' && ch.position.distanceTo(p1) > B_DNA.radius * 0.9) {
            ch.position.multiplyScalar(1.0); ch.position.x *= 1.75; ch.position.z *= 1.75;
          }
        }
      }
    }

    function rebuild(api) {
      if (!api) return;
      if (gTarget) { api.scene.remove(gTarget); disposeTree(gTarget); }
      gTarget = new THREE.Group();
      axis = new THREE.Group();
      axis.rotation.z = -Math.PI / 2;           // lay the helix along the wide axis
      gTarget.add(axis);
      /* A 60 bp duplex is seventeen times longer than it is wide, so laid out flat it
         can only ever fill a thin band of the frame. Turning it a little off-axis
         foreshortens the length, which lets the camera come closer, and gives the
         figure some depth instead of a strip of beads. */
      gTarget.rotation.set(0.16, -0.5, -0.30);
      api.scene.add(gTarget);

      const seq = st.seq, n = seq.length;
      const cut = (st.phase === 'cut' || st.phase === 'repaired') ? st.cutAt : null;

      if (cut == null) {
        helixL = buildHelix(THREE, seq, { style: 'ball' });
        axis.add(helixL); helixR = null;
      } else {
        const left = seq.slice(0, cut), right = seq.slice(cut);
        helixL = buildHelix(THREE, left, { style: 'ball', center: false });
        helixR = buildHelix(THREE, right, { style: 'ball', center: false });
        const shift = -((n - 1) * RISE) / 2;
        helixL.position.y = shift;
        helixR.position.y = shift + cut * RISE + 2.6;      // visible gap at the break
        helixR.rotation.y = THREE.MathUtils.degToRad(cut * B_DNA.twist);  // keep the helical phase
        axis.add(helixL, helixR);
        const flash = new THREE.Mesh(new THREE.TorusGeometry(B_DNA.radius + 0.9, 0.3, 16, 44),
          mat(0xff4d5e, { emissive: 0xff4d5e, emissiveIntensity: 1.2, rough: 0.3 }));
        flash.rotation.x = Math.PI / 2;
        flash.position.y = shift + cut * RISE + 1.3;
        axis.add(flash);
      }

      // PAM markers
      for (const s of findSites(seq)) {
        const m = new THREE.Mesh(new THREE.SphereGeometry(0.95, 22, 16),
          mat(s.strand === 1 ? PAL.warn : '#8a6a1f', {
            rough: 0.28, metal: 0.04, physical: true, clearcoat: 0.5,
            emissive: PAL.warn, emissiveIntensity: 0.5
          }));
        const y = yOf(s.pam + 1, n) + (cut != null && s.pam > cut ? 2.6 : 0);
        const a = THREE.MathUtils.degToRad((s.pam + 1) * B_DNA.twist + (s.strand === 1 ? 0 : B_DNA.minorOffset));
        m.position.set(Math.cos(a) * (B_DNA.radius + 1.4), y, Math.sin(a) * (B_DNA.radius + 1.4));
        axis.add(m);
      }

      // bound state: R-loop + guide RNA
      if (st.site && (st.phase === 'bound' || st.phase === 'cut' || st.phase === 'repaired')) {
        const s = st.site;
        const from = s.strand === 1 ? s.pam - 20 : s.pam + 3;
        const to = s.strand === 1 ? s.pam - 1 : s.pam + 22;
        if (cut == null) markRloop(helixL, from, to, 0);
        const pts = [];
        for (let i = from; i <= to; i++) {
          const a = THREE.MathUtils.degToRad(i * B_DNA.twist + B_DNA.minorOffset / 2);
          pts.push(new THREE.Vector3(Math.cos(a) * (B_DNA.radius * 0.45), yOf(i, n), Math.sin(a) * (B_DNA.radius * 0.45)));
        }
        const curve = new THREE.CatmullRomCurve3(pts);
        const grMat = mat(PAL.accent2, {
          rough: 0.3, metal: 0.04, physical: true, clearcoat: 0.5,
          emissive: PAL.accent2, emissiveIntensity: 0.4
        });
        const gr = new THREE.Mesh(new THREE.TubeGeometry(curve, 90, 0.45, 14, false), grMat);
        axis.add(gr);
        const grCap = new THREE.SphereGeometry(0.45, 14, 10);
        [0, 1].forEach(t => {
          const c = new THREE.Mesh(grCap, grMat);
          c.position.copy(curve.getPoint(t));
          axis.add(c);
        });
      }

      // Cas9 body
      cas9 = new THREE.Group();
      const lobe = (r, x, y, c) => {
        const m = new THREE.Mesh(new THREE.SphereGeometry(r, 28, 20),
          mat(c, { rough: 0.32, metal: 0.04, physical: true, clearcoat: 0.5 }));
        m.position.set(x, y, 0); m.scale.set(1, 0.85, 0.9); return m;
      };
      cas9.add(lobe(4.1, 0, 0, 0x47596b), lobe(3.0, 0.6, 3.7, 0x5a7088), lobe(2.4, -0.8, -3.4, 0x35465a));
      const tag = label('Cas9', { color: PAL.ink, size: 2.6 });
      tag.position.set(0, 7.6, 0);
      cas9.add(tag);
      cas9.position.set(B_DNA.radius + 4.4, yOf(st.cas, n), 0);
      axis.add(cas9);

      fitObject(api, gTarget, 1.04);
      status();
    }

    function status() {
      const sites = findSites(st.seq);
      const g = st.mm ? mutate(st.guide, 20 - st.mm) : st.guide;
      let line = `guide 5'-${g.replace(/T/g, 'U')}-3'   (RNA)\n${sites.length} PAM sites in ${st.seq.length} bp`;
      if (st.phase === 'scan') line += `\nscanning… ${st.scanned} PAM sites tested`;
      if (st.site) {
        const mm = mismatches(g, st.site.proto);
        const v = cuts(mm);
        line += `\nbound at ${st.site.strand === 1 ? '+' : '−'} strand PAM ${st.site.pamSeq} · ${v.why}`;
      }
      if (st.phase === 'cut') line += `\nblunt break 3 bp from the PAM`;
      if (st.phase === 'repaired') line += `\nrepaired: ${REPAIRS[st.repair].label}`;
      if (st.phase === 'done') line += `\n${st.scanned} PAM sites tested, none cut`;
      out.set(line);
    }

    const view = makeViewer(ctx, f1.stage, {
      camera: [0, 0, 60],
      build(api) { rebuild(api); },
      tick(api, dt) {
        if (!cas9 || st.phase === 'idle' || st.phase === 'repaired' || st.phase === 'done') return;
        const n = st.seq.length;
        if (st.phase === 'scan') {
          const sites = findSites(st.seq);
          if (st.pamIdx >= sites.length) { st.phase = 'done'; status(); return; }
          const g = st.mm ? mutate(st.guide, 20 - st.mm) : st.guide;
          const target = sites[st.pamIdx];
          const ty = target.pam;
          if (st.pause > 0) {
            st.pause -= dt;
            if (st.pause <= 0) {
              st.scanned++;
              const v = cuts(mismatches(g, target.proto));
              if (v.cut) { st.site = target; st.cutAt = target.cut; st.phase = 'bound'; st.timer = 0; rebuild(api); return; }
              st.pamIdx++;
            }
            status();
          } else {
            st.cas += dt * 42;
            if (st.cas >= ty) { st.cas = ty; st.pause = 0.28; }
            cas9.position.y = yOf(st.cas, n);
          }
        } else if (st.phase === 'bound') {
          st.timer += dt;
          cas9.position.y = yOf(st.site.strand === 1 ? st.site.pam - 10 : st.site.pam + 12, n);
          if (st.timer > 1.5) { st.phase = 'cut'; st.timer = 0; rebuild(api); }
        } else if (st.phase === 'cut') {
          st.timer += dt;
          if (st.timer > 1.6) {
            const before = st.seq;
            st.seq = REPAIRS[st.repair].apply(st.seq, st.cutAt);
            st.phase = 'repaired';
            rebuild(api);
            showOutcome(before, st.seq);
          }
        }
      }
    });

    const outcomeBox = el('div', { class: 'fig-note', style: 'border-top:1px solid var(--line)' , text: 'Run the nuclease to see the repaired sequence and its effect on the reading frame.' });
    f1.root.append(outcomeBox);
    function showOutcome(before, after) {
      const c = frameConsequence(st.orig, after);
      outcomeBox.innerHTML =
        `<strong style="color:var(--ink)">${REPAIRS[st.repair].label}</strong> — ${REPAIRS[st.repair].note}<br>` +
        `<span class="m">${st.orig.length} bp &rarr; ${after.length} bp</span> · ${c.verdict}<br>` +
        `protein before <span class="m">${c.pBefore.slice(0, 18)}…</span> after <span class="m">${c.pAfter.slice(0, 18)}…</span>`;
    }

    const mmSlider = slider({
      label: 'Guide mismatch at position', min: 0, max: 20, step: 1, value: 0,
      format: v => v === 0 ? 'none' : `${v} from PAM${v <= SEED_LEN ? ' (seed)' : ''}`,
      oninput: v => { st.mm = v; reset(); }
    });
    function reset() {
      st.seq = st.orig; st.phase = 'idle'; st.cas = 0; st.pamIdx = -1; st.site = null;
      st.scanned = 0; st.cutAt = null; st.pause = 0;
      outcomeBox.textContent = 'Run the nuclease to see the repaired sequence and its effect on the reading frame.';
      rebuild(view.api);
    }
    f1.controls.append(
      el('div', { class: 'ctl' }, el('span', { class: 'lab', text: 'Run' }),
        el('div', { class: 'btn-row' },
          button('Run Cas9', () => { st.phase = 'scan'; st.pamIdx = 0; st.cas = 0; st.scanned = 0; st.site = null; st.cutAt = null; st.seq = st.orig; rebuild(view.api); }, { primary: true }),
          button('Reset', reset))),
      mmSlider,
      segmented({
        label: 'Repair outcome', value: 'nhej-1',
        options: Object.entries(REPAIRS).map(([k, v]) => [k, v.label]),
        onchange: v => { st.repair = v; }
      }));

    w1.append(el('div', { class: 'callout' },
      el('h4', { text: 'The part people get wrong' }),
      el('p', { html: 'CRISPR does not "edit" anything. It makes a break. Everything after that is the cell\'s own repair machinery, and you are choosing between <strong>distributions</strong> of outcomes, not specifying a result. A knockout experiment works because most indels are frameshifts — but a third of them are in-frame by arithmetic alone, and a population of edited cells is always a mixture of alleles.' })));

    /* ======================= 2. outcomes are a distribution ================= */
    const s2 = el('section', { class: 'band', style: 'padding-top:0' });
    const w2 = el('div', { class: 'wrap' });
    s2.append(w2);
    w2.append(el('div', { class: 'prose' },
      el('h2', { text: 'What the cell does with a break' }),
      el('p', { html: '<strong>Non-homologous end joining</strong> is fast, always available, and sloppy: it ligates the ends, often losing or gaining a few bases. That is how knockouts are made. <strong>Microhomology-mediated end joining</strong> uses short repeats flanking the break to line the ends up, which makes some indel outcomes surprisingly predictable from the local sequence — predictable enough that models trained on thousands of measured sites now forecast the indel spectrum of a given guide reasonably well. <strong>Homology-directed repair</strong> copies from a template, so it is the only route to a specified replacement, but it requires a sister chromatid or a supplied donor and is restricted to S and G2. In a non-dividing cell — a neuron, a mature hepatocyte — HDR is effectively off.' }),
      el('p', { html: 'Two honest caveats that early papers underplayed. Double-strand breaks activate <strong>p53</strong>, so cells that edit most readily are sometimes the ones with a compromised damage response — a selection you do not want in a therapeutic product. And breaks occasionally produce large deletions, chromosome-arm loss or chromothripsis-like rearrangements that standard short-amplicon sequencing cannot see, because the amplicon is simply gone. Assays have to be designed to detect what they might miss.' })));

    const f2 = fig({
      title: 'Typical outcome spectra by editing strategy',
      hint: 'switch strategy',
      note: 'Bars show broad ranges reported across cultured human cell lines, not a single experiment. Efficiencies vary enormously with the target site, cell type, delivery method and editor version — treat these as orders of magnitude, and measure your own.',
      aspect: '16/9'
    });
    w2.append(f2.root);

    const SPECTRA = {
      cas9: {
        name: 'Cas9 nuclease (NHEJ/MMEJ)',
        bars: [['Indels at the target', 40, 90], ['of which frameshift', 50, 70], ['Precise HDR (no donor)', 0, 1], ['Large deletions >100 bp', 1, 10], ['Detectable off-target edits', 0, 5]],
        line: 'Cutting is efficient; what you get afterwards is a spectrum of alleles that you must sequence to know.'
      },
      hdr: {
        name: 'Cas9 + donor template (HDR)',
        bars: [['Precise knock-in', 1, 20], ['Indels instead', 30, 70], ['Unedited', 10, 50], ['Random donor integration', 0, 5], ['Cell-cycle restricted', 100, 100]],
        line: 'HDR competes with end joining and loses most of the time; the usual tricks are cell-cycle synchronisation, donor chemistry and NHEJ inhibition.'
      },
      base: {
        name: 'Base editor (CBE / ABE)',
        bars: [['Target base converted', 20, 80], ['Bystander edits in window', 5, 60], ['Indels', 0, 5], ['Guide-independent off-target', 0, 2], ['Needs a double-strand break', 0, 0]],
        line: 'No break, no donor, high efficiency — but you can only make transition edits, you need a PAM at the right distance, and every like base in the window travels with the one you wanted.'
      },
      prime: {
        name: 'Prime editor (PE2 / PE3 / PEmax)',
        bars: [['Intended edit installed', 5, 50], ['Indels', 1, 10], ['Any edit type possible', 100, 100], ['Window constraint', 0, 0], ['pegRNA design burden', 100, 100]],
        line: 'Prime editing can write any substitution and small insertions or deletions, at the cost of a much larger construct and a design space that still needs empirical screening.'
      }
    };
    let spectrum = 'cas9';
    const c2 = canvas2d(ctx, f2.stage, (c, w, h) => {
      const sp = SPECTRA[spectrum];
      const pad = { l: Math.min(210, w * 0.34), r: 58, t: 34, b: 58 };
      const W = Math.max(40, w - pad.l - pad.r);
      c.font = "600 13px Inter, sans-serif"; c.textBaseline = 'middle';
      c.fillStyle = PAL.ink; c.textAlign = 'left';
      c.fillText(sp.name, 14, 18);
      const rows = sp.bars, bh = Math.min(30, (h - pad.t - pad.b) / rows.length - 10);
      rows.forEach((r, i) => {
        const y = pad.t + i * ((h - pad.t - pad.b) / rows.length) + bh / 2;
        c.fillStyle = PAL.ink2; c.font = "500 12.5px Inter, sans-serif"; c.textAlign = 'right';
        c.fillText(r[0], pad.l - 12, y);
        c.fillStyle = '#1e2832';
        c.beginPath(); c.roundRect(pad.l, y - bh / 2, W, bh, 5); c.fill();
        const x0 = pad.l + W * r[1] / 100, x1 = pad.l + W * r[2] / 100;
        if (r[2] > 0) {
          const grad = c.createLinearGradient(x0, 0, x1, 0);
          grad.addColorStop(0, PAL.accent3); grad.addColorStop(1, PAL.accent);
          c.fillStyle = grad;
          c.beginPath(); c.roundRect(x0, y - bh / 2, Math.max(3, x1 - x0), bh, 5); c.fill();
        }
        c.fillStyle = PAL.ink; c.font = "500 11.5px 'IBM Plex Mono', monospace"; c.textAlign = 'left';
        c.fillText(r[1] === r[2] ? (r[1] === 100 ? 'yes' : 'no') : `${r[1]}–${r[2]}%`, Math.min(w - 52, x1 + 8), y);
      });
      c.strokeStyle = '#1e2832'; c.lineWidth = 1;
      [0, 25, 50, 75, 100].forEach(p => {
        const x = pad.l + W * p / 100;
        c.beginPath(); c.moveTo(x, pad.t - 8); c.lineTo(x, h - pad.b + 4); c.stroke();
        c.fillStyle = PAL.ink3; c.font = "500 11px 'IBM Plex Mono', monospace"; c.textAlign = 'center';
        c.fillText(p + '%', x, h - pad.b + 16);
      });
      c.fillStyle = PAL.ink3; c.font = "400 12.5px Inter, sans-serif"; c.textAlign = 'left';
      wrapText(c, sp.line, 14, h - 14, w - 28, 15);
    });
    function wrapText(c, text, x, y, maxW, lh) {
      const words = text.split(' '); let line = '', lines = [];
      for (const word of words) {
        if (c.measureText(line + word).width > maxW && line) { lines.push(line); line = ''; }
        line += word + ' ';
      }
      lines.push(line);
      lines.forEach((l, i) => c.fillText(l.trim(), x, y - (lines.length - 1 - i) * lh));
    }
    f2.controls.append(segmented({
      label: 'Strategy', value: 'cas9',
      options: [['cas9', 'Nuclease'], ['hdr', '+ HDR donor'], ['base', 'Base editor'], ['prime', 'Prime editor']],
      onchange: v => { spectrum = v; c2.render(); }
    }));

    /* ======================= 3. base editor window ========================== */
    w2.append(el('div', { class: 'prose' },
      el('h3', { text: 'Editing without cutting' }),
      el('p', { html: 'A <strong>base editor</strong> fuses a deaminase to a catalytically crippled Cas9 that nicks only one strand. Cytosine base editors turn C·G into T·A; adenine base editors turn A·T into G·C. There is no double-strand break and no donor, which is why efficiency can be high in non-dividing cells. The constraint is geometry: the deaminase can only reach a narrow window, roughly protospacer positions 4 to 8 counting from the PAM-distal end. Every C (or A) in that window is a candidate, so <strong>bystander edits</strong> are the rule, not the exception, and much of base-editor design is finding a PAM that places only the base you want inside the window.' }),
      el('p', { html: '<strong>Prime editing</strong> removes that constraint. A nickase is fused to a reverse transcriptase, and the guide is extended into a <strong>pegRNA</strong> that carries both the target address and the sequence to write. The new sequence is reverse-transcribed directly into the nicked strand. In principle it can install any substitution and small insertions or deletions; in practice efficiency is site-dependent and pegRNA design still needs screening.' })));

    const f3 = fig({
      title: 'Base-editor window and bystanders',
      hint: 'type a protospacer',
      note: 'Window shown is the canonical positions 4–8 for a BE4-style cytosine editor with an NGG PAM; real editors vary (narrowed and widened variants exist) and conversion within the window is graded, not all-or-nothing — position 6 is usually edited most efficiently, the window edges least.',
      aspect: '16/7'
    });
    w2.append(f3.root);
    let proto = 'GTCACCTCTGACTTGAAGTC', editor = 'CBE';
    const c3 = canvas2d(ctx, f3.stage, (c, w, h) => {
      const n = 20, pad = 22;
      const cw = Math.min(34, (w - pad * 2 - 70) / (n + 3));
      const x0 = pad, y = h * 0.42;
      const from = 3, to = 7;  // zero-based positions 4–8
      const src = editor === 'CBE' ? 'C' : 'A', dst = editor === 'CBE' ? 'T' : 'G';
      // window band
      c.fillStyle = 'rgba(46,230,194,.10)';
      c.beginPath(); c.roundRect(x0 + from * cw - 3, y - cw * 1.25, (to - from + 1) * cw + 6, cw * 2.5, 7); c.fill();
      c.font = `600 ${Math.max(11, cw * 0.62)}px 'IBM Plex Mono', monospace`;
      c.textAlign = 'center'; c.textBaseline = 'middle';
      let edits = 0;
      for (let i = 0; i < n; i++) {
        const b = proto[i] || 'N';
        const inWin = i >= from && i <= to;
        const hit = inWin && b === src;
        if (hit) edits++;
        c.fillStyle = hit ? PAL.accent2 : (BASE_COLOR[b] || PAL.N);
        c.globalAlpha = inWin ? 1 : 0.55;
        c.fillText(b, x0 + i * cw + cw / 2, y - cw * 0.45);
        if (hit) { c.fillStyle = PAL.accent; c.fillText(dst, x0 + i * cw + cw / 2, y + cw * 0.75); }
        c.globalAlpha = 1;
        c.fillStyle = PAL.ink3; c.font = `500 ${Math.max(8, cw * 0.36)}px 'IBM Plex Mono', monospace`;
        c.fillText(String(i + 1), x0 + i * cw + cw / 2, y + cw * 1.7);
        c.font = `600 ${Math.max(11, cw * 0.62)}px 'IBM Plex Mono', monospace`;
      }
      c.fillStyle = PAL.warn;
      c.fillText('NGG', x0 + (n + 1.2) * cw, y - cw * 0.45);
      c.fillStyle = PAL.ink2; c.textAlign = 'left'; c.font = "500 12.5px Inter, sans-serif";
      c.fillText(`${editor}: ${src}→${dst} · window positions 4–8`, pad, 20);
      c.fillStyle = edits > 1 ? PAL.accent2 : PAL.ink3;
      c.fillText(edits === 0 ? `no ${src} in the window — this editor cannot act here`
        : edits === 1 ? 'one target base in the window — clean edit'
          : `${edits} bases in the window — ${edits - 1} bystander edit${edits > 2 ? 's' : ''}`, pad, h - 16);
    });
    const protoInput = el('input', { type: 'text', spellcheck: 'false', value: proto, 'aria-label': 'Protospacer' });
    protoInput.addEventListener('input', () => {
      const v = cleanSeq(protoInput.value).slice(0, 20);
      proto = v.padEnd(20, 'N'); c3.render();
    });
    f3.controls.append(
      el('div', { class: 'ctl', style: 'flex:1 1 260px' }, el('span', { class: 'lab', text: 'Protospacer (20 nt, PAM-distal first)' }), protoInput),
      segmented({ label: 'Editor', value: 'CBE', options: [['CBE', 'C→T'], ['ABE', 'A→G']], onchange: v => { editor = v; c3.render(); } }));

    /* ========================= 4. delivery and screens ====================== */
    const s3 = el('section', { class: 'band', style: 'padding-top:0' });
    const w3 = el('div', { class: 'wrap' });
    s3.append(w3);
    w3.append(el('div', { class: 'prose' },
      el('h2', { text: 'Delivery is the bottleneck' }),
      el('p', { html: 'Editing a cell in a dish is routine. Editing the right cells in a person is not, and almost every failed programme fails here. <strong>AAV</strong> is the workhorse viral vector but carries only about 4.7 kb — SpCas9 alone is 4.1 kb, so the editor and its guide barely fit and a base or prime editor does not, forcing split-intein tricks or smaller orthologues. <strong>Lipid nanoparticles</strong> deliver mRNA transiently, which is attractive because a short-lived editor accumulates fewer off-targets, but they go overwhelmingly to the liver. <strong>Ex vivo</strong> editing sidesteps the problem: take the cells out, edit them with a ribonucleoprotein, check them, put them back.' }),
      el('p', { html: 'That is exactly what the first approved CRISPR therapy does. Exagamglogene autotemcel — exa-cel, marketed as Casgevy and approved in late 2023 for sickle cell disease and transfusion-dependent β-thalassaemia — takes a patient\'s own haematopoietic stem cells and disrupts an <strong>erythroid-specific enhancer of BCL11A</strong>. BCL11A represses fetal haemoglobin; knock out its enhancer in the red-cell lineage and fetal haemoglobin comes back, compensating for the defective adult gene. Note what is being edited: not the disease gene, but a regulatory element, chosen because disabling it in one lineage is tolerated. Everything in the <a href="#/regulation">Gene regulation</a> chapter is what made that target findable.' }),
      el('h3', { text: 'Editing as a measurement device' }),
      el('p', { html: 'The other use of editing is not therapy but inference. In a <strong>pooled screen</strong> you deliver a library of tens of thousands of guides, one per cell, apply a selection, and sequence the guides that survive; depletion identifies genes the cells need. <strong>Perturb-seq</strong> replaces the simple readout with single-cell RNA-seq, so each perturbation returns a whole expression profile — the closest thing we have to a causal map of a regulatory network (<a href="#/grn">Regulatory networks</a>). <strong>Saturation genome editing</strong> installs every possible variant across an exon and measures each one\'s effect on cell fitness, which directly attacks the variants-of-uncertain-significance problem from <a href="#/variation">Variation</a>: instead of predicting whether a missense change is tolerated, you measure all of them once.' })));

    const f4 = fig({
      title: 'A pooled knockout screen, in three dimensions',
      hint: 'orbit · hover a gene · change coverage',
      legend: [[PAL.accent2, 'essential'], [PAL.accent3, 'resistance'], ['#3c4a57', 'neutral']],
      note: 'Simulated data (deterministic seed) with ~1800 genes, modelled as a mix of core-essential, resistance and neutral sets. Depth is the number of cells carrying each guide; watch how low coverage buries real hits in sampling noise. Real screens add guide-level variance and multiple guides per gene.'
    });
    w3.append(f4.root);
    let coverage = 300;
    let inst = null, gdata = [];
    const v4 = makeViewer(ctx, f4.stage, {
      camera: [0, 0, 70],
      build(api) {
        buildScreen(api);
        api.hover(() => inst ? [inst] : [], hit => {
          const d = gdata[hit.instanceId]; if (!d) return null;
          return `${d.name}\nlog2 fold change ${d.lfc.toFixed(2)}\n−log10 p ${d.p.toFixed(1)}\n${d.cls}`;
        });
      }
    });
    const NEUTRAL_COL = '#3c4a57';
    let screenGroup = null;
    function buildScreen(api) {
      if (screenGroup) { api.scene.remove(screenGroup); disposeTree(screenGroup); }
      screenGroup = new THREE.Group();
      const r = rng(20231);
      const N = 1800;
      gdata = [];
      /* a volcano plot read as objects rather than pixels: enough segments that the
         points nearest the camera still read as spheres under the probe */
      const geo = new THREE.SphereGeometry(0.44, 12, 9);
      const m = new THREE.MeshStandardMaterial({ roughness: .4, metalness: .04 });
      inst = new THREE.InstancedMesh(geo, m, N);
      const col = new THREE.Color();
      const noise = Math.sqrt(600 / coverage);
      const X = lfc => lfc * 7, Y = pv => pv * 1.5 - 18;
      for (let i = 0; i < N; i++) {
        const u = r();
        const cls = u < 0.06 ? 'essential' : u < 0.075 ? 'resistance' : 'neutral';
        const base = cls === 'essential' ? -2.6 : cls === 'resistance' ? 2.2 : 0;
        const lfc = base + gauss(r) * 0.42 * noise;
        const p = Math.min(28, Math.abs(lfc) / (0.35 * noise) * 1.6 + Math.abs(gauss(r)) * 0.4);
        const name = `${['AB', 'RP', 'KR', 'ZN', 'MT', 'SL'][i % 6]}${1000 + i}`;
        gdata.push({ name, lfc, p, cls });
        const mtx = new THREE.Matrix4().setPosition(X(lfc), Y(p), (r() - 0.5) * 16);
        inst.setMatrixAt(i, mtx);
        col.set(cls === 'essential' ? PAL.accent2 : cls === 'resistance' ? PAL.accent3 : NEUTRAL_COL);
        inst.setColorAt(i, col);
      }
      inst.instanceMatrix.needsUpdate = true;
      if (inst.instanceColor) inst.instanceColor.needsUpdate = true;
      screenGroup.add(inst);

      /* axis furniture: without it this is a cloud, not a measurement */
      const lineMat = mat(0x2a3744, { flat: true });
      const rule = (x1, y1, x2, y2, thick = 0.09) => {
        const a = new THREE.Vector3(x1, y1, 0), b = new THREE.Vector3(x2, y2, 0);
        const d = new THREE.Vector3().subVectors(b, a);
        const mesh = new THREE.Mesh(new THREE.CapsuleGeometry(thick, d.length(), 2, 8), lineMat);
        mesh.position.copy(a).add(b).multiplyScalar(0.5);
        mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.clone().normalize());
        return mesh;
      };
      const yBase = Y(0) - 1.5;
      screenGroup.add(rule(X(-4.2), yBase, X(4.2), yBase));
      screenGroup.add(rule(0, yBase, 0, Y(28), 0.06));
      [-4, -2, 0, 2, 4].forEach(v => {
        screenGroup.add(rule(X(v), yBase - 0.9, X(v), yBase + 0.9, 0.07));
        const t = label(v > 0 ? '+' + v : String(v), { color: PAL.ink3, size: 1.7 });
        t.position.set(X(v), yBase - 3.0, 0);
        screenGroup.add(t);
      });
      [0, 10, 20].forEach(v => {
        screenGroup.add(rule(X(-4.2) - 0.9, Y(v), X(-4.2) + 0.9, Y(v), 0.07));
        const t = label(String(v), { color: PAL.ink3, size: 1.7 });
        t.position.set(X(-4.2) - 2.6, Y(v), 0);
        screenGroup.add(t);
      });
      /* three short sprites rather than one long one: a wide label is framed as a
         wide object, and one sentence across the axis pushes the camera right back */
      [['depleted \u2190', -20], ['log2 fold change', 0], ['\u2192 enriched', 20]].forEach(([txt, x]) => {
        const t2 = label(txt, { color: PAL.ink2, size: 2.2 });
        t2.position.set(x, yBase - 5.2, 0);
        screenGroup.add(t2);
      });
      const ylab = label('\u2212log10 p', { color: PAL.ink2, size: 2.2 });
      ylab.position.set(X(-4.2) - 1.0, Y(26), 0);
      screenGroup.add(ylab);
      api.scene.add(screenGroup);
      fitObject(api, screenGroup, 1.03);
    }
    f4.controls.append(slider({
      label: 'Cells per guide', min: 50, max: 1000, step: 50, value: 300,
      format: v => v + '×', oninput: v => { coverage = v; if (v4.api) buildScreen(v4.api); }
    }));

    /* ========================== 5. writing genomes ========================== */
    const s4 = el('section', { class: 'band', style: 'padding-top:0' });
    const w4 = el('div', { class: 'wrap' });
    s4.append(w4);
    w4.append(el('div', { class: 'prose' },
      el('h2', { text: 'From editing to writing' }),
      el('p', { html: 'Editing changes what is there. Synthesis writes something new. DNA synthesis is now cheap enough that whole genes arrive by post, which turns design questions into engineering ones: which promoter and ribosome binding site to use, which codons (<a href="#/code">The genetic code</a>), how to avoid repeats that make a construct unstable, how to compose parts into a circuit whose behaviour you can predict (<a href="#/grn">Regulatory networks</a>). Whole-genome writing has been demonstrated at small scale — the Sc2.0 project has built redesigned yeast chromosomes, and recoded <em>E. coli</em> strains with a reduced codon set have been made to resist phage and to incorporate non-standard amino acids.' }),
      el('p', { html: 'The honest summary of the current state: we can reliably knock a gene out, often install a specific change ex vivo, sometimes do it in vivo in the liver or the eye, and rarely do it anywhere else. Predicting what a designed regulatory element will do in a living animal remains unreliable — the open problem that <a href="#/frontier">Open problems</a> returns to.' }),
      el('h3', { text: 'Limits worth stating plainly' }),
      el('p', { html: '<strong>Somatic editing</strong> changes one person\'s cells and is a medical intervention like any other. <strong>Germline editing</strong> changes every cell of a person who cannot consent, and every descendant. The 2018 He Jiankui case — embryos edited at <em>CCR5</em>, resulting in live births — is studied as a failure on every axis: no unmet medical need, mosaic and off-target edits, alleles that were not the protective natural variant, no meaningful consent, no oversight. It produced near-universal professional condemnation and a prison sentence, and it is why germline editing remains prohibited or unapproved almost everywhere.' }),
      el('p', { html: 'It is also worth deflating the usual headline. Editing a trait requires knowing a causal variant with a large effect. Almost every trait people imagine selecting — height, intelligence, temperament — is <strong>polygenic</strong>, spread over thousands of variants of tiny effect, many <strong>pleiotropic</strong> (the same variant shifts several traits, often in opposite directions) and estimated in populations that may not include the embryo in question (<a href="#/population">Populations</a>). The biology, not just the ethics, is what makes "designer babies" a poor description of what the technology can do.' })));

    w4.append(el('div', { class: 'grid', style: 'margin:22px 0' },
      card('~4.7 kb', 'AAV cargo limit', 'SpCas9 is 4.1 kb on its own, which is why so much engineering goes into smaller nucleases and split delivery.'),
      card('3 bp', 'from the PAM to the cut', 'A blunt double-strand break, reproducible enough that indel spectra can be predicted from local sequence.'),
      card('2023', 'first approved CRISPR therapy', 'Exa-cel (Casgevy) for sickle cell disease and β-thalassaemia, editing a BCL11A enhancer ex vivo.'),
      card('~10 nt', 'the seed', 'PAM-proximal bases where a mismatch usually abolishes cutting — the basis of off-target prediction.')));

    /* ================================ quiz ================================= */
    const s5 = el('section', { class: 'band', style: 'padding-top:0' });
    s5.append(el('div', { class: 'wrap' }, quiz(ctx, [
      {
        q: 'Your guide has a single mismatch to an off-target site, at position 18 counting from the PAM. How worried should you be?',
        options: [
          'Not at all — any mismatch abolishes cutting',
          'Quite worried — PAM-distal mismatches are frequently tolerated',
          'Only if the off-target is in an exon',
          'Impossible to say without knowing the GC content'
        ],
        answer: 1,
        why: 'Specificity is concentrated in the PAM-proximal seed. A mismatch at position 18 is at the far end of the R-loop and is often tolerated, so this is a plausible off-target. The converse is the useful design rule: candidate off-targets that differ only within the seed can usually be dismissed, which is why off-target search tools weight positions rather than counting mismatches.'
      },
      {
        q: 'You want to correct a point mutation in post-mitotic neurons. Which approach is most likely to work?',
        options: [
          'Cas9 nuclease with an HDR donor',
          'A base or prime editor, if the required change is within reach',
          'Cas9 nuclease alone and select for in-frame indels',
          'A pooled CRISPR knockout screen'
        ],
        answer: 1,
        why: 'HDR needs a sister chromatid and the S/G2 machinery, so it is essentially unavailable in non-dividing cells. Base and prime editors do not depend on homologous recombination, which is their main advantage in neurons and muscle. Whether a base editor applies depends on the edit type — only transitions — and on whether a PAM places the target base in the window.'
      },
      {
        q: 'A pooled screen finds that knocking out gene X kills the cells. What have you learned?',
        options: [
          'That X causes the disease being modelled',
          'That X is required for fitness in this cell line under these conditions',
          'That X is highly expressed',
          'That X has no paralogues'
        ],
        answer: 1,
        why: 'A screen measures a dependency in one context: this cell line, this medium, this selection, this time window. Essentiality is notoriously context-dependent — a gene essential in one line is dispensable in another with a different paralogue or metabolic state. This is why the DepMap approach runs the same screen across hundreds of lines rather than treating any single result as a property of the gene.'
      }
    ])));

    root.append(s1, s2, s3, s4, s5);
  }
};

function card(stat, title, body) {
  return el('article', { class: 'card' },
    el('span', { class: 'stat', text: stat }),
    el('h4', { text: title }),
    el('p', { text: body }));
}
