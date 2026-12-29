import {
  el, fig, makeViewer, fitView, slider, segmented, toggle, button, readout,
  canvas2d, quiz, label, mat, glowSprite, rng, showcase, contactShadow,
  PAL, THREE
} from '../kit.js';

export default {
  title: 'The cell around it',
  lede: 'A genome does nothing on its own. It sits inside a compartmentalised, crowded, energy-burning machine with its own clock — and that machine decides which genes are read, where their products go, and when the whole thing divides.',
  questions: ['Why does the nucleus exist?', 'How does an outside signal reach a gene?', 'What sets the pace of a cell?', 'Where do mutations get fixed into a lineage?'],

  async render(root, ctx) {
    /* ===================== 0 · showcase: inside a cell ===================== */
    {
      const A = {};                      // world anchors, filled in by buildCell
      const at = k => () => A[k] || new THREE.Vector3();

      const sc = showcase(ctx, {
        kicker: 'Where the genome lives',
        title: 'A working cell, cut open',
        lede: 'Before the biology, the place. An animal cell with the front quarter of its membrane removed. Organelles are roughly to scale with the cell and with each other — a ~15 µm cell, a ~6 µm nucleus, ~1 µm mitochondria — but ribosomes and surface receptors are drawn several times too large, or you would not see them at all. Scroll to move through it.',
        viewer: {
          camera: [3, 8, 46], target: [0, 0, 0], envTint: 'cool',
          dof: { aperture: 0.00030, maxblur: 0.0034 },
          bloom: { strength: 0.20, threshold: 1.2 },
          minDistance: 8, maxDistance: 160,
          build(api) { buildCell(api, A); }
        },
        steps: [
          {
            title: 'The nucleus, behind a double membrane',
            body: 'All 46 chromosomes — about two metres of DNA — sit in a compartment roughly 6 µm across. Its envelope is the reason eukaryotic gene expression has a middle: transcription happens in here, translation out there, and every transcript has to be capped, spliced, polyadenylated and licensed before a pore will let it out.',
            camera: [2, 7, 42], target: [-3, 0.6, 0],
            pins: () => [
              { at: at('nucleus'), label: 'Nucleus', detail: '~6 µm · 2 m of DNA in 46 chromosomes', tone: '3' },
              { at: at('pore'), label: 'Nuclear pore complex', detail: '~3,000 per nucleus · ~1,000 proteins, ~120 MDa', tone: '1' },
              { at: at('nucleolus'), label: 'Nucleolus', detail: 'rRNA transcribed, ribosomes assembled', tone: '2' }
            ]
          },
          {
            title: 'Where proteins are made — and where they are sent',
            body: 'Free ribosomes in the cytosol build proteins that stay there. A ribosome that begins a protein carrying a <strong>signal peptide</strong> is pulled onto the endoplasmic reticulum and finishes synthesis straight into its lumen; that protein is then on the secretory path, through the Golgi, into a vesicle, and out. One short tag decides the destination.',
            camera: [-9, 9, 31], target: [5.5, 1.5, 0],
            pins: () => [
              { at: at('er'), label: 'Rough endoplasmic reticulum', detail: 'ribosome-studded sheets, continuous with the nuclear envelope', tone: '4' },
              { at: at('ribosome'), label: 'Ribosomes', detail: '25–30 nm in life · drawn several times too large', tone: '1' },
              { at: at('golgi'), label: 'Golgi apparatus', detail: 'sorting and glycosylation, cis face in, trans face out', tone: '2' }
            ]
          },
          {
            title: 'Mitochondria carry a second genome',
            body: 'Each mitochondrion holds its own <strong>16.6 kb circular genome</strong> — 13 proteins, 22 tRNAs, 2 rRNAs. The other ~1,100 mitochondrial proteins are encoded in the nucleus and imported. There are hundreds to thousands of copies per cell, inherited only from the mother, so a mitochondrial variant exists as a fraction of them — heteroplasmy — and traces a maternal lineage.',
            camera: [10.9, -4.0, 11.2], target: [6.2, -6.6, 1.8],
            pins: () => [
              { at: at('mito'), label: 'Mitochondrion', detail: '~1 µm wide · most of the cell\'s ATP', tone: '1' },
              { at: at('mtdna'), label: 'mtDNA', detail: '16.6 kb circle · 37 genes', tone: '2' },
              { at: at('cristae'), label: 'Cristae', detail: 'folded inner membrane — the surface ATP synthase sits in', tone: '3' }
            ]
          },
          {
            title: 'A skeleton that doubles as a road network',
            body: 'Microtubules radiate from the <strong>centrosome</strong> to the cortex, holding the cell\'s shape and positioning its organelles; motor proteins run vesicles along them. In mitosis the same microtubules are torn down and rebuilt into the spindle that pulls the chromosomes apart — the M phase of the cycle further down this page.',
            camera: [-15, 15, 27], target: [1, 1, 0],
            pins: () => [
              { at: at('microtubule'), label: 'Microtubule', detail: '25 nm hollow tube of tubulin', tone: '3' },
              { at: at('centrosome'), label: 'Centrosome', detail: 'where microtubules are nucleated', tone: '2' },
              { at: at('cortex'), label: 'Actin cortex', detail: 'the mesh just under the membrane that sets cell shape', tone: '4' }
            ]
          },
          {
            title: 'The membrane is where signals arrive',
            body: 'A <strong>4 nm lipid bilayer</strong> studded with receptors, transporters and adhesion molecules. Nothing outside the cell ever touches DNA. A growth factor binds a receptor here, and the news has to be relayed inward — which is the subject of the next section.',
            camera: [29, -4, 19], target: [8, -4, 1],
            pins: () => [
              { at: at('membrane'), label: 'Plasma membrane', detail: '~4 nm bilayer', tone: '3' },
              { at: at('receptor'), label: 'Receptor', detail: 'drawn far larger than life', tone: '2' }
            ]
          }
        ]
      });
      root.append(sc.root);
    }

    /* ================= 1 · compartments ================= */
    const s1 = el('section', { class: 'band', style: 'padding-top:0' });
    const w1 = el('div', { class: 'wrap' });
    s1.append(w1);
    w1.append(el('div', { class: 'prose' },
      el('h2', { text: 'Compartments buy time, and time buys regulation' }),
      el('p', { html: 'Bacteria translate a message while it is still being transcribed. Eukaryotes cannot: the <strong>nuclear envelope</strong> physically separates transcription from translation, and every transcript has to be capped, spliced, polyadenylated and licensed before a nuclear pore will let it out. That separation is expensive, and it is the reason eukaryotes can do things bacteria cannot — splice out introns, proof-read transcripts, make several proteins from one gene, and hold a transcript in the nucleus as a regulatory decision in its own right.' }),
      el('p', { html: 'Beyond the nucleus, location is destiny: a protein with a signal peptide ends up outside the cell, the same protein without one stays in the cytosol, and a mitochondrion keeps its own small genome separate from the nuclear one. Three facts about the cell set up everything that follows — it is compartmentalised, it is crowded, and it is on a clock.' })));

    w1.append(el('div', { class: 'grid', style: 'margin:20px 0 6px' },
      card('~10¹⁰', 'protein molecules per cell', 'Against roughly 10⁵–10⁶ mRNA molecules. Each transcript is read many times — which is why protein copy number is far better buffered than transcript count.'),
      card('~3 000', 'nuclear pores', 'Each one passes hundreds of molecules per second in both directions, and every exported mRNA has to pass quality control first.'),
      card('16.6 kb', 'the mitochondrial genome', '37 genes, maternally inherited, present in hundreds to thousands of copies per cell — so variants exist as a fraction, called heteroplasmy.'),
      card('hours–days', 'protein half-life', 'Against minutes–hours for mRNA. The slow layer smooths the fast one, which is why a transient signal does not immediately change the proteome.')));

    /* ================= 2 · signalling ================= */
    const s2 = el('section', { class: 'band', style: 'padding-top:0' });
    const w2 = el('div', { class: 'wrap' });
    s2.append(w2);
    w2.append(el('div', { class: 'prose' },
      el('h2', { text: 'From the outside world to a promoter' }),
      el('p', { html: 'A growth factor outside the cell never touches DNA. It binds a receptor tyrosine kinase, which dimerises and autophosphorylates; adaptors recruit a small GTPase (Ras); Ras switches on a kinase cascade (Raf → MEK → ERK); active ERK enters the nucleus and phosphorylates transcription factors, which switch on <strong>immediate-early genes</strong> such as <em>FOS</em> and <em>JUN</em> within minutes. Those proteins are themselves transcription factors, so the second wave of the response is broader and slower.' }),
      el('p', { html: 'Two features of that chain matter more than its names. It <strong>amplifies</strong>: one bound receptor activates many kinase molecules, each of which activates many more. And it <strong>delays and integrates</strong>: every stage has a time constant, so a brief pulse at the surface arrives at the promoter blunted and late. Whether the response outlasts the signal depends on feedback — without it, expression decays back as soon as the ligand goes.' })));

    const f2 = fig({
      title: 'A pulse at the surface, an hour later at the gene',
      hint: 'fire a pulse · change the parameters',
      aspect: '16/9',
      legend: [[PAL.accent3, 'active receptor'], [PAL.warn, 'active kinase (ERK)'], [PAL.accent2, 'active TF'], [PAL.accent, 'mRNA']],
      note: 'A four-stage ordinary-differential-equation model, integrated in your browser — illustrative, not fitted to any dataset. Each species is scaled to its own maximum so the shapes can be compared; the real point is the ordering, the amplification and the delay.'
    });
    w2.append(f2.root);

    let pulseDur = 4, recept = 1, mrnaHalf = 20, fbOn = false, pulseStart = 2;
    const TOTAL = 120; // minutes
    function simulate() {
      const n = 1200, dt = TOTAL / n;
      const out = { t: [], R: [], K: [], F: [], M: [] };
      let R = 0, K = 0, F = 0, M = 0;
      const kdeg = Math.log(2) / mrnaHalf;
      for (let i = 0; i <= n; i++) {
        const t = i * dt;
        const L = (t >= pulseStart && t < pulseStart + pulseDur) ? 1 : 0;
        const dR = 1.2 * L * recept * (1 - R) - 0.55 * R;
        const dK = 0.85 * R * (1 - K) - 0.22 * K;
        const dF = 0.40 * K * (1 - F) - 0.11 * F + (fbOn ? 0.30 * (F * F) / (0.25 + F * F) * (1 - F) : 0);
        const dM = 1.0 * F - kdeg * M;
        R = Math.max(0, R + dR * dt); K = Math.max(0, K + dK * dt);
        F = Math.max(0, F + dF * dt); M = Math.max(0, M + dM * dt);
        out.t.push(t); out.R.push(R); out.K.push(K); out.F.push(F); out.M.push(M);
      }
      return out;
    }
    let sim = simulate();
    const c2 = canvas2d(ctx, f2.stage, (c, w, h) => {
      const pad = { l: 52, r: 40, t: 26, b: 34 };
      const W = w - pad.l - pad.r, H = h - pad.t - pad.b;
      const x = t => pad.l + (t / TOTAL) * W;
      // ligand pulse band
      c.fillStyle = 'rgba(46,230,194,0.10)';
      c.fillRect(x(pulseStart), pad.t, x(pulseStart + pulseDur) - x(pulseStart), H);
      c.fillStyle = PAL.ink3; c.font = "500 11px 'IBM Plex Mono', monospace"; c.textAlign = 'left';
      c.fillText('ligand', x(pulseStart) + 3, pad.t + 12);
      // gridlines
      c.strokeStyle = '#1e2832'; c.lineWidth = 1; c.textAlign = 'center';
      for (let t = 0; t <= TOTAL; t += 20) {
        c.beginPath(); c.moveTo(x(t), pad.t); c.lineTo(x(t), pad.t + H); c.stroke();
        c.fillStyle = PAL.ink3; c.fillText(t + (t === TOTAL ? ' min' : ''), x(t), pad.t + H + 16);
      }
      const series = [['R', PAL.accent3, 'receptor'], ['K', PAL.warn, 'ERK'], ['F', PAL.accent2, 'transcription factor'], ['M', PAL.accent, 'mRNA']];
      series.forEach(([k, col, name]) => {
        const arr = sim[k], max = Math.max(...arr, 1e-6);
        c.strokeStyle = col; c.lineWidth = 2.2;
        c.beginPath();
        arr.forEach((v, i) => {
          const px = x(sim.t[i]), py = pad.t + H - (v / max) * H * 0.92;
          i ? c.lineTo(px, py) : c.moveTo(px, py);
        });
        c.stroke();
        // peak dot on the curve, caption stacked in the corner
        const pi = arr.indexOf(max);
        c.fillStyle = col;
        c.beginPath(); c.arc(x(sim.t[pi]), pad.t + H - 0.92 * H, 3.5, 0, 7); c.fill();
        c.font = "600 11.5px Inter, sans-serif"; c.textAlign = 'right';
        c.fillText(`${name} · peak ${sim.t[pi].toFixed(0)} min`, w - pad.r, pad.t + 6 + 16 * series.findIndex(s => s[0] === k));
      });
      // y axis: every curve is normalised, so the scale is 0 to its own peak
      c.strokeStyle = '#1e2832';
      c.beginPath(); c.moveTo(pad.l, pad.t); c.lineTo(pad.l, pad.t + H); c.stroke();
      c.fillStyle = PAL.ink3; c.font = "500 11px 'IBM Plex Mono', monospace"; c.textAlign = 'right';
      c.fillText('peak', pad.l - 7, pad.t + H - 0.92 * H + 4);
      c.fillText('0', pad.l - 7, pad.t + H + 4);
      c.save(); c.translate(15, pad.t + H / 2); c.rotate(-Math.PI / 2);
      c.textAlign = 'center'; c.fillText('relative level', 0, 0); c.restore();
      c.textAlign = 'left';
      c.fillText('each curve scaled to its own maximum', pad.l, h - 8);
    });
    const rerun = () => { sim = simulate(); c2.render(); };
    f2.controls.append(
      slider({ label: 'Pulse length', min: 1, max: 40, step: 1, value: 4, format: v => v + ' min', oninput: v => { pulseDur = v; rerun(); } }),
      slider({ label: 'Receptor level', min: 0.1, max: 3, step: 0.1, value: 1, format: v => v.toFixed(1) + '×', oninput: v => { recept = v; rerun(); } }),
      slider({ label: 'mRNA half-life', min: 2, max: 90, step: 1, value: 20, format: v => v + ' min', oninput: v => { mrnaHalf = v; rerun(); } }),
      el('div', { class: 'ctl' }, el('span', { class: 'lab', text: 'Circuit' }),
        toggle({ label: 'Positive feedback on the TF', value: false, onchange: v => { fbOn = v; rerun(); } })));

    w2.append(el('div', { class: 'callout' },
      el('h4', { text: 'Turn on the feedback and watch what changes' }),
      el('p', { html: 'Without feedback, every curve returns to baseline once the ligand is gone: the cell remembers nothing. With positive feedback on the transcription factor, a short pulse can flip the system into a state that persists after the signal ends. That is the simplest form of cellular memory, and it is the bridge to <a href="#/grn">Regulatory networks</a>, where stable states of a feedback network are what we call cell types.' })));

    /* ================= 3 · the cell cycle ================= */
    const s3 = el('section', { class: 'band', style: 'padding-top:0' });
    const w3 = el('div', { class: 'wrap' });
    s3.append(w3);
    w3.append(el('div', { class: 'prose' },
      el('h2', { text: 'The clock that turns damage into inheritance' }),
      el('p', { html: 'A dividing human cell runs a roughly 24-hour cycle: <strong>G1</strong> (grow, decide), <strong>S</strong> (replicate the genome), <strong>G2</strong> (check and prepare), <strong>M</strong> (segregate and divide). Most cells in your body are not in it at all — they sit in <strong>G0</strong>, quiescent, sometimes for decades. Entry is a commitment: past the restriction point in late G1, the cell will divide whether or not the growth signal continues.' }),
      el('p', { html: 'The checkpoints are where genome stability is enforced. The G1/S checkpoint — p53, p21, Rb — stops a cell with damaged DNA from copying it. The intra-S and G2/M checkpoints halt replication and mitosis while damage is repaired. The spindle assembly checkpoint holds anaphase until every chromosome is correctly attached. A lesion repaired before S is erased; the same lesion copied during S becomes a permanent mutation in the daughter that inherits the miscopied strand. That is the moment a chemical accident becomes heritable information — the raw material for <a href="#/variation">Variation</a> and for cancer.' })));

    const f3 = fig({
      title: 'One turn of the cycle',
      hint: 'orbit · damage the DNA · break a checkpoint',
      legend: [['#7aa2ff', 'G1'], [PAL.accent, 'S'], [PAL.warn, 'G2'], [PAL.accent2, 'M'], ['#e8eef4', 'checkpoint']],
      note: 'Phase lengths are the textbook values for a fast-cycling human cell (about 11 h G1, 8 h S, 4 h G2, 1 h M); the slider stretches the whole cycle and keeps those proportions. The damage model is deliberately crude: damage accrues at a rate you set, checkpoints clear it while the cell waits, and anything still present when S finishes is counted as fixed into the lineage.'
    });
    w3.append(f3.root);

    const PHASES = [
      { k: 'G1', h: 11, col: '#7aa2ff', text: 'G1 — growth, and the decision to divide' },
      { k: 'S', h: 8, col: PAL.accent, text: 'S — the genome is replicated, 2C → 4C' },
      { k: 'G2', h: 4, col: PAL.warn, text: 'G2 — checks and preparation for mitosis' },
      { k: 'M', h: 1, col: PAL.accent2, text: 'M — chromosomes segregate, the cell divides' }
    ];
    let cycleHours = 24, damageRate = 0.5, ckptOn = true;
    let cyclePos = 0, divisions = 0, damage = 0, fixed = 0, waiting = 0;
    let arcs = [], marker = null, ckptMarks = [];
    const cycOut = readout();
    f3.stage.append(el('div', { class: 'overlay' }, cycOut));

    const totalH = () => PHASES.reduce((t, p) => t + p.h, 0);
    function phaseAt(frac) {
      let acc = 0;
      const T = totalH();
      for (const p of PHASES) { acc += p.h / T; if (frac <= acc) return p; }
      return PHASES[PHASES.length - 1];
    }

    makeViewer(ctx, f3.stage, {
      build(api) {
        const R = 8.6;
        let a0 = Math.PI / 2;
        const T = totalH();
        // a dark groove behind the phases, so the coloured arcs sit in something
        const track = new THREE.Mesh(new THREE.TorusGeometry(R, 1.42, 20, 140),
          mat(0x121a22, { rough: 0.85, metal: 0 }));
        track.position.z = -0.5;
        api.scene.add(track);
        PHASES.forEach(p => {
          const sweep = (p.h / T) * Math.PI * 2;
          const arc = cappedArc(R, 1.2, sweep,
            mat(p.col, { rough: 0.25, metal: 0.05, physical: true, clearcoat: 0.7 }),
            { tubular: 140, radial: 20 });
          arc.rotation.z = a0 - sweep;
          api.scene.add(arc); arcs.push(arc);
          const mid = a0 - sweep / 2;
          const lab = label(p.k, { color: p.col, size: 1.5 });
          lab.position.set(Math.cos(mid) * (R - 3.0), Math.sin(mid) * (R - 3.0), 0);
          api.scene.add(lab);
          a0 -= sweep;
        });
        // checkpoints at the G1/S and G2/M boundaries and mid-M
        let acc = 0;
        PHASES.forEach((p, i) => {
          acc += p.h / T;
          if (i === 0 || i === 2) {
            const a = Math.PI / 2 - acc * Math.PI * 2;
            const g = new THREE.Mesh(new THREE.CapsuleGeometry(0.26, 4.6, 10, 20),
              mat('#e8eef4', { rough: 0.2, metal: 0.06, physical: true, clearcoat: 0.8 }));
            g.position.set(Math.cos(a) * R, Math.sin(a) * R, 0);
            g.rotation.z = a - Math.PI / 2;
            g.userData.name = i === 0 ? 'G1/S checkpoint' : 'G2/M checkpoint';
            api.scene.add(g); ckptMarks.push(g);
          }
        });
        marker = new THREE.Group();
        marker.add(new THREE.Mesh(new THREE.SphereGeometry(1.6, 36, 26),
          mat('#f3f8fc', { rough: 0.16, metal: 0.06, physical: true, clearcoat: 0.9 })), glowSprite(PAL.accent, 6));
        api.scene.add(marker);
        const centre = label('one cell cycle', { color: PAL.ink3, size: 1.25 });
        centre.position.set(0, 0, 0);
        api.scene.add(centre);
        fitView(api, 2 * R + 5.2, 2 * R + 5.6, 1.02);
      },
      tick(api, dt) {
        const T = totalH();
        const frac = cyclePos;
        const p = phaseAt(frac);
        // waiting at a checkpoint?
        const atG1S = Math.abs(frac - PHASES[0].h / T) < 0.012;
        const atG2M = Math.abs(frac - (PHASES[0].h + PHASES[1].h + PHASES[2].h) / T) < 0.012;
        const blocked = ckptOn && damage > 0.8 && (atG1S || atG2M);
        if (blocked) { waiting += dt; damage = Math.max(0, damage - dt * 1.6); }
        else {
          cyclePos += dt / (cycleHours * 0.45);      // model-time: a 24 h cycle takes ~11 s
          damage += dt * damageRate * 0.25;
          if (p.k === 'S' && damage > 0.8) { fixed += damage > 1.6 ? 2 : 1; damage *= 0.4; }
          if (cyclePos >= 1) { cyclePos -= 1; divisions++; }
        }
        const a = Math.PI / 2 - cyclePos * Math.PI * 2;
        const R = 8.6;
        marker.position.set(Math.cos(a) * R, Math.sin(a) * R, 0.9);
        ckptMarks.forEach(g => { g.visible = ckptOn; });
        const dna = p.k === 'G1' ? '2C' : p.k === 'S' ? '2C → 4C' : '4C';
        cycOut.set(
          `${p.text}\n${(p.h / T * cycleHours).toFixed(1)} h of a ${cycleHours} h cycle · DNA content ${dna}\n` +
          `${blocked ? 'held at a checkpoint while damage is repaired' : 'cycling'}\n` +
          `divisions ${divisions} · lesions carried ${damage.toFixed(1)} · mutations fixed ${fixed}`);
      }
    });

    f3.controls.append(
      slider({ label: 'Cycle length', min: 12, max: 48, step: 1, value: 24, format: v => v + ' h', oninput: v => { cycleHours = v; } }),
      slider({ label: 'DNA damage rate', min: 0, max: 3, step: 0.1, value: 0.5, format: v => v.toFixed(1) + '×', oninput: v => { damageRate = v; } }),
      el('div', { class: 'ctl' }, el('span', { class: 'lab', text: 'Checkpoints' }),
        toggle({ label: 'Enforced (p53 intact)', value: true, onchange: v => { ckptOn = v; } }),
        el('div', { class: 'btn-row' }, button('Reset counters', () => { divisions = 0; damage = 0; fixed = 0; }))));

    w3.append(el('div', { class: 'prose' },
      el('p', { html: 'Switch the checkpoints off and raise the damage rate: mutations accumulate every cycle instead of being repaired during a pause. That is, in miniature, what loss of <em>TP53</em> does — it is the most frequently mutated gene in human cancer, found altered in roughly half of all tumours, precisely because removing the pause converts damage into permanent, heritable change. Cells that cannot repair also cannot cleanly trigger <strong>apoptosis</strong>, the controlled self-destruction that normally removes a cell too damaged to fix.' }),
      el('p', { html: 'One more consequence worth carrying forward: cell type is not a property of the genome. Every cell in your body has essentially the same sequence; a neuron and a hepatocyte differ in which genes they express and which chromatin is open. That stable, self-maintaining pattern of expression is the subject of <a href="#/regulation">Gene regulation</a> and, as a dynamical system, of <a href="#/grn">Regulatory networks</a>.' })));

    /* ================= quiz ================= */
    const s4 = el('section', { class: 'band', style: 'padding-top:0' });
    s4.append(el('div', { class: 'wrap' }, quiz(ctx, [
      {
        q: 'Why can a eukaryote splice its transcripts while a bacterium essentially cannot?',
        options: ['Bacteria lack the enzymes entirely', 'The nuclear envelope separates transcription from translation, so there is a window in which to edit the transcript', 'Bacterial genes have no introns because their genomes are smaller', 'Bacterial ribosomes are too fast'],
        answer: 1,
        why: 'In bacteria, ribosomes load onto a message while RNA polymerase is still making it — anything unspliced would already be translated. Compartmentalisation creates a processing window, and that window is what made introns, alternative splicing and nuclear quality control possible.'
      },
      {
        q: 'A growth factor is applied for two minutes and washed off, yet the target gene stays on for hours. What is the most likely explanation?',
        options: ['The ligand is still bound', 'The signal was amplified by the kinase cascade', 'Positive feedback locked the circuit into a new stable state', 'mRNA is never degraded'],
        answer: 2,
        why: 'Amplification raises the peak but not its duration — a pure cascade decays once the input goes, as you can see with the feedback toggle off. Persistence past the stimulus requires a self-sustaining loop; that is the difference between responding and remembering.'
      },
      {
        q: 'Why does DNA damage become a heritable mutation specifically around S phase?',
        options: ['Because repair enzymes are absent in S phase', 'Because replicating a damaged template writes the error into a new strand, after which it is indistinguishable from the original sequence', 'Because chromosomes are condensed in S phase', 'Because mitochondria divide then'],
        answer: 1,
        why: 'Before replication, the lesion is a chemical anomaly and the complementary strand still carries the correct information, so repair can restore it. Once it has been copied, the new duplex reads as an ordinary base pair and no repair pathway can tell that it was ever wrong. This is why the G1/S checkpoint — and p53 — matter so much.'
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

/* ---------------------------------------------------------------------------
   The showcase scene: an animal cell with the front quarter of its plasma
   membrane cut away. 1 world unit ≈ 0.54 µm, so the 14-unit cell is about
   15 µm across, the nucleus about 6 µm and a mitochondrion about 1 µm wide.
   Ribosomes and receptors are deliberately oversized (see the lede).
   Every anchor the pins hang off is written into `A` as a world position.
--------------------------------------------------------------------------- */
const CELL_R = 14;

/* a partial torus has two open ends; give it rounded caps so it does not read
   as a cut pipe under the reflective probe */
function cappedArc(radius, tube, arc, material, { tubular = 120, radial = 16 } = {}) {
  const g = new THREE.Group();
  g.add(new THREE.Mesh(new THREE.TorusGeometry(radius, tube, radial, tubular, arc), material));
  const cap = new THREE.SphereGeometry(tube, radial, Math.round(radial * 0.7));
  [0, arc].forEach(a => {
    const m = new THREE.Mesh(cap, material);
    m.position.set(Math.cos(a) * radius, Math.sin(a) * radius, 0);
    g.add(m);
  });
  return g;
}

function buildCell(api, A) {
  const S = api.scene;
  S.fog = new THREE.FogExp2(0x070a0e, 0.0075);
  const R = CELL_R;
  const nucC = new THREE.Vector3(-3.2, 0.8, -0.6);
  const NR = 5.4;

  /* ---- plasma membrane: a shell with a quarter wedge removed at the front ---- */
  const membMat = new THREE.MeshPhysicalMaterial({
    color: 0x3f7f9c, roughness: 0.22, metalness: 0.04, transparent: true, opacity: 0.32,
    side: THREE.BackSide, depthWrite: false, envMapIntensity: 1.6
  });
  const memb = new THREE.Mesh(new THREE.SphereGeometry(R, 64, 40, Math.PI * 0.75, Math.PI * 1.5), membMat);
  memb.userData.noShadow = true;
  S.add(memb);
  A.membrane = new THREE.Vector3(0.52, -0.22, 0.56).normalize().multiplyScalar(R - 0.3);

  /* ---- receptors: stalk + head, standing on the membrane, pointing out ---- */
  const recMat = mat(PAL.accent2, { rough: 0.25, metal: 0.05, physical: true, clearcoat: 0.7 });
  const headGeo = new THREE.SphereGeometry(0.46, 18, 14);
  const stalkGeo = new THREE.CapsuleGeometry(0.17, 1.0, 8, 14);
  const gold = Math.PI * (3 - Math.sqrt(5));
  for (let k = 0; k < 24; k++) {
    const y = 1 - (k / 23) * 2;
    const rad = Math.sqrt(Math.max(0, 1 - y * y));
    const th = gold * k;
    const dir = new THREE.Vector3(Math.cos(th) * rad, y, Math.sin(th) * rad);
    if (dir.z > 0.35) continue;                       // inside the cut-away wedge
    const g = new THREE.Group();
    const st = new THREE.Mesh(stalkGeo, recMat);
    const hd = new THREE.Mesh(headGeo, recMat);
    hd.position.y = 0.82;
    g.add(st, hd);
    g.position.copy(dir).multiplyScalar(R - 0.2);
    g.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir);
    S.add(g);
    // the step-5 camera looks at the lower right of the cell: pin the receptor
    // nearest that part of the surface so the badge never lands on empty space
    const want = new THREE.Vector3(0.42, -0.62, 0.52).normalize();
    const score = dir.dot(want);
    if (score > (A._recScore ?? 0.6)) { A._recScore = score; A.receptor = g.position.clone().addScaledVector(dir, 1.3); }
  }
  A.receptor = A.receptor || new THREE.Vector3(R - 0.2, 0, 0);

  /* ---- actin cortex: arcs riding just inside the membrane ---- */
  const corMat = mat(0x8e7a92, { rough: 0.42, metal: 0.03, physical: true, clearcoat: 0.35 });
  const rc = rng(404);
  for (let k = 0; k < 5; k++) {
    const g = cappedArc(R * 0.93, 0.115, Math.PI * (0.45 + rc() * 0.35), corMat, { tubular: 90, radial: 8 });
    g.rotation.set(0.6 + rc() * 1.4, rc() * Math.PI, rc() * Math.PI);
    S.add(g);
  }
  A.cortex = new THREE.Vector3(-R * 0.62, R * 0.64, 1.0);

  /* ---- nucleus ---- */
  const nuc = new THREE.Mesh(new THREE.SphereGeometry(NR, 72, 52),
    new THREE.MeshPhysicalMaterial({
      color: 0x8fb4ff, roughness: 0.18, metalness: 0.02, clearcoat: 1, clearcoatRoughness: 0.18,
      transparent: true, opacity: 0.30, depthWrite: false, envMapIntensity: 1.6
    }));
  nuc.position.copy(nucC);
  nuc.userData.noShadow = true;
  S.add(nuc);
  A.nucleus = nucC.clone().add(new THREE.Vector3(-NR * 0.72, -NR * 0.1, NR * 0.62));

  const nucleolus = new THREE.Mesh(new THREE.SphereGeometry(1.9, 40, 30),
    mat(PAL.accent2, { rough: 0.22, metal: 0.04, physical: true, clearcoat: 0.8 }));
  nucleolus.position.copy(nucC).add(new THREE.Vector3(-1.3, -1.2, 1.1));
  S.add(nucleolus);
  A.nucleolus = nucleolus.position.clone();

  /* chromatin: thick glossy strands, confined to the nucleus */
  const rr = rng(77);
  const chrMat = [mat(0x9ec9ff, { rough: 0.3, metal: 0.04, physical: true, clearcoat: 0.6 }),
  mat(0xc678ff, { rough: 0.3, metal: 0.04, physical: true, clearcoat: 0.6 }),
  mat(0x59e0a8, { rough: 0.3, metal: 0.04, physical: true, clearcoat: 0.6 })];
  for (let k = 0; k < 9; k++) {
    const pts = [];
    let p = new THREE.Vector3((rr() - 0.5) * 5, (rr() - 0.5) * 5, (rr() - 0.5) * 5);
    for (let i = 0; i < 10; i++) {
      pts.push(p.clone());
      p = p.clone().add(new THREE.Vector3((rr() - 0.5) * 3.0, (rr() - 0.5) * 3.0, (rr() - 0.5) * 3.0));
      if (p.length() > NR * 0.78) p.setLength(NR * 0.72);
    }
    const curve = new THREE.CatmullRomCurve3(pts, false, 'centripetal', 0.5);
    const tube = new THREE.Mesh(new THREE.TubeGeometry(curve, 64, 0.26, 10, false), chrMat[k % 3]);
    tube.position.copy(nucC);
    S.add(tube);
  }

  /* nuclear pores, sitting in the envelope */
  const poreGeo = new THREE.TorusGeometry(0.62, 0.22, 12, 28);
  const poreMat = mat(0xdfeeff, { rough: 0.25, metal: 0.06, physical: true, clearcoat: 0.7 });
  for (let k = 0; k < 14; k++) {
    const y = 1 - (k / 13) * 2;
    const rad = Math.sqrt(Math.max(0, 1 - y * y));
    const th = gold * k * 1.7;
    const dir = new THREE.Vector3(Math.cos(th) * rad, y, Math.sin(th) * rad);
    const pore = new THREE.Mesh(poreGeo, poreMat);
    pore.position.copy(nucC).addScaledVector(dir, NR);
    pore.lookAt(nucC);
    S.add(pore);
    if (dir.z > 0.45 && dir.y > 0.2 && !A.pore) A.pore = pore.position.clone();
  }
  A.pore = A.pore || nucC.clone().add(new THREE.Vector3(0, NR * 0.6, NR * 0.8));

  /* ---- rough ER: curved sheets wrapped around the nucleus ---- */
  const erMat = mat(PAL.warn, { rough: 0.24, metal: 0.04, physical: true, clearcoat: 0.75 });
  const ribPts = [];
  for (let k = 0; k < 4; k++) {
    const rad = 6.9 + k * 1.5, arc = Math.PI * (1.0 + k * 0.06);
    const g = cappedArc(rad, 0.55, arc, erMat, { tubular: 110, radial: 14 });
    g.position.copy(nucC).add(new THREE.Vector3(0.9, 0.2, 0.3));
    g.rotation.set(0.34 + k * 0.12, 0.18, -0.55 + k * 0.42);
    S.add(g);
    g.updateMatrixWorld(true);
    // ribosomes studding the sheet
    for (let i = 0; i < 26; i++) {
      const a = (i / 25) * arc;
      const local = new THREE.Vector3(Math.cos(a) * rad, Math.sin(a) * rad, 0)
        .add(new THREE.Vector3(0, 0, (i % 2 ? 1 : -1) * 0.62));
      ribPts.push(g.localToWorld(local));
    }
    if (k === 2) A.er = g.localToWorld(new THREE.Vector3(Math.cos(arc * 0.35) * rad, Math.sin(arc * 0.35) * rad, 0));
  }
  A.ribosome = ribPts[Math.floor(ribPts.length * 0.58)].clone();

  /* free ribosomes in the cytosol */
  const r2 = rng(5);
  const freeRib = [];
  while (freeRib.length < 230) {
    const v = new THREE.Vector3(r2() - 0.5, r2() - 0.5, r2() - 0.5).multiplyScalar(2 * R * 0.94);
    if (v.length() > R * 0.93) continue;
    if (v.distanceTo(nucC) < NR + 0.5) continue;
    freeRib.push(v);
  }
  const allRib = ribPts.concat(freeRib);
  const rib = new THREE.InstancedMesh(new THREE.SphereGeometry(0.19, 10, 8),
    mat(0xc8d4de, { rough: 0.38, metal: 0.04 }), allRib.length);
  const d3 = new THREE.Object3D();
  allRib.forEach((v, i) => { d3.position.copy(v); d3.updateMatrix(); rib.setMatrixAt(i, d3.matrix); });
  rib.instanceMatrix.needsUpdate = true;
  S.add(rib);

  /* ---- Golgi: a stack of curved cisternae ---- */
  const golgiMat = mat(0xc678ff, { rough: 0.22, metal: 0.04, physical: true, clearcoat: 0.8 });
  const golgi = new THREE.Group();
  for (let k = 0; k < 5; k++) {
    const g = cappedArc(2.7 - k * 0.26, 0.34, Math.PI * 1.2, golgiMat, { tubular: 90, radial: 14 });
    g.position.y = k * 0.86;
    g.rotation.x = Math.PI / 2 - 0.22;
    golgi.add(g);
  }
  golgi.position.set(7.2, 1.6, 2.4);
  golgi.rotation.z = -0.3;
  S.add(golgi);
  A.golgi = new THREE.Vector3(7.2, 4.4, 4.0);

  /* vesicles budding off toward the membrane */
  const vesMat = mat(0xe8eef4, { rough: 0.2, metal: 0.05, physical: true, clearcoat: 0.8 });
  [[9.0, 0.2, 2.2], [10.6, -1.4, 1.6], [12.0, -2.8, 0.9], [8.2, 3.6, 2.8]].forEach(p => {
    const m = new THREE.Mesh(new THREE.SphereGeometry(0.52, 20, 16), vesMat);
    m.position.set(...p); S.add(m);
  });

  /* ---- mitochondria ---- */
  const mitoOuter = mat(PAL.accent, { rough: 0.22, metal: 0.05, physical: true, clearcoat: 0.85 });
  mitoOuter.transparent = true; mitoOuter.opacity = 0.62; mitoOuter.depthWrite = false;
  const cristaeMat = mat(0x0f9c80, { rough: 0.35, metal: 0.05, physical: true, clearcoat: 0.5 });
  const mtdnaMat = mat(0xffe9a8, { rough: 0.25, emissive: 0xffc24a, emissiveIntensity: 0.6, physical: true, clearcoat: 0.6 });
  const MITO = [[6.2, -6.6, 1.8, 3.2, 0.5], [-7.8, -7.2, -1.4, 2.4, 1.9], [10.2, -1.6, -2.4, 2.0, 2.6],
  [1.2, 8.6, 1.2, 2.6, 0.9], [-10.0, 4.4, 1.4, 2.2, 2.2]];
  MITO.forEach(([x, y, z, len, rot], i) => {
    const g = new THREE.Group();
    const body = new THREE.Mesh(new THREE.CapsuleGeometry(0.98, len, 14, 28), mitoOuter);
    body.renderOrder = 2;
    g.add(body);
    const nCr = Math.max(3, Math.round(len * 1.3));
    for (let k = 0; k < nCr; k++) {
      const cr = new THREE.Mesh(new THREE.TorusGeometry(0.64, 0.15, 10, 22, Math.PI * 1.5), cristaeMat);
      cr.position.y = (k / (nCr - 1) - 0.5) * len * 0.92;
      cr.rotation.x = Math.PI / 2;
      cr.rotation.y = k * 0.9;
      g.add(cr);
      if (i === 0 && k === 1) A.cristae = new THREE.Vector3(x, y, z).add(new THREE.Vector3(0, 0, 0));
    }
    const dna = new THREE.Mesh(new THREE.TorusGeometry(0.38, 0.09, 10, 26), mtdnaMat);
    dna.rotation.set(0.7, 0.4, 0);
    dna.position.y = len * 0.12;
    g.add(dna);
    g.position.set(x, y, z);
    g.rotation.z = rot; g.rotation.y = i * 0.6;
    S.add(g);
    if (i === 0) {
      A.mito = new THREE.Vector3(x, y, z).add(new THREE.Vector3(1.4, 1.6, 0.6));
      g.updateMatrixWorld(true);
      A.mtdna = dna.getWorldPosition(new THREE.Vector3());
      A.cristae = g.localToWorld(new THREE.Vector3(0, -len * 0.38, 0.7));
    }
  });

  /* ---- cytoskeleton ---- */
  const mtMat = mat(0x92a6b8, { rough: 0.36, metal: 0.04, physical: true, clearcoat: 0.4 });
  const cen = new THREE.Vector3(3.0, 3.4, 1.2);
  const toNuc = nucC.clone().sub(cen).normalize();
  const capGeo = new THREE.SphereGeometry(0.2, 12, 9);
  const rm = rng(1812);
  let mtMid = null;
  for (let k = 0; k < 22; k++) {
    const y = 1 - (k / 21) * 2;
    const rad = Math.sqrt(Math.max(0, 1 - y * y));
    const th = gold * k;
    const dir = new THREE.Vector3(Math.cos(th) * rad, y, Math.sin(th) * rad);
    if (dir.dot(toNuc) > 0.45) continue;                 // would run through the nucleus
    const end = cen.clone().addScaledVector(dir, R * 0.9);
    const mid = cen.clone().addScaledVector(dir, R * 0.45)
      .add(new THREE.Vector3(rm() - 0.5, rm() - 0.5, rm() - 0.5).multiplyScalar(2.2));
    const curve = new THREE.CatmullRomCurve3([cen.clone(), mid, end]);
    const tube = new THREE.Mesh(new THREE.TubeGeometry(curve, 26, 0.15, 9, false), mtMat);
    S.add(tube);
    const cp = new THREE.Mesh(capGeo, mtMat); cp.position.copy(end); S.add(cp);
    if (!mtMid && dir.y > 0.3 && dir.z > 0) mtMid = curve.getPointAt(0.55);
  }
  A.microtubule = mtMid || cen.clone().add(new THREE.Vector3(0, 6, 0));
  const centro = new THREE.Group();
  [[0, 0, 0, 0], [0.9, 0.3, 0.2, Math.PI / 2]].forEach(([x, y, z, rx]) => {
    const b = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.42, 1.2, 18, 1, false),
      mat(0xffd166, { rough: 0.25, metal: 0.08, physical: true, clearcoat: 0.8 }));
    b.position.set(x, y, z); b.rotation.x = rx;
    centro.add(b);
  });
  centro.position.copy(cen);
  S.add(centro);
  A.centrosome = cen.clone().add(new THREE.Vector3(0, -0.9, 0.9));

  const sh = contactShadow(R * 1.9, { opacity: 0.4 });
  sh.position.y = -R * 1.12;
  S.add(sh);

  fitView(api, R * 2.05, R * 2.2, 1.0);
}
