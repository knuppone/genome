import {
  el, fig, makeViewer, fitView, slider, segmented, toggle, button, readout,
  canvas2d, quiz, mat, label, rng, PAL, THREE
} from '../kit.js';

const N = 90;                      // monomers; think of each as ~10 kb
const _d = new THREE.Vector3(), _up = new THREE.Vector3(0, 1, 0);
const KB_PER_BEAD = 10;
/* CTCF sites: index along the chain and motif orientation (+1 points right) */
const CTCF0 = [
  { i: 14, dir: +1 }, { i: 38, dir: -1 },
  { i: 46, dir: +1 }, { i: 74, dir: -1 }
];

export default {
  title: '3D genome',
  lede: 'Two metres of DNA folded into a nucleus is not a tangle. It is organised into loops and domains that decide which enhancer can reach which promoter — an architecture built, remarkably, by motor proteins that reel chromatin through a ring.',
  questions: ['What makes a TAD?', 'Why do CTCF sites have to point at each other?', 'What does a Hi-C map actually measure?', 'What happens when a boundary is deleted?'],

  async render(root, ctx) {
    /* ===================== 1. loop extrusion ===================== */
    const s1 = el('section', { class: 'band' });
    const w1 = el('div', { class: 'wrap' });
    s1.append(w1);
    w1.append(el('div', { class: 'prose' },
      el('h2', { text: 'A motor that makes loops' }),
      el('p', { html: '<strong>Cohesin</strong> is a ring-shaped complex that grabs chromatin and reels it through itself, extruding a progressively larger loop at roughly 0.5–1 kb per second until something stops it or it falls off, typically after ten to twenty minutes. Nothing about this is sequence-specific. What <em>is</em> sequence-specific is the stop signal: <strong>CTCF</strong>, a protein that binds a long, information-rich motif and blocks extrusion — but only from one side. Its motif has a direction, and cohesin is halted by a CTCF whose motif faces the oncoming ring.' }),
      el('p', { html: 'That single asymmetry explains the dominant feature of every Hi-C map: loops form between <strong>convergent</strong> CTCF pairs, where the two motifs point towards each other, and almost never between divergent pairs. Invert one motif with CRISPR and the loop disappears. The regions enclosed by frequent loops appear in contact maps as squares of elevated interaction called <strong>TADs</strong> (topologically associating domains), typically a few hundred kilobases across.' })));

    const f1 = fig({
      title: 'Loop extrusion, and the contact map it produces',
      hint: 'drag to orbit · flip a CTCF motif and watch the map change',
      legend: [['#7aa2ff', 'chromatin'], [PAL.accent, 'CTCF →'], [PAL.accent2, 'CTCF ←'], ['#ffb02e', 'cohesin ring'], ['#ffffff', 'loop anchor']],
      note: 'A toy polymer: 90 beads (~10 kb each) with bond, soft-repulsion and confinement forces, plus cohesin rings that extrude until blocked by a CTCF facing them. The contact map below is accumulated live from these 3D coordinates — it is the output of this simulation, not measured Hi-C data, though the features it produces — domains and corner dots — are the same kinds of features real maps show.'
    });
    w1.append(f1.root);

    const sim = {
      pos: [], vel: [], ctcf: CTCF0.map(c => ({ ...c, on: true })),
      cohesins: [], speed: 1.2, nCohesin: 4, strength: 0.9,
      contacts: new Float32Array(N * N), frames: 0, acc: 0
    };
    let beads = [], links = [], rings = [], ctcfMarks = [];
    const out1 = readout();
    f1.stage.append(el('div', { class: 'overlay' }, out1));

    const r0 = rng(31);
    function initChain() {
      sim.pos = []; sim.vel = [];
      for (let i = 0; i < N; i++) {
        sim.pos.push(new THREE.Vector3(
          (i - N / 2) * 0.55 + (r0() - 0.5) * 0.4,
          Math.sin(i * 0.4) * 3 + (r0() - 0.5) * 0.6,
          Math.cos(i * 0.33) * 3 + (r0() - 0.5) * 0.6));
        sim.vel.push(new THREE.Vector3());
      }
    }
    function spawnCohesin() {
      const i = Math.floor(r0() * (N - 2)) + 1;
      return { l: i, r: i + 1, life: 10 + r0() * 14, lStuck: false, rStuck: false };
    }
    function blocked(idx, dir) {
      // a leftward-moving anchor is stopped by a '+1' (right-facing) motif,
      // a rightward-moving anchor by a '-1' (left-facing) motif — the convergent rule
      const site = sim.ctcf.find(c => c.on && c.i === idx);
      if (!site) return false;
      if (dir === -1 && site.dir === +1) return r0() < sim.strength;
      if (dir === +1 && site.dir === -1) return r0() < sim.strength;
      return false;
    }

    initChain();
    for (let k = 0; k < 8; k++) sim.cohesins.push(spawnCohesin());

    makeViewer(ctx, f1.stage, {
      camera: [0, 0, 60], minDistance: 12, maxDistance: 240, autoRotate: true, autoRotateSpeed: 0.3,
      dof: { aperture: 0.00024, maxblur: 0.003 },
      build(api) {
        api.scene.fog = new THREE.FogExp2(0x070a0e, 0.0065);
        const bg = new THREE.SphereGeometry(0.62, 12, 9);
        const chromMat = mat(0x7aa2ff, { rough: 0.26, metal: 0.05, physical: true, clearcoat: 0.7 });
        // bead + rod between consecutive beads, so the chain reads as one
        // continuous fibre instead of a string of separate balls
        const rodGeo = new THREE.CylinderGeometry(0.52, 0.52, 1, 10, 1, true);
        for (let i = 0; i < N; i++) {
          const m = new THREE.Mesh(bg, chromMat);
          m.position.copy(sim.pos[i]);
          m.userData.i = i;
          api.scene.add(m); beads.push(m);
          if (i) { const r = new THREE.Mesh(rodGeo, chromMat); api.scene.add(r); links.push(r); }
        }
        const ringGeo = new THREE.TorusGeometry(1.7, 0.36, 14, 40);
        for (let k = 0; k < 8; k++) {
          const m = new THREE.Mesh(ringGeo, mat(0xffb02e, { rough: 0.2, metal: 0.06, physical: true, clearcoat: 0.85 }));
          m.visible = false;
          api.scene.add(m); rings.push(m);
        }
        const coneGeo = new THREE.ConeGeometry(0.78, 2.1, 22);
        sim.ctcf.forEach((c, k) => {
          const m = new THREE.Mesh(coneGeo, mat(c.dir > 0 ? PAL.accent : PAL.accent2,
            { rough: 0.18, metal: 0.06, physical: true, clearcoat: 0.85 }));
          m.userData.k = k;
          api.scene.add(m); ctcfMarks.push(m);
        });
        api.hover(() => beads.concat(ctcfMarks), hit => {
          const d = hit.object.userData;
          if (d.k !== undefined) {
            const c = sim.ctcf[d.k];
            return `CTCF site ${d.k + 1}\nposition ${(c.i * KB_PER_BEAD / 1000).toFixed(2)} Mb\nmotif points ${c.dir > 0 ? 'right →' : '← left'}\n${c.on ? 'bound' : 'deleted'}`;
          }
          return `bead ${d.i + 1} ≈ ${(d.i * KB_PER_BEAD / 1000).toFixed(2)} Mb`;
        });
        fitView(api, 22, 34, 1.02);
      },
      tick(api, dt) {
        step(dt);
        beads.forEach((b, i) => b.position.copy(sim.pos[i]));
        for (let i = 0; i < links.length; i++) {
          const a = sim.pos[i], b = sim.pos[i + 1];
          _d.subVectors(b, a);
          const len = Math.max(0.001, _d.length());
          links[i].position.copy(a).add(b).multiplyScalar(0.5);
          links[i].quaternion.setFromUnitVectors(_up, _d.divideScalar(len));
          links[i].scale.set(1, len, 1);
        }
        // cohesin rings
        rings.forEach((m, k) => {
          const c = sim.cohesins[k];
          if (!c || k >= sim.nCohesin) { m.visible = false; return; }
          m.visible = true;
          const a = sim.pos[c.l], b = sim.pos[c.r];
          m.position.copy(a).add(b).multiplyScalar(0.5);
          m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), new THREE.Vector3().subVectors(b, a).normalize());
        });
        sim.ctcf.forEach((c, k) => {
          const m = ctcfMarks[k];
          m.visible = c.on;
          m.position.copy(sim.pos[c.i]).add(new THREE.Vector3(0, 1.9, 0));
          m.rotation.z = c.dir > 0 ? -Math.PI / 2 : Math.PI / 2;
          m.material.color.setHex(c.dir > 0 ? 0x2ee6c2 : 0xff4fa3);
        });
        sim.frames++;
        if (sim.frames % 12 === 0) map.render();
        const loops = sim.cohesins.slice(0, sim.nCohesin)
          .map(c => (c.r - c.l) * KB_PER_BEAD).sort((a, b) => b - a);
        out1.set(`cohesins: ${sim.nCohesin} · extrusion ${(sim.speed * KB_PER_BEAD).toFixed(0)} kb/s (model time)\n` +
          `loop sizes: ${loops.map(v => v >= 1000 ? (v / 1000).toFixed(2) + ' Mb' : v + ' kb').join(', ')}\n` +
          `contacts accumulated: ${(sim.totalContacts || 0).toLocaleString()}`);
      }
    });

    function step(dt) {
      // --- extrusion ---
      sim.acc += dt * sim.speed * 6;
      while (sim.acc > 1) {
        sim.acc -= 1;
        for (let k = 0; k < sim.nCohesin; k++) {
          const c = sim.cohesins[k];
          c.life -= 0.12;
          if (c.life <= 0) { sim.cohesins[k] = spawnCohesin(); continue; }
          if (!c.lStuck && c.l > 0) { if (blocked(c.l - 1, -1)) c.lStuck = true; else c.l--; }
          if (!c.rStuck && c.r < N - 1) { if (blocked(c.r + 1, +1)) c.rStuck = true; else c.r++; }
        }
      }
      // --- polymer forces ---
      const f = sim.pos.map(() => new THREE.Vector3());
      const d = new THREE.Vector3();
      for (let i = 0; i < N - 1; i++) {
        d.subVectors(sim.pos[i + 1], sim.pos[i]);
        const len = Math.max(0.01, d.length());
        d.multiplyScalar((len - 1.35) / len * 1.4);
        f[i].add(d); f[i + 1].sub(d);
      }
      for (let i = 0; i < N; i++) {
        for (let j = i + 2; j < N; j++) {
          d.subVectors(sim.pos[j], sim.pos[i]);
          const len2 = d.lengthSq();
          if (len2 < 2.56 && len2 > 1e-4) {
            d.multiplyScalar(-(1.6 - Math.sqrt(len2)) / Math.sqrt(len2) * 0.8);
            f[i].add(d); f[j].sub(d);
          }
        }
        f[i].addScaledVector(sim.pos[i], -0.006);        // nuclear confinement
      }
      for (let k = 0; k < sim.nCohesin; k++) {
        const c = sim.cohesins[k];
        d.subVectors(sim.pos[c.r], sim.pos[c.l]);
        const len = Math.max(0.01, d.length());
        d.multiplyScalar((len - 1.2) / len * 1.6);
        f[c.l].add(d); f[c.r].sub(d);
      }
      for (let i = 0; i < N; i++) {
        sim.vel[i].addScaledVector(f[i], dt * 9).multiplyScalar(0.82);
        sim.pos[i].addScaledVector(sim.vel[i], dt * 9);
      }
      // --- accumulate contacts (every other step: the map only needs the ratio,
      //     and the O(N^2) scan is the most expensive thing in this figure) ---
      sim.tick = (sim.tick || 0) + 1;
      if (sim.tick % 2) return;
      let tot = sim.totalContacts || 0;
      for (let i = 0; i < N; i++) {
        for (let j = i + 1; j < N; j++) {
          if (sim.pos[i].distanceToSquared(sim.pos[j]) < 4.0) { sim.contacts[i * N + j] += 2; tot += 2; }
        }
      }
      sim.totalContacts = tot;
    }

    f1.controls.append(
      slider({ label: 'Extrusion speed', min: 0, max: 3, step: 0.05, value: 1.2, format: v => v.toFixed(2) + '×', oninput: v => { sim.speed = v; } }),
      slider({ label: 'Cohesin molecules', min: 0, max: 8, step: 1, value: 4, format: v => v, oninput: v => { sim.nCohesin = v; } }),
      slider({ label: 'CTCF strength', min: 0, max: 1, step: 0.01, value: 0.9, format: v => (v * 100).toFixed(0) + '%', oninput: v => { sim.strength = v; } }),
      el('div', { class: 'ctl', style: 'flex:1 1 260px' }, el('span', { class: 'lab', text: 'CTCF boundaries' }),
        el('div', { class: 'btn-row' },
          ...sim.ctcf.map((c, k) => button(`Flip ${k + 1}`, () => { c.dir *= -1; clearMap(); })),
          button('Delete 2', () => { sim.ctcf[1].on = !sim.ctcf[1].on; clearMap(); }),
          button('Clear map', () => clearMap()))));

    function clearMap() { sim.contacts.fill(0); sim.totalContacts = 0; map.render(); }

    /* -------- contact map + distance decay -------- */
    const f2 = fig({
      title: 'The contact map, accumulated live',
      hint: 'squares are TADs · dots at the corners are loops',
      aspect: '2/1',
      note: 'Left: raw contact counts between every pair of beads, log-scaled, in the way a Hi-C matrix is usually plotted — real maps are normalised first, this one is not. Right: contact probability against genomic separation, the P(s) curve — in real data it falls roughly as s⁻¹ to s⁻¹·⁵ over the megabase range, a signature of loop extrusion rather than of an equilibrium polymer.'
    });
    w1.append(f2.root);
    const MONO = "500 11px 'IBM Plex Mono', monospace";
    const map = canvas2d(ctx, f2.stage, (c, w, h) => {
      /* two panels filling the frame: the matrix square on the left with a
         colour ramp under it, the P(s) curve on the right with a log grid */
      const gap = 30, left = 34, top = 24, bot = 68;
      const size = Math.min(h - top - bot, (w - left - gap * 2) * 0.54);
      const x0 = left, y0 = top;
      let max = 1;
      for (let i = 0; i < N * N; i++) if (sim.contacts[i] > max) max = sim.contacts[i];
      const cell = size / N;
      for (let i = 0; i < N; i++) for (let j = i; j < N; j++) {
        // the diagonal is always in contact with itself — draw it hot, as real maps do
        const v = i === j ? 1 : sim.contacts[i * N + j] / max;
        const t = v > 0 ? Math.min(1, Math.log1p(v * 40) / Math.log(41)) : 0;
        c.fillStyle = heat(t);
        c.fillRect(x0 + j * cell, y0 + i * cell, cell + 0.5, cell + 0.5);
        c.fillRect(x0 + i * cell, y0 + j * cell, cell + 0.5, cell + 0.5);
      }
      c.strokeStyle = '#2a3744'; c.lineWidth = 1; c.strokeRect(x0, y0, size, size);
      // CTCF positions: an arrowhead on each axis, pointing the way the motif does
      sim.ctcf.forEach(s => {
        if (!s.on) return;
        const col = s.dir > 0 ? PAL.accent : PAL.accent2;
        const px2 = x0 + s.i * cell, py2 = y0 + s.i * cell;
        c.strokeStyle = col + '33'; c.lineWidth = 1;
        c.beginPath(); c.moveTo(px2, y0); c.lineTo(px2, y0 + size);
        c.moveTo(x0, py2); c.lineTo(x0 + size, py2); c.stroke();
        c.fillStyle = col;
        c.beginPath();
        c.moveTo(px2, y0 + size + 3); c.lineTo(px2 + s.dir * 7, y0 + size + 7);
        c.lineTo(px2, y0 + size + 11); c.fill();
        c.beginPath();
        c.moveTo(x0 - 3, py2); c.lineTo(x0 - 7, py2 + s.dir * 7); c.lineTo(x0 - 11, py2); c.fill();
      });
      c.fillStyle = PAL.ink3; c.font = MONO; c.textAlign = 'left';
      c.fillText('contact frequency, log scale, raw counts', x0, 15);
      c.fillText('0', x0, y0 + size + 24);
      c.textAlign = 'right';
      c.fillText((N * KB_PER_BEAD / 1000).toFixed(1) + ' Mb', x0 + size, y0 + size + 24);
      // colour ramp
      const rw = Math.min(160, size * 0.55), rx = x0 + size / 2 - rw / 2, ry = y0 + size + 30;
      for (let i = 0; i < rw; i++) { c.fillStyle = heat(i / (rw - 1)); c.fillRect(rx + i, ry, 1.5, 7); }
      c.strokeStyle = '#2a3744'; c.strokeRect(rx, ry, rw, 7);
      c.fillStyle = '#5a6b78'; c.textAlign = 'center';
      c.fillText('rare — frequent', rx + rw / 2, ry + 19);

      // ---- P(s) ----
      const px = x0 + size + gap + 26, pw = w - px - gap, ph = size;
      const sums = new Float64Array(N), cnts = new Float64Array(N);
      for (let i = 0; i < N; i++) for (let j = i + 1; j < N; j++) { sums[j - i] += sim.contacts[i * N + j]; cnts[j - i]++; }
      const ps = [];
      for (let s = 1; s < N; s++) if (cnts[s]) ps.push([s, sums[s] / cnts[s]]);
      const maxP = Math.max(1e-9, ...ps.map(p => p[1]));
      const LX = s => px + (Math.log10(s) / Math.log10(N)) * pw;
      const LY = v => y0 + ph - (v <= 0 ? 0 : Math.max(0, (Math.log10(v / maxP) + 3) / 3) * ph);
      // log grid: three decades down, one decade per 1/3 of the height
      c.strokeStyle = '#18212a'; c.lineWidth = 1;
      c.fillStyle = '#5a6b78'; c.font = MONO; c.textAlign = 'right';
      for (let d = 0; d <= 3; d++) {
        const Y = y0 + (d / 3) * ph;
        c.beginPath(); c.moveTo(px, Y); c.lineTo(px + pw, Y); c.stroke();
        c.fillText(d === 0 ? '1' : '10⁻' + d, px - 7, Y + 4);
      }
      c.textAlign = 'center';
      [[1, '10 kb'], [10, '100 kb'], [N - 1, '0.9 Mb']].forEach(([s, lab]) => {
        const X = LX(s);
        c.strokeStyle = '#18212a';
        c.beginPath(); c.moveTo(X, y0); c.lineTo(X, y0 + ph); c.stroke();
        c.fillStyle = '#5a6b78'; c.fillText(lab, Math.min(px + pw - 20, Math.max(px + 20, X)), y0 + ph + 18);
      });
      c.strokeStyle = '#2a3744'; c.strokeRect(px, y0, pw, ph);
      // reference slope s^-1, drawn first so the data sits on top of it
      c.strokeStyle = '#46586a'; c.lineWidth = 1; c.setLineDash([4, 4]);
      c.beginPath();
      for (let s = 1; s < N; s++) { const v = maxP / s; const X = LX(s), Y = LY(v); s === 1 ? c.moveTo(X, Y) : c.lineTo(X, Y); }
      c.stroke(); c.setLineDash([]);
      c.strokeStyle = PAL.accent; c.lineWidth = 2.4; c.lineJoin = 'round'; c.beginPath();
      ps.forEach(([s, v], k) => { const X = LX(s), Y = LY(v); k ? c.lineTo(X, Y) : c.moveTo(X, Y); });
      c.stroke();
      c.fillStyle = PAL.ink3; c.textAlign = 'left'; c.font = MONO;
      c.fillText('P(s) — contact probability vs separation', px - 26, 15);
      c.fillStyle = '#5a6b78';
      c.fillText('dashed: s⁻¹', px + 10, y0 + ph - 12);
      c.textAlign = 'center';
      c.fillText('genomic separation', px + pw / 2, y0 + ph + 34);
    });
    function heat(t) {
      // dark → teal → white, the usual log contact-map ramp in this palette
      const a = [10, 16, 22], b = [46, 230, 194], c2 = [255, 255, 255];
      const mix = (x, y, u) => Math.round(x + (y - x) * u);
      return t < 0.6
        ? `rgb(${mix(a[0], b[0], t / 0.6)},${mix(a[1], b[1], t / 0.6)},${mix(a[2], b[2], t / 0.6)})`
        : `rgb(${mix(b[0], c2[0], (t - 0.6) / 0.4)},${mix(b[1], c2[1], (t - 0.6) / 0.4)},${mix(b[2], c2[2], (t - 0.6) / 0.4)})`;
    }

    w1.append(el('div', { class: 'prose' },
      el('h3', { text: 'Reading a Hi-C map' }),
      el('p', { html: 'Hi-C crosslinks whatever is physically close in the nucleus, cuts, religates and sequences the junctions, then counts how often each pair of genomic positions ends up ligated together. The result is a symmetric matrix whose diagonal is always hot — nearby sequence is nearby in space — and whose structure is everything off that diagonal. Squares along the diagonal are TADs. Bright dots at the corners of squares are loops between convergent CTCF sites. A plaid pattern spanning tens of megabases is the <strong>A/B compartment</strong> split: active, gene-rich chromatin preferentially contacting other active chromatin, and inactive contacting inactive, largely by phase-separation-like affinity rather than by extrusion.' }),
      el('p', { html: 'Crucially, a contact map is a <em>population average over millions of cells</em>, and usually over a population of conformations within each cell. A TAD is not a stable box; it is a statement about probability. Single-cell Hi-C and imaging show that individual cells have highly variable structures, and the crisp square you see in a published map may not exist in any single nucleus.' })));

    /* ===================== 2. boundaries and disease ===================== */
    const s2 = el('section', { class: 'band', style: 'padding-top:0' });
    const w2 = el('div', { class: 'wrap' });
    s2.append(w2);
    w2.append(el('div', { class: 'grid' },
      card('~185 kb', 'median TAD size', 'Thousands of them tile the genome, and they are largely conserved between cell types and even between species — the scaffold is more stable than the activity inside it.'),
      card('0.5–1 kb/s', 'extrusion speed', 'Measured in vitro on single DNA molecules for both cohesin and condensin. A megabase loop takes on the order of 20 minutes to make.'),
      card('~90%', 'loops at convergent CTCF', 'Of loops with a CTCF motif at both anchors, the great majority have the two motifs pointing at each other. The orientation bias is the strongest evidence for the extrusion model; inverting a single motif with CRISPR rewires the local map.'),
      card('46', 'chromosome territories', 'Each chromosome occupies its own region of the nucleus and they barely intermingle; most long-range contacts are within a chromosome, not between them.')),
      el('div', { class: 'prose' },
        el('h3', { text: 'When architecture breaks' }),
        el('p', { html: 'Because a TAD boundary limits which enhancers can reach which promoters, deleting one can be pathogenic without touching a single coding base. The clearest human examples are limb malformations at the <em>EPHA4</em> locus, where boundary deletions let limb enhancers activate <em>IHH</em>, <em>PAX3</em> or <em>WNT6</em>. In cancer, boundary disruption can expose oncogenes such as <em>TAL1</em> or <em>GFI1</em> to strong enhancers — "enhancer hijacking". Press <em>Delete 2</em> in the simulator above and watch the two neighbouring squares merge into one: that merged domain is exactly the condition for hijacking.' }),
        el('p', { html: 'The same logic bounds what a sequence model can know. A model with a one-megabase receptive field, like the one in <em>AlphaGenome</em>, can in principle learn boundary effects; a model that sees only a promoter cannot. Architecture is part of the input.' })));

    /* ===================== 3. territories ===================== */
    const f3 = fig({
      title: 'Chromosome territories and the A/B split',
      hint: 'drag to orbit · switch colouring',
      legend: [[PAL.accent, 'A compartment — active, interior'], [PAL.accent2, 'B compartment — inactive, periphery']],
      note: 'Four model chromosomes drawn as random walks confined to a sphere, each tethered to its own corner of it (deterministic seed). Territory separation and the interior/periphery bias of A and B compartments are real features; the specific paths are generated, not measured.'
    });
    w2.append(f3.root);
    let colorMode = 'territory';
    const CHR_COL = [0x2ee6c2, 0xff4fa3, 0xffb02e, 0x7aa2ff];
    const A_COL = 0x2ee6c2, B_COL = 0xff4fa3;
    let chrTubes = [];                 // {mesh, terr, ab} — two colour attributes each
    let envTex = null;
    makeViewer(ctx, f3.stage, {
      camera: [0, 0, 70], autoRotate: true, autoRotateSpeed: 0.5, minDistance: 20, maxDistance: 200,
      dof: { aperture: 0.00030, maxblur: 0.0034 },
      build(api) {
        api.scene.fog = new THREE.FogExp2(0x070a0e, 0.009);
        const r = rng(77);
        const RAD = 0.62, TUB = 10;
        for (let ch = 0; ch < 4; ch++) {
          // each territory starts from its own corner and stays near it
          const home = new THREE.Vector3(Math.cos(ch * 1.57) * 9.2, Math.sin(ch * 1.57) * 9.2, (ch % 2 ? 1 : -1) * 5);
          let p = home.clone();
          const pts = [];
          for (let i = 0; i < 90; i++) {
            p = p.clone().add(new THREE.Vector3(r() - 0.5, r() - 0.5, r() - 0.5).multiplyScalar(2.9));
            p.lerp(home, 0.055);                                  // territory confinement
            if (p.length() > 16) p.setLength(16);                // nuclear envelope
            pts.push(p.clone());
          }
          const curve = new THREE.CatmullRomCurve3(pts, false, 'centripetal', 0.5);
          const segs = 90 * 5;
          const geo = new THREE.TubeGeometry(curve, segs, RAD, TUB, false);
          // one colour per ring of the tube, so the A/B switch can recolour the
          // chain along its length without rebuilding the geometry
          const ringN = TUB + 1, n = (segs + 1) * ringN;
          const terr = new Float32Array(n * 3), ab = new Float32Array(n * 3);
          const cT = new THREE.Color(CHR_COL[ch]), cA = new THREE.Color(A_COL), cB = new THREE.Color(B_COL);
          for (let i = 0; i <= segs; i++) {
            // B compartment sits against the lamina, A in the interior
            const isA = curve.getPoint(i / segs).length() < 11.5;
            const c = isA ? cA : cB;
            for (let j = 0; j < ringN; j++) {
              const k = (i * ringN + j) * 3;
              terr[k] = cT.r; terr[k + 1] = cT.g; terr[k + 2] = cT.b;
              ab[k] = c.r; ab[k + 1] = c.g; ab[k + 2] = c.b;
            }
          }
          const m = mat(0xffffff, { rough: 0.26, metal: 0.05, physical: true, clearcoat: 0.7 });
          m.vertexColors = true;
          const mesh = new THREE.Mesh(geo, m);
          api.scene.add(mesh);
          // round the two open ends of the tube
          [0, 1].forEach(u => {
            const cap = new THREE.Mesh(new THREE.SphereGeometry(RAD, 12, 9), mat(CHR_COL[ch], { rough: 0.26, metal: 0.05, physical: true, clearcoat: 0.7 }));
            cap.position.copy(curve.getPointAt(u));
            api.scene.add(cap);
            chrTubes.push({ cap, ch });
          });
          chrTubes.push({ mesh, geo, terr: new THREE.BufferAttribute(terr, 3), ab: new THREE.BufferAttribute(ab, 3), ch });
        }
        // the envelope: a perforated grey shell seen from the inside, which is
        // what gives the territories something to sit against
        envTex = poreTexture();
        const env = new THREE.Mesh(new THREE.SphereGeometry(17.5, 72, 48),
          new THREE.MeshPhysicalMaterial({
            color: 0x55606c, map: envTex, roughness: 0.62, metalness: 0.04,
            clearcoat: 0.25, clearcoatRoughness: 0.6, envMapIntensity: 0.55,
            transparent: true, opacity: 0.55, depthWrite: false, side: THREE.BackSide
          }));
        api.scene.add(env);
        repaint();
        fitView(api, 35, 35, 1.02);
      }
    });
    ctx.onCleanup(() => envTex?.dispose());
    function repaint() {
      chrTubes.forEach(t => {
        if (t.mesh) {
          t.geo.setAttribute('color', colorMode === 'territory' ? t.terr : t.ab);
          t.geo.attributes.color.needsUpdate = true;
        } else if (t.cap) {
          t.cap.material.color.setHex(colorMode === 'territory' ? CHR_COL[t.ch] : A_COL);
        }
      });
    }
    f3.controls.append(segmented({
      label: 'Colour by', value: 'territory',
      options: [['territory', 'Chromosome'], ['ab', 'A / B compartment']],
      onchange: v => { colorMode = v; repaint(); }
    }));

    /* ===================== quiz ===================== */
    const s3 = el('section', { class: 'band', style: 'padding-top:0' });
    s3.append(el('div', { class: 'wrap' }, quiz(ctx, [
      {
        q: 'Two CTCF sites 400 kb apart form a strong loop. You invert the motif at the left site. What happens?',
        options: ['The loop gets stronger', 'The loop largely disappears', 'The loop moves 400 kb to the left', 'Nothing — CTCF orientation is not functional'],
        answer: 1,
        why: 'Loops need convergent motifs. Inverting one makes the pair divergent, so cohesin is no longer halted there and slides past. This experiment has been done repeatedly with CRISPR and is the strongest single piece of evidence for the extrusion model.'
      },
      {
        q: 'What does a bright square on the diagonal of a Hi-C map tell you?',
        options: ['Those sequences are identical', 'That region contacts itself more often than it contacts its neighbours — a domain', 'That region is transcribed at a high rate', 'That region has been duplicated'],
        answer: 1,
        why: 'It is a statement about contact probability averaged over millions of cells, not about sequence or activity. Transcription correlates with compartment, but a TAD boundary can separate two equally active regions, and single cells vary enormously around the average.'
      },
      {
        q: 'A patient has a non-coding deletion that removes a TAD boundary. Why might that cause disease?',
        options: ['It deletes a gene', 'It changes the reading frame of nearby genes', 'It allows an enhancer to activate a gene it was previously insulated from', 'It prevents DNA replication'],
        answer: 2,
        why: 'Enhancer hijacking. Boundary deletions at the EPHA4 locus cause limb malformations by exposing IHH, PAX3 or WNT6 to limb enhancers. This is why whole-genome sequencing plus architecture maps can explain cases that exome sequencing cannot.'
      }
    ])));

    root.append(s1, s2, s3);
  }
};

/* the nuclear envelope, as a texture: at this scale drawn pores read the same
   as modelled ones and cost nothing */
function poreTexture() {
  const cv = document.createElement('canvas');
  cv.width = 1024; cv.height = 512;
  const c = cv.getContext('2d');
  c.fillStyle = '#9aa5b1'; c.fillRect(0, 0, 1024, 512);
  const r = rng(515);
  c.fillStyle = '#20262e';
  for (let i = 0; i < 620; i++) {
    const x = r() * 1024, y = r() * 512, rad = 3.6 + r() * 2.0;
    c.beginPath(); c.arc(x, y, rad, 0, Math.PI * 2); c.fill();
  }
  const t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function card(stat, title, body) {
  return el('article', { class: 'card' },
    el('span', { class: 'stat', text: stat }),
    el('h4', { text: title }),
    el('p', { text: body }));
}
