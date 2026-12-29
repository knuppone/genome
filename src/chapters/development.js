import {
  el, fig, makeViewer, fitView, slider, segmented, toggle, button, readout,
  canvas2d, quiz, rng, gauss, mat, label, PAL, THREE
} from '../kit.js';
import { fitObject } from '../lib/pdb.js';

/* ---------------------------------------------------------------- helpers */
const MONO = (px = 11) => `500 ${px}px 'IBM Plex Mono', monospace`;
const EGG_UM = 500;                       // Drosophila egg length, µm
const DIFF = 4;                           // µm²/s, mid-range of published Bicoid estimates

/* steady-state synthesis–diffusion–degradation gradient, in fraction of egg length */
const lambdaOf = halfLifeMin => Math.sqrt(DIFF * halfLifeMin * 60 / Math.LN2);
const conc = (u, dose, lam) => dose * Math.exp(-u * EGG_UM / lam);

/* Fibonacci sphere, deformed onto an ellipsoid — a cortical monolayer of nuclei */
function shellPoints(n, a, b, c) {
  const pts = [], golden = Math.PI * (3 - Math.sqrt(5));
  for (let i = 0; i < n; i++) {
    const y = 1 - (i / (n - 1)) * 2;
    const rad = Math.sqrt(Math.max(0, 1 - y * y));
    const th = golden * i;
    pts.push(new THREE.Vector3(y * a, Math.cos(th) * rad * b, Math.sin(th) * rad * c));
  }
  return pts;
}

export default {
  title: 'Building a body',
  lede: 'Every cell in an embryo carries the same sequence, so the body plan cannot be written in the genome as a picture of itself. It has to be computed — from gradients read as coordinates, from genes that repress their neighbours into sharp stripes, and from cells that argue with the cells touching them.',
  questions: ['How does a cell know where it is?', 'Why are boundaries sharper than the gradient?', 'What makes Hox clusters special?', 'Can differentiation be run backwards?'],

  async render(root, ctx) {

    /* =============================================== 1. positional information */
    const s1 = el('section', { class: 'band' });
    const w1 = el('div', { class: 'wrap' });
    s1.append(w1);
    w1.append(el('div', { class: 'prose' },
      el('h2', { text: 'One genome, many addresses' }),
      el('p', { html: 'A fertilised egg divides into a ball of cells that all inherit the same DNA. Nothing in that sequence says "head here". What differs between the cells is which genes are on — the machinery of <a href="#/regulation">Gene regulation</a>, locked in place by the marks of <a href="#/epigenome">The epigenome</a>. Development is the problem of making those expression differences happen in the right place, in the right order, and reproducibly enough that the result is an animal rather than a lump.' }),
      el('p', { html: 'The oldest answer is <strong>positional information</strong>: a cell is told where it is by the local concentration of a diffusible <strong>morphogen</strong>, and converts that number into a discrete fate by comparing it against thresholds. The simplest physical model is <strong>synthesis–diffusion–degradation</strong>: produce the protein at one end, let it diffuse with coefficient <span class="m">D</span>, degrade it everywhere at rate <span class="m">k</span>. At steady state the concentration falls off exponentially with a length constant <span class="m">λ = √(D/k)</span>, which is the only length in the problem. A threshold θ then sits at <span class="m">x = λ·ln(C₀/θ)</span>.' }),
      el('p', { html: 'The textbook example is <strong>Bicoid</strong> in the fly. Its mRNA is anchored at the anterior pole of the egg by the mother, the protein spreads back along the embryo, and measurements put its length constant at roughly a fifth of the egg — about 100 µm in a 500 µm egg. Wolfgang Driever and Christiane Nüsslein-Volhard showed in 1988 that changing the number of <em>bicoid</em> gene copies moves the fate map, which is the experiment that made "morphogen" a measurable idea rather than a metaphor.' }),
      el('p', { html: 'The three-stripe cartoon of that idea — one gradient, two thresholds — is drawn flat in <a href="#/automata">Cellular automata</a>. Below it is wrapped onto the real geometry: a blastoderm is a single layer of nuclei on the inside surface of an ellipsoid, about 6000 of them in the fly by nuclear cycle 14. Watch what the dose slider does to the boundary. That sensitivity is the central problem with the whole scheme.' })));

    const f1 = fig({
      title: 'A morphogen gradient on a real blastoderm',
      hint: 'drag to orbit · hover a nucleus',
      aspect: '16/9',
      legend: [[PAL.accent2, 'anterior fate (C > θ₁)'], [PAL.warn, 'middle fate (θ₂ < C < θ₁)'], [PAL.accent3, 'posterior fate (C < θ₂)']],
      note: 'Steady-state SDD gradient <span class="m">C(x) = C₀·e<sup>−x/λ</sup></span> with <span class="m">λ = √(D/k)</span>, computed live from the half-life slider at a fixed <span class="m">D = 4 µm²/s</span> — a mid-range value, because published Bicoid diffusion estimates disagree by more than an order of magnitude depending on method. 1400 nuclei are drawn as a cortical monolayer on a 500 × 180 µm ellipsoid; the real cycle-14 blastoderm has about 6000. Threshold θ₂ is fixed at θ₁/4. The <em>boundary shift</em> readout is the robustness problem: doubling the source moves an exponential threshold by λ·ln2, about 14% of egg length, yet the real <em>hunchback</em> boundary is reproducible to a nucleus or two.'
    });
    w1.append(f1.root);

    const EA = 12.5, EB = 4.5;              // world units; 1 unit = 20 µm
    const NUC = 1400;
    let dose = 1, halfLife = 29, theta1 = 0.09, mode1 = 'fates', noise1 = false;
    const FATE_COL = [new THREE.Color(PAL.accent2), new THREE.Color(PAL.warn), new THREE.Color(PAL.accent3)];
    const COLD = new THREE.Color('#12202c'), HOT = new THREE.Color(PAL.warn);
    const out1 = readout();
    let inst1 = null, ring1 = null, pts1 = null, jitter = null;

    function uOf(p) { return (p.x + EA) / (2 * EA); }
    function paint1() {
      if (!inst1) return;
      const lam = lambdaOf(halfLife);
      const d = new THREE.Object3D(), col = new THREE.Color();
      pts1.forEach((p, i) => {
        const u = uOf(p);
        const c = conc(u, dose, lam) * (noise1 ? jitter[i] : 1);
        d.position.copy(p); d.scale.setScalar(0.33); d.updateMatrix();
        inst1.setMatrixAt(i, d.matrix);
        if (mode1 === 'grad') col.copy(COLD).lerp(HOT, Math.min(1, Math.pow(c / 1.0, 0.35)));
        else col.copy(FATE_COL[c > theta1 ? 0 : c > theta1 / 4 ? 1 : 2]);
        inst1.setColorAt(i, col);
      });
      inst1.instanceMatrix.needsUpdate = true;
      if (inst1.instanceColor) inst1.instanceColor.needsUpdate = true;

      const uB = Math.min(1.2, (lam / EGG_UM) * Math.log(dose / theta1));
      if (ring1) {
        ring1.visible = uB > 0.02 && uB < 0.99;
        ring1.position.x = -EA + uB * 2 * EA;
        const k = Math.sqrt(Math.max(0.02, 1 - Math.pow(ring1.position.x / EA, 2)));
        ring1.scale.set(k, k, 1);
      }
      const shift = (lam / EGG_UM) * Math.LN2 * 100;
      out1.set(
        `λ = ${lam.toFixed(0)} µm  (${(lam / EGG_UM * 100).toFixed(0)}% egg length)\n` +
        `protein half-life ${halfLife} min\n` +
        `θ₁ boundary at ${(uB * 100).toFixed(1)}% EL${uB >= 0.99 ? ' (off the posterior end)' : ''}\n` +
        `double the dose → boundary moves +${shift.toFixed(1)}% EL`);
    }

    makeViewer(ctx, f1.stage, {
      camera: [0, 9, 26], fov: 42,
      build(api) {
        pts1 = shellPoints(NUC, EA, EB, EB);
        const r = rng(7);
        jitter = pts1.map(() => Math.max(0.3, 1 + 0.10 * gauss(r)));   // ~10% nucleus-to-nucleus
        inst1 = new THREE.InstancedMesh(new THREE.SphereGeometry(1, 18, 13),
          new THREE.MeshPhysicalMaterial({
            roughness: 0.34, metalness: 0.04, clearcoat: 0.5, clearcoatRoughness: 0.3, envMapIntensity: 1.2
          }), NUC);
        const embryo = new THREE.Group();
        api.scene.add(embryo);
        embryo.add(inst1);
        const core = new THREE.Mesh(new THREE.SphereGeometry(1, 40, 24),
          new THREE.MeshStandardMaterial({ color: 0x0a1118, roughness: 1, metalness: 0 }));
        core.scale.set(EA * 0.93, EB * 0.93, EB * 0.93);
        embryo.add(core);
        ring1 = new THREE.Mesh(new THREE.TorusGeometry(EB, 0.08, 6, 48),
          mat(PAL.ink, { flat: true }));
        ring1.rotation.y = Math.PI / 2;
        embryo.add(ring1);
        const la = label('anterior', { color: PAL.ink3, size: 1.3 }); la.position.set(-EA + 1.6, -EB - 1.5, 0);
        const lp = label('posterior', { color: PAL.ink3, size: 1.3 }); lp.position.set(EA - 1.8, -EB - 1.5, 0);
        embryo.add(la, lp);
        paint1();
        /* the embryo is a long ellipsoid seen from slightly above: tilt the object
           rather than the camera, so the fit is solved in the view that is used */
        embryo.rotation.x = -0.26;
        fitObject(api, embryo, 1.03);
        api.hover(() => [inst1], hit => {
          if (hit.instanceId == null) return null;
          const u = uOf(pts1[hit.instanceId]);
          const c = conc(u, dose, lambdaOf(halfLife)) * (noise1 ? jitter[hit.instanceId] : 1);
          return `${(u * 100).toFixed(0)}% egg length · C = ${(c * 100).toFixed(1)}% of peak`;
        });
      }
    });
    f1.stage.append(el('div', { class: 'overlay', style: 'inset:auto auto 10px 10px' }, out1));
    f1.controls.append(
      slider({
        label: 'Source dose (gene copies)', min: 0.25, max: 4, step: 0.25, value: 1,
        format: v => v + '×', oninput: v => { dose = v; paint1(); }
      }),
      slider({
        label: 'Protein half-life', min: 10, max: 90, step: 1, value: 29,
        format: v => v + ' min', oninput: v => { halfLife = v; paint1(); }
      }),
      slider({
        label: 'Threshold θ₁', min: 0.02, max: 0.4, step: 0.005, value: 0.09,
        format: v => (v * 100).toFixed(1) + '% of the 1× peak', oninput: v => { theta1 = v; paint1(); }
      }),
      segmented({
        label: 'Colour', value: 'fates', options: [['fates', 'Fates'], ['grad', 'Concentration']],
        onchange: v => { mode1 = v; paint1(); }
      }),
      el('div', { class: 'ctl' }, el('span', { class: 'lab', text: 'Realism' }),
        toggle({ label: 'Nucleus-to-nucleus noise', value: false, onchange: v => { noise1 = v; paint1(); } })));

    w1.append(el('div', { class: 'callout warn' },
      el('h4', { text: 'The precision problem' }),
      el('p', { html: 'Houchmandzadeh, Wieschaus and Leibler found in 2002 that the Bicoid gradient varies substantially from embryo to embryo and with temperature, while the <em>hunchback</em> boundary it is supposed to set is positioned far more reproducibly and scales with embryo length. Gregor and colleagues then showed in 2007 that reading the gradient at a single nucleus, at one instant, is too noisy by itself: getting to the observed precision needs averaging — over neighbouring nuclei, and over minutes rather than instants. The threshold picture is the right first idea and the wrong final answer — and the correction comes from the genes downstream, not from a better gradient.' })));

    /* ================================================ 2. gradient → stripes */
    const s2 = el('section', { class: 'band', style: 'padding-top:0' });
    const w2 = el('div', { class: 'wrap' });
    s2.append(w2);
    w2.append(el('div', { class: 'prose' },
      el('h2', { text: 'Turning a smooth gradient into sharp stripes' }),
      el('p', { html: 'The fly converts maternal gradients into segments through a cascade of three tiers. <strong>Gap genes</strong> — <em>hunchback</em>, <em>Krüppel</em>, <em>knirps</em>, <em>giant</em> — respond directly to Bicoid and the opposing posterior input and come up in broad, overlapping domains. Then they <strong>repress each other</strong>. The repression is arranged so that genes whose domains are not adjacent repress one another strongly, which pushes the domains apart and turns gentle overlaps into near-exclusive blocks with steep flanks. That cross-repression is where most of the sharpening happens, and modelling work by Manu, Reinitz and colleagues argues that it is also what makes the boundaries robust: the network pulls a range of starting Bicoid levels back towards the same gap-gene pattern, so the positions of the boundaries vary less than the input that sets them.' }),
      el('p', { html: 'The third tier, the <strong>pair-rule genes</strong>, read the gap pattern through separate enhancers, one per stripe or stripe pair. The classic case is the <em>even-skipped</em> stripe 2 element, dissected by Stephen Small and Michael Levine in 1992: a few hundred base pairs carrying binding sites for two activators, Bicoid and Hunchback, and two repressors, Giant in front and Krüppel behind. The activators are broad; the stripe exists only in the window where neither repressor is present. A different element drives stripes 3 and 7, repressed instead by Hunchback and Knirps — which is why one pair-rule gene with seven stripes is really seven independent regulatory decisions written into one locus.' })));

    const f2 = fig({
      title: 'Gap-gene cross-repression, and a stripe made by two repressors',
      hint: 'turn cross-repression down and the domains merge',
      aspect: '16/9',
      legend: [[PAL.accent, 'hunchback'], [PAL.accent2, 'Krüppel'], [PAL.accent3, 'knirps'], [PAL.warn, 'giant (posterior)'], [PAL.ink, 'pair-rule output']],
      note: 'An illustrative model, not fitted data. Each position along the axis relaxes <span class="m">dgᵢ/dt = σ(aᵢ·Bcd + cᵢ·Cad − tᵢ·Tll − R·Σⱼ Wᵢⱼ gⱼ) − gᵢ</span> to steady state from two monotone maternal inputs plus terminal repression; every boundary you see is produced by the cross-repression term, not built into the inputs. W was tuned by hand so that the four domains land in their published order and positions, with the strongest <em>mutual</em> terms between genes whose domains are not adjacent (hb–kni, Kr–gt) — the qualitative arrangement inferred from mutant and quantitative-expression work by Jaeger and colleagues. The lower panel multiplies a uniform activator by two repressive vetoes plus terminal repression, which is how a real pair-rule enhancer is built; the stripe positions follow from the simulated profiles above, so they are a consequence of this model and not measured stripe positions. The anterior <em>giant</em> domain, which sets the front edge of the real <em>eve</em> stripe 2, is not in this four-gene version.'
    });
    w2.append(f2.root);

    const GAP_COL = [PAL.accent, PAL.accent2, PAL.accent3, PAL.warn];
    const GAP_SHORT = ['hb', 'Kr', 'kni', 'gt'];
    /* [Bicoid weight, Caudal weight, basal offset, terminal (Tailless) repression] */
    const GAP_IN = [[3.5, 0.2, -0.75, 0.26], [2.8, 0.47, -0.56, 0.52], [0.3, 3.17, -2.3, 1.48], [0.95, 5.05, -3.85, 1.22]];
    /* W[i][j]: how strongly gene j represses gene i */
    const GAP_W = [
      [0, 1.31, 2.92, 1.34],
      [2.54, 0, 0.61, 1.47],
      [2.66, 1.02, 0, 1.18],
      [0, 1.86, 1.32, 0]
    ];
    let repr = 1.0, noise2 = 0, antRep = 0, postRep = 2;
    const sig = (x, k = 6) => 1 / (1 + Math.exp(-k * x));
    const veto = x => 1 / (1 + Math.exp(11 * (x - 0.45)));
    const termOK = u => sig(0.88 - u, 26) * sig(u - 0.10, 26);

    function gapProfiles(n) {
      const r = rng(1977);
      const bcd = new Float64Array(n), cad = new Float64Array(n), tll = new Float64Array(n);
      const g = Array.from({ length: 4 }, () => new Float64Array(n));
      for (let i = 0; i < n; i++) {
        const u = i / (n - 1), nz = 1 + noise2 * gauss(r);
        bcd[i] = Math.max(0, Math.exp(-u * 3.4) * nz);
        cad[i] = Math.max(0, (1 - Math.exp(-u * 2.6)) * nz);
        tll[i] = sig(u - 0.90, 26);
      }
      for (let it = 0; it < 260; it++) {
        for (let i = 0; i < n; i++) {
          for (let k = 0; k < 4; k++) {
            const [a, c, m, t] = GAP_IN[k];
            let rs = 0;
            for (let j = 0; j < 4; j++) rs += GAP_W[k][j] * g[j][i];
            g[k][i] += 0.25 * (sig(a * bcd[i] + c * cad[i] + m - t * tll[i] - repr * rs) - g[k][i]);
          }
        }
      }
      return { bcd, cad, g };
    }

    const out2 = readout();
    const c2 = canvas2d(ctx, f2.stage, (c, w, h) => {
      const n = 180, L = 46, R = w - 14, pw = R - L;
      c.fillStyle = '#070a0e'; c.fillRect(0, 0, w, h);
      const P = gapProfiles(n);
      const stripe = new Float64Array(n);
      for (let i = 0; i < n; i++)
        stripe[i] = veto(P.g[antRep][i]) * veto(P.g[postRep][i]) * termOK(i / (n - 1));

      const topPad = 18, botPad = 26, headH = 15;
      const usable = h - topPad - botPad;
      const frac = [0.26, 0.40, 0.34];
      const bands = [];
      let acc = topPad;
      frac.forEach(f => { const bh = usable * f; bands.push([acc + headH, bh - headH - 11]); acc += bh; });

      const X = i => L + (i / (n - 1)) * pw;
      const curve = (arr, y0, hh, col, fill) => {
        const path = () => {
          c.beginPath();
          for (let i = 0; i < n; i++) {
            const Y = y0 + hh * (1 - Math.min(1.04, arr[i]));
            i ? c.lineTo(X(i), Y) : c.moveTo(X(i), Y);
          }
        };
        if (fill) {
          path(); c.lineTo(X(n - 1), y0 + hh); c.lineTo(X(0), y0 + hh); c.closePath();
          c.fillStyle = col + '30'; c.fill();
        }
        path(); c.strokeStyle = col; c.lineWidth = fill ? 1.6 : 1.8; c.stroke();
      };
      const header = (i, txt) => {
        c.fillStyle = PAL.ink3; c.font = MONO(10.5); c.textAlign = 'left';
        c.fillText(txt, L, bands[i][0] - 5);
        c.strokeStyle = '#18222c'; c.lineWidth = 1;
        c.beginPath(); c.moveTo(L, bands[i][0] + bands[i][1]); c.lineTo(R, bands[i][0] + bands[i][1]); c.stroke();
      };

      /* maternal */
      header(0, 'maternal inputs');
      curve(P.bcd, bands[0][0], bands[0][1], PAL.ink2, false);
      curve(P.cad, bands[0][0], bands[0][1], '#6b7a88', false);
      c.font = MONO(10); c.fillStyle = PAL.ink2; c.textAlign = 'left';
      // both keys on the left: the readout panel is pinned to the top right corner
      c.fillText('Bicoid', L + 6, bands[0][0] + 24);
      c.fillStyle = '#6b7a88';
      c.fillText('Caudal', L + 6, bands[0][0] + 38);

      /* gap tier */
      header(1, 'gap genes');
      const [gy, gh] = bands[1];
      P.g.forEach((arr, k) => curve(arr, gy, gh, GAP_COL[k], true));
      P.g.forEach((arr, k) => {
        const on = [];
        for (let i = 0; i < n; i++) if (arr[i] > 0.5) on.push(i);
        if (on.length < 4) return;
        const mid = on[(on.length / 2) | 0];
        c.fillStyle = GAP_COL[k]; c.font = MONO(10); c.textAlign = 'center';
        c.fillText(GAP_SHORT[k], Math.max(L + 14, Math.min(R - 14, X(mid))), gy + gh - 5);
      });

      /* pair-rule tier */
      header(2, 'pair-rule output');
      const [sy, sh] = bands[2];
      curve(stripe, sy, sh, PAL.ink, true);
      let peaks = 0; const spans = [];
      let run0 = -1;
      for (let i = 0; i < n; i++) {
        const on = stripe[i] > 0.5;
        if (on && run0 < 0) run0 = i;
        if ((!on || i === n - 1) && run0 >= 0) { spans.push([run0, i]); run0 = -1; }
      }
      peaks = spans.length;
      spans.forEach(([a, b], k) => {
        const cx = X((a + b) / 2);
        c.fillStyle = PAL.ink; c.font = MONO(9.5); c.textAlign = 'center';
        c.fillText(`${(100 * a / (n - 1)).toFixed(0)}–${(100 * b / (n - 1)).toFixed(0)}%`,
          Math.max(L + 24, Math.min(R - 24, cx)), sy + sh - 5);
      });

      c.fillStyle = PAL.ink3; c.font = MONO(10); c.textAlign = 'left';
      c.fillText('anterior', L, h - 7);
      c.textAlign = 'right'; c.fillText('posterior', R, h - 7); c.textAlign = 'left';

      let overlap = 0, maxSlope = 0;
      for (let i = 0; i < n; i++) {
        let on = 0;
        for (let k = 0; k < 4; k++) {
          if (P.g[k][i] > 0.5) on++;
          if (i) maxSlope = Math.max(maxSlope, Math.abs(P.g[k][i] - P.g[k][i - 1]));
        }
        if (on > 1) overlap++;
      }
      out2.set(
        `gap domains overlap over ${(100 * overlap / n).toFixed(0)}% of the axis\n` +
        `steepest domain edge: off to on in ${(100 / Math.max(1e-6, maxSlope * (n - 1))).toFixed(1)}% EL\n` +
        `stripes resolved: ${peaks}`);
    });
    f2.stage.append(el('div', { class: 'overlay', style: 'inset:10px 10px auto auto' }, out2));
    f2.controls.append(
      slider({
        label: 'Cross-repression', min: 0, max: 1.6, step: 0.05, value: 1,
        format: v => v.toFixed(2) + '×', oninput: v => { repr = v; c2.render(); }
      }),
      slider({
        label: 'Noise on maternal input', min: 0, max: 0.4, step: 0.02, value: 0,
        format: v => (v * 100).toFixed(0) + '%', oninput: v => { noise2 = v; c2.render(); }
      }),
      segmented({
        label: 'Enhancer: anterior repressor', value: 0,
        options: [[0, 'hb'], [1, 'Kr'], [2, 'kni']],
        onchange: v => { antRep = v; c2.render(); }
      }),
      segmented({
        label: 'Posterior repressor', value: 2,
        options: [[1, 'Kr'], [2, 'kni'], [3, 'gt']],
        onchange: v => { postRep = v; c2.render(); }
      }));

    w2.append(el('div', { class: 'callout' },
      el('h4', { text: 'One gene, seven independent decisions' }),
      el('p', { html: 'The real <em>even-skipped</em> locus carries a separate enhancer for each stripe or stripe pair. Stephen Small and Michael Levine dissected the stripe 2 element in 1992: a few hundred base pairs with sites for two activators, Bicoid and Hunchback, and two repressors, Giant in front and Krüppel behind — the stripe exists only in the window where neither repressor reaches. The stripe 3+7 element uses broad activation and is bounded instead by Hunchback and Knirps, which is why one element makes two stripes, one on each side of the central region. Set the controls above to hb and kni and the model gives the same two stripes, one in the middle of the axis and one near 83% of egg length, flanking the <em>knirps</em> domain. The logic is only approximately the real one: this four-gene version has no posterior <em>hunchback</em> domain, so the back edge of the second stripe comes from terminal (Tailless) repression instead.' })));

    /* ------------------------------------------------- Hox colinearity */
    w2.append(el('div', { class: 'prose' },
      el('h3', { text: 'Position, written along the chromosome' }),
      el('p', { html: 'Segments then need identities, and those come from the <strong>Hox genes</strong>. What makes them extraordinary is <strong>colinearity</strong>: the genes sit in a cluster in the same order as the body regions they specify, and in vertebrates they also switch on in that order in time. Flies have one cluster, split into the Antennapedia and Bithorax complexes; mammals have four — HoxA to HoxD, 39 genes between them, arranged in 13 paralogue groups. Edward Lewis worked out from <em>Drosophila</em> mutants in the 1970s that the arrangement was functional, which is one of the very few places where genome <em>order</em>, not just content, clearly matters.' }),
      el('p', { html: 'Order matters because the cluster is regulated as a unit. In an undifferentiated cell the whole cluster sits in one Polycomb-repressed domain; as development proceeds the domain is opened progressively from the 3′ end, and the chromatin boundary that separates active from silent genes moves through the cluster in step with the body axis. Denis Duboule\'s group showed that the cluster lies between two large regulatory domains and that genes hand over from one to the other as the boundary passes — a concrete case of the topological structure in <a href="#/genome3d">3D genome</a> doing regulatory work.' })));

    const f3 = fig({
      title: 'Colinearity: a cluster read in order',
      hint: 'drag developmental time',
      aspect: '16/8',
      legend: [[PAL.accent, 'active'], ['#1b2530', 'Polycomb-silenced'], [PAL.accent3, 'anterior expression limit']],
      note: 'Schematic of the mouse HoxD cluster — nine genes of paralogue groups 1, 3, 4 and 8–13, spanning roughly 100 kb — drawn in genomic order with the anterior limit of each gene\'s expression domain on a body axis. Gene positions and domain order follow the published arrangement; the exact base-pair spacing and the boundary trajectory are stylised, not measured. The shaded bands are the telomeric and centromeric regulatory domains described by Duboule and colleagues; in the real locus they flank the cluster rather than overlap it, and are drawn here across the genes each one controls at that moment, which is the point being made and not their physical extent.'
    });
    w2.append(f3.root);

    const HOXD = [['d1', 1], ['d3', 3], ['d4', 4], ['d8', 8], ['d9', 9], ['d10', 10], ['d11', 11], ['d12', 12], ['d13', 13]];
    let devT = 0.55, showTads = true;
    const out3 = readout();
    const c3 = canvas2d(ctx, f3.stage, (c, w, h) => {
      c.fillStyle = '#070a0e'; c.fillRect(0, 0, w, h);
      const L = 58, R = w - 16, pw = R - L;
      const bw = pw / HOXD.length;
      const nActive = Math.round(devT * HOXD.length);
      const domY = 30, geneY = 62, chartTop = 94, chartBot = h - 26;
      const bx = L + (nActive / HOXD.length) * pw;

      /* regulatory domains */
      if (showTads) {
        c.fillStyle = 'rgba(122,162,255,0.12)'; c.fillRect(L, domY - 11, bx - L, 22);
        c.fillStyle = 'rgba(255,79,163,0.12)'; c.fillRect(bx, domY - 11, R - bx, 22);
        c.font = MONO(9.5); c.textAlign = 'center'; c.fillStyle = PAL.ink3;
        if (bx - L > 96) c.fillText('telomeric domain', (L + bx) / 2, domY + 3);
        if (R - bx > 104) c.fillText('centromeric domain', (bx + R) / 2, domY + 3);
        c.strokeStyle = PAL.ink2; c.lineWidth = 1.4; c.setLineDash([3, 3]);
        c.beginPath(); c.moveTo(bx, domY - 13); c.lineTo(bx, geneY + 13); c.stroke(); c.setLineDash([]);
      }

      /* chromosome + genes */
      c.strokeStyle = '#2a3744'; c.lineWidth = 2;
      c.beginPath(); c.moveTo(L - 14, geneY); c.lineTo(R + 14, geneY); c.stroke();
      HOXD.forEach(([nm], i) => {
        const x = L + i * bw, on = i < nActive;
        c.fillStyle = on ? PAL.accent : '#1b2530';
        c.fillRect(x + 2.5, geneY - 9, bw - 5, 18);
        c.fillStyle = on ? '#04120f' : PAL.ink3;
        c.font = MONO(10); c.textAlign = 'center';
        c.fillText(nm, x + bw / 2, geneY + 4);
      });
      c.fillStyle = PAL.ink3; c.font = MONO(9.5); c.textAlign = 'left';
      c.fillText("3′", L - 14, geneY + 24);
      c.textAlign = 'right'; c.fillText("5′", R + 14, geneY + 24);
      c.textAlign = 'center';
      c.fillText('cluster in genomic order  →', (L + R) / 2, geneY + 24);

      /* body axis: y = position along the head–tail axis, x = the same gene columns */
      const yOf = t => chartTop + (0.04 + 0.86 * t) * (chartBot - chartTop);
      c.strokeStyle = '#18222c'; c.lineWidth = 1;
      c.strokeRect(L, chartTop, pw, chartBot - chartTop);
      c.fillStyle = PAL.ink3; c.font = MONO(9.5); c.textAlign = 'right';
      c.fillText('head', L - 8, chartTop + 11);
      c.fillText('tail', L - 8, chartBot - 4);
      c.save();
      c.translate(16, (chartTop + chartBot) / 2); c.rotate(-Math.PI / 2);
      c.textAlign = 'center'; c.fillStyle = PAL.ink3; c.font = MONO(9.5);
      c.fillText('body axis', 0, 0);
      c.restore();

      HOXD.forEach(([nm, pg], i) => {
        const x = L + i * bw, on = i < nActive;
        const y = yOf((pg - 1) / 12);
        if (!on) {
          c.fillStyle = 'rgba(115,132,143,0.05)';
          c.fillRect(x + 2.5, chartTop + 1, bw - 5, chartBot - chartTop - 2);
          return;
        }
        c.fillStyle = 'rgba(122,162,255,0.20)';
        c.fillRect(x + 2.5, y, bw - 5, chartBot - y - 1);
        c.strokeStyle = PAL.accent3; c.lineWidth = 2;
        c.beginPath(); c.moveTo(x + 2.5, y); c.lineTo(x + bw - 2.5, y); c.stroke();
        c.fillStyle = PAL.accent3; c.font = MONO(9); c.textAlign = 'center';
        c.fillText('pg' + pg, x + bw / 2, y - 5);
      });
      /* staircase through the anterior limits */
      c.strokeStyle = 'rgba(46,230,194,0.55)'; c.lineWidth = 1.4; c.setLineDash([3, 3]);
      c.beginPath();
      let started = false;
      HOXD.forEach(([, pg], i) => {
        if (i >= nActive) return;
        const px = L + i * bw + bw / 2, py = yOf((pg - 1) / 12);
        started ? c.lineTo(px, py) : c.moveTo(px, py);
        started = true;
      });
      c.stroke(); c.setLineDash([]);

      out3.set(`genes active: ${nActive} / 9\n` +
        (nActive ? `most posterior gene on: Hox${HOXD[nActive - 1][0]} (paralogue group ${HOXD[nActive - 1][1]})` : 'cluster fully silenced'));
    });
    f3.stage.append(el('div', { class: 'overlay', style: 'inset:auto 12px 12px auto' }, out3));
    f3.controls.append(
      slider({
        label: 'Developmental time', min: 0, max: 1, step: 1 / 9, value: 0.55,
        format: v => Math.round(v * 9) + ' of 9 on', oninput: v => { devT = v; c3.render(); }
      }),
      el('div', { class: 'ctl' }, el('span', { class: 'lab', text: 'Chromatin' }),
        toggle({ label: 'Show regulatory domains', value: true, onchange: v => { showTads = v; c3.render(); } })));

    /* ============================================= 3. lateral inhibition */
    const s3 = el('section', { class: 'band', style: 'padding-top:0' });
    const w3 = el('div', { class: 'wrap' });
    s3.append(w3);
    w3.append(el('div', { class: 'prose' },
      el('h2', { text: 'Pattern that needs no map' }),
      el('p', { html: 'Gradients are not the only way to make a pattern, and for fine-grained ones they are hopeless: a gradient cannot specify which single cell in a cluster of twenty becomes a bristle. <strong>Lateral inhibition</strong> through Notch and Delta solves that with purely local information. Delta on one cell activates Notch on the cells touching it; activated Notch represses that cell\'s own Delta. Start from a nearly uniform field and the feedback is unstable: any cell that drifts slightly ahead suppresses its neighbours\' Delta, which stops them suppressing it, and the lead runs away. The field resolves into scattered high-Delta cells, each ringed by low-Delta neighbours, so the winners sit about two cell diameters apart — roughly a third of the field in the model below.' }),
      el('p', { html: 'Nothing in that mechanism knows where it is. There is no coordinate, no threshold and no pre-pattern — only a bistable argument between neighbours, formalised in 1996 by Joanne Collier, Nicholas Monk, Philip Maini and Julian Lewis. This is the biological version of the local-rule systems in <a href="#/automata">Cellular automata</a>, except that the rule here is a real signalling pathway with measured kinetics, and it is used for sensory bristles in the fly, hair cells in the inner ear, and the selection of neural precursors from proneural clusters. The same contact-dependent logic also draws the sharp tissue boundaries that gradients leave fuzzy.' })));

    const f4 = fig({
      title: 'Notch–Delta lateral inhibition, running live',
      hint: 'reseed and watch it resolve · height is Delta',
      aspect: '16/9',
      legend: [[PAL.accent2, 'high Delta — primary fate'], ['#2a3744', 'Notch-activated, Delta repressed']],
      note: 'The Collier–Monk–Maini–Lewis model of 1996: <span class="m">dN/dt = D̄²/(a + D̄²) − N</span> and <span class="m">dD/dt = ν·[1/(1 + bN²) − D]</span>, where D̄ is the mean Delta of the six neighbours. Integrated here on a 22 × 16 hexagonal lattice with periodic edges, so there are no boundary artefacts. Cell height encodes Delta — a visualisation choice; the cells themselves only ever see their neighbours\' Delta.'
    });
    w3.append(f4.root);

    const HQ = 22, HR = 16, HN = HQ * HR;
    let Ndl = new Float32Array(HN), Ddl = new Float32Array(HN);
    const NBR = new Int32Array(HN * 6);
    (function buildNbrs() {
      for (let r = 0; r < HR; r++) for (let q = 0; q < HQ; q++) {
        const i = r * HQ + q, odd = r & 1;
        const cand = odd
          ? [[q - 1, r], [q + 1, r], [q, r - 1], [q + 1, r - 1], [q, r + 1], [q + 1, r + 1]]
          : [[q - 1, r], [q + 1, r], [q - 1, r - 1], [q, r - 1], [q - 1, r + 1], [q, r + 1]];
        cand.forEach(([cq, cr], k) => {
          NBR[i * 6 + k] = ((cr + HR) % HR) * HQ + ((cq + HQ) % HQ);
        });
      }
    })();
    let bInh = 100, nzLD = 0.02, ldRun = true, ldT = 0, ldSeed = 3;
    function reseedLD() {
      const r = rng(ldSeed);
      for (let i = 0; i < HN; i++) { Ddl[i] = 0.5 + 0.04 * (r() * 2 - 1); Ndl[i] = 0.5; }
      ldT = 0;
    }
    reseedLD();
    function stepLD(dt) {
      const a = 0.01, nu = 1;
      const r = rng(1 + ((ldT * 1000) | 0));
      for (let i = 0; i < HN; i++) {
        let s = 0;
        for (let k = 0; k < 6; k++) s += Ddl[NBR[i * 6 + k]];
        const Dbar = s / 6;
        const dN = (Dbar * Dbar) / (a + Dbar * Dbar) - Ndl[i];
        const dD = nu * (1 / (1 + bInh * Ndl[i] * Ndl[i]) - Ddl[i]);
        Ndl[i] = Math.max(0, Ndl[i] + dt * dN);
        Ddl[i] = Math.max(0, Math.min(1.4, Ddl[i] + dt * dD + nzLD * dt * (r() * 2 - 1)));
      }
      ldT += dt;
    }
    let instLD = null, dumLD = null;
    const outLD = readout();
    const COOL = new THREE.Color('#2a3744'), WARM = new THREE.Color(PAL.accent2);
    function paintLD() {
      if (!instLD) return;
      const col = new THREE.Color();
      let hi = 0, lonely = 0;
      for (let r = 0; r < HR; r++) for (let q = 0; q < HQ; q++) {
        const i = r * HQ + q;
        const d = Math.min(1, Ddl[i]);
        const hgt = 0.3 + d * 1.5;
        dumLD.position.set(q + (r & 1 ? 0.5 : 0) - HQ / 2, hgt / 2, r * 0.866 - HR * 0.433);
        dumLD.scale.set(1, hgt, 1);
        dumLD.updateMatrix();
        instLD.setMatrixAt(i, dumLD.matrix);
        col.copy(COOL).lerp(WARM, Math.pow(d, 1.4));
        instLD.setColorAt(i, col);
        if (d > 0.5) {
          hi++;
          let any = false;
          for (let k = 0; k < 6; k++) if (Ddl[NBR[i * 6 + k]] > 0.5) any = true;
          if (!any) lonely++;
        }
      }
      instLD.instanceMatrix.needsUpdate = true;
      if (instLD.instanceColor) instLD.instanceColor.needsUpdate = true;
      outLD.set(`t = ${ldT.toFixed(0)}\nhigh-Delta cells ${hi} / ${HN}  (${(100 * hi / HN).toFixed(0)}%)\n` +
        `of those, ${hi ? (100 * lonely / hi).toFixed(0) : 0}% have no high-Delta neighbour`);
    }
    makeViewer(ctx, f4.stage, {
      camera: [0, 16, 22], fov: 38,
      build(api) {
        dumLD = new THREE.Object3D();
        const geo = new THREE.CylinderGeometry(0.555, 0.555, 1, 6);
        geo.rotateY(Math.PI / 6);
        instLD = new THREE.InstancedMesh(geo, new THREE.MeshPhysicalMaterial({
          roughness: 0.52, metalness: 0.03, clearcoat: 0.25, clearcoatRoughness: 0.4, envMapIntensity: 0.85
        }), HN);
        instLD.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
        const sheet = new THREE.Group();
        api.scene.add(sheet);
        sheet.add(instLD);
        const plate = new THREE.Mesh(new THREE.BoxGeometry(HQ + 1.4, 0.3, HR * 0.866 + 1.4),
          mat(0x0b1016, { rough: 1, env: 0.3 }));
        plate.position.y = -0.25;
        sheet.add(plate);
        paintLD();
        /* tilt the sheet, not the camera: fitObject solves in the view it is given,
           and the old hand-placed overhead camera ran the lattice off the right edge */
        sheet.rotation.x = 1.02;
        fitObject(api, sheet, 1.03);
      },
      tick(api, dt) {
        if (!ldRun) return;
        // integrate in real time rather than per frame, so the pattern takes the same
        // few seconds to resolve on a slow renderer as on a fast one
        const n = Math.min(48, Math.max(6, Math.round(dt * 320)));
        for (let s = 0; s < n; s++) stepLD(0.085);
        paintLD();
      }
    });
    f4.stage.append(el('div', { class: 'overlay', style: 'inset:auto auto 10px 10px' }, outLD));
    f4.controls.append(
      slider({
        label: 'Inhibition strength b', min: 4, max: 300, step: 2, value: 100,
        format: v => v.toFixed(0), oninput: v => { bInh = v; }
      }),
      slider({
        label: 'Noise', min: 0, max: 0.3, step: 0.01, value: 0.02,
        format: v => v.toFixed(2), oninput: v => { nzLD = v; }
      }),
      el('div', { class: 'ctl' }, el('span', { class: 'lab', text: 'Run' }),
        el('div', { class: 'btn-row' },
          button('Pause', function () { ldRun = !ldRun; this.textContent = ldRun ? 'Pause' : 'Run'; }),
          button('Reseed', () => { ldSeed = (ldSeed * 7 + 13) % 9973; reseedLD(); paintLD(); }))));

    /* ================================================ 4. lineage & reversal */
    const s4 = el('section', { class: 'band', style: 'padding-top:0' });
    const w4 = el('div', { class: 'wrap' });
    s4.append(w4);
    w4.append(el('div', { class: 'prose' },
      el('h2', { text: 'Lineage, and running it backwards' }),
      el('p', { html: 'All of this happens along a family tree of cell divisions, and how tightly fate is tied to that tree varies enormously. In <em>Caenorhabditis elegans</em> it is tied absolutely: John Sulston and colleagues traced every division in the animal by 1983, and the lineage is invariant between individuals — 1090 somatic cells are generated, 131 die on schedule, and the adult hermaphrodite has exactly 959. Know a cell\'s position in the tree and you know what it will become. Vertebrates are not like that. Lineage constrains fate but does not fix it; equivalent cells are specified by signals from their surroundings, which is why a vertebrate embryo can regulate after damage and a worm embryo largely cannot.' }),
      el('p', { html: 'Reconstructing a vertebrate lineage therefore needs a recorder. The modern trick, introduced as <strong>GESTALT</strong> in 2016 by Aaron McKenna and colleagues in the Shendure and Schier labs, is to put an array of CRISPR target sites in the genome and let Cas9 edit them continuously: each edit is inherited by everything downstream, so the pattern of scars in an adult cell encodes its ancestry. Reading the scars out together with the transcriptome ties a cell\'s history to its identity, which is what connects this to <a href="#/singlecell">Single cells</a> and to the editing chemistry in <a href="#/design">Editing and design</a>. It also has a hard failure mode, which the figure below lets you provoke: once every site is edited the recorder stops recording, and a single large deletion can destroy several sites at once, erasing the very information it was meant to write.' })));

    const ALLELE_COL = ['#2ee6c2', '#7aa2ff', '#ffb02e', '#c678ff', '#35c46a', '#3d8bff', '#ff8a3d', '#9fb3c2'];
    const f5 = fig({
      title: 'A lineage tree and what a scar recorder can recover from it',
      hint: 'push the edit rate until the recorder saturates',
      aspect: '16/9',
      legend: [['#1b2530', 'unedited site'],
      ...ALLELE_COL.map((c, i) => [c, i === 0 ? 'the eight scar alleles' : '']),
      [PAL.accent2, 'site destroyed by a large deletion']],
      note: 'A simulated binary lineage: 6 rounds of division to 64 cells, with a barcode of independent Cas9 target sites. At each division an unedited site is cut with the probability set by the slider and acquires one of eight indel alleles, inherited by all descendants. "Clade recovered" counts internal nodes for which some scar allele is present in every cell of the clade and in no cell outside it, which is the condition for that split to be reconstructible. Recovery fails at both ends: too slow and there are not enough marks, too fast and every site is used up in the first division or two, leaving nearly identical cells. It is also limited by <em>homoplasy</em> — the same allele arising independently in unrelated cells, which happens here because there are only eight alleles, and happens in real experiments because Cas9 repair outcomes are far from uniform. The simulation is deterministic for a given seed, so press <em>New embryo</em> a few times before reading much into one number. Allele dropout and non-uniform cutting are not modelled.'
    });
    w4.append(f5.root);

    const DEPTH = 6, LEAVES = 1 << DEPTH;
    let editP = 0.18, nSites = 10, bigDel = false, treeSeed = 11;
    const out5 = readout();

    function simulate() {
      const r = rng(treeSeed);
      // barcode[node] over the tree, node 1..(2^(DEPTH+1)-1), heap order
      const total = 1 << (DEPTH + 1);
      const bc = new Array(total);
      bc[1] = new Int8Array(nSites);                       // 0 = unedited, >0 allele, -1 destroyed
      for (let node = 1; node < (1 << DEPTH); node++) {
        for (const kid of [node * 2, node * 2 + 1]) {
          const b = Int8Array.from(bc[node]);
          for (let s = 0; s < nSites; s++) {
            if (b[s] !== 0) continue;
            if (r() < editP) {
              if (bigDel && r() < 0.3) {
                const span = 1 + Math.floor(r() * 3);
                for (let k = s; k < Math.min(nSites, s + span); k++) b[k] = -1;
              } else b[s] = 1 + Math.floor(r() * 8);
            }
          }
          bc[kid] = b;
        }
      }
      return bc;
    }
    function cladeStats(bc) {
      const leafOf = i => (1 << DEPTH) + i;
      let rec = 0, tot = 0;
      for (let node = 2; node < (1 << DEPTH); node++) {
        // leaves under `node`
        let lo = node, hi = node;
        for (let d = 0; d < DEPTH; d++) { if (lo >= (1 << DEPTH)) break; lo = lo * 2; hi = hi * 2 + 1; }
        const inside = [], outside = [];
        for (let i = 0; i < LEAVES; i++) (leafOf(i) >= lo && leafOf(i) <= hi ? inside : outside).push(bc[leafOf(i)]);
        if (!inside.length || !outside.length) continue;
        tot++;
        let ok = false;
        for (let s = 0; s < nSites && !ok; s++) {
          const a = inside[0][s];
          if (a <= 0) continue;
          if (!inside.every(b => b[s] === a)) continue;
          if (outside.some(b => b[s] === a)) continue;
          ok = true;
        }
        if (ok) rec++;
      }
      return { rec, tot };
    }

    const c5 = canvas2d(ctx, f5.stage, (c, w, h) => {
      c.fillStyle = '#070a0e'; c.fillRect(0, 0, w, h);
      const bc = simulate();
      const L = 34, R = w - 12, pw = R - L;
      const cw = pw / LEAVES;
      const topPad = 44, treeH = (h - topPad - 30) * 0.40;
      // --- tree
      const xOf = i => L + (i + 0.5) * cw;
      c.strokeStyle = '#2a3744'; c.lineWidth = 1;
      const nodeX = new Float64Array(1 << (DEPTH + 1));
      for (let i = 0; i < LEAVES; i++) nodeX[(1 << DEPTH) + i] = xOf(i);
      for (let d = DEPTH - 1; d >= 0; d--)
        for (let node = (1 << d); node < (1 << (d + 1)); node++)
          nodeX[node] = (nodeX[node * 2] + nodeX[node * 2 + 1]) / 2;
      for (let d = 0; d < DEPTH; d++) {
        const y0 = topPad + (d / DEPTH) * treeH, y1 = topPad + ((d + 1) / DEPTH) * treeH;
        for (let node = (1 << d); node < (1 << (d + 1)); node++) {
          c.beginPath();
          c.moveTo(nodeX[node * 2], y1); c.lineTo(nodeX[node * 2], y0);
          c.lineTo(nodeX[node * 2 + 1], y0); c.lineTo(nodeX[node * 2 + 1], y1);
          c.stroke();
        }
      }
      // --- barcode matrix
      const my0 = topPad + treeH + 16;
      const rowH = Math.max(4, (h - my0 - 26) / nSites);
      for (let i = 0; i < LEAVES; i++) {
        const b = bc[(1 << DEPTH) + i];
        for (let s = 0; s < nSites; s++) {
          const v = b[s];
          c.fillStyle = v === 0 ? '#1b2530' : v < 0 ? PAL.accent2 : ALLELE_COL[(v - 1) % 8];
          c.fillRect(L + i * cw, my0 + s * rowH, Math.ceil(cw), Math.max(2, rowH - 0.8));
        }
      }
      c.fillStyle = PAL.ink3; c.font = MONO(9.5); c.textAlign = 'right';
      c.fillText('sites', L - 5, my0 + rowH * nSites / 2);
      c.textAlign = 'left';
      c.fillText('64 cells after 6 divisions', L, 18);
      c.fillText('one column per cell, one row per target site', L, h - 7);
      // --- stats
      let edited = 0, destroyed = 0;
      const seen = new Set();
      for (let i = 0; i < LEAVES; i++) {
        const b = bc[(1 << DEPTH) + i];
        for (let s = 0; s < nSites; s++) { if (b[s] > 0) edited++; else if (b[s] < 0) destroyed++; }
        seen.add(b.join(','));
      }
      const cells = LEAVES * nSites;
      const cs = cladeStats(bc);
      out5.set(
        `sites edited ${(100 * edited / cells).toFixed(0)}%` + (destroyed ? ` · destroyed ${(100 * destroyed / cells).toFixed(0)}%` : '') +
        `\nunique barcodes ${seen.size} / ${LEAVES}` +
        `\nclades recovered ${cs.rec} / ${cs.tot}  (${(100 * cs.rec / cs.tot).toFixed(0)}%)`);
    });
    f5.stage.append(el('div', { class: 'overlay', style: 'inset:10px 10px auto auto' }, out5));
    f5.controls.append(
      slider({
        label: 'Edit rate per division', min: 0.02, max: 0.9, step: 0.02, value: 0.18,
        format: v => (v * 100).toFixed(0) + '%', oninput: v => { editP = v; c5.render(); }
      }),
      slider({
        label: 'Target sites', min: 4, max: 16, step: 1, value: 10,
        format: v => v, oninput: v => { nSites = v; c5.render(); }
      }),
      el('div', { class: 'ctl' }, el('span', { class: 'lab', text: 'Failure mode' }),
        toggle({ label: 'Large deletions', value: false, onchange: v => { bigDel = v; c5.render(); } })),
      el('div', { class: 'ctl' }, el('span', { class: 'lab', text: 'Replicate' }),
        el('div', { class: 'btn-row' }, button('New embryo', () => { treeSeed = (treeSeed * 31 + 7) % 99991; c5.render(); }))));

    w4.append(el('div', { class: 'prose' },
      el('h3', { text: 'Differentiation is not a one-way door' }),
      el('p', { html: 'For most of the twentieth century it was assumed that specialising a cell meant losing genetic information. John Gurdon disproved that in 1962 by transferring nuclei from differentiated <em>Xenopus</em> intestinal epithelium into enucleated eggs and getting tadpoles, and in some cases fertile adult frogs: the genome was intact, only its expression state had changed. Dolly the sheep, born in 1996, extended the result to a mammal. Then in 2006 Kazutoshi Takahashi and Shinya Yamanaka showed that an egg was not needed at all — forcing expression of four transcription factors, OCT4, SOX2, KLF4 and MYC, turns a fibroblast into a pluripotent stem cell. Gurdon and Yamanaka shared the Nobel Prize in 2012.' }),
      el('p', { html: 'Reprogramming is spectacularly inefficient — classically well under one per cent of treated cells become iPS colonies, and it takes weeks. The reason is dynamical rather than genetic, and <a href="#/grn">Regulatory networks</a> develops it properly: a cell type is a stable state of a feedback network, and the four factors deform that landscape until the differentiated state stops being stable. Most cells never make the transition.' }),
      el('p', { html: 'The honest state of the art is mixed. We can make some cell types well: Hans Clevers\' group grew intestinal organoids from single Lgr5-positive stem cells in 2009, and Madeline Lancaster and Jürgen Knoblich grew cerebral organoids in 2013. We can make others badly — iPSC-derived cardiomyocytes and neurons generally stay fetal-like, and glucose-responsive pancreatic β-like cells were not made convincingly until 2014, sixteen years after human embryonic stem cells were first derived. And for most of the several hundred cell types in a human body there is no protocol, because we do not know which combination of factors specifies them. That gap is precisely what makes the predictive models of Track 4 interesting: if you could compute the regulatory consequences of a factor combination, you would not need to discover each protocol by hand.' })));

    w4.append(el('div', { class: 'grid', style: 'margin-top:22px' },
      el('div', { class: 'card' }, el('span', { class: 'stat', text: '959' }),
        el('h4', { text: 'Somatic cells in an adult worm' }),
        el('p', { html: 'Invariant between individuals. 1090 are generated and 131 die on schedule — programmed death is part of the plan, not an accident.' })),
      el('div', { class: 'card' }, el('span', { class: 'stat', text: '39' }),
        el('h4', { text: 'Hox genes in a mammal' }),
        el('p', { html: 'In four clusters (HoxA–D) across 13 paralogue groups, each cluster spanning roughly 100 kb and read in genomic order.' })),
      el('div', { class: 'card' }, el('span', { class: 'stat alt', text: '≈0.2 L' }),
        el('h4', { text: 'Bicoid length constant' }),
        el('p', { html: 'About 100 µm in a 500 µm egg. Everything downstream has to be more precise than that number is reproducible.' })),
      el('div', { class: 'card' }, el('span', { class: 'stat alt', text: '<1%' }),
        el('h4', { text: 'Reprogramming efficiency' }),
        el('p', { html: 'The classic four-factor protocols convert well under one per cent of fibroblasts, over weeks — a measure of how hard the uphill path is.' }))));

    /* ---------------------------------------------------------------- quiz */
    w4.append(quiz(ctx, [
      {
        q: 'A mutant doubles the amount of Bicoid protein made at the anterior pole. By roughly how much does a threshold-defined boundary move, if the gradient really is read as a simple exponential?',
        options: [
          'It doubles its distance from the anterior pole',
          'It shifts posteriorly by λ·ln2 — about 14% of egg length for λ ≈ 0.2 L',
          'It does not move, because the threshold also doubles',
          'It shifts anteriorly, because the gradient is steeper'
        ],
        answer: 1,
        why: 'Setting C₀·e<sup>−x/λ</sup> = θ gives x = λ·ln(C₀/θ), so multiplying C₀ by two adds λ·ln2 ≈ 0.69λ. The interesting part is that real boundaries move much less than this, which is the evidence that something downstream — cross-repression between gap genes, and averaging in space and time — is doing the work of making the pattern reproducible.'
      },
      {
        q: 'What does "colinearity" mean for the Hox cluster, and why is it unusual?',
        options: [
          'All Hox genes are transcribed from the same promoter, so they must be adjacent',
          'The genes are ordered along the chromosome in the same order as the body regions they specify',
          'Each Hox gene is exactly the same length, so the cluster is evenly spaced',
          'Hox proteins bind DNA in a line, one after another along the enhancer'
        ],
        answer: 1,
        why: 'It is unusual because genome <em>arrangement</em> is almost never functional — gene order is mostly historical accident. Here it is not: the cluster is opened progressively from its 3′ end as the body axis extends, so the physical order and the temporal order and the spatial order are the same order. Break the cluster apart and the regulation breaks with it.'
      },
      {
        q: 'Lateral inhibition through Notch and Delta picks out scattered single cells from a uniform field. What supplies the positional information?',
        options: [
          'A shallow morphogen gradient across the field sets which cells win',
          'Nothing does — the pattern is generated by unstable feedback between neighbours, from noise',
          'The cells read their chromosomal position and consult the Hox cluster',
          'An external clock synchronises the field and selects every seventh cell'
        ],
        answer: 1,
        why: 'This is the point of the mechanism: no coordinate exists. Delta activates a neighbour\'s Notch, Notch represses that neighbour\'s Delta, and the resulting feedback amplifies any fluctuation until the field splits into high- and low-Delta cells. Which particular cells win is not reproducible between individuals — only the spacing is. Where an organism needs the <em>same</em> cell to win every time, it adds a pre-pattern on top, usually a gradient.'
      }
    ]));

    root.append(s1, s2, s3, s4);
  }
};
