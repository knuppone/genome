import {
  el, fig, makeViewer, fitView, slider, segmented, toggle, button, readout,
  canvas2d, quiz, mat, label, rng, showcase, contactShadow, PAL, BASE_COLOR, THREE
} from '../kit.js';
import { buildHelix, B_DNA } from '../lib/helix.js';
import { fitObject } from '../lib/pdb.js';

/* ---------------------------------------------------------------------------
   Showcase geometry: a stretch of chromatin carrying one promoter and one
   distal enhancer. The fibre is a chain of capsules whose node positions are
   interpolated between two configurations — extended, and looped so that the
   enhancer is held against the promoter. Nothing here is measured; it is a
   cartoon at the scale of tens of kilobases, where a real fibre is a
   nucleosome string rather than a smooth tube.
--------------------------------------------------------------------------- */
const FIB_N = 120, FIB_S = 1.25;        // nodes, spacing in world units
const ENH_I = 28, PROM_I = 92;          // node index of enhancer and promoter centre
const LOOP_R = (PROM_I - ENH_I) * FIB_S / (2 * Math.PI);

function fibreStraight(i, out) {
  const x = (i - (FIB_N - 1) / 2) * FIB_S;
  return out.set(x, Math.sin(i * 0.11) * 2.2, Math.cos(i * 0.085) * 1.6);
}
function fibreLooped(i, out) {
  if (i < ENH_I) return out.set(-(ENH_I - i) * FIB_S - 1.5, LOOP_R * 0.1 - 1.2, Math.sin(i * 0.3) * 1.2);
  if (i > PROM_I) return out.set((i - PROM_I) * FIB_S + 1.5, LOOP_R * 0.1 - 1.2, Math.sin(i * 0.3) * 1.2);
  const t = (i - ENH_I) / (PROM_I - ENH_I);
  const a = -Math.PI / 2 + t * Math.PI * 2;
  return out.set(Math.cos(a) * LOOP_R * 1.05, LOOP_R + Math.sin(a) * LOOP_R + LOOP_R * 0.1 - 1.2,
    Math.sin(t * Math.PI * 2) * 2.4);
}

/* ---------- idealised position weight matrices ----------
   Built from published consensus strings, not from ChIP count data: each
   consensus base gets p=0.85, degenerate positions split 0.45/0.45. Shapes are
   right, exact probabilities are not. */
const BASES = ['A', 'C', 'G', 'T'];
function pwmFromConsensus(cons) {
  const IUPAC = { A: 'A', C: 'C', G: 'G', T: 'T', R: 'AG', Y: 'CT', W: 'AT', S: 'CG', K: 'GT', M: 'AC', N: 'ACGT' };
  return [...cons].map(ch => {
    const allowed = IUPAC[ch] || 'ACGT';
    const col = {};
    const strong = allowed.length === 1 ? 0.85 : allowed.length === 2 ? 0.45 : 0.25;
    const weak = allowed.length === 4 ? 0.25 : (1 - strong * allowed.length) / (4 - allowed.length);
    BASES.forEach(b => { col[b] = allowed.includes(b) ? strong : weak; });
    return col;
  });
}
const MOTIFS = {
  GATA: { label: 'GATA factor — WGATAR', cons: 'WGATAR', about: 'Blood and heart lineage factors. Short and degenerate, so it matches by chance constantly.' },
  TATA: { label: 'TATA box — TATAWAWR', cons: 'TATAWAWR', about: 'A core-promoter element bound by TBP; present at only a minority of human promoters.' },
  CTCF: { label: 'CTCF core — CCGCGNGGNGGCAG', cons: 'CCGCGNGGNGGCAG', about: 'Long and information-rich, which is why CTCF sites are among the most predictable in the genome. You meet CTCF again in 3D genome.' },
  CREB: { label: 'CREB — TGACGTCA', cons: 'TGACGTCA', about: 'A palindromic cAMP-response element: the same site reads identically on both strands.' }
};
for (const m of Object.values(MOTIFS)) m.pwm = pwmFromConsensus(m.cons);

const score = (pwm, seq, i) => {
  let s = 0;
  for (let k = 0; k < pwm.length; k++) {
    const b = seq[i + k];
    if (b === undefined) return -Infinity;
    s += Math.log2((pwm[k][b] ?? 0.001) / 0.25);
  }
  return s;
};
const maxScore = pwm => pwm.reduce((s, c) => s + Math.log2(Math.max(...BASES.map(b => c[b])) / 0.25), 0);
const infoContent = col => 2 + BASES.reduce((s, b) => s + (col[b] > 0 ? col[b] * Math.log2(col[b]) : 0), 0);

function randomSeq(n, seed, gc = 0.41) {
  const r = rng(seed); let s = '';
  for (let i = 0; i < n; i++) {
    const x = r();
    s += x < gc / 2 ? 'G' : x < gc ? 'C' : x < gc + (1 - gc) / 2 ? 'A' : 'T';
  }
  return s;
}
function plant(seq, sites) {
  const a = [...seq];
  for (const [pos, s] of sites) [...s].forEach((c, k) => { a[pos + k] = c; });
  return a.join('');
}

export default {
  title: 'Gene regulation',
  lede: 'Every cell in your body carries the same genome, yet a neuron and a liver cell share almost nothing in behaviour. The difference is which genes are read, how often, and when — decided by proteins that find short, fuzzy addresses in three billion base pairs of sequence.',
  questions: ['How does a protein find one site in a genome?', 'What is a motif, really?', 'Why does an 8 bp site not work on its own?', 'How do enhancers act from far away?'],

  async render(root, ctx) {
    /* ============ 0. showcase: a promoter being switched on ============ */
    {
      let loop = 0, loopTarget = 0;          // 0 = extended fibre, 1 = enhancer looped in
      let tfIn = 0, tfTarget = 0;            // transcription factors landing on the enhancer
      let medIn = 0, medTarget = 0;          // Mediator bridging the two
      let polIn = 0, polTarget = 0;          // polymerase engaged, RNA growing
      const nodes = Array.from({ length: FIB_N }, () => new THREE.Vector3());
      let segs = [], tfs = [], mediator = null, pol = null, rna = [], fibre = null;
      const tmpA = new THREE.Vector3(), tmpB = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0);

      const nodeAt = i => () => nodes[i].clone();
      const above = (i, dy) => () => nodes[i].clone().add(new THREE.Vector3(0, dy, 0));

      const sc = showcase(ctx, {
        kicker: 'How a gene is switched on',
        title: 'A promoter, an enhancer forty kilobases away, and the machine that joins them',
        lede: 'Transcription does not start because a sequence is present. It starts because a crowd of proteins is assembled in one place, and the DNA folds to put that place next to the gene. Scroll through the assembly.',
        viewer: {
          camera: [0, 6, 96], target: [0, 0, 0], envTint: 'cool',
          dof: { aperture: 0.0004, maxblur: 0.004 },
          minDistance: 16, maxDistance: 260,
          build(api) {
            fibre = new THREE.Group();
            api.scene.add(fibre);

            const bodyMat = mat(0x6d8099, { rough: 0.42, metal: 0.03, physical: true, clearcoat: 0.45 });
            const promMat = mat(PAL.accent, { rough: 0.28, metal: 0.04, physical: true, clearcoat: 0.6 });
            const enhMat = mat(PAL.warn, { rough: 0.28, metal: 0.04, physical: true, clearcoat: 0.6 });
            const segGeo = new THREE.CapsuleGeometry(1.45, FIB_S, 6, 16);
            for (let i = 0; i < FIB_N - 1; i++) {
              const isProm = Math.abs(i - PROM_I) <= 4, isEnh = Math.abs(i - ENH_I) <= 4;
              const m = new THREE.Mesh(segGeo, isProm ? promMat : isEnh ? enhMat : bodyMat);
              if (isProm || isEnh) m.scale.setScalar(1.22);
              fibre.add(m); segs.push(m);
            }

            /* transcription factors: thick lobed blobs that settle onto the enhancer */
            const tfMat = mat(PAL.accent2, { rough: 0.3, metal: 0.04, physical: true, clearcoat: 0.6 });
            const tfMat2 = mat('#c678ff', { rough: 0.3, metal: 0.04, physical: true, clearcoat: 0.6 });
            const lobe = new THREE.SphereGeometry(1, 24, 18);
            for (let k = 0; k < 5; k++) {
              const g = new THREE.Group();
              const core = new THREE.Mesh(lobe, k % 2 ? tfMat2 : tfMat);
              core.scale.set(2.5, 2.0, 2.2);
              g.add(core);
              const arm = new THREE.Mesh(new THREE.CapsuleGeometry(0.62, 1.8, 5, 14), k % 2 ? tfMat2 : tfMat);
              arm.position.y = -2.0; g.add(arm);
              g.userData = { k, off: new THREE.Vector3((k - 2) * 2.9, 2.9 + (k % 2) * 0.9, (k % 3 - 1) * 2.2) };
              fibre.add(g); tfs.push(g);
            }

            /* Mediator: a multi-lobed complex that sits in the junction */
            mediator = new THREE.Group();
            const medMat = mat('#9a7bff', { rough: 0.32, metal: 0.03, physical: true, clearcoat: 0.55 });
            [[0, 0, 0, 3.5], [2.9, 1.6, 0.6, 2.5], [-2.8, 1.4, -0.7, 2.4], [0.6, 3.2, 0.4, 2.1], [-0.8, -2.4, 0.9, 2.0]]
              .forEach(([x, y, z, r]) => {
                const m = new THREE.Mesh(lobe, medMat);
                m.position.set(x, y, z); m.scale.setScalar(r);
                mediator.add(m);
              });
            fibre.add(mediator);

            /* RNA polymerase II, with a groove the DNA runs through */
            pol = new THREE.Group();
            const polMat = mat('#2ee6c2', { rough: 0.26, metal: 0.05, physical: true, clearcoat: 0.7 });
            const polBody = new THREE.Mesh(lobe, polMat); polBody.scale.set(4.0, 3.6, 3.6);
            pol.add(polBody);
            const clamp = new THREE.Mesh(new THREE.TorusGeometry(3.3, 1.0, 16, 32), polMat);
            clamp.rotation.y = Math.PI / 2; clamp.position.y = -0.6;
            pol.add(clamp);
            fibre.add(pol);

            const rnaMat = mat('#ffffff', { rough: 0.22, metal: 0.02, physical: true, clearcoat: 0.6 });
            const rnaGeo = new THREE.SphereGeometry(0.62, 14, 12);
            for (let k = 0; k < 26; k++) {
              const m = new THREE.Mesh(rnaGeo, rnaMat);
              m.visible = false;
              fibre.add(m); rna.push(m);
            }

            const sh = contactShadow(70, { opacity: 0.3, squash: 0.5 });
            sh.position.y = -26;
            api.scene.add(sh);

            layout(0);
            fitObject(api, fibre, 1.05);
          },
          tick(api, dt) {
            const k = Math.min(1, dt * 1.6);
            loop += (loopTarget - loop) * k;
            tfIn += (tfTarget - tfIn) * k;
            medIn += (medTarget - medIn) * k;
            polIn += (polTarget - polIn) * k;
            layout(performance.now() / 1000);
          }
        },
        steps: [
          {
            title: 'The promoter is only an address',
            body: 'The <strong>promoter</strong> is the few hundred base pairs around the transcription start site where the polymerase will eventually sit. On its own it does almost nothing: core promoters are weak, and most human promoters do not even carry a TATA box. What decides whether this gene is read is what arrives here, and from where.',
            camera: [34, 10, 46], target: [40, 0, 0],
            onEnter() { loopTarget = 0; tfTarget = 0; medTarget = 0; polTarget = 0; },
            pins: () => [
              { at: above(PROM_I, 5), label: 'Promoter', detail: 'a few hundred bp', tone: '1' },
              { at: nodeAt(PROM_I + 10), label: 'Gene body', detail: 'downstream, to be transcribed', tone: '3' }
            ]
          },
          {
            title: 'Factors crowd onto an enhancer',
            body: 'Forty kilobases away sits an <strong>enhancer</strong>: a few hundred base pairs holding a cluster of binding sites. Several transcription factors occupy it together, each binding weakly and each stabilising the others. One site would be nothing; a cluster is a landing pad, and the cluster is what makes the element cell-type specific.',
            camera: [-40, 10, 40], target: [-40, 3, 0],
            onEnter() { loopTarget = 0; tfTarget = 1; medTarget = 0; polTarget = 0; },
            pins: () => [
              { at: above(ENH_I, 6), label: 'Enhancer', detail: 'clustered TF sites', tone: '4' },
              { at: () => tfs[0].position.clone().add(new THREE.Vector3(0, 3, 0)), label: 'Transcription factors', detail: 'seconds of residence each', tone: '2' }
            ]
          },
          {
            title: 'The fibre folds, and distance stops mattering',
            body: 'The two elements are brought into contact by folding the chromatin between them into a loop — constrained by the cohesin-and-CTCF architecture of <em>3D genome</em>. Linear distance is almost irrelevant: the classic ZRS enhancer of <em>SHH</em> acts from about a megabase away, across other genes it ignores entirely.',
            camera: [0, 13, 74], target: [0, 9, 0],
            onEnter() { loopTarget = 1; tfTarget = 1; medTarget = 0; polTarget = 0; },
            pins: () => [
              { at: () => nodes[ENH_I + 32].clone(), label: 'The intervening DNA', detail: '≈ 40 kb, looped out', tone: '3' },
              { at: () => nodes[PROM_I].clone().lerp(nodes[ENH_I], 0.5), label: 'Contact', detail: 'enhancer meets promoter', tone: '1' }
            ]
          },
          {
            title: 'Mediator bridges the two',
            body: '<strong>Mediator</strong> is a ~26-subunit coactivator that binds the activation domains of the factors on one side and the polymerase machinery on the other. It carries no sequence specificity of its own: it is the adaptor that turns "factors are bound over there" into "initiate here", and the contact point behaves as a locally concentrated hub rather than a rigid wire.',
            camera: [6, 4, 40], target: [0, 2, 0],
            onEnter() { loopTarget = 1; tfTarget = 1; medTarget = 1; polTarget = 0; },
            pins: () => [
              { at: () => mediator.position.clone().add(new THREE.Vector3(0, 5, 0)), label: 'Mediator complex', detail: '~26 subunits', tone: '2' },
              { at: above(ENH_I, 6), label: 'Bound factors', detail: 'activation domains', tone: '4' }
            ]
          },
          {
            title: 'And the polymerase fires, in bursts',
            body: 'With the hub assembled, RNA polymerase II initiates. Output does not rise smoothly: transcription comes out in <strong>bursts</strong>, and enhancer contact raises how often a burst starts far more than it raises how big each burst is. Take the contact away and the gene does not fall silent so much as fire rarely.',
            camera: [22, 9, 36], target: [8, 5, 0],
            onEnter() { loopTarget = 1; tfTarget = 1; medTarget = 1; polTarget = 1; },
            pins: () => [
              { at: () => pol.position.clone().add(new THREE.Vector3(0, 6, 0)), label: 'RNA polymerase II', detail: 'initiating', tone: '1' },
              { at: () => rna[18].position.clone(), label: 'Nascent RNA', detail: 'released in bursts', tone: '3' }
            ]
          }
        ]
      });

      function layout(t) {
        for (let i = 0; i < FIB_N; i++) {
          fibreStraight(i, tmpA); fibreLooped(i, tmpB);
          nodes[i].lerpVectors(tmpA, tmpB, loop);
        }
        for (let i = 0; i < segs.length; i++) {
          const m = segs[i];
          m.position.copy(nodes[i]).add(nodes[i + 1]).multiplyScalar(0.5);
          tmpA.subVectors(nodes[i + 1], nodes[i]);
          const len = Math.max(0.01, tmpA.length());
          m.quaternion.setFromUnitVectors(up, tmpA.divideScalar(len));
          m.scale.z = m.scale.x;
        }
        const enh = nodes[ENH_I], prom = nodes[PROM_I];
        tfs.forEach(g => {
          const { off } = g.userData;
          g.position.copy(enh).add(off.clone().multiplyScalar(1))
            .addScaledVector(new THREE.Vector3(0, 26, 10), 1 - tfIn);
          g.scale.setScalar(0.35 + 0.65 * tfIn);
          g.visible = tfIn > 0.02;
          g.rotation.z = Math.sin(t * 0.8 + g.userData.k) * 0.12;
        });
        mediator.position.copy(enh).lerp(prom, 0.5).add(new THREE.Vector3(0, 6.5, 2.5));
        mediator.scale.setScalar(0.05 + 0.95 * medIn);
        mediator.visible = medIn > 0.02;
        mediator.rotation.y = t * 0.25;
        pol.position.copy(prom).add(new THREE.Vector3(5.5, 2.6, 0));
        pol.scale.setScalar(0.05 + 0.95 * polIn);
        pol.visible = polIn > 0.02;
        rna.forEach((m, k) => {
          m.visible = polIn > 0.5;
          const u = k / rna.length;
          m.position.copy(pol.position).add(new THREE.Vector3(
            2.5 + u * 16 + Math.sin(t * 1.2 + k * 0.4) * 0.5,
            4.0 + Math.sin(u * 7 + t * 1.1) * 3.2,
            Math.cos(u * 5 + t * 0.9) * 2.6));
          m.scale.setScalar(polIn);
        });
      }

      root.append(el('section', { class: 'band', style: 'padding-bottom:0' },
        el('div', { class: 'wrap' }, sc.root)));
    }

    /* ===================== 1. finding a site ===================== */
    const s1 = el('section', { class: 'band' });
    const w1 = el('div', { class: 'wrap' });
    s1.append(w1);
    w1.append(el('div', { class: 'prose' },
      el('h2', { text: 'The needle-in-a-haystack problem' }),
      el('p', { html: 'A <strong>transcription factor</strong> (TF) is a protein that binds DNA at particular sequences and changes how much nearby genes are transcribed. Humans have about 1 600 of them. As you saw in <em>The double helix</em>, a TF does not read letters: it presses a recognition surface — classically an α-helix — into the <strong>major groove</strong> and tests the pattern of hydrogen-bond donors, acceptors and methyl groups presented by the base-pair edges there. Matching is physical and graded, so a site that is almost right still binds, just more weakly and more briefly.' }),
      el('p', { html: 'That immediately creates a counting problem. A perfectly specified 6 bp site occurs by chance about once every 4<sup>6</sup> = 4 096 bp — roughly <strong>750 000 times</strong> in a 3 Gb genome. Even a 10 bp site occurs about 3 000 times by chance. Yet a typical TF occupies only a few thousand to tens of thousands of positions in a given cell type, and functionally matters at far fewer. The sequence motif is real, but it is nowhere near sufficient.' }),
      el('p', { html: 'Watch the search below. The protein slides along the duplex — real TFs do this, alternating one-dimensional sliding with three-dimensional hopping, which speeds up target finding far beyond free diffusion — and pauses where the local score crosses a threshold. Lower the threshold and it stops everywhere; raise it and it walks past real sites.' })));

    const SEQ_LEN = 64;
    const scanSeq = plant(randomSeq(SEQ_LEN, 7), [[12, 'AGATAA'], [40, 'TGATAG'], [52, 'AGATAT']]);
    const f1 = fig({
      title: 'A transcription factor scanning for its site',
      hint: 'drag to orbit · the bars under the helix are the match score at each position',
      legend: [[PAL.A, 'A'], [PAL.T, 'T'], [PAL.C, 'C'], [PAL.G, 'G'], [PAL.accent, 'score above threshold'], [PAL.warn, 'threshold'], [PAL.accent2, 'bound factor']],
      note: 'The scan is a real PWM scan of the sequence shown, using the idealised GATA matrix (WGATAR) described below. The protein body is a cartoon; sliding, hopping and residence times are compressed into one animation. Occupancy is the Hill-type fraction bound at the chosen concentration, not a measurement.'
    });
    w1.append(f1.root);

    let threshold = 4.5, conc = 1.0, running = true;
    let scanPos = 0, dwell = 0;
    let tfBody = null, bars = [], scores = [];
    const motifGATA = MOTIFS.GATA.pwm;
    const rise = B_DNA.rise;
    const xOf = i => (i - (SEQ_LEN - 1) / 2) * rise;

    const out1 = readout();
    f1.stage.append(el('div', { class: 'overlay' }, out1));

    const v1 = makeViewer(ctx, f1.stage, {
      camera: [0, 0, 60], minDistance: 12, maxDistance: 220,
      build(api) {
        const helix = buildHelix(THREE, scanSeq, { style: 'ladder' });
        const wrapper = new THREE.Group();
        wrapper.rotation.z = -Math.PI / 2;
        wrapper.add(helix);
        api.scene.add(wrapper);

        scores = [];
        for (let i = 0; i <= SEQ_LEN - motifGATA.length; i++) scores.push(score(motifGATA, scanSeq, i));
        const maxS = maxScore(motifGATA);
        const barR = rise * 0.46;
        const barGeo = new THREE.CapsuleGeometry(barR, 1, 4, 14);
        const barTall = 1 + 2 * barR;                 // capsule's own height, for scaling
        bars = scores.map((sc, i) => {
          const hgt = Math.max(0.12, (Math.max(0, sc) / maxS) * 6);
          const m = new THREE.Mesh(barGeo, mat(0x2a3744, { rough: 0.6 }));
          m.scale.y = hgt / barTall;
          m.position.set(xOf(i + (motifGATA.length - 1) / 2), -12 + hgt / 2, 0);
          m.userData = { i, sc };
          api.scene.add(m);
          return m;
        });

        // baseline + threshold plane
        const base = new THREE.Mesh(new THREE.BoxGeometry(SEQ_LEN * rise, 0.08, 1.3), mat(0x1e2832, { flat: true }));
        base.position.y = -12; api.scene.add(base);
        const thrLine = new THREE.Mesh(new THREE.CapsuleGeometry(0.16, SEQ_LEN * rise, 4, 10), mat(PAL.warn, { rough: 0.35, physical: true, clearcoat: 0.5 }));
        thrLine.rotation.z = Math.PI / 2;
        thrLine.name = 'thr'; api.scene.add(thrLine);

        // TF body: two recognition helices on a globular base
        tfBody = new THREE.Group();
        const core = new THREE.Mesh(new THREE.SphereGeometry(2.6, 32, 24),
          mat(0xff4fa3, { rough: 0.3, metal: 0.04, physical: true, clearcoat: 0.55 }));
        core.scale.set(1.3, 1.05, 1.1);
        tfBody.add(core);
        [-1.05, 1.05].forEach(dz => {
          const fingerGeo = new THREE.CapsuleGeometry(0.72, 2.2, 6, 16);
          const f = new THREE.Mesh(fingerGeo, mat(0xffa0cd, { rough: 0.32, metal: 0.04, physical: true, clearcoat: 0.5 }));
          f.position.set(0, -2.4, dz);
          tfBody.add(f);
        });
        tfBody.add(label('TF', { color: '#ffd4e8', size: 1.6 }).translateY(4.1));
        api.scene.add(tfBody);

        api.hover(() => bars, hit => {
          const d = hit.object.userData;
          return `position ${d.i + 1}\n${scanSeq.slice(d.i, d.i + motifGATA.length)}\nscore ${d.sc.toFixed(2)} bits (max ${maxS.toFixed(1)})`;
        });
        api.scene.position.y = 4.4;
        fitView(api, 25, SEQ_LEN * rise + 10, 1.02);
      },
      tick(api, dt) {
        if (!tfBody) return;
        const thr = api.scene.getObjectByName('thr');
        if (thr) thr.position.y = -12 + (threshold / maxScore(motifGATA)) * 6;
        if (running) {
          if (dwell > 0) dwell -= dt;
          else {
            scanPos += dt * 9;
            if (scanPos > scores.length - 1) scanPos = 0;
            const i = Math.round(scanPos);
            if (scores[i] >= threshold) dwell = 1.4;
          }
        }
        const i = Math.round(scanPos);
        tfBody.position.set(xOf(i + (motifGATA.length - 1) / 2), 6.4 + (dwell > 0 ? -1.4 : Math.sin(performance.now() / 160) * 0.35), 0);
        tfBody.scale.setScalar(dwell > 0 ? 1.12 : 1);
        bars.forEach((b, k) => {
          const hit = scores[k] >= threshold;
          b.material = hit ? hitMat : missMat;
          b.material.needsUpdate = true;
        });
        const nHits = scores.filter(s => s >= threshold).length;
        const occ = Math.pow(conc, 1) / (1 + Math.pow(conc, 1));
        out1.set(
          `scanning position ${i + 1} / ${scores.length}   score ${scores[i] === -Infinity ? '—' : scores[i].toFixed(2)}\n` +
          `${dwell > 0 ? 'BOUND' : 'sliding'} · threshold ${threshold.toFixed(1)} bits\n` +
          `sites above threshold here: ${nHits} in ${SEQ_LEN} bp → ≈ ${Math.round(nHits / SEQ_LEN * 1e6).toLocaleString()} per Mb\n` +
          `occupancy at this concentration ≈ ${(occ * 100).toFixed(0)}%`);
      }
    });
    const hitMat = mat(PAL.accent, { rough: 0.4 });
    const missMat = mat(0x2a3744, { rough: 0.6 });

    f1.controls.append(
      slider({ label: 'Binding threshold', min: 0, max: 9, step: 0.1, value: 4.5, format: v => v.toFixed(1) + ' bits', oninput: v => { threshold = v; } }),
      slider({ label: 'TF concentration', min: 0.05, max: 10, step: 0.05, value: 1, format: v => v.toFixed(2) + ' × Kd', oninput: v => { conc = v; } }),
      el('div', { class: 'ctl' }, el('span', { class: 'lab', text: 'Scan' }),
        toggle({ label: 'Running', value: true, onchange: v => { running = v; } })));

    w1.append(el('div', { class: 'prose' },
      el('h3', { text: 'What turns a match into a site' }),
      el('p', { html: 'Four things separate the few thousand sites a factor actually uses from the million sequences that merely match:' })),
      el('ol', { class: 'steps' },
        el('li', { html: '<strong>Accessibility.</strong> Most of the genome is wrapped in nucleosomes or compacted heterochromatin. A site inside a nucleosome is largely invisible; pioneer factors such as FOXA1 are the exception that can engage closed chromatin and open it.' }),
        el('li', { html: '<strong>Cooperativity.</strong> Factors bind in clusters, stabilising one another directly or by competing with nucleosomes together. Two weak sites side by side beat one strong site alone.' }),
        el('li', { html: '<strong>Concentration.</strong> Occupancy follows a binding curve. A factor present at low nuclear concentration fills only its best sites; raise the concentration and weaker sites start to fill, which is exactly how a dose signal becomes a graded expression response.' }),
        el('li', { html: '<strong>Context.</strong> The same site in a different cell type, with different partners and a different local chromatin state, simply does nothing. This is why motif scanning alone is a poor predictor, and why the sequence models in <em>AlphaGenome</em> learn chromatin context rather than motifs in isolation.' })));

    /* ===================== 2. PWM explorer ===================== */
    const s2 = el('section', { class: 'band', style: 'padding-top:0' });
    const w2 = el('div', { class: 'wrap' });
    s2.append(w2);
    w2.append(el('div', { class: 'prose' },
      el('h2', { text: 'A motif is a probability model' }),
      el('p', { html: 'The standard description of a binding preference is a <strong>position weight matrix</strong>: for each position in the site, the probability of each base. The familiar sequence logo draws that matrix with each column scaled to its <strong>information content</strong>, 2 − H bits, where H is the Shannon entropy of that column. A column that must be G is worth 2 bits; a column that tolerates anything is worth 0. Add the columns and you get the total information in the motif, which is roughly the log<sub>2</sub> of how rare the site should be by chance.' }),
      el('p', { html: 'Scanning scores each window as the log-odds of the matrix against a background base composition. The score threshold is a dial between missing real sites and drowning in false ones — and because the genome is enormous, even a very good threshold yields thousands of chance matches per megabase for a short motif. Try it:' })));

    const f2 = fig({
      title: 'Motif logo and genome-wide scanning',
      hint: 'change motif and threshold',
      aspect: '16/9',
      note: 'Matrices are idealised from published consensus sequences (0.85 for a fixed base, 0.45/0.45 for a degenerate one) rather than taken from count data, so logo heights are schematic. The false-positive rate is measured live by scanning 200 kb of sequence generated at 41% GC, which is roughly the human genome average.'
    });
    w2.append(f2.root);

    let motifKey = 'GATA', thr2 = 6, userSeq = plant(randomSeq(320, 21), [[40, 'AGATAA'], [150, 'TGATAG'], [250, 'AGATAT'], [300, 'AGATAA']]);
    const bgSeq = randomSeq(200000, 99);
    const bgCache = {};            // motif -> sorted background scores, computed once
    let fpPerMb = 0;
    function measureFP() {
      const pwm = MOTIFS[motifKey].pwm;
      if (!bgCache[motifKey]) {
        const arr = new Float32Array(bgSeq.length - pwm.length + 1);
        for (let i = 0; i < arr.length; i++) arr[i] = score(pwm, bgSeq, i);
        arr.sort();
        bgCache[motifKey] = arr;
      }
      const arr = bgCache[motifKey];
      // binary search for the first score >= threshold
      let lo = 0, hi = arr.length;
      while (lo < hi) { const mid = (lo + hi) >> 1; if (arr[mid] < thr2) lo = mid + 1; else hi = mid; }
      fpPerMb = (arr.length - lo) / (bgSeq.length / 1e6);
    }
    measureFP();

    const c2 = canvas2d(ctx, f2.stage, (c, w, h) => {
      const pwm = MOTIFS[motifKey].pwm;
      const pad = 16, logoH = Math.min(h * 0.52, 190);
      c.fillStyle = PAL.ink3; c.font = "500 11px 'IBM Plex Mono', monospace"; c.textAlign = 'left';
      c.fillText('information content (bits)', pad, 16);
      // axis
      c.strokeStyle = '#1e2832';
      for (let b = 0; b <= 2; b++) {
        const y = 26 + logoH - (b / 2) * logoH;
        c.beginPath(); c.moveTo(pad + 26, y); c.lineTo(w - pad, y); c.stroke();
        c.fillStyle = PAL.ink3; c.textAlign = 'right'; c.fillText(String(b), pad + 20, y + 4);
      }
      const colW = Math.min(44, (w - pad * 2 - 26) / pwm.length);
      const x0 = pad + 30;
      pwm.forEach((col, i) => {
        const ic = Math.max(0, infoContent(col));
        let y = 26 + logoH;
        BASES.map(b => [b, col[b]]).sort((a, b) => a[1] - b[1]).forEach(([b, p]) => {
          const hgt = (p * ic / 2) * logoH;
          if (hgt < 0.6) return;
          c.save();
          c.translate(x0 + i * colW + colW / 2, y);
          c.scale(colW / 30, hgt / 30);
          c.fillStyle = BASE_COLOR[b];
          c.font = "700 36px 'IBM Plex Mono', monospace";
          c.textAlign = 'center'; c.textBaseline = 'alphabetic';
          c.fillText(b, 0, 2);
          c.restore();
          y -= hgt;
        });
        c.fillStyle = PAL.ink3; c.font = "500 10px 'IBM Plex Mono', monospace"; c.textAlign = 'center';
        c.fillText(String(i + 1), x0 + i * colW + colW / 2, 26 + logoH + 14);
      });
      const total = pwm.reduce((s, col) => s + Math.max(0, infoContent(col)), 0);
      c.fillStyle = PAL.ink2; c.textAlign = 'left'; c.font = "500 12px 'IBM Plex Mono', monospace";
      c.fillText(`${pwm.length} bp · ${total.toFixed(1)} bits total · roughly once per ${Math.round(Math.pow(2, total)).toLocaleString()} bp by chance`, pad, 26 + logoH + 34);

      // scan track
      const trackY = 26 + logoH + 58, trackH = Math.max(28, h - trackY - 34);
      const hits = [];
      let best = -Infinity, bestI = 0;
      for (let i = 0; i <= userSeq.length - pwm.length; i++) {
        const sc = score(pwm, userSeq, i);
        if (sc > best) { best = sc; bestI = i; }
        if (sc >= thr2) hits.push([i, sc]);
      }
      c.fillStyle = '#0b1016'; c.fillRect(pad, trackY, w - pad * 2, trackH);
      c.strokeStyle = '#1e2832'; c.strokeRect(pad, trackY, w - pad * 2, trackH);
      const sx = i => pad + (i / userSeq.length) * (w - pad * 2);
      const maxS = maxScore(pwm);
      for (let i = 0; i <= userSeq.length - pwm.length; i++) {
        const sc = score(pwm, userSeq, i);
        if (sc <= 0) continue;
        const hgt = (sc / maxS) * (trackH - 10);
        c.fillStyle = sc >= thr2 ? PAL.accent : '#24313d';
        c.fillRect(sx(i), trackY + trackH - hgt - 2, Math.max(1, (w - pad * 2) / userSeq.length), hgt);
      }
      c.fillStyle = PAL.accent2; c.font = "500 11px 'IBM Plex Mono', monospace";
      c.fillText(`${hits.length} hit${hits.length === 1 ? '' : 's'} in ${userSeq.length} bp  ·  best ${best.toFixed(1)} bits at ${bestI + 1}  ·  background false positives ≈ ${Math.round(fpPerMb).toLocaleString()} per Mb`, pad, h - 12);
    });

    f2.controls.append(
      segmented({
        label: 'Motif', value: 'GATA',
        options: Object.entries(MOTIFS).map(([k, m]) => [k, k]),
        onchange: v => { motifKey = v; aboutEl.textContent = MOTIFS[v].about; thrCtl.input.max = maxScore(MOTIFS[v].pwm).toFixed(1); measureFP(); c2.render(); }
      }),
      (() => {
        const sl = slider({
          label: 'Score threshold', min: 0, max: 18, step: 0.25, value: 6, format: v => v.toFixed(2) + ' bits',
          oninput: v => { thr2 = v; measureFP(); c2.render(); }
        });
        return sl;
      })());
    const thrCtl = f2.controls.lastChild;
    const aboutEl = el('p', { class: 'fig-note', style: 'border-top:1px solid var(--line);margin:0', text: MOTIFS.GATA.about });
    f2.root.append(aboutEl);

    /* ===================== 3. enhancer hub ===================== */
    const s3 = el('section', { class: 'band', style: 'padding-top:0' });
    const w3 = el('div', { class: 'wrap' });
    s3.append(w3);
    w3.append(el('div', { class: 'prose' },
      el('h2', { text: 'How many enhancers, and combined how?' }),
      el('p', { html: 'The showcase above followed one enhancer. Real genes usually have several, and the interesting question is how their contributions combine. Silencers do the reverse of an enhancer; insulators, marked by CTCF, block the interaction entirely. Below, three enhancers compete for contact with one promoter in a toy polymer — raise the factor level at each and watch which ones actually reach it, and what the promoter does with one, two or three contacts.' })));

    const f3 = fig({
      title: 'Three enhancers, one promoter',
      hint: 'raise a factor and watch the contact form',
      legend: [['#7aa2ff', 'chromatin'], [PAL.accent, 'promoter'], [PAL.warn, 'enhancer 1'], [PAL.accent2, 'enhancer 2'], ['#c678ff', 'enhancer 3'], ['#ffffff', 'RNA']],
      note: 'A toy polymer: 48 beads linked by springs, with weak confinement, thermal jitter and a short-range repulsion that keeps the chain from collapsing on itself, plus an attraction between an engaged enhancer and the promoter. Output rate is proportional to the number of enhancers currently in contact, and transcripts are released in bursts of three. Illustrative dynamics, not a fit to measured data.'
    });
    w3.append(f3.root);

    const N = 48, PROM = 24, ENH = [5, 16, 43];
    const ENH_COL = [PAL.warn, PAL.accent2, '#c678ff'];
    let tfLevel = [0.2, 0.2, 0.2], logic = 'additive';
    let beads = [], links = [], pos = [], vel = [], rnaPool = [], rnaMade = 0, burstT = 0;
    const EXCL = 3.0;                                   // self-avoidance radius
    const rep3 = Array.from({ length: N }, () => new THREE.Vector3());
    const tmp3 = new THREE.Vector3();
    const linkUp = new THREE.Vector3(0, 1, 0), linkD = new THREE.Vector3();
    const out3 = readout();
    f3.stage.append(el('div', { class: 'overlay' }, out3));

    const v3 = makeViewer(ctx, f3.stage, {
      camera: [0, 0, 70], minDistance: 20, maxDistance: 220, autoRotate: true, autoRotateSpeed: 0.35,
      build(api) {
        const r = rng(5);
        const beadGeo = new THREE.SphereGeometry(1, 24, 18);
        const chromMat = mat(0x7aa2ff, { rough: 0.38, metal: 0.04, physical: true, clearcoat: 0.45 });
        const hero = c => mat(c, { rough: 0.28, metal: 0.04, physical: true, clearcoat: 0.6 });
        for (let i = 0; i < N; i++) {
          const ei = ENH.indexOf(i);
          const m = new THREE.Mesh(beadGeo, i === PROM ? hero(PAL.accent) : ei >= 0 ? hero(ENH_COL[ei]) : chromMat);
          m.scale.setScalar(i === PROM ? 2.6 : ei >= 0 ? 2.4 : 1.05);
          const t = (i - N / 2) * 0.95;
          pos.push(new THREE.Vector3(t, Math.sin(i * 0.52) * 6.5 + (r() - 0.5) * 2, Math.cos(i * 0.44) * 6.5 + (r() - 0.5) * 2));
          vel.push(new THREE.Vector3());
          m.position.copy(pos[i]);
          api.scene.add(m); beads.push(m);
        }
        /* linkers: without them the chain reads as loose beads rather than a fibre */
        const linkGeo = new THREE.CapsuleGeometry(0.55, 1, 5, 14);
        const linkMat = mat(0x5f7ba8, { rough: 0.45, metal: 0.03, physical: true, clearcoat: 0.3 });
        for (let i = 0; i < N - 1; i++) {
          const m = new THREE.Mesh(linkGeo, linkMat);
          api.scene.add(m); links.push(m);
        }

        const promLab = label('promoter', { color: PAL.accent, size: 2.2 });
        promLab.name = 'promLab'; api.scene.add(promLab);
        ENH.forEach((e, k) => {
          const l = label('E' + (k + 1), { color: ENH_COL[k], size: 2.0 });
          l.name = 'enhLab' + k; api.scene.add(l);
        });
        fitView(api, 30, 48, 1.03);
      },
      tick(api, dt, tNow) {
        const engaged = tfLevel.map(v => v > 0.5);
        // spring relaxation
        for (let it = 0; it < 2; it++) {
          /* self-avoidance: without it the chain collapses onto a point within a
             few seconds and every enhancer reads as "in contact" */
          for (let i = 0; i < N; i++) rep3[i].set(0, 0, 0);
          for (let i = 0; i < N; i++) for (let j = i + 2; j < N; j++) {
            const d2 = pos[i].distanceToSquared(pos[j]);
            if (d2 > EXCL * EXCL || d2 < 1e-6) continue;
            const d = Math.sqrt(d2);
            tmp3.subVectors(pos[i], pos[j]).multiplyScalar((EXCL - d) * 0.28 / d);
            rep3[i].add(tmp3); rep3[j].sub(tmp3);
          }
          for (let i = 0; i < N; i++) {
            const f = new THREE.Vector3().copy(rep3[i]);
            if (i > 0) f.add(springF(pos[i], pos[i - 1], 1.5));
            if (i < N - 1) f.add(springF(pos[i], pos[i + 1], 1.5));
            f.addScaledVector(pos[i], -0.0025);             // weak confinement
            f.x += (noise(i * 0.7 + tNow * 0.6) - 0.5) * 0.5;   // thermal motion
            f.y += (noise(i * 1.3 + 11 + tNow * 0.5) - 0.5) * 0.9;
            f.z += (noise(i * 0.9 + 23 + tNow * 0.7) - 0.5) * 0.9;
            ENH.forEach((e, k) => {
              if (!engaged[k]) return;
              if (i === e) f.add(springF(pos[i], pos[PROM], 3.2).multiplyScalar(0.55 * tfLevel[k]));
              if (i === PROM) f.add(springF(pos[i], pos[e], 3.2).multiplyScalar(0.55 * tfLevel[k]));
            });
            vel[i].addScaledVector(f, dt * 6).multiplyScalar(0.86);
            pos[i].addScaledVector(vel[i], dt * 6);
          }
        }
        beads.forEach((b, i) => b.position.copy(pos[i]));
        links.forEach((m, i) => {
          m.position.copy(pos[i]).add(pos[i + 1]).multiplyScalar(0.5);
          linkD.subVectors(pos[i + 1], pos[i]);
          const len = Math.max(0.02, linkD.length());
          m.quaternion.setFromUnitVectors(linkUp, linkD.divideScalar(len));
          m.scale.y = len / 2.1;          // capsule geometry is 2·r + 1 units tall
        });
        const promLab = api.scene.getObjectByName('promLab');
        if (promLab) promLab.position.copy(pos[PROM]).add(new THREE.Vector3(0, 5.2, 0));
        ENH.forEach((e, k) => {
          const l = api.scene.getObjectByName('enhLab' + k);
          if (l) l.position.copy(pos[e]).add(new THREE.Vector3(0, -4.4, 0));
          beads[e].material.emissiveIntensity = engaged[k] ? 0.7 : 0.06;
        });

        // how many enhancers are actually in contact
        const contacts = ENH.filter(e => pos[e].distanceTo(pos[PROM]) < 6).length;
        const rate = logic === 'additive' ? contacts * 0.9 : (contacts === ENH.length ? 3.2 : 0);
        burstT -= dt;
        if (rate > 0 && burstT <= 0) {
          burstT = 1 / rate;
          for (let k = 0; k < 3; k++) {
            const s = new THREE.Mesh(new THREE.SphereGeometry(0.8, 16, 12), mat(0xffffff, { rough: 0.25, physical: true, clearcoat: 0.5 }));
            s.position.copy(pos[PROM]);
            s.userData.v = new THREE.Vector3((Math.random() - 0.5) * 6, 8 + Math.random() * 4, (Math.random() - 0.5) * 6);
            s.userData.life = 1.6;
            api.scene.add(s); rnaPool.push(s); rnaMade++;
          }
        }
        for (let i = rnaPool.length - 1; i >= 0; i--) {
          const s = rnaPool[i];
          s.userData.life -= dt;
          s.position.addScaledVector(s.userData.v, dt);
          s.material.opacity = Math.max(0, s.userData.life / 1.6);
          s.material.transparent = true;
          if (s.userData.life <= 0) { api.scene.remove(s); s.geometry.dispose(); s.material.dispose(); rnaPool.splice(i, 1); }
        }
        out3.set(`enhancers engaged: ${engaged.filter(Boolean).length}/3 · in contact now: ${contacts}\n` +
          `logic: ${logic === 'additive' ? 'additive (each contact adds)' : 'AND (all three required)'}\n` +
          `transcripts produced: ${rnaMade}`);
      }
    });
    const noise = x => { const s = Math.sin(x * 12.9898) * 43758.5453; return s - Math.floor(s); };
    function springF(a, b, rest) {
      const d = new THREE.Vector3().subVectors(b, a);
      const len = Math.max(0.001, d.length());
      return d.multiplyScalar((len - rest) / len * 1.0);
    }

    f3.controls.append(
      ...[0, 1, 2].map(k => slider({
        label: `Factor at E${k + 1}`, min: 0, max: 1, step: 0.01, value: 0.2,
        format: v => (v * 100).toFixed(0) + '%', oninput: v => { tfLevel[k] = v; }
      })),
      segmented({
        label: 'Promoter logic', value: 'additive',
        options: [['additive', 'Additive'], ['and', 'AND gate']],
        onchange: v => { logic = v; }
      }));

    /* ===================== 4. dose response ===================== */
    const s4 = el('section', { class: 'band', style: 'padding-top:0' });
    const w4 = el('div', { class: 'wrap' });
    s4.append(w4);
    w4.append(el('div', { class: 'prose' },
      el('h3', { text: 'From concentration to decision' }),
      el('p', { html: 'A single binding site gives a gentle, hyperbolic response to factor concentration: double the factor, get somewhat more output. Cells frequently need something sharper — a threshold, a switch, a decision. <strong>Cooperativity</strong> provides it. When n molecules must bind together, the response follows a Hill curve with exponent n and becomes steeply sigmoidal. Combine two factors with an AND requirement and the gene fires only where both are present, which is how a few hundred factors can carve an embryo into distinct territories.' })));

    const f4 = fig({
      title: 'Hill curves and combinatorial logic',
      hint: 'drag the Hill coefficient',
      aspect: '16/8',
      note: 'Left: fraction bound = cⁿ/(Kⁿ + cⁿ). Right: the same function for two factors combined by the chosen logic, over a 2D concentration plane. Pure models — real promoters sit somewhere between these idealisations.'
    });
    w4.append(f4.root);
    let hillN = 2, K = 1, gate = 'AND';
    const c4 = canvas2d(ctx, f4.stage, (c, w, h) => {
      const gap = 26, panelW = (w - gap * 3) / 2, panelH = h - 46;
      const hill = (x, n) => Math.pow(x, n) / (Math.pow(K, n) + Math.pow(x, n));
      // left: curves
      const lx = gap, ly = 26;
      c.fillStyle = PAL.ink3; c.font = "500 11px 'IBM Plex Mono', monospace"; c.textAlign = 'left';
      c.fillText('fraction bound vs concentration', lx, 16);
      c.strokeStyle = '#1e2832';
      c.strokeRect(lx, ly, panelW, panelH);
      const X = v => lx + ((Math.log10(v) + 2) / 4) * panelW;
      const Y = v => ly + panelH - v * panelH;
      [1, 2, 4, 8].forEach(n => {
        c.strokeStyle = n === hillN ? PAL.accent : '#2a3744';
        c.lineWidth = n === hillN ? 2.6 : 1.2;
        c.beginPath();
        for (let e = -2; e <= 2.001; e += 0.04) { const x = Math.pow(10, e); const px = X(x), py = Y(hill(x, n)); e === -2 ? c.moveTo(px, py) : c.lineTo(px, py); }
        c.stroke();
        c.fillStyle = n === hillN ? PAL.accent : PAL.ink3;
        c.font = "500 10px 'IBM Plex Mono', monospace";
        c.fillText('n = ' + n, lx + panelW - 52, ly + 16 + [1, 2, 4, 8].indexOf(n) * 14);
      });
      c.fillStyle = PAL.ink3; c.textAlign = 'right'; c.font = "500 10px 'IBM Plex Mono', monospace";
      [0, 0.5, 1].forEach(v => c.fillText(v.toFixed(1), lx - 3, Y(v) + 3));
      c.textAlign = 'left';
      c.strokeStyle = PAL.accent2; c.lineWidth = 1; c.setLineDash([3, 3]);
      c.beginPath(); c.moveTo(X(K), ly); c.lineTo(X(K), ly + panelH); c.stroke(); c.setLineDash([]);
      c.fillStyle = PAL.ink3; c.textAlign = 'center';
      c.fillText('K', X(K), ly + panelH + 14);
      c.fillText('0.01×', X(0.01) + 14, ly + panelH + 14);
      c.fillText('100×', X(100) - 14, ly + panelH + 14);

      // right: 2D logic plane
      const rx = gap * 2 + panelW;
      c.fillStyle = PAL.ink3; c.textAlign = 'left';
      c.fillText(`output over [factor A] × [factor B] — ${gate}`, rx, 16);
      const cells = 42, cw = panelW / cells, ch = panelH / cells;
      for (let i = 0; i < cells; i++) for (let j = 0; j < cells; j++) {
        const a = Math.pow(10, -2 + (i / (cells - 1)) * 4), b = Math.pow(10, -2 + (j / (cells - 1)) * 4);
        const fa = hill(a, hillN), fb = hill(b, hillN);
        const v = gate === 'AND' ? fa * fb : gate === 'OR' ? 1 - (1 - fa) * (1 - fb) : fa * (1 - fb);
        const g = Math.round(20 + v * 210);
        c.fillStyle = `rgb(${Math.round(12 + v * 34)},${g},${Math.round(40 + v * 150)})`;
        c.fillRect(rx + i * cw, ly + panelH - (j + 1) * ch, cw + 0.6, ch + 0.6);
      }
      c.strokeStyle = '#1e2832'; c.strokeRect(rx, ly, panelW, panelH);
      c.fillStyle = PAL.ink3; c.textAlign = 'center';
      c.fillText('[A] →', rx + panelW / 2, ly + panelH + 14);
      c.save(); c.translate(rx - 6, ly + panelH / 2); c.rotate(-Math.PI / 2);
      c.fillText('[B] →', 0, 0); c.restore();
    });
    f4.controls.append(
      slider({ label: 'Hill coefficient', min: 1, max: 8, step: 1, value: 2, format: v => 'n = ' + v, oninput: v => { hillN = v; c4.render(); } }),
      slider({ label: 'Half-maximal K', min: -1, max: 1, step: 0.05, value: 0, format: v => Math.pow(10, v).toFixed(2), oninput: v => { K = Math.pow(10, v); c4.render(); } }),
      segmented({ label: 'Logic', value: 'AND', options: [['AND', 'A AND B'], ['OR', 'A OR B'], ['ANDNOT', 'A NOT B']], onchange: v => { gate = v; c4.render(); } }));

    w4.append(el('div', { class: 'grid', style: 'margin:22px 0 8px' },
      card('~1 600', 'human transcription factors', 'Roughly 8% of all human genes code for a sequence-specific DNA-binding factor. Combinations, not individual factors, specify cell types.'),
      card('~1 Mb', 'classic long-range enhancer', 'The ZRS limb enhancer of SHH acts from about a megabase away, across other genes. Distance along the sequence says little about what regulates what.'),
      card('8–16 bits', 'typical motif information', 'Most curated vertebrate motifs land in this range. Short motifs are everywhere by chance; long CTCF-like motifs are far rarer, though still present thousands of times. Information content predicts how much extra evidence you need.'),
      card('seconds', 'TF residence time scale', 'Most factors sit on DNA for seconds, not hours. Regulation is a steady-state of rapid binding and unbinding, not a permanent switch.')),
      el('div', { class: 'callout' },
        el('h4', { text: 'What this means for models' }),
        el('p', { html: 'If motif matching were sufficient, gene regulation would have been solved in the 1990s with a scanner and a threshold. It was not, because the signal lives in combinations, accessibility and distance-weighted context. That is precisely the gap deep models fill: a convolutional or attention-based network can learn that a GATA site matters <em>only</em> when flanked by a TAL1 site in open chromatin within so many kilobases of a promoter. Keep this in mind in <em>Learning from sequence</em> and <em>AlphaGenome</em>.' })));

    /* ===================== quiz ===================== */
    const s5 = el('section', { class: 'band', style: 'padding-top:0' });
    s5.append(el('div', { class: 'wrap' }, quiz(ctx, [
      {
        q: 'A factor binds a 6 bp motif with 10 bits of information. Roughly how many chance matches are in a 3 Gb genome?',
        options: ['About 10', 'About 3 000', 'About 3 million', 'About 750 000'],
        answer: 2,
        why: '2<sup>10</sup> ≈ 1 000, so a 10-bit site occurs roughly once per 1 000 bp — about 3 million times in 3 Gb. The factor nevertheless binds a few thousand of them, because accessibility, partners and concentration decide which matches are usable. Information content, not motif length alone, sets the chance rate.'
      },
      {
        q: 'Deleting a CTCF-marked insulator between an enhancer and a neighbouring gene causes that neighbour to switch on. Why?',
        options: ['The enhancer sequence was changed by the deletion', 'The insulator normally blocked contact; without it the enhancer can reach a promoter it previously could not', 'CTCF is itself a transcription factor for that gene', 'The deletion changed the gene\'s codon usage'],
        answer: 1,
        why: 'This is enhancer hijacking, and it is a real disease mechanism — for example in limb malformations and in cancers where a boundary deletion exposes an oncogene to a strong enhancer. Regulatory architecture, not just sequence content, is functional.'
      },
      {
        q: 'Why does cooperativity make a gene behave like a switch?',
        options: ['It increases the binding affinity of each site equally', 'It raises the Hill exponent, so output changes steeply over a narrow concentration range', 'It makes transcription continuous rather than bursty', 'It removes the need for chromatin accessibility'],
        answer: 1,
        why: 'With n cooperating molecules the response goes as cⁿ/(Kⁿ+cⁿ). At n=1 you need an 81-fold concentration change to go from 10% to 90% output; at n=4 about three-fold. Sharp thresholds from cooperative binding are how graded morphogen gradients produce sharp boundaries in development.'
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
