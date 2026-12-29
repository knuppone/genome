import {
  el, fig, makeViewer, slider, segmented, toggle, button, readout, canvas2d, quiz,
  PAL, THREE, rng, HYDRO, AA_CLASS, CLASS_COLOR
} from '../kit.js';
import { loadStructure, ribbon, centerOf, radiusOf, fitObject } from '../lib/pdb.js';

/* shared helpers, local to this chapter */
const dispose = g => g.traverse(o => {
  o.geometry?.dispose?.();
  const m = o.material;
  if (Array.isArray(m)) m.forEach(x => x.dispose?.()); else m?.dispose?.();
});
const cardel = (title, body) => el('article', { class: 'card' }, el('h4', { text: title }), el('p', { text: body }));
const statcard = (n, title, body) => el('article', { class: 'card' },
  el('span', { class: 'stat', text: n }), el('h4', { text: title }), el('p', { text: body }));
const stepli = html => el('li', { html });

/* The readout panel sits in a corner of every viewer here, so after framing an object
   edge to edge the content is nudged up out from under it. The fraction is of the
   visible height at the orbit target. */
function liftOverOverlay(api, frac = 0.08) {
  const d = api.camera.position.distanceTo(api.controls.target);
  const dy = 2 * d * Math.tan(THREE.MathUtils.degToRad(api.camera.fov) / 2) * frac;
  api.camera.position.y -= dy;
  api.controls.target.y -= dy;
  api.controls.update();
  api.setHome();
}

export default {
  title: 'Designing proteins',
  lede: 'Folding maps a sequence to a shape. Design runs the arrow backwards: name a shape, or a function, and search for a sequence that will fold to it. That inversion turned out to be the more useful half of the structure revolution — and, in 2024, half of a Nobel Prize.',
  questions: ['Why is design easier than folding — and harder?', 'What does inverse folding actually predict?', 'How do you fool a structure predictor?', 'What can a diffusion model generate?'],

  async render(root, ctx) {

    /* ================= 1. the inverse problem ========================== */
    const s1 = el('section', { class: 'band' });
    const w1 = el('div', { class: 'wrap' });
    s1.append(w1);
    w1.append(el('div', { class: 'prose' },
      el('h2', { text: 'The same problem, read right to left' }),
      el('p', { html: 'The <a href="#/alphafold">previous chapter</a> solved sequence → structure. Design asks for structure → sequence, and the two are not mirror images of each other. Design is in one sense far easier: the map is many-to-one. Thousands of different sequences fold to the same immunoglobulin β-sandwich, so you are not searching for a unique answer but for any member of a large solution set. Natural proteins sharing as little as 15% sequence identity can share a fold.' }),
      el('p', { html: 'It is harder in a way that is easy to miss. A designed sequence must not merely be compatible with the target shape — it must be <em>incompatible with every other shape</em>, and with the aggregated, misfolded and molten-globule states that compete with folding. This is <strong>negative design</strong>, and it is the reason the first generation of designs expressed as insoluble inclusion bodies rather than as the elegant bundles drawn on the slide. You cannot evaluate it by looking at the target alone.' }),
      el('h3', { text: 'Where the designable space is widest' }),
      el('p', { html: 'The α-helical coiled coil is where design began, because its geometry is parameterised. Francis Crick wrote the equations in 1953: a minor helix of radius about 2.3 Å wound around a superhelical axis of radius R₀, with a heptad repeat (positions <em>a</em> through <em>g</em>) that puts the same two faces — <em>a</em> and <em>d</em> — against the core on every turn. Choose the number of helices, the superhelical radius, the pitch and the rotation of each helix about its own axis, and you have specified a backbone exactly, before a single amino acid is named.' })));

    const fB = fig({
      title: 'A de novo bundle, from the Crick parameters out',
      hint: 'orbit · change the bundle',
      legend: [['#2ee6c2', 'backbone'], ['#ffb02e', 'core positions a/d'], ['#7aa2ff', 'superhelical axis']],
      note: 'Real Crick coiled-coil geometry: minor-helix radius 2.26 Å, rise 1.51 Å per residue along the helix, ω₁ = 102.86°/residue — two turns of the minor helix per seven-residue heptad, i.e. 3.5 residues per turn. The supercoil is left-handed (ω₀ negative), and the Crick phase φ₁ is set by default to ~197°, the value that puts the <em>a</em> position against the core in a canonical coiled coil. Cα positions only — no side chains, so "packing" here is measured as closest-approach between Cα atoms of different helices and as the fraction of a/d positions that face the bundle axis — counted generously, as the direction out from a residue\'s own helix axis lying within about 70° of the direction to the superhelical axis, which is why the figure reads 100% across a band of phases rather than peaking at one. The angle reported is the superhelical pitch angle α; the interhelical crossing angle is roughly twice it. Real designs are scored with a full side-chain energy function; this figure shows what the backbone parameters alone commit you to. The antiparallel option is drawn by mirroring alternate helices through the mid-plane, which reverses their supercoil handedness as well as their direction — a simplification a real antiparallel bundle does not make.'
    });
    w1.append(fB.root);

    let nHel = 4, R0 = 7.2, pitch = 180, bLen = 32, crickPhase = 197, antipar = false, showKnobs = true;
    const bOut = readout();
    fB.stage.append(el('div', { class: 'overlay' }, bOut));
    let bundleGroup = null;

    const bundleView = makeViewer(ctx, fB.stage, {
      camera: [0, 0, 90], minDistance: 15, maxDistance: 400, autoRotate: true, autoRotateSpeed: 0.5,
      dof: { aperture: 0.0003, maxblur: 0.0032 }, exposure: 1.08,
      bloom: { strength: 0.13, radius: 0.55, threshold: 1.9 },
      build(api) { drawBundle(api); }
    });

    /* Crick's parameterisation of one helix in a bundle */
    function crickHelix(k) {
      const d = 1.51, R1 = 2.26, w1 = 4 * Math.PI / 7;
      const alpha = Math.atan2(2 * Math.PI * R0, pitch);
      const riseAxis = d * Math.cos(alpha);
      const w0 = -2 * Math.PI * riseAxis / pitch;          // left-handed supercoil
      const phi0 = 2 * Math.PI * k / nHel;
      const phi1 = crickPhase * Math.PI / 180;   // ~197° puts heptad a and d against the core
      const flip = (antipar && k % 2 === 1) ? -1 : 1;
      const pts = [];
      for (let t = 0; t < bLen; t++) {
        const a0 = w0 * t + phi0, a1 = w1 * t + phi1;
        const x = R0 * Math.cos(a0) + R1 * Math.cos(a0) * Math.cos(a1) - R1 * Math.cos(alpha) * Math.sin(a0) * Math.sin(a1);
        const y = R0 * Math.sin(a0) + R1 * Math.sin(a0) * Math.cos(a1) + R1 * Math.cos(alpha) * Math.cos(a0) * Math.sin(a1);
        const z = (riseAxis * t - R1 * Math.sin(alpha) * Math.sin(a1)) * flip;
        pts.push(new THREE.Vector3(x, y, z - flip * riseAxis * bLen / 2));
      }
      return { pts, alpha, riseAxis };
    }

    function drawBundle(api) {
      if (!api) return;
      if (bundleGroup) { api.scene.remove(bundleGroup); dispose(bundleGroup); }
      const g = new THREE.Group();
      const helices = [];
      let alpha = 0, riseAxis = 1.5;
      for (let k = 0; k < nHel; k++) {
        const h = crickHelix(k);
        alpha = h.alpha; riseAxis = h.riseAxis;
        helices.push(h.pts);
      }
      const tubeMat = new THREE.MeshPhysicalMaterial({
        color: 0x2ee6c2, roughness: 0.3, metalness: 0.04,
        clearcoat: 0.6, clearcoatRoughness: 0.28, envMapIntensity: 1.2
      });
      const capGeo = new THREE.SphereGeometry(0.95, 16, 12);
      helices.forEach(pts => {
        const geo = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), pts.length * 5, 0.95, 16, false);
        g.add(new THREE.Mesh(geo, tubeMat));
        // a tube leaves both ends open, and in a bundle both ends face the reader
        for (const end of [pts[0], pts[pts.length - 1]]) {
          const cap = new THREE.Mesh(capGeo, tubeMat);
          cap.position.copy(end);
          g.add(cap);
        }
      });

      /* which residues really face the core, and are they a/d? */
      const core = [];
      let adInward = 0, adTotal = 0, minSep = 1e9;
      helices.forEach((pts, k) => {
        pts.forEach((p, t) => {
          const inward = p.clone().negate().setZ(0).normalize();
          const localAxis = new THREE.Vector3(
            R0 * Math.cos(-2 * Math.PI * riseAxis / pitch * t + 2 * Math.PI * k / nHel),
            R0 * Math.sin(-2 * Math.PI * riseAxis / pitch * t + 2 * Math.PI * k / nHel), p.z);
          const outFromOwnAxis = p.clone().sub(localAxis).setZ(0).normalize();
          const facesCore = outFromOwnAxis.dot(inward) > 0.35;
          const hept = t % 7;                           // a b c d e f g
          const isAD = hept === 0 || hept === 3;        // the two core-facing positions
          if (isAD) { adTotal++; if (facesCore) adInward++; }
          if (facesCore) core.push({ p, isAD });
        });
      });
      for (let i = 0; i < helices.length; i++)
        for (let j = i + 1; j < helices.length; j++)
          for (const a of helices[i]) for (const b of helices[j]) minSep = Math.min(minSep, a.distanceTo(b));

      const half = riseAxis * bLen / 2;
      if (showKnobs) {
        const marks = core.filter(c => c.isAD);
        if (marks.length) {
          const geo = new THREE.SphereGeometry(1.3, 20, 16);
          const mesh = new THREE.InstancedMesh(geo, new THREE.MeshPhysicalMaterial({
            color: 0xffb02e, roughness: 0.28, metalness: 0.03, clearcoat: 0.6,
            clearcoatRoughness: 0.26, envMapIntensity: 1.2
          }), marks.length);
          const m4 = new THREE.Matrix4();
          marks.forEach((c, i) => { m4.makeScale(1, 1, 1).setPosition(c.p.x, c.p.y, c.p.z); mesh.setMatrixAt(i, m4); });
          mesh.instanceMatrix.needsUpdate = true;
          g.add(mesh);
        }
      }
      // superhelical axis
      const axis = new THREE.Mesh(new THREE.CapsuleGeometry(0.24, half * 2.1, 4, 14),
        new THREE.MeshPhysicalMaterial({
          color: 0x7aa2ff, roughness: 0.4, metalness: 0.02, clearcoat: 0.4,
          transparent: true, opacity: 0.55
        }));
      axis.rotation.x = Math.PI / 2;
      g.add(axis);

      g.rotation.x = -Math.PI / 2;            // stand the bundle up so you see it side-on
      g.position.y = half * 0.22;             // clear of the readout overlay
      api.scene.add(g);
      bundleGroup = g;
      fitObject(api, g, 1.17);
      liftOverOverlay(api, 0.075);
      bOut.set(
        `${nHel} helices · ${bLen} residues each · ${antipar ? 'antiparallel' : 'parallel'}\n` +
        `superhelical pitch angle α ${(alpha * 180 / Math.PI).toFixed(1)}°  ·  rise along the axis ${riseAxis.toFixed(2)} Å/residue  ·  length ${(half * 2).toFixed(0)} Å\n` +
        `closest Cα between helices: ${minSep.toFixed(1)} Å ${minSep < 4.5 ? '(clash — no side chain fits)' : minSep > 11 ? '(too far — hollow core)' : '(packable)'}\n` +
        `a/d positions facing the core: ${adTotal ? (100 * adInward / adTotal).toFixed(0) : 0}%`);
    }

    fB.controls.append(
      slider({ label: 'Helices', min: 2, max: 6, step: 1, value: 4, format: v => String(v), oninput: v => { nHel = v; drawBundle(bundleView.api); } }),
      slider({ label: 'Superhelical radius R₀', min: 4.5, max: 12, step: 0.1, value: 7.2, format: v => v.toFixed(1) + ' Å', oninput: v => { R0 = v; drawBundle(bundleView.api); } }),
      slider({ label: 'Supercoil pitch', min: 80, max: 600, step: 5, value: 180, format: v => v + ' Å', oninput: v => { pitch = v; drawBundle(bundleView.api); } }),
      slider({ label: 'Length', min: 14, max: 56, step: 1, value: 32, format: v => v + ' res', oninput: v => { bLen = v; drawBundle(bundleView.api); } }),
      slider({ label: 'Crick phase φ₁', min: 140, max: 260, step: 2, value: 197, format: v => v + '°', oninput: v => { crickPhase = v; drawBundle(bundleView.api); } }),
      el('div', { class: 'ctl' }, el('span', { class: 'lab', text: 'Topology' }),
        segmented({ value: 'par', options: [['par', 'Parallel'], ['anti', 'Antiparallel']], onchange: v => { antipar = v === 'anti'; drawBundle(bundleView.api); } })),
      el('div', { class: 'ctl' }, el('span', { class: 'lab', text: 'Core' }),
        toggle({ label: 'Mark a/d', value: true, onchange: v => { showKnobs = v; drawBundle(bundleView.api); } })));

    w1.append(el('div', { class: 'prose' },
      el('p', { html: 'Push the superhelical radius down and the readout reports a clash: Cα atoms from neighbouring helices come closer than any pair of side chains could occupy. Push it up and the core goes hollow — nothing to bury, so nothing drives folding. The window between those failures is narrow, which is why parametric design works at all: it is a small enough space to enumerate, and <strong>knobs-into-holes</strong> packing (a side chain from one helix sitting in the gap between four from its neighbour, as Crick described it) is what fills it.' })));

    /* ================= 2. physics first, then learning ================= */
    const s2 = el('section', { class: 'band', style: 'padding-top:0' });
    const w2 = el('div', { class: 'wrap' });
    s2.append(w2);
    w2.append(el('div', { class: 'prose' },
      el('h2', { text: 'From energy functions to inverse folding' }),
      el('p', { html: 'For two decades, design meant <strong>Rosetta</strong>: hold the backbone fixed, enumerate side-chain rotamers from a library of observed conformations, and search for the assignment that minimises a physics-and-statistics energy function. In 2003 that machinery produced <strong>Top7</strong>, a 93-residue α/β protein with a topology not found in nature — the first real proof that the sequence–structure map could be inverted. Designed proteins from this lineage turned out to be oddly, almost comically, stable: Top7 showed no thermal unfolding transition up to 98 °C and needed high concentrations of guanidine to denature at all. Nature does not select for maximum stability, because a protein that cannot be unfolded cannot be degraded, trafficked through a membrane pore, or switched off. Designs inherit no such obligations.' }),
      el('p', { html: 'The learned replacement is <strong>inverse folding</strong>. Give a graph neural network the backbone — for each residue and its nearest neighbours, the distances between N, Cα, C, O and a virtual Cβ — and have it predict the amino acid at every position. <strong>ProteinMPNN</strong> (2022) recovers roughly 50% of native residues when tested on backbones held out from training, against about 30% for Rosetta on the same task, and it takes about a second per backbone where the Rosetta calculation takes minutes — a couple of hundred times faster, on a single protein, and more than that once you are generating thousands. The jump that mattered was not the recovery number but the wet-lab one: backbones that Rosetta could not make soluble expressed and folded when ProteinMPNN wrote the sequence instead.' }),
      el('p', { html: 'Below, the same job done with a rule you can read in full. Burial is counted, secondary structure is taken from the file, and each position is assigned the residue that a crude chemistry heuristic prefers. It is not a model. It is the floor that a model has to beat.' })));

    const fR = fig({
      title: 'Redesigning a real backbone, by rule',
      hint: 'orbit · change the rule',
      legend: [['#2ee6c2', 'rule agrees with nature'], ['#ff4d5e', 'rule disagrees'], ['#ffb02e', 'right chemistry, wrong residue']],
      note: 'A deliberately transparent stand-in for inverse folding: burial is the number of other Cα atoms within 10 Å (a cheap proxy for solvent accessibility, the same one used in the protein-structure chapter), the most-buried slice of the chain is declared core, secondary structure comes from the file\'s HELIX/SHEET records, and the residue is simply the commonest amino acid for that burial band and secondary-structure type — a nine-cell lookup you can read in the source. ProteinMPNN reaches about 50% native-sequence recovery on held-out backbones and Rosetta about 30%. This rule manages 5–16% on the four backbones offered here, against an always-guess-leucine floor of 2–12% on those same four (leucine is roughly a tenth of all residues). It clears the floor, modestly, and sits nowhere near either real method — which is the point of putting it next to them. Recovery is in any case a weak proxy — the question that matters is whether the design folds in a tube.'
    });
    w2.append(fR.root);

    let desId = '1UBQ', useSS = true, coreFrac = 0.3, desMode = 'agree';
    let desStruct = null, desGroup = null, designed = new Map(), desStats = null;
    const desOut = readout('loading…');
    fR.stage.append(el('div', { class: 'overlay' }, desOut));
    const desSeqEl = el('div', { style: 'margin-top:14px;display:grid;gap:4px' });

    /* the whole "design model", in one table: the commonest residue for each
       burial band x secondary structure, which is the honest zeroth-order baseline */
    const TABLE = {
      core:     { H: 'L', E: 'V', C: 'L' },
      boundary: { H: 'A', E: 'T', C: 'S' },
      surface:  { H: 'E', E: 'T', C: 'G' }
    };
    const PLAIN = { core: 'L', boundary: 'A', surface: 'E' };
    function designResidue(burialRank, ss) {       // burialRank 0 = most buried
      const band = burialRank < coreFrac ? 'core'
        : burialRank < Math.min(0.95, coreFrac + 0.25) ? 'boundary' : 'surface';
      return useSS ? TABLE[band][ss === 'H' ? 'H' : ss === 'E' ? 'E' : 'C'] : PLAIN[band];
    }

    const desView = makeViewer(ctx, fR.stage, {
      camera: [0, 0, 70], minDistance: 10, maxDistance: 400,
      dof: { aperture: 0.00035, maxblur: 0.0035 }, exposure: 1.08,
      bloom: { strength: 0.13, radius: 0.55, threshold: 1.9 },
      async build(api) { await drawDesign(api); }
    });

    async function drawDesign(api) {
      if (!api) return;
      desStruct = await loadStructure(desId);
      const res = desStruct.order.flatMap(id => desStruct.chains[id]);
      const burial = res.map(r => res.reduce((s, q) => s + (q !== r && r.atoms.CA.distanceTo(q.atoms.CA) < 10 ? 1 : 0), 0));
      // rank 0 = most buried, 1 = most exposed, so the core is a fixed fraction of the chain
      const order = burial.map((b, i) => [b, i]).sort((a, b) => b[0] - a[0]);
      const rank = new Array(res.length);
      order.forEach(([, i], k) => { rank[i] = k / Math.max(1, res.length - 1); });
      designed = new Map();
      let exact = 0, classOk = 0;
      res.forEach((r, i) => {
        const d = designResidue(rank[i], r.ss);
        designed.set(r, d);
        if (d === r.aa1) exact++;
        else if (AA_CLASS[d] === AA_CLASS[r.aa1]) classOk++;
      });
      desStats = { n: res.length, exact, classOk };

      if (desGroup) { api.scene.remove(desGroup); dispose(desGroup); }
      const c = centerOf(res);
      const g = new THREE.Group();
      const AGREE = new THREE.Color('#2ee6c2'), NEAR = new THREE.Color('#ffb02e'), BAD = new THREE.Color('#ff4d5e');
      const colorFn = r => {
        const d = designed.get(r);
        if (desMode === 'designed') return new THREE.Color(CLASS_COLOR[AA_CLASS[d]] || '#9fb3c2');
        if (desMode === 'native') return new THREE.Color(CLASS_COLOR[AA_CLASS[r.aa1]] || '#9fb3c2');
        return d === r.aa1 ? AGREE : AA_CLASS[d] === AA_CLASS[r.aa1] ? NEAR : BAD;
      };
      desStruct.order.forEach(id => g.add(ribbon(desStruct.chains[id], { colorFn, samplesPerRes: 10, profileSegments: 20 })));
      g.position.sub(c);
      api.scene.add(g);
      desGroup = g;
      fitObject(api, g, 1.1);
      liftOverOverlay(api, 0.05);

      desOut.set(
        `${desStats.n} positions redesigned\n` +
        `this rule's exact native recovery: ${(100 * exact / desStats.n).toFixed(1)}%\n` +
        `for scale, on held-out backbones: ProteinMPNN ≈ 50%, Rosetta ≈ 30%, always-leucine ≈ 10%\n` +
        `same chemical class: ${(100 * (exact + classOk) / desStats.n).toFixed(1)}%`);

      // sequence comparison
      desSeqEl.innerHTML = '';
      const rowOf = (lab, pick) => {
        const row = el('div', { style: 'display:flex;gap:10px;align-items:baseline' },
          el('span', { style: 'font:600 10.5px/1.6 var(--head);letter-spacing:.1em;text-transform:uppercase;color:var(--ink-3);min-width:62px', text: lab }),
          el('div', { class: 'seq', style: 'line-height:1.6' },
            res.map(r => {
              const ch = pick(r);
              const agree = designed.get(r) === r.aa1;
              return el('span', { text: ch, style: `color:${agree ? '#2ee6c2' : CLASS_COLOR[AA_CLASS[ch]] || 'var(--ink-3)'}` });
            })));
        return row;
      };
      desSeqEl.append(rowOf('native', r => r.aa1), rowOf('designed', r => designed.get(r)));
    }

    fR.controls.append(
      segmented({
        label: 'Backbone', value: '1UBQ',
        options: [['1UBQ', 'Ubiquitin'], ['1CRN', 'Crambin'], ['1MBN', 'Myoglobin'], ['4PTI', 'BPTI']],
        onchange: v => { desId = v; drawDesign(desView.api); }
      }),
      slider({
        label: 'Core fraction', min: 0.1, max: 0.6, step: 0.01, value: 0.3, format: v => (v * 100).toFixed(0) + '% of positions',
        oninput: v => { coreFrac = v; drawDesign(desView.api); }
      }),
      segmented({
        label: 'Colour by', value: 'agree',
        options: [['agree', 'Agreement'], ['designed', 'Designed chemistry'], ['native', 'Native chemistry']],
        onchange: v => { desMode = v; drawDesign(desView.api); }
      }),
      el('div', { class: 'ctl' }, el('span', { class: 'lab', text: 'Rule' }),
        toggle({ label: 'Use secondary structure', value: true, onchange: v => { useSS = v; drawDesign(desView.api); } })));
    fR.root.append(el('div', { style: 'padding:13px 16px;border-top:1px solid var(--line)' }, desSeqEl));

    w2.append(el('div', { class: 'prose' },
      el('p', { html: 'Turn the secondary-structure term off and recovery drops immediately — most of what this rule knows is that helices want alanine and glutamate on the outside and loops want glycine. A learned model knows all of that plus the things nobody wrote down: the local backbone geometry that tolerates proline, the neighbour whose charge should be matched, the rotamer that will actually fit. That is the difference between 30% and 50%, and between a protein that aggregates and one that does not.' }),
      el('p', { html: 'Switch the backbone to BPTI and the rule collapses to about 5%. BPTI is small and stapled together by three disulfides rather than by a packed hydrophobic core, so "burial predicts hydrophobicity" — the single assumption this rule rests on — barely holds. Every design method has a class of structures where its inductive bias is wrong; the useful question about any of them is which class, not what the average score is.' })));

    /* ================= 3. hallucination ================================ */
    const s3 = el('section', { class: 'band', style: 'padding-top:0' });
    const w3 = el('div', { class: 'wrap' });
    s3.append(w3);
    w3.append(el('div', { class: 'prose' },
      el('h2', { text: 'Hallucination, and the oracle you are fooling' }),
      el('p', { html: 'There is a shortcut that works embarrassingly well. Take a structure predictor, feed it a random sequence, and optimise the sequence — by Monte Carlo moves, or by gradient descent straight through the network — so that the predictor becomes <em>confident</em>. Maximise pLDDT, minimise predicted aligned error, add a term for whatever shape you want. The network has an implicit model of what proteins look like; <strong>hallucination</strong> samples from it by asking what inputs make it happy.' }),
      el('p', { html: 'The trap is immediate and general. Any optimiser pointed at a learned score will find the places where the score is wrong, because those are the cheapest places to score well. A sequence can be driven to pLDDT 95 and still be a low-complexity, aggregation-prone stretch that no cell would fold. This is adversarial example generation with a friendly name, and it is why the real pipeline never stops at the oracle: designs are re-predicted with an independent model, filtered on self-consistency, and then — the only test that counts — synthesised and measured.' })));

    const fH = fig({
      title: 'Optimise the score, watch the protein get worse',
      hint: 'press run',
      legend: [['#2ee6c2', 'the oracle being maximised'], ['#ff4fa3', 'composition realism (held out, unless you add the composition term)']],
      note: 'Both curves are hand-written scoring functions, not neural networks. The "oracle" rewards helical amphipathicity — the hydrophobic moment at 100° per residue, scaled so that 100 is a perfectly amphipathic two-letter helix. That is a crude stand-in for the kind of regularity a real confidence score rewards. The held-out measure asks a different question the optimiser never sees: how far the design\'s amino-acid composition has drifted from the approximate natural background (a Kullback\u2013Leibler divergence against published UniProt frequencies, mapped to 0\u2013100). Maximising the moment alone loads the sequence with the few most extreme residues and the drift explodes. Switching on the composition term puts that same penalty into the oracle, and the gap closes \u2014 which is how it is dealt with in practice: fix the objective, not the optimiser.',
      aspect: '16/8'
    });
    w3.append(fH.root);

    const L = 64;
    const AAs = 'ACDEFGHIKLMNPQRSTVWY'.split('');
    let hSeq = [], hTemp = 0.25, hDiversity = false, hRunning = false, hHist = [];
    const hOut = readout();
    fH.stage.append(el('div', { class: 'overlay' }, hOut));

    let hRand = rng(2026);
    function hReset() {
      hRand = rng(2026);
      hSeq = Array.from({ length: L }, () => AAs[Math.floor(hRand() * 20) % 20]);
      hHist = [];
      pushHist();
      hCanvas.render();
    }
    /* mean helical hydrophobic moment over 18-residue windows */
    function moment(seq) {
      const W = 18;
      let acc = 0, k = 0;
      for (let i = 0; i + W <= seq.length; i++) {
        let re = 0, im = 0;
        for (let j = 0; j < W; j++) {
          const a = (100 * Math.PI / 180) * j;
          const h = HYDRO[seq[i + j]] ?? 0;
          re += h * Math.cos(a); im += h * Math.sin(a);
        }
        acc += Math.hypot(re, im) / W; k++;
      }
      return acc / Math.max(1, k);
    }
    /* 100 = a perfectly amphipathic two-letter helix, which is what the optimiser is chasing */
    const REF = moment(Array.from({ length: L }, (_, j) => Math.cos(100 * Math.PI / 180 * j) > 0 ? 'I' : 'E'));
    /* approximate amino-acid composition of natural proteins (UniProt, percent) */
    const BG = {
      A: 8.3, R: 5.5, N: 4.1, D: 5.5, C: 1.4, Q: 3.9, E: 6.8, G: 7.1, H: 2.3, I: 5.9,
      L: 9.7, K: 5.8, M: 2.4, F: 3.9, P: 4.7, S: 6.6, T: 5.4, W: 1.1, Y: 2.9, V: 6.9
    };
    /* how far the design's composition has drifted from that background (KL divergence) */
    function compDrift(seq) {
      const counts = {};
      seq.forEach(a => { counts[a] = (counts[a] || 0) + 1; });
      let kl = 0;
      for (const a in counts) {
        const pp = counts[a] / seq.length, q = (BG[a] || 0.5) / 100;
        kl += pp * Math.log(pp / q);
      }
      return kl;
    }
    function oracle(seq) {
      let s = 100 * Math.min(1, moment(seq) / REF);
      if (hDiversity) s -= 60 * compDrift(seq);
      return Math.max(0, s);
    }
    /* held out: does this look like a protein a cell has ever made? */
    function heldOut(seq) { return 100 * Math.exp(-compDrift(seq)); }
    function pushHist() { hHist.push([oracle(hSeq), heldOut(hSeq)]); }

    function hStep(nSteps) {
      for (let s = 0; s < nSteps; s++) {
        const i = Math.floor(hRand() * L) % L;
        const old = hSeq[i];
        const nw = AAs[Math.floor(hRand() * 20) % 20];
        if (nw === old) continue;
        const before = oracle(hSeq);
        hSeq[i] = nw;
        const after = oracle(hSeq);
        const d = after - before;
        if (!(d >= 0 || hRand() < Math.exp(d / Math.max(0.01, hTemp)))) hSeq[i] = old;
      }
      pushHist();
    }

    const hCanvas = canvas2d(ctx, fH.stage, (c, w, h) => {
      c.clearRect(0, 0, w, h);
      const pad = { l: 44, r: 16, t: 50, b: 92 };
      const W = w - pad.l - pad.r, H = Math.max(40, h - pad.t - pad.b);

      // the evolving sequence, along the top
      c.fillStyle = PAL.ink3; c.font = "500 10.5px 'IBM Plex Mono', monospace";
      c.textAlign = 'left'; c.textBaseline = 'alphabetic';
      c.fillText(`designed sequence, ${L} residues (colour = chemical class)`, pad.l, 16);
      const sw = W / L;
      hSeq.forEach((a, i) => {
        c.fillStyle = CLASS_COLOR[AA_CLASS[a]] || '#9fb3c2';
        c.fillRect(pad.l + i * sw, 22, Math.max(1, sw - 0.8), 15);
      });

      c.strokeStyle = '#1e2832'; c.lineWidth = 1;
      c.fillStyle = PAL.ink3; c.font = "500 11px 'IBM Plex Mono', monospace";
      c.textAlign = 'right'; c.textBaseline = 'middle';
      for (let v = 0; v <= 100; v += 25) {
        const y = pad.t + H * (1 - v / 100);
        c.beginPath(); c.moveTo(pad.l, y); c.lineTo(pad.l + W, y); c.stroke();
        c.fillText(String(v), pad.l - 7, y);
      }
      c.textBaseline = 'alphabetic';
      const nPts = Math.max(2, hHist.length);
      const X = i => pad.l + W * (i / Math.max(1, nPts - 1));
      const Y = v => pad.t + H * (1 - v / 100);
      [[1, '#ff4fa3'], [0, '#2ee6c2']].forEach(([k, col]) => {
        c.strokeStyle = col; c.lineWidth = 2.2; c.beginPath();
        hHist.forEach((pt, i) => { const x = X(i), y = Y(pt[k]); i ? c.lineTo(x, y) : c.moveTo(x, y); });
        c.stroke();
      });
      c.fillStyle = PAL.ink3; c.font = "500 10.5px 'IBM Plex Mono', monospace"; c.textAlign = 'center';
      c.fillText('optimiser steps  \u2192', pad.l + W / 2, pad.t + H + 18);

      const o = oracle(hSeq), ho = heldOut(hSeq);
      hOut.set(`oracle score: ${o.toFixed(0)} / 100\nheld-out realism: ${ho.toFixed(0)} / 100\n` +
        `composition drift: ${compDrift(hSeq).toFixed(2)} nats after ${Math.max(0, hHist.length - 1) * 240} proposals` +
        (o - ho > 25 ? '\nthe oracle has been gamed' : ''));
    });

    let hRaf = 0;
    const hLoop = () => {
      hRaf = requestAnimationFrame(hLoop);
      if (!hRunning) return;
      hStep(240);
      if (hHist.length > 260) hRunning = false;
      hCanvas.render();
    };
    hRaf = requestAnimationFrame(hLoop);
    ctx.onCleanup(() => cancelAnimationFrame(hRaf));
    hReset();
    let hStarted = false;
    const hIO = new IntersectionObserver(es => {
      if (es[es.length - 1].isIntersecting && !hStarted) { hStarted = true; hRunning = true; }
    }, { rootMargin: '120px' });
    hIO.observe(fH.stage);
    ctx.onCleanup(() => hIO.disconnect());

    fH.controls.append(
      el('div', { class: 'btn-row' },
        button('Run', () => { hRunning = true; }, { primary: true }),
        button('Pause', () => { hRunning = false; }),
        button('Restart', () => { hRunning = false; hReset(); })),
      slider({ label: 'Temperature', min: 0.02, max: 2, step: 0.02, value: 0.25, format: v => v.toFixed(2), oninput: v => { hTemp = v; } }),
      el('div', { class: 'ctl' }, el('span', { class: 'lab', text: 'Objective' }),
        toggle({ label: 'Add a composition term', value: false, onchange: v => { hDiversity = v; hRunning = false; hReset(); hRunning = true; } })));

    /* ================= 4. diffusion ==================================== */
    const s4 = el('section', { class: 'band', style: 'padding-top:0' });
    const w4 = el('div', { class: 'wrap' });
    s4.append(w4);
    w4.append(el('div', { class: 'prose' },
      el('h2', { text: 'Generating backbones by denoising' }),
      el('p', { html: 'Hallucination searches sequence space and hopes a structure falls out. Diffusion does the opposite and generates the <em>backbone</em> directly. Take real protein structures, add Gaussian noise to the coordinates in many small steps until nothing is left but a cloud, and train a network to undo one step. Run it in reverse from pure noise and it walks back to something fold-like. <strong>RFdiffusion</strong> (2023) did this by fine-tuning RoseTTAFold as the denoiser; <strong>Chroma</strong> and <strong>Genie</strong> are contemporaneous relatives with different noise geometries.' }),
      el('p', { html: 'The reason it displaced hallucination is conditioning. Because the denoiser sees partial information at every step, you can pin some of it: hold a functional motif at fixed coordinates and let the rest of the protein grow around it (<strong>motif scaffolding</strong>), require C₃ or D₂ symmetry, specify a fold class, or supply a target surface and ask for a binder against it. Each of those is a constraint on the reverse trajectory rather than a new model.' })));

    const fD = fig({
      title: 'Noise in, backbone out — with a motif pinned',
      hint: 'scrub the noise · pin a motif',
      legend: [['#2ee6c2', 'denoising chain'], ['#ff4fa3', 'pinned motif'], ['#7aa2ff', 'target backbone']],
      note: 'The forward process shown here is the real one: x_t = √ᾱ_t·x₀ + √(1−ᾱ_t)·ε on the Cα coordinates of an actual structure, with the cosine schedule of Nichol & Dhariwal. The ε here is a unit Gaussian scaled to the structure\'s own size (σ ≈ half its radius), so the cloud at t = 1 is about as wide as the protein rather than sitting in arbitrary units. The reverse is not — a trained model infers the denoising direction from the noisy coordinates alone, whereas this figure already knows the destination and interpolates towards it. Treat it as an illustration of the trajectory and of what pinning a motif does to it, not as a generative model. Noise is deterministic from a fixed seed, so the same slider position always gives the same cloud.'
    });
    w4.append(fD.root);

    let difId = '1UBQ', noiseT = 1, motifOn = false, motifStart = 40, motifLen = 16, difRunning = false;
    let x0 = [], difGroup = null, difTarget = null, difScale = 1;
    const difOut = readout('loading…');
    fD.stage.append(el('div', { class: 'overlay' }, difOut));

    /* cosine schedule, Nichol & Dhariwal */
    const abar = t => {
      const f = s => Math.cos(((s + 0.008) / 1.008) * Math.PI / 2) ** 2;
      return Math.max(1e-4, Math.min(1, f(t) / f(0)));
    };

    const difView = makeViewer(ctx, fD.stage, {
      camera: [0, 0, 110], minDistance: 15, maxDistance: 600,
      dof: { aperture: 0.00028, maxblur: 0.003 }, exposure: 1.06,
      bloom: { strength: 0.13, radius: 0.55, threshold: 1.9 },
      async build(api) { await setupDif(api); },
      tick(api) {
        if (!difRunning) return;
        noiseT = Math.max(0, noiseT - 0.006);
        noiseSlider.set(noiseT);
        drawDif(api);
        if (noiseT <= 0) difRunning = false;
      }
    });

    async function setupDif(api) {
      if (!api) return;
      const st = await loadStructure(difId);
      const res = st.order.flatMap(id => st.chains[id]);
      const c = centerOf(res);
      x0 = res.map(r => r.atoms.CA.clone().sub(c));
      difScale = radiusOf(res, c);
      if (difTarget) { api.scene.remove(difTarget); dispose(difTarget); }
      const tg = new THREE.Group();
      const tmat = new THREE.MeshPhysicalMaterial({
        color: 0x7aa2ff, roughness: 0.4, metalness: 0.02, clearcoat: 0.35,
        transparent: true, opacity: 0.5
      });
      const tgeo = new THREE.CylinderGeometry(0.26, 0.26, 1, 10, 1);
      const up = new THREE.Vector3(0, 1, 0);
      for (let i = 0; i < x0.length - 1; i++) {
        const dir = new THREE.Vector3().subVectors(x0[i + 1], x0[i]);
        const m = new THREE.Mesh(tgeo, tmat);
        m.scale.set(1, dir.length(), 1);
        m.position.copy(x0[i]).add(x0[i + 1]).multiplyScalar(0.5);
        m.quaternion.setFromUnitVectors(up, dir.clone().normalize());
        tg.add(m);
      }
      api.scene.add(tg);
      difTarget = tg;
      drawDif(api);
      // framed at full noise, the widest the cloud ever gets, so the view holds
      // steady while the slider runs instead of rescaling on every frame
      fitObject(api, api.scene, 1.12);
      liftOverOverlay(api, 0.05);
    }

    function noisedCoords() {
      const r = rng(97);
      const a = abar(noiseT);                     // t = 1 → pure noise, t = 0 → the structure
      const sa = Math.sqrt(a), sb = Math.sqrt(1 - a);
      const sigma = difScale * 0.55;          // noise scaled to the structure's own size
      const m0 = Math.min(motifStart, Math.max(0, x0.length - motifLen));
      return x0.map((p, i) => {
        const pinned = motifOn && i >= m0 && i < m0 + motifLen;
        const g = () => { let s = 0; for (let k = 0; k < 6; k++) s += r(); return (s - 3) / Math.SQRT1_2; };
        const eps = new THREE.Vector3(g(), g(), g()).multiplyScalar(sigma);
        if (pinned) return p.clone();
        return p.clone().multiplyScalar(sa).addScaledVector(eps, sb);
      });
    }

    function drawDif(api) {
      if (!api || !x0.length) return;
      if (difGroup) { api.scene.remove(difGroup); dispose(difGroup); }
      const pts = noisedCoords();
      const g = new THREE.Group();
      const geo = new THREE.CylinderGeometry(0.4, 0.4, 1, 12, 1);
      const physical = c => new THREE.MeshPhysicalMaterial({
        color: c, roughness: 0.3, metalness: 0.04, clearcoat: 0.55,
        clearcoatRoughness: 0.28, envMapIntensity: 1.2
      });
      const mFree = physical(0x2ee6c2);
      const mPin = physical(0xff4fa3);
      const up = new THREE.Vector3(0, 1, 0);
      const m0s = Math.min(motifStart, Math.max(0, x0.length - motifLen));
      const sph = new THREE.SphereGeometry(0.72, 16, 12);
      const beads = new THREE.InstancedMesh(sph, new THREE.MeshPhysicalMaterial({
        roughness: 0.3, metalness: 0.04, clearcoat: 0.55, clearcoatRoughness: 0.28,
        envMapIntensity: 1.2
      }), pts.length);
      const bm = new THREE.Matrix4(), bc = new THREE.Color();
      pts.forEach((p, i) => {
        bm.makeScale(1, 1, 1).setPosition(p.x, p.y, p.z);
        beads.setMatrixAt(i, bm);
        beads.setColorAt(i, bc.set(motifOn && i >= m0s && i < m0s + motifLen ? '#ff4fa3' : '#2ee6c2'));
      });
      beads.instanceMatrix.needsUpdate = true;
      if (beads.instanceColor) beads.instanceColor.needsUpdate = true;
      g.add(beads);
      let rmsd = 0;
      for (let i = 0; i < pts.length; i++) {
        rmsd += pts[i].distanceToSquared(x0[i]);
        if (i === pts.length - 1) break;
        const dir = new THREE.Vector3().subVectors(pts[i + 1], pts[i]);
        const len = dir.length();
        if (len > difScale * 1.6) continue;
        const m0 = Math.min(motifStart, Math.max(0, x0.length - motifLen));
        const pinned = motifOn && i >= m0 && i < m0 + motifLen - 1;
        const m = new THREE.Mesh(geo, pinned ? mPin : mFree);
        m.scale.set(1, len, 1);
        m.position.copy(pts[i]).add(pts[i + 1]).multiplyScalar(0.5);
        m.quaternion.setFromUnitVectors(up, dir.clone().normalize());
        g.add(m);
      }
      api.scene.add(g);
      difGroup = g;
      const a = abar(noiseT);
      difOut.set(`noise level t = ${noiseT.toFixed(2)}   ·   ᾱ_t = ${a.toFixed(3)}\n` +
        `signal kept √ᾱ_t = ${Math.sqrt(a).toFixed(2)}  ·  noise added √(1−ᾱ_t) = ${Math.sqrt(1 - a).toFixed(2)}\n` +
        `Cα deviation from the target: ${Math.sqrt(rmsd / pts.length).toFixed(1)} Å` +
        (motifOn ? `\nmotif ${Math.min(motifStart, Math.max(0, x0.length - motifLen)) + 1}–${Math.min(motifStart, Math.max(0, x0.length - motifLen)) + motifLen} held fixed` : ''));
    }

    const noiseSlider = slider({
      label: 'Noise level t', min: 0, max: 1, step: 0.01, value: 1, format: v => v.toFixed(2),
      oninput: v => { noiseT = v; difRunning = false; drawDif(difView.api); }
    });
    fD.controls.append(
      el('div', { class: 'btn-row' },
        button('Denoise', () => { difRunning = true; }, { primary: true }),
        button('Re-noise', () => { difRunning = false; noiseT = 1; noiseSlider.set(1); drawDif(difView.api); })),
      noiseSlider,
      segmented({
        label: 'Target fold', value: '1UBQ',
        options: [['1UBQ', 'Ubiquitin'], ['1CRN', 'Crambin'], ['1MBN', 'Myoglobin']],
        onchange: v => { difId = v; difRunning = false; noiseT = 1; noiseSlider.set(1); setupDif(difView.api); }
      }),
      el('div', { class: 'ctl' }, el('span', { class: 'lab', text: 'Scaffolding' }),
        toggle({ label: 'Pin a motif', value: false, onchange: v => { motifOn = v; drawDif(difView.api); } })),
      slider({
        label: 'Motif start', min: 0, max: 58, step: 1, value: 40, format: v => 'residue ' + (v + 1),
        oninput: v => { motifStart = v; drawDif(difView.api); }
      }));

    w4.append(el('div', { class: 'prose' },
      el('h3', { text: 'The pipeline that actually gets ordered' })),
      el('ol', { class: 'steps' },
        stepli('Generate backbones. RFdiffusion, conditioned on the target: a hotspot patch on a receptor for a binder, a fixed catalytic triad for an enzyme, a symmetry group for a nanoparticle. Thousands of them, cheaply.'),
        stepli('Write sequences. ProteinMPNN over each backbone, typically several sequences per backbone, with surface positions biased away from hydrophobics to keep the design soluble.'),
        stepli('Self-consistency filter. Re-predict each sequence with AlphaFold2 — a model that never saw the backbone — and keep only designs whose prediction returns to the intended shape, conventionally under about 2 Å Cα RMSD with high pLDDT. This is the step that catches the hallucinated cases.'),
        stepli('Order the genes. Synthesise DNA for the survivors, express in <em>E. coli</em>, and measure: does it come out soluble, is it monomeric by size-exclusion, does it melt where it should, does it bind the target by surface plasmon resonance?'),
        stepli('Crystallise or solve a cryo-EM structure for the winners, and check whether the designed backbone is what you got — which, for the published successes, it often is to within an ångström or two.')),
      el('div', { class: 'grid', style: 'margin:18px 0' },
        statcard('~50%', 'Native sequence recovery', 'ProteinMPNN on held-out backbones, against roughly 30% for Rosetta\'s energy function on the same task — and a far higher fraction of designs that express solubly.'),
        statcard('<1% → ~10%', 'Binder success rates', 'Experimental hit rates for de novo binders rose from well under 1% in the hallucination and Rosetta era to a few percent, and in the best published cases against easy, well-behaved targets into the tens of percent. Hard targets, and anything needing a conformational change, remain far lower — and each paper defines a "hit" its own way.'),
        statcard('2024', 'Nobel Prize in Chemistry', 'Half to David Baker for computational protein design, half jointly to Demis Hassabis and John Jumper for protein structure prediction — the two halves of the same inversion.'),
        cardel('Enzymes are the hard case', 'Designed luciferases, retro-aldolases and ester hydrolases work, but typically start orders of magnitude below natural catalytic efficiency and need rounds of directed evolution to narrow the gap. Binding a transition state is geometry; turning over a substrate thousands of times a second is dynamics.')));

    /* ================= 5. co-folding ================================== */
    const s5 = el('section', { class: 'band', style: 'padding-top:0' });
    const w5 = el('div', { class: 'wrap' });
    s5.append(w5);
    w5.append(el('div', { class: 'prose' },
      el('h2', { text: 'Co-folding: the model stops being about proteins' }),
      el('p', { html: '<strong>AlphaFold 3</strong> (2024) replaced the structure module with a diffusion head of the kind described above, and in doing so dropped the assumption that the thing being folded is a protein chain. One model now takes proteins, DNA, RNA, ions, covalent modifications and small molecules — supplied as CCD codes or SMILES strings, not quite “anything you can draw” — in the same input, and predicts them together — the architectural change is described in the <a href="#/alphafold">AlphaFold chapter</a>. For design, the consequence is practical: the objects you most want to design <em>against</em> are complexes.' }),
      el('p', { html: 'Open-weight equivalents followed quickly — <strong>Boltz-1</strong> and <strong>Boltz-2</strong> under a permissive licence, <strong>Chai-1</strong> with weights released for non-commercial use — which matters because a design pipeline needs a filter it can run ten thousand times without a server quota. Boltz-2 also predicts binding affinity, not just geometry, which is the gap that makes co-folding awkward as a design oracle: the model ranks poses by its own confidence, and confidence is not affinity. A confident prediction of a ligand in a pocket tells you the pose is plausible, not that the molecule binds tightly, or at all.' }),
      el('div', { class: 'callout warn' },
        el('h4', { text: 'A generative structure model can hallucinate geometry' }),
        el('p', { html: 'Because the output comes from a diffusion process rather than a frame-by-frame geometric module, AlphaFold 3 can return confident-looking, physically implausible regions — spurious order in genuinely disordered segments, occasional stereochemical violations — and its ranking is by predicted confidence with no energy function behind it. The documented mitigations are ordinary good practice: sample many seeds, read the confidence per interface rather than overall, and treat any single pose as a hypothesis. The same caution applies to every design filtered through it.' }))));

    /* ================= 6. limits and biosecurity ====================== */
    const s6 = el('section', { class: 'band', style: 'padding-top:0' });
    const w6 = el('div', { class: 'wrap' });
    s6.append(w6);
    w6.append(el('div', { class: 'prose' },
      el('h2', { text: 'What design still cannot do' }),
      el('p', { html: 'Static shapes are the solved part. Designing a protein that <em>moves</em> — a hinge, an allosteric switch, a transporter that alternates between two states — remains largely out of reach, because the objective is a relationship between conformations and current models generate one. Membrane proteins are under-represented in the PDB and correspondingly weak. Catalysis is a dynamics problem dressed as a geometry problem. And none of it addresses whether a designed protein will behave inside a living cell, where it must fold in a crowded cytoplasm, survive proteolysis, avoid every off-target surface and be expressed at a sane level — the territory of <a href="#/design">synthetic circuits</a> and of the <a href="#/frontier">problems still open</a>.' }),
      el('h3', { text: 'The dual-use question, briefly' }),
      el('p', { html: 'A tool that designs a binder to order can design a binder to a human receptor, and sequence-level screening of synthesised DNA was built precisely because the people writing these methods expected that. Commercial gene synthesis providers screen orders against hazard databases; the open question that design models sharpen is that a de novo sequence has no homology to anything a screen was trained on, so screening is moving from sequence matching towards structure- and function-aware prediction. This is not a hypothetical concern raised from outside the field — it was raised from inside it, which is the main reason there is any infrastructure at all.' })));

    /* ============================ quiz ================================= */
    const s7 = el('section', { class: 'band', style: 'padding-top:0' });
    s7.append(el('div', { class: 'wrap' }, quiz(ctx, [
      {
        q: 'A hallucination run reaches pLDDT 96, but the designed sequence is 70% leucine and isoleucine. What has most likely happened?',
        options: [
          'The design is excellent — high pLDDT means a stable protein',
          'The optimiser found a region where the confidence score is wrong, rather than a foldable protein',
          'The structure predictor has a bug',
          'Leucine-rich sequences are the most stable, so this is expected'
        ],
        answer: 1,
        why: 'Optimising against a learned score finds that score\'s blind spots first, because they are where high scores are cheapest. A low-complexity hydrophobic stretch is a classic adversarial example: confident-looking to the network, insoluble in a tube. The standard defences are a composition or diversity term in the objective, re-prediction with an independent model, and the self-consistency filter — and ultimately the experiment.'
      },
      {
        q: 'Why does motif scaffolding work naturally in a diffusion model but awkwardly in a hallucination approach?',
        options: [
          'Diffusion models are larger',
          'Because the denoiser is conditioned on partial coordinates at every step, so fixed residues are just inputs it must build around',
          'Because hallucination cannot use a structure predictor',
          'Because motifs are always helical'
        ],
        answer: 1,
        why: 'Conditioning is the whole advantage. At each reverse step the network already sees a partly-formed structure, so pinning a catalytic triad, a binding epitope or a symmetry axis is a constraint on the input rather than a new loss term to balance. The same mechanism gives binder design — supply the target surface, generate the complement.'
      },
      {
        q: 'A co-folding model returns a confident pose for a designed ligand in a designed pocket. What does that justify?',
        options: [
          'Ordering the compound and expecting nanomolar affinity',
          'Treating the pose as a plausible hypothesis to test, since confidence ranks geometry and not binding strength',
          'Nothing, because co-folding models cannot handle ligands',
          'Concluding the pocket is catalytically active'
        ],
        answer: 1,
        why: 'Confidence answers "is this a geometry I would expect to see", which is not "how tightly does this bind" and certainly not "does it turn over substrate". That gap is why Boltz-2 adds an explicit affinity head and why design campaigns still measure binding directly. Reading a confidence score as an affinity is the most common way to waste a synthesis budget.'
      }
    ])));

    root.append(s1, s2, s3, s4, s5, s6, s7);
  }
};
