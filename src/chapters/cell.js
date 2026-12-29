import {
  el, fig, makeViewer, fitView, slider, segmented, toggle, button, readout,
  canvas2d, quiz, label, mat, glowSprite, rng,
  PAL, THREE
} from '../kit.js';

export default {
  title: 'The cell around it',
  lede: 'A genome does nothing on its own. It sits inside a compartmentalised, crowded, energy-burning machine with its own clock — and that machine decides which genes are read, where their products go, and when the whole thing divides.',
  questions: ['Why does the nucleus exist?', 'How does an outside signal reach a gene?', 'What sets the pace of a cell?', 'Where do mutations get fixed into a lineage?'],

  async render(root, ctx) {
    /* ================= 1 · compartments ================= */
    const s1 = el('section', { class: 'band' });
    const w1 = el('div', { class: 'wrap' });
    s1.append(w1);
    w1.append(el('div', { class: 'prose' },
      el('h2', { text: 'Compartments buy time, and time buys regulation' }),
      el('p', { html: 'Bacteria translate a message while it is still being transcribed. Eukaryotes cannot: the <strong>nuclear envelope</strong> physically separates transcription from translation, and every transcript has to be capped, spliced, polyadenylated and licensed before a nuclear pore will let it out. That separation is expensive, and it is the reason eukaryotes can do things bacteria cannot — splice out introns, proof-read transcripts, make several proteins from one gene, and hold a transcript in the nucleus as a regulatory decision in its own right.' }),
      el('p', { html: 'Beyond the nucleus, location is destiny. A ribosome that begins translating a protein carrying a <strong>signal peptide</strong> is pulled to the endoplasmic reticulum and finishes synthesis into the ER lumen; that protein is then on the secretory path, through the Golgi, into a vesicle, and out. A protein without that tag stays in the cytosol. <strong>Mitochondria</strong> carry their own 16.6 kb circular genome encoding 13 proteins, 22 tRNAs and 2 rRNAs — the rest of their ~1 100 proteins are encoded in the nucleus and imported — and they are inherited only from the mother, which is why mitochondrial variants trace maternal lineages.' })));

    const f1 = fig({
      title: 'A cell in cross-section',
      hint: 'orbit · hover a structure · follow a protein',
      legend: [
        ['#7aa2ff', 'nucleus'], [PAL.accent2, 'nucleolus'], [PAL.warn, 'endoplasmic reticulum'],
        ['#c678ff', 'Golgi'], [PAL.accent, 'mitochondria'], ['#e8eef4', 'ribosomes / vesicles']
      ],
      note: 'Compartment sizes are roughly to scale for a ~15 µm animal cell with a ~6 µm nucleus and ~1 µm mitochondria. Ribosomes are drawn about six times too large — at true scale (25–30 nm) they would be barely visible, and there would be a few million of them. The cell is cut open so you can see inside.'
    });
    w1.append(f1.root);

    const cellOut = readout();
    f1.stage.append(el('div', { class: 'overlay' }, cellOut));

    const STEPS = [
      [0.00, 'In the nucleus: the gene is transcribed and the transcript is spliced and capped.'],
      [0.14, 'Through a nuclear pore — about 3 000 per nucleus, each passing hundreds of molecules a second.'],
      [0.30, 'In the cytosol: a ribosome binds the 5′ cap and starts translating.'],
      [0.46, 'A signal peptide emerges — the ribosome is docked onto the ER membrane.'],
      [0.62, 'Folded and glycosylated in the ER lumen, then packaged into a vesicle.'],
      [0.78, 'Through the Golgi stack: sorted, further modified, addressed.'],
      [0.92, 'Fused with the plasma membrane — secreted, about an hour after transcription began.']
    ];
    let follow = true, tripT = 0, tripSpeed = 0.09;
    let traveller = null, path = null, pickables = [];

    makeViewer(ctx, f1.stage, {
      camera: [0, 6, 40], autoRotate: false,
      build(api) {
        const R = 14;
        // plasma membrane, cut open towards the camera
        const memb = new THREE.Mesh(
          new THREE.SphereGeometry(R, 48, 32),
          new THREE.MeshStandardMaterial({
            color: 0x2b6f8f, roughness: 0.6, transparent: true, opacity: 0.3,
            side: THREE.BackSide, depthWrite: false
          }));
        memb.userData.info = 'Plasma membrane\na 4 nm lipid bilayer studded with receptors,\ntransporters and adhesion molecules';
        api.scene.add(memb); pickables.push(memb);
        const rim = new THREE.Mesh(new THREE.TorusGeometry(R, 0.12, 8, 120), mat('#2b6f8f', { rough: 0.5 }));
        rim.rotation.x = Math.PI / 2; api.scene.add(rim);

        // nucleus
        const nuc = new THREE.Mesh(new THREE.SphereGeometry(5.4, 40, 28),
          new THREE.MeshStandardMaterial({ color: 0x7aa2ff, roughness: 0.5, transparent: true, opacity: 0.22, depthWrite: false }));
        nuc.position.set(-3.2, 0.6, 0);
        nuc.userData.info = 'Nucleus — about 6 µm across\n2 m of DNA in 46 chromosomes\ntranscription, splicing, replication and repair\nhappen here — translation does not';
        api.scene.add(nuc); pickables.push(nuc);
        const nucleolus = new THREE.Mesh(new THREE.SphereGeometry(1.7, 24, 18), mat(PAL.accent2, { rough: 0.45, transparent: true, opacity: 0.75 }));
        nucleolus.position.set(-4.4, -0.6, 0.8);
        nucleolus.userData.info = 'Nucleolus\nwhere rRNA is transcribed and ribosomes\nare assembled — the busiest transcription\nsite in the cell';
        api.scene.add(nucleolus); pickables.push(nucleolus);

        // chromatin hints
        const rr = rng(77);
        for (let k = 0; k < 7; k++) {
          const pts = [];
          let p = new THREE.Vector3((rr() - 0.5) * 5, (rr() - 0.5) * 5, (rr() - 0.5) * 5);
          for (let i = 0; i < 9; i++) {
            pts.push(p.clone());
            p = p.clone().add(new THREE.Vector3((rr() - 0.5) * 2.6, (rr() - 0.5) * 2.6, (rr() - 0.5) * 2.6));
            if (p.length() > 4.3) p.setLength(4.0);
          }
          const tube = new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 40, 0.1, 6, false),
            mat(k % 3 ? '#9fb8ff' : PAL.accent3, { rough: 0.6, transparent: true, opacity: 0.8 }));
          tube.position.copy(nuc.position);
          api.scene.add(tube);
        }
        // nuclear pores
        const poreGeo = new THREE.TorusGeometry(0.42, 0.14, 8, 16);
        for (let k = 0; k < 10; k++) {
          const a = k / 10 * Math.PI * 2, b = (k % 3 - 1) * 0.7;
          const dir = new THREE.Vector3(Math.cos(a) * Math.cos(b), Math.sin(b), Math.sin(a) * Math.cos(b));
          const pore = new THREE.Mesh(poreGeo, mat('#cfe6ff', { rough: 0.4 }));
          pore.position.copy(nuc.position).add(dir.clone().multiplyScalar(5.4));
          pore.lookAt(nuc.position);
          pore.userData.info = 'Nuclear pore complex\n~1 000 proteins, ~120 MDa\nmRNA leaves here, transcription factors enter';
          api.scene.add(pore); pickables.push(pore);
        }

        // rough ER: curved sheets around the nucleus
        const erMat = mat(PAL.warn, { rough: 0.5, transparent: true, opacity: 0.92 });
        for (let k = 0; k < 3; k++) {
          const er = new THREE.Mesh(new THREE.TorusGeometry(6.8 + k * 1.3, 0.34, 8, 90, Math.PI * 1.1), erMat);
          er.position.set(-2.4, 0.4, 0);
          er.rotation.set(0.35 + k * 0.1, 0.2, -0.5 + k * 0.45);
          er.userData.info = 'Rough endoplasmic reticulum\nribosome-studded sheets; proteins with a signal\npeptide are translated straight into the lumen';
          api.scene.add(er); pickables.push(er);
        }
        // Golgi stack
        const golgi = new THREE.Group();
        for (let k = 0; k < 5; k++) {
          const disc = new THREE.Mesh(new THREE.TorusGeometry(2.3 - k * 0.22, 0.26, 8, 50, Math.PI * 1.25),
            mat('#c678ff', { rough: 0.5 }));
          disc.position.y = k * 0.62;
          disc.rotation.x = Math.PI / 2 - 0.25;
          golgi.add(disc);
        }
        golgi.position.set(6.4, 1.4, 1.2);
        golgi.rotation.z = -0.3;
        golgi.userData.info = 'Golgi apparatus\nsorting and glycosylation; cis face receives\nfrom the ER, trans face ships out';
        golgi.children.forEach(c => { c.userData.info = golgi.userData.info; pickables.push(c); });
        api.scene.add(golgi);

        // mitochondria
        const mitoPos = [[5.5, -6.2, 1], [-7.5, -7.0, -2], [9.2, -2.0, -3], [1.5, 8.2, 1.5], [-9.5, 5.2, 2]];
        mitoPos.forEach((p, i) => {
          const m = new THREE.Mesh(new THREE.CapsuleGeometry(0.72, 2.0 + (i % 3) * 0.6, 8, 16),
            mat(PAL.accent, { rough: 0.45 }));
          m.position.set(...p);
          m.rotation.z = i * 1.1; m.rotation.y = i * 0.6;
          m.userData.info = 'Mitochondrion\nits own 16.6 kb circular genome (13 proteins),\nmaternally inherited; makes most of the cell\'s ATP';
          api.scene.add(m); pickables.push(m);
        });

        // free ribosomes
        const rib = new THREE.InstancedMesh(new THREE.SphereGeometry(0.16, 8, 6), mat('#8fa0ad', { rough: 0.6 }), 150);
        const d = new THREE.Object3D(), r2 = rng(5);
        let placed = 0;
        while (placed < 150) {
          const v = new THREE.Vector3((r2() - 0.5) * 2, (r2() - 0.5) * 2, (r2() - 0.5) * 2).multiplyScalar(R * 0.95);
          if (v.length() > R * 0.96) continue;
          if (v.distanceTo(nuc.position) < 5.8) continue;
          d.position.copy(v); d.updateMatrix(); rib.setMatrixAt(placed++, d.matrix);
        }
        rib.instanceMatrix.needsUpdate = true;
        api.scene.add(rib);

        // labels
        const L = (t, x, y, z, c = PAL.ink2) => { const s = label(t, { color: c, size: 1.2 }); s.position.set(x, y, z); api.scene.add(s); };
        L('nucleus', -3.4, 6.5, 2.5, '#9fb8ff');
        L('nucleolus', -8.4, -3.2, 2.5, PAL.accent2);
        L('rough ER', -11.4, 4.6, 2.5, PAL.warn);
        L('Golgi', 9.4, 5.0, 2.5, '#c678ff');
        L('mitochondria', 6.4, -8.6, 2.5, PAL.accent);
        L('plasma membrane', 0, -15.6, 0);

        // the secretory path
        path = new THREE.CatmullRomCurve3([
          new THREE.Vector3(-4.5, 1.2, 1.5),
          new THREE.Vector3(-3.0, 4.2, 3.2),
          new THREE.Vector3(0.2, 4.4, 3.6),
          new THREE.Vector3(2.4, 2.4, 3.0),
          new THREE.Vector3(4.2, 3.0, 2.2),
          new THREE.Vector3(6.2, 3.4, 1.6),
          new THREE.Vector3(8.0, 1.0, 1.0),
          new THREE.Vector3(10.6, -1.6, 0.6),
          new THREE.Vector3(12.9, -3.6, 0.2)
        ]);
        const line = new THREE.Mesh(new THREE.TubeGeometry(path, 90, 0.05, 6, false),
          mat('#e8eef4', { rough: 0.9, transparent: true, opacity: 0.3 }));
        line.name = 'path';
        api.scene.add(line);
        traveller = new THREE.Group();
        const core = new THREE.Mesh(new THREE.SphereGeometry(0.46, 16, 12), mat(PAL.accent, { rough: 0.25 }));
        traveller.add(core, glowSprite(PAL.accent, 2.6));
        api.scene.add(traveller);

        api.hover(() => pickables, hit => hit.object.userData?.info || null);
        fitView(api, 34, 36);
        api.camera.position.set(2, 5, api.camera.position.z);
        api.controls.target.set(1, 0, 0);
        api.controls.update();
        api.setHome();
      },
      tick(api, dt) {
        if (!traveller || !path) return;
        if (follow) tripT = (tripT + dt * tripSpeed) % 1;
        traveller.visible = follow;
        api.scene.getObjectByName('path').visible = follow;
        if (follow) {
          traveller.position.copy(path.getPointAt(tripT));
          let step = STEPS[0];
          for (const s of STEPS) if (tripT >= s[0]) step = s;
          cellOut.set(`following one protein\n${step[1]}`);
        }
      }
    });

    f1.controls.append(
      el('div', { class: 'ctl' }, el('span', { class: 'lab', text: 'Secretory path' }),
        toggle({ label: 'Follow a protein', value: true, onchange: v => { follow = v; if (!v) cellOut.set('hover any structure for what it does'); } })),
      slider({ label: 'Journey speed', min: 0.02, max: 0.3, step: 0.01, value: 0.09, format: v => v.toFixed(2), oninput: v => { tripSpeed = v; } }));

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
      const pad = { l: 44, r: 16, t: 26, b: 34 };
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
      c.fillStyle = PAL.ink3; c.font = "500 11px 'IBM Plex Mono', monospace"; c.textAlign = 'left';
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
        PHASES.forEach(p => {
          const sweep = (p.h / T) * Math.PI * 2;
          const arc = new THREE.Mesh(new THREE.TorusGeometry(R, 0.72, 12, 90, sweep), mat(p.col, { rough: 0.45 }));
          arc.rotation.z = a0 - sweep;
          api.scene.add(arc); arcs.push(arc);
          const mid = a0 - sweep / 2;
          const lab = label(p.k, { color: p.col, size: 1.5 });
          lab.position.set(Math.cos(mid) * (R + 3.0), Math.sin(mid) * (R + 3.0), 0);
          api.scene.add(lab);
          a0 -= sweep;
        });
        // checkpoints at the G1/S and G2/M boundaries and mid-M
        let acc = 0;
        PHASES.forEach((p, i) => {
          acc += p.h / T;
          if (i === 0 || i === 2) {
            const a = Math.PI / 2 - acc * Math.PI * 2;
            const g = new THREE.Mesh(new THREE.BoxGeometry(0.4, 2.6, 1.4), mat('#e8eef4', { rough: 0.3 }));
            g.position.set(Math.cos(a) * R, Math.sin(a) * R, 0);
            g.rotation.z = a - Math.PI / 2;
            g.userData.name = i === 0 ? 'G1/S checkpoint' : 'G2/M checkpoint';
            api.scene.add(g); ckptMarks.push(g);
          }
        });
        marker = new THREE.Group();
        marker.add(new THREE.Mesh(new THREE.SphereGeometry(1.15, 20, 16), mat('#e8eef4', { rough: 0.3 })), glowSprite(PAL.accent, 4.5));
        api.scene.add(marker);
        const centre = label('one cell cycle', { color: PAL.ink3, size: 1.25 });
        centre.position.set(0, 0, 0);
        api.scene.add(centre);
        fitView(api, 2 * R + 8, 2 * R + 10);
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
        marker.position.set(Math.cos(a) * R, Math.sin(a) * R, 0.6);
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
