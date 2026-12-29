import {
  el, fig, makeViewer, fitView, slider, segmented, toggle, button, readout,
  canvas2d, quiz, mat, label, COMPLEMENT, BASE_COLOR, rng, PAL, THREE
} from '../kit.js';
import { buildHelix } from '../lib/helix.js';

/* A closed irregular surface: one sphere pushed out by a few angular gaussians.
   A protein drawn as a perfect ball is the most primitive-looking thing in a figure,
   and a lumpy closed surface costs the same to draw. */
function blobGeometry(THREE, radius, bumps = [], squash = [1, 1, 1], seg = 40) {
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

const N = 72;                 // base pairs in the fork model
const DX = 1.13;              // world units per bp (helix builder rise)
const xOf = i => (i - (N - 1) / 2) * DX;
const FRAG = 10;              // bp per Okazaki fragment in the model

export default {
  title: 'Copying the code',
  lede: 'Replication is the one process that has to be both fast and almost perfect: six billion base pairs in about eight hours, with roughly one surviving error per billion. The gap between "almost" and "perfect" is where all genetic variation comes from.',
  questions: [
    'Why is one strand built backwards?',
    'How accurate is a polymerase really?',
    'Where do new mutations come from?',
    'Why do chromosome ends shorten?'
  ],

  async render(root, ctx) {

    /* ====================== 1. the fork ================================== */
    const s1 = el('section', { class: 'band' });
    const w1 = el('div', { class: 'wrap' });
    s1.append(w1);

    w1.append(el('div', { class: 'prose' },
      el('h2', { text: 'Two strands, one chemistry, one awkward consequence' }),
      el('p', { html: 'Because the strands are complementary, each one is a template for the other: separate them and you can rebuild both. Meselson and Stahl showed in 1958 that this is exactly what happens — DNA replication is <strong>semiconservative</strong>, and each daughter duplex keeps one parental strand. The elegance stops there, because polymerase chemistry only works in one direction.' }),
      el('p', { html: 'New nucleotides are added to a free <strong>3′ hydroxyl</strong>, so synthesis runs 5′→3′ and no enzyme can extend a 5′ end. At a fork where the parent strands run antiparallel, one template can be copied continuously in the direction the fork is moving — the <strong>leading strand</strong>. The other must be copied in short bursts pointing backwards, each needing its own primer: the <strong>lagging strand</strong>, built as <strong>Okazaki fragments</strong> of about 100–200 nucleotides in eukaryotes (1 000–2 000 in bacteria), later trimmed and sealed by ligase.' })));

    const f1 = fig({
      title: 'A replication fork, running',
      hint: 'play · orbit · change speed',
      legend: [['#2ee6c2', 'parental DNA'], ['#7aa2ff', 'leading strand (continuous)'], ['#ff4fa3', 'lagging strand (Okazaki fragments)'], ['#ffb02e', 'helicase'], ['#c678ff', 'primase / RNA primer']],
      note: 'Schematic: bases are beads, proteins are simple shapes, and the model runs roughly ten times slower than a real fork (≈50 nt/s per fork in human cells). Fragment length here is 10 bp so the pattern is visible; real eukaryotic Okazaki fragments are 100–200 nt.'
    });
    w1.append(f1.root);

    let playing = true, speed = 1.2, showTrombone = true, fork = 2;
    const out1 = readout();
    f1.stage.append(el('div', { class: 'overlay' }, out1));

    const parts = {};
    const v1 = makeViewer(ctx, f1.stage, {
      camera: [0, 0, 60], exposure: 1.2, bloom: { strength: 0.13, threshold: 1.9 },
      build(api) { buildFork(api); },
      tick(api, dt) { stepFork(api, dt); }
    });

    function buildFork(api) {
      const sc = api.scene;
      /* parental duplex, laid along +X */
      const seq = Array.from({ length: N }, (_, i) => 'ACGT'[Math.floor(rng(i + 3)() * 4)]).join('');
      const outer = new THREE.Group();
      const helix = buildHelix(THREE, seq, { style: 'ladder', radius: 2.2, backboneRadius: 0.34 });
      outer.add(helix);
      outer.rotation.z = -Math.PI / 2;
      sc.add(outer);
      /* the parental duplex is cut away where the fork has already passed */
      api.renderer.localClippingEnabled = true;
      const clip = new THREE.Plane(new THREE.Vector3(1, 0, 0), 0);
      helix.traverse(o => {
        const m = o.material;
        if (!m) return;
        (Array.isArray(m) ? m : [m]).forEach(x => { x.clippingPlanes = [clip]; x.clipShadows = true; });
      });
      parts.clip = clip;

      /* Fatter beads, and one material per colour rather than one per bead: there are
         nearly three hundred of them and they are all lit by the same probe. */
      const beadGeo = new THREE.SphereGeometry(0.52, 12, 9);
      const beadMat = {};
      const bm = color => (beadMat[color] ||= wet(color, { rough: 0.26, clearcoat: 0.7 }));
      const mkBeads = (color) => {
        const ms = [];
        for (let i = 0; i < N; i++) {
          const m = new THREE.Mesh(beadGeo, bm(color));
          m.visible = false;
          sc.add(m); ms.push(m);
        }
        return ms;
      };
      /* single-stranded templates after the fork has passed */
      const topT = [], botT = [];
      for (let i = 0; i < N; i++) {
        const a = new THREE.Mesh(beadGeo, bm(BASE_COLOR[seq[i]] || PAL.N));
        const b = new THREE.Mesh(beadGeo, bm(BASE_COLOR[COMPLEMENT[seq[i]]] || PAL.N));
        a.visible = b.visible = false;
        sc.add(a, b); topT.push(a); botT.push(b);
      }
      const leadNew = mkBeads(0x7aa2ff);
      const lagNew = mkBeads(0xff4fa3);

      /* nick markers between finished fragments */
      const nicks = [];
      const nickGeo = new THREE.SphereGeometry(0.34, 14, 10);
      const nickMat = wet(0xffffff, { rough: 0.5, clearcoat: 0.5 });
      for (let k = 0; k * FRAG < N; k++) {
        const m = new THREE.Mesh(nickGeo, nickMat);
        m.visible = false; sc.add(m); nicks.push(m);
      }

      /* proteins: moulded lumps, not balls, and a helicase ring with enough radial
         segments that it does not facet under the reflection probe */
      const helicase = new THREE.Mesh(new THREE.TorusGeometry(2.3, 1.0, 14, 32),
        wet(0xffb02e, { rough: 0.28, clearcoat: 0.7 }));
      helicase.rotation.y = Math.PI / 2;
      const polGeo = blobGeometry(THREE, 2.1, [
        { dir: [0, 1, 0.3], amp: 0.22, s: 0.45 },
        { dir: [-0.8, -0.4, 0.5], amp: 0.18, s: 0.4 },
        { dir: [0.6, -0.5, -0.5], amp: -0.14, s: 0.4 }      // the cleft the template runs through
      ], [1.05, 0.95, 1], 28);
      const leadPol = new THREE.Mesh(polGeo, wet(0x7aa2ff, { rough: 0.28, clearcoat: 0.7 }));
      const lagPol = new THREE.Mesh(polGeo, wet(0xff4fa3, { rough: 0.28, clearcoat: 0.7 }));
      const primase = new THREE.Mesh(blobGeometry(THREE, 1.35, [
        { dir: [0.3, 1, 0], amp: 0.2, s: 0.5 }
      ], [1, 1, 1], 24), wet(0xc678ff, { rough: 0.3, clearcoat: 0.6 }));
      sc.add(helicase, leadPol, lagPol, primase);

      const l1 = label('leading strand', { color: '#7aa2ff', size: 2.4 }); l1.position.set(-27, 10.6, 0);
      const l2 = label('lagging strand', { color: '#ff4fa3', size: 2.4 }); l2.position.set(-27, -11.2, 0);
      const l3 = label('parental duplex', { color: PAL.ink2, size: 2.2 }); l3.position.set(24, 7.4, 0);
      sc.add(l1, l2, l3);

      Object.assign(parts, { outer, helix, topT, botT, leadNew, lagNew, nicks, helicase, leadPol, lagPol, primase, seq });
      fitView(api, 25, 85, 1.0);
    }

    const sepOf = d => 7.2 * (1 - Math.exp(-d / 7));   // strand separation behind the fork

    function stepFork(api, dt) {
      if (!parts.topT) return;
      if (playing) fork += dt * speed * 6;
      if (fork > N + 6) fork = 2;
      const fi = fork;

      /* parental duplex: hide pairs the fork has passed, clip the backbones */
      parts.helix.userData.pairs.forEach((p, i) => { p.visible = i > fi; });
      if (parts.clip) parts.clip.constant = -xOf(Math.min(N - 1, fi));

      /* templates and new strands */
      const lagStart = Math.floor(Math.max(0, fi - 1) / FRAG) * FRAG;
      for (let i = 0; i < N; i++) {
        const open = i < fi;
        const d = fi - i;
        const s = sepOf(d);
        const x = xOf(i);
        parts.topT[i].visible = open; parts.botT[i].visible = open;
        if (open) {
          parts.topT[i].position.set(x, s, 0);
          /* trombone loop: the lagging template between polymerase and fork
             is pulled into a loop so both polymerases can move together */
          if (showTrombone && i >= lagStart && d < FRAG + 2) {
            const f = (fi - i) / (FRAG + 2);
            const ang = Math.PI * 2 * f;
            parts.botT[i].position.set(
              x + Math.sin(ang) * 3.0,
              -s - (1 - Math.cos(ang)) * 3.4,
              Math.sin(ang) * 2.6);
          } else {
            parts.botT[i].position.set(x, -s, 0);
          }
        }
        /* leading strand: continuous, trails the fork by ~2 bp */
        const leadOn = i < fi - 2;
        parts.leadNew[i].visible = leadOn;
        if (leadOn) parts.leadNew[i].position.set(x, sepOf(fi - i) - 1.1, 0);
        /* lagging strand: fragment k is primed at the fork, then extends backwards */
        const k = Math.floor(i / FRAG);
        const primedAt = (k + 1) * FRAG;
        const grown = (fi - primedAt) * 1.7;
        /* the 5′ end of each fragment stays unjoined until ligase seals the nick */
        const sealed = fi > primedAt + 16;
        const lagOn = fi > primedAt && (primedAt - i) <= grown && (i % FRAG !== 0 || sealed);
        parts.lagNew[i].visible = lagOn;
        if (lagOn) {
          const p = parts.botT[i].position;
          parts.lagNew[i].position.set(p.x, p.y + 1.1, p.z);
        }
      }
      /* nicks between completed fragments */
      let frags = 0;
      parts.nicks.forEach((m, k) => {
        const doneAt = (k + 1) * FRAG + FRAG / 1.7;
        const on = fi > doneAt;
        m.visible = on;
        if (on) { m.position.set(xOf(k * FRAG), -sepOf(fi - k * FRAG) + 1.1, 0); frags++; }
      });

      /* proteins */
      const xf = xOf(Math.min(N - 1, fi));
      parts.helicase.position.set(xf, 0, 0);
      parts.helicase.rotation.x += dt * 4;
      parts.leadPol.position.set(xOf(Math.min(N - 1, fi - 2)), sepOf(2) - 0.6, 0);
      /* clamped to behind the fork: without this the lagging polymerase crosses the
         axis and sits above the leading strand whenever a fragment has just been primed */
      const lagTip = Math.min(Math.max(0, fi - 1),
        Math.max(0, lagStart + Math.max(0, FRAG - (fi - (lagStart + FRAG)) * 1.7)));
      parts.lagPol.position.set(xOf(Math.min(N - 1, lagTip)), -sepOf(fi - lagTip) - 0.6, 0);
      const primePhase = (fi % FRAG) / FRAG;
      parts.primase.visible = primePhase < 0.35;
      parts.primase.position.set(xf - 1.5, -sepOf(1.5) - 1.8, 0);

      const bases = Math.round(Math.max(0, fi) * 2);
      out1.set(
        `fork position: ${Math.min(N, Math.round(fi))} bp\n` +
        `bases synthesised: ${bases} (both strands)\n` +
        `Okazaki fragments sealed: ${frags}\n` +
        `at 10⁻⁹/bp, expected errors here: ${(bases * 1e-9).toExponential(1)}`);
    }

    const playBtn = button('Pause', () => {
      playing = !playing;
      playBtn.textContent = playing ? 'Pause' : 'Play';
    }, { primary: true });
    f1.controls.append(
      el('div', { class: 'ctl' }, el('span', { class: 'lab', text: 'Animation' }),
        el('div', { class: 'btn-row' }, playBtn, button('Restart', () => { fork = 2; }))),
      slider({
        label: 'Fork speed', min: 0.2, max: 4, step: 0.1, value: 1.2,
        format: v => v.toFixed(1) + '×', oninput: v => { speed = v; }
      }),
      el('div', { class: 'ctl' }, el('span', { class: 'lab', text: 'Model' }),
        toggle({ label: 'Trombone loop', value: true, onchange: v => { showTrombone = v; } })));

    w1.append(el('div', { class: 'prose' },
      el('h3', { text: 'What is actually at the fork' }),
      el('ol', { class: 'steps' },
        el('li', { html: '<strong>Licensing and firing.</strong> Origins are marked in G1 by ORC and loaded with inactive MCM helicases; they are activated in S phase. Human cells fire roughly 30 000–50 000 origins, more than they strictly need, with most kept in reserve against fork collapse.' }),
        el('li', { html: '<strong>Unwinding.</strong> The CMG helicase encircles the leading-strand template and pulls the duplex apart, moving at roughly 50 nucleotides per second — slow next to a bacterial fork\'s ~1 000 nt/s, but running from tens of thousands of origins at once.' }),
        el('li', { html: '<strong>Relieving torsion.</strong> Unwinding generates positive supercoils ahead of the fork; topoisomerases cut, pass and reseal to release them, as described in <em>Packing a genome</em>.' }),
        el('li', { html: '<strong>Priming.</strong> No polymerase can start a chain from nothing, so primase lays a short RNA primer — once on the leading strand, and once per Okazaki fragment on the lagging strand.' }),
        el('li', { html: '<strong>Synthesis.</strong> Pol ε extends the leading strand, Pol δ the lagging; a sliding clamp (PCNA) holds them on and gives them processivity.' }),
        el('li', { html: '<strong>Maturation.</strong> The RNA primers are removed, the gaps filled, and DNA ligase I seals each nick. New nucleosomes are deposited behind the fork, and the parental histones with their marks are split between the two daughters — the mechanism by which chromatin state is (imperfectly) inherited.' }))));

    /* ================== 2. fidelity cascade ============================= */
    const s2 = el('section', { class: 'band', style: 'padding-top:0' });
    const w2 = el('div', { class: 'wrap' });
    s2.append(w2);

    w2.append(el('div', { class: 'prose' },
      el('h2', { text: 'Accuracy is built in three layers' }),
      el('p', { html: 'A polymerase picking the correct base purely on hydrogen-bonding and shape complementarity would make an error roughly every 10⁵ bases — thirty thousand mistakes per genome copy. Three mechanisms, applied in series, bring that down by about four more orders of magnitude.' })));

    const f2 = fig({
      title: 'Error rate per layer of proofreading',
      hint: 'add and remove layers',
      aspect: '16/8',
      note: 'Error rates are order-of-magnitude figures from the biochemical literature; exact values vary by polymerase, sequence context and assay. "Errors per cell division" uses a diploid genome of 6.4 Gb. The germline figure is per generation, not per division — it includes unrepaired damage as well as replication slips.'
    });
    w2.append(f2.root);

    const LAYERS = [
      { id: 'sel', label: 'Base selection only', rate: 1e-5, text: 'Shape and hydrogen-bond complementarity in the polymerase active site. Correct pairs are ~10⁵-fold preferred, no more.' },
      { id: 'pr', label: '+ 3′→5′ proofreading', rate: 1e-7, text: 'A separate exonuclease site in the same enzyme. A mispaired 3′ end fits badly, slows extension, and is handed back for excision — about 100-fold improvement.' },
      { id: 'mmr', label: '+ mismatch repair', rate: 1e-9, text: 'MSH/MLH complexes scan behind the fork, find the mismatch, identify the new strand by its nicks, excise and resynthesise — another ~100-fold. This is the physiological state.' },
      { id: 'loss', label: 'MMR lost (tumour)', rate: 1e-7, text: 'Lose MLH1 or MSH2 and the last layer goes. Microsatellites slip and lengthen (microsatellite instability), tumour mutation burden rises 10–100-fold — the state that makes Lynch-syndrome and MSI-high cancers unusually responsive to immune checkpoint blockade.' }
    ];
    let layer = 2;
    const c2 = canvas2d(ctx, f2.stage, (c, w, h) => drawFidelity(c, w, h));
    const layerNote = el('p', { class: 'fig-note', style: 'border-top:1px solid var(--line);margin:0', text: LAYERS[2].text });
    f2.controls.append(segmented({
      label: 'Layers active', value: 'mmr',
      options: LAYERS.map(L => [L.id, L.label]),
      onchange: id => { layer = LAYERS.findIndex(L => L.id === id); layerNote.textContent = LAYERS[layer].text; c2.render(); }
    }));
    f2.root.append(layerNote);

    function drawFidelity(c, w, h) {
      const narrow = w < 560;
      const pad = narrow
        ? { l: 24, r: 22, t: 30, b: 40 }
        : { l: Math.max(104, Math.min(176, w * 0.21)), r: Math.max(86, Math.min(118, w * 0.14)), t: 26, b: 42 };
      const W = Math.max(60, w - pad.l - pad.r), H = h - pad.t - pad.b;
      const rowH = H / LAYERS.length;
      const X = rate => pad.l + W * (Math.log10(rate) - (-10)) / (-4 - (-10));   // 1e-10 … 1e-4
      c.font = "500 11px 'IBM Plex Mono', monospace";
      c.textBaseline = 'middle';
      /* grid */
      for (let e = -10; e <= -4; e++) {
        if (narrow && e % 2) continue;
        c.strokeStyle = '#1e2832';
        c.beginPath(); c.moveTo(X(10 ** e), pad.t - 6); c.lineTo(X(10 ** e), pad.t + H); c.stroke();
        c.fillStyle = PAL.ink3; c.textAlign = 'center';
        c.fillText('10' + sup(e), X(10 ** e), pad.t + H + 14);
      }
      c.fillStyle = PAL.ink3; c.textAlign = 'center';
      c.fillText('errors per base copied (log scale)', pad.l + W / 2, h - 12);
      LAYERS.forEach((L, i) => {
        const y = pad.t + i * rowH + (narrow ? rowH * 0.68 : rowH / 2);
        const active = i === layer;
        const col = L.id === 'loss' ? PAL.accent2 : active ? PAL.accent : '#2a3744';
        const x1 = X(L.rate);
        const perDiv = L.rate * 6.4e9;
        const perTxt = `${perDiv < 10 ? perDiv.toFixed(1) : Math.round(perDiv).toLocaleString('en-US')} / division`;
        c.fillStyle = active ? PAL.ink : PAL.ink3;
        c.font = `${active ? 600 : 500} ${narrow ? 12 : 12}px Inter, sans-serif`;
        if (narrow) {
          c.textAlign = 'left';
          c.fillText(L.label, pad.l, y - rowH * 0.42);
        } else {
          c.textAlign = 'right';
          c.fillText(L.label, pad.l - 12, y);
        }
        c.fillStyle = col;
        c.globalAlpha = active ? 1 : 0.5;
        c.beginPath(); c.roundRect(pad.l, y - rowH * 0.16, Math.max(2, x1 - pad.l), rowH * 0.32, 5); c.fill();
        c.globalAlpha = 1;
        c.fillStyle = active ? PAL.ink : PAL.ink3;
        c.font = "500 11.5px 'IBM Plex Mono', monospace";
        if (narrow && x1 > w * 0.55) { c.textAlign = 'right'; c.fillText(perTxt, x1 - 8, y); }
        else { c.textAlign = 'left'; c.fillText(perTxt, x1 + 8, y); }
      });
      /* germline marker */
      const gx = X(1.2e-8);
      c.strokeStyle = PAL.warn; c.setLineDash([4, 4]); c.lineWidth = 1.6;
      c.beginPath(); c.moveTo(gx, pad.t - 10); c.lineTo(gx, pad.t + H); c.stroke(); c.setLineDash([]);
      c.fillStyle = PAL.warn; c.textAlign = 'center'; c.font = "500 11px 'IBM Plex Mono', monospace";
      c.fillText(narrow ? 'germline rate' : 'germline 1.2×10⁻⁸ /bp /generation', gx, pad.t - 16);
    }
    const sup = e => String(e).replace('-', '⁻').replace(/\d/g, d => '⁰¹²³⁴⁵⁶⁷⁸⁹'[+d]);

    w2.append(el('div', { class: 'prose' },
      el('p', { html: 'The number to carry forward is the germline rate: about <strong>1.2×10⁻⁸ per base per generation</strong>, which works out at <strong>60–70 de novo mutations</strong> in each child. Most of them come from the father, and the count rises by roughly one to two mutations per year of paternal age, because sperm precursors keep dividing throughout life while oocytes do not. Those few dozen changes per child, multiplied across a population, are the entire raw material for everything in <em>Variation</em> and <em>Populations</em>.' }),
      el('p', { html: 'Somatic cells accumulate mutations too — on the order of a few per cell division, plus damage-driven changes — which is why a normal adult colon or skin cell carries thousands of mutations, and why mutational signatures can be read back out of a tumour genome to identify the process that caused them.' })));

    /* ================== 3. the end-replication problem ================== */
    const s3 = el('section', { class: 'band', style: 'padding-top:0' });
    const w3 = el('div', { class: 'wrap' });
    s3.append(w3);

    w3.append(el('div', { class: 'prose' },
      el('h2', { text: 'The ends are a special case' }),
      el('p', { html: 'The lagging strand needs a primer, and the last primer at the very end of a linear chromosome cannot be replaced with DNA — there is no upstream 3′ end to extend from. Every division therefore shortens each chromosome end. Human telomeres start at roughly 10–15 kb of the repeat <span class="m">TTAGGG</span> and lose about 50–100 bp per division. When they get short enough, the chromosome end stops looking like a telomere and starts looking like a double-strand break, and the cell senesces.' })));

    const f3 = fig({
      title: 'Telomere attrition and the Hayflick limit',
      hint: 'drag divisions · toggle telomerase',
      aspect: '16/7',
      note: 'Illustrative model using published typical values (≈10 kb starting length, ≈100 bp lost per division, senescence around 5 kb — which lands the limit near the 40–60 divisions Hayflick measured in human fibroblasts). Real telomere lengths vary widely between people, cell types and chromosome ends.'
    });
    w3.append(f3.root);

    let divisions = 25, telomerase = false;
    const c3 = canvas2d(ctx, f3.stage, (c, w, h) => drawTelomere(c, w, h));
    const telOut = readout();
    f3.stage.append(el('div', { class: 'overlay', style: 'inset:10px auto auto 10px' }, telOut));
    f3.controls.append(
      slider({
        label: 'Cell divisions', min: 0, max: 120, step: 1, value: 25,
        format: v => v + '', oninput: v => { divisions = v; c3.render(); }
      }),
      el('div', { class: 'ctl' }, el('span', { class: 'lab', text: 'Enzyme' }),
        toggle({ label: 'Telomerase active', value: false, onchange: v => { telomerase = v; c3.render(); } })));

    function drawTelomere(c, w, h) {
      const pad = { l: 52, r: 18, t: 22, b: 40 };
      const W = w - pad.l - pad.r, H = h - pad.t - pad.b;
      const start = 10000, loss = 100, floor = 5000;
      const len = d => telomerase ? start : Math.max(0, start - loss * d);
      const X = d => pad.l + (d / 120) * W;
      const Y = v => pad.t + H * (1 - v / 12000);
      c.strokeStyle = '#1e2832'; c.font = "500 11px 'IBM Plex Mono', monospace";
      c.textAlign = 'right'; c.textBaseline = 'middle'; c.fillStyle = PAL.ink3;
      for (let v = 0; v <= 12000; v += 3000) {
        c.beginPath(); c.moveTo(pad.l, Y(v)); c.lineTo(w - pad.r, Y(v)); c.stroke();
        c.fillText((v / 1000) + ' kb', pad.l - 8, Y(v));
      }
      /* senescence threshold */
      c.strokeStyle = PAL.accent2; c.setLineDash([5, 4]);
      c.beginPath(); c.moveTo(pad.l, Y(floor)); c.lineTo(w - pad.r, Y(floor)); c.stroke(); c.setLineDash([]);
      c.fillStyle = PAL.accent2; c.textAlign = 'left';
      c.fillText('senescence threshold', pad.l + 8, Y(floor) - 12);
      /* curve */
      c.strokeStyle = telomerase ? PAL.accent : PAL.warn; c.lineWidth = 2.5;
      c.beginPath();
      for (let d = 0; d <= 120; d++) { const x = X(d), y = Y(len(d)); d ? c.lineTo(x, y) : c.moveTo(x, y); }
      c.stroke();
      /* current point */
      const L = len(divisions);
      c.fillStyle = telomerase ? PAL.accent : PAL.warn;
      c.beginPath(); c.arc(X(divisions), Y(L), 5.5, 0, 7); c.fill();
      c.textAlign = 'center'; c.fillStyle = PAL.ink3;
      c.fillText('cell divisions', pad.l + W / 2, h - 12);
      for (let d = 0; d <= 120; d += 30) c.fillText(String(d), X(d), pad.t + H + 14);
      telOut.set(
        `divisions: ${divisions}\n` +
        `telomere: ${(L / 1000).toFixed(1)} kb\n` +
        (telomerase ? 'telomerase maintains length — germline, stem cells,\nand ~90% of cancers reactivate it'
          : L <= floor ? 'below threshold — replicative senescence or crisis'
            : `${Math.max(0, Math.floor((L - floor) / 60))} divisions left`));
    }

    w3.append(el('div', { class: 'prose' },
      el('p', { html: '<strong>Telomerase</strong> — a reverse transcriptase carrying its own RNA template — extends the repeat and solves the problem, but it is switched off in most somatic tissue. Germline cells, stem cells and activated lymphocytes keep it; around 90% of cancers reactivate it, frequently through point mutations in the <span class="m">TERT</span> promoter that create a new transcription-factor binding site. That is a regulatory mutation in non-coding DNA with a large phenotype — an example worth remembering when <em>AlphaGenome</em> takes up the problem of predicting what non-coding variants do.' })));

    w3.append(el('div', { class: 'callout' },
      el('h4', { text: 'Replication stress is a design constraint' }),
      el('p', { html: 'Forks stall constantly — on lesions, on bound proteins, on repeats and on collisions with transcription. Cells carry a whole checkpoint system (ATR–CHK1) to stabilise stalled forks, fire dormant origins, and restart or repair them. Fragile sites, repeat expansions and many cancer rearrangements originate from forks that failed to restart cleanly, which is why replication is a source not just of point mutations but of the structural variants covered in <em>Variation</em>.' })));

    /* ============================== quiz ================================ */
    const s4 = el('section', { class: 'band', style: 'padding-top:0' });
    s4.append(el('div', { class: 'wrap' }, quiz(ctx, [
      {
        q: 'Why must one strand at every fork be synthesised discontinuously?',
        options: [
          'Because that template is wrapped in nucleosomes and the other is not',
          'Because polymerase can only extend a free 3′ end, and the two templates are antiparallel, so one must be copied against the direction of fork movement',
          'Because there is only one polymerase at each fork',
          'Because the lagging template is single-stranded and the leading template is not'
        ],
        answer: 1,
        why: 'The chemistry is the constraint: the growing chain\'s 3′-OH attacks the incoming nucleotide, so synthesis is strictly 5′→3′. With antiparallel templates, one of them points the wrong way relative to fork movement, so it is copied in short back-pointing pieces. The same chemistry explains the end-replication problem — the final lagging-strand primer has nothing upstream to replace it.'
      },
      {
        q: 'A tumour has lost MLH1. Which prediction is best supported?',
        options: [
          'Its mutation rate falls, because fewer repairs are attempted',
          'It becomes hypermutated with microsatellite instability, and is comparatively likely to respond to immune checkpoint blockade',
          'Its replication forks stop entirely',
          'Only its coding regions mutate'
        ],
        answer: 1,
        why: 'MLH1 is part of mismatch repair, the third fidelity layer. Losing it raises the per-division error rate roughly 100-fold, with slippage at repeats showing up as microsatellite instability. The resulting high mutation burden produces many neoantigens, which is why MSI-high tumours were the first to receive a tumour-agnostic checkpoint-inhibitor approval.'
      },
      {
        q: 'Human germline mutation rate is about 1.2×10⁻⁸ per base per generation. Roughly how many de novo mutations does a child carry, and where do most come from?',
        options: [
          'About 60–70, mostly from the father, increasing with paternal age',
          'About 60–70, split equally between parents regardless of age',
          'About 3 000, mostly from the mother',
          'About 6, mostly from the mother, increasing with maternal age'
        ],
        answer: 0,
        why: '1.2×10⁻⁸ × 6.4×10⁹ diploid bases ≈ 70. Roughly 80% arise on the paternal chromosome because spermatogonial stem cells keep dividing — adding one to two mutations per year of paternal age — while oocytes complete their divisions before birth. This is also why de novo mutations are enriched in disorders where paternal age is a known risk factor.'
      }
    ])));

    root.append(s1, s2, s3, s4);
  }
};
