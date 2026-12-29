import {
  el, fig, makeViewer, slider, segmented, toggle, button, readout, canvas2d, quiz,
  cleanSeq, revComp, gcContent, fitView, showcase, PAL, BASE_COLOR, THREE
} from '../kit.js';
import { buildHelix, grooveRibbons, backbonePoint, basePoint, B_DNA } from '../lib/helix.js';

const DEFAULT_SEQ = 'ATGGCGCATTAGCCGTTAGCATCGGATCCGTAACG';

/* ---------------------------------------------------------------------------
   Opening showcase: one stretch of B-DNA, looked at five ways.

   Everything the pins point at is a position the model is actually built from —
   backbonePoint / basePoint are the same functions buildHelix uses to place the
   phosphates and the bases, so a pin lands on the atom it names.
--------------------------------------------------------------------------- */
const SC_SEQ = 'ATGGCGCATTAGCCGTTAGCATCG';      // 24 bp of idealised B-form
const SCO = { ...B_DNA };
const SC_N = SC_SEQ.length;
const SC_H = (SC_N - 1) * SCO.rise;             // model height in world units
const yOf = i => i * SCO.rise - SC_H / 2;       // local y after centring

/* a camera that looks square-on at the long axis of base pair i */
function pairCam(i, dist, azimuth = 0, lift = 0) {
  const p1 = backbonePoint(THREE, i, 0, SCO), p2 = backbonePoint(THREE, i, 1, SCO);
  const across = p2.clone().sub(p1).setY(0).normalize();
  const eye = new THREE.Vector3().crossVectors(new THREE.Vector3(0, 1, 0), across)
    .multiplyScalar(dist).applyAxisAngle(new THREE.Vector3(0, 1, 0), THREE.MathUtils.degToRad(azimuth));
  return [eye.x, yOf(i) + lift, eye.z];
}
/* a point on the groove ribbon of the given face, at base-pair height i */
function groovePoint(i, face) {
  const a = THREE.MathUtils.degToRad(i * SCO.twist + SCO.minorOffset / 2 + (face === 'major' ? 180 : 0));
  return new THREE.Vector3(Math.cos(a) * (SCO.radius + 0.9), i * SCO.rise, Math.sin(a) * (SCO.radius + 0.9));
}

export default {
  title: 'The double helix',
  lede: 'Before any of the biology makes sense, you need the object itself: a long, directional, double-stranded polymer whose shape is as informative as its sequence. Everything later — transcription, packing, CRISPR, AlphaFold — is machinery acting on this geometry.',
  questions: ['Why two strands?', 'Why is the code written in four letters?', 'What does a protein actually touch?', 'Why does GC content change the physics?'],

  async render(root, ctx) {
    /* ====================== 0. showcase: the object ======================= */
    {
      let hero = null, grooveHero = null;
      const at = v => () => hero.localToWorld(v.clone());
      const sideCam = pairCam(12, 38);
      const grooveCam = pairCam(6, 35);
      const outsideCam = pairCam(4, 21);

      const sc = showcase(ctx, {
        kicker: 'The object itself',
        title: 'Twenty-four base pairs of B-DNA',
        lede: 'One short stretch of double helix, drawn to scale: 3.4 Å of rise per base pair, about 10.5 pairs per turn, 20 Å across. Scroll to look at it five ways.',
        viewer: {
          camera: [sideCam[0], 0, sideCam[2]], target: [0, 0, 0],
          minDistance: 7, maxDistance: 120,
          dof: { aperture: 0.00026, maxblur: 0.0032 }, bloom: { strength: 0.2, threshold: 1.25 },
          build(api) {
            hero = buildHelix(THREE, SC_SEQ, { ...SCO, style: 'ball', detail: 'hero', labels: false });
            api.scene.add(hero);
            grooveHero = grooveRibbons(THREE, SC_N, { ...SCO, detail: 'hero', opacity: 0.26, ribbonRadius: 0.95 });
            grooveHero.position.y = hero.position.y;
            grooveHero.visible = false;
            api.scene.add(grooveHero);
            api.scene.fog = new THREE.FogExp2(0x070a0e, 0.009);
            fitView(api, SC_H + 3, SCO.radius * 2.6, 1.02);
          }
        },
        steps: [
          {
            title: 'Two chains, running opposite ways',
            body: 'Each strand is a chain of nucleotides — phosphate, sugar, base — linked 5′ carbon to 3′ carbon, which gives it a direction. The two strands run <strong>antiparallel</strong>: one reads 5′→3′ upward, the other downward. Polymerases only ever add to a free 3′ end.',
            camera: [sideCam[0], 0, sideCam[2]], target: [0, 0, 0],
            pins: () => [
              { at: at(backbonePoint(THREE, 0, 0, SCO)), label: "5′ end of this strand", detail: 'free phosphate', tone: '1' },
              { at: at(backbonePoint(THREE, SC_N - 1, 0, SCO)), label: "3′ end of the same strand", detail: 'free hydroxyl · polymerases add here', tone: '1' },
              { at: at(backbonePoint(THREE, 10, 1, SCO)), label: 'The partner strand', detail: 'runs the other way', tone: '3' }
            ]
          },
          {
            title: 'One pair, two or three bonds',
            body: 'A purine always faces a pyrimidine, so every rung is the same length and the duplex stays 20 Å wide whatever the sequence. <strong>A pairs with T</strong> across two hydrogen bonds, <strong>G with C</strong> across three — enough to decide how hard a stretch is to open.',
            camera: pairCam(12, 13, -26, 3.4), target: [0, yOf(12), 0],
            pins: () => [
              { at: at(basePoint(THREE, 12, 0, SCO)), label: 'Cytosine', detail: 'pyrimidine · one ring', tone: '3' },
              { at: at(basePoint(THREE, 12, 1, SCO)), label: 'Guanine', detail: 'purine · two rings', tone: '4' },
              { at: at(new THREE.Vector3(0, 12 * SCO.rise - 0.5, 0)), label: 'Three hydrogen bonds', detail: 'G–C; an A–T rung has two', tone: '2' }
            ]
          },
          {
            title: 'The two channels are not the same size',
            body: 'The backbones are not diametrically opposite — the glycosidic bonds of a pair subtend about 120° on one side — so the two spiral channels are unequal: a <strong>major groove</strong> about 22 Å wide, a <strong>minor groove</strong> about 12 Å. The ribbons trace them.',
            camera: [grooveCam[0], 18, grooveCam[2]], target: [0, 1.2, 0],
            onEnter() { if (grooveHero) grooveHero.visible = true; },
            onExit() { if (grooveHero) grooveHero.visible = false; },
            pins: () => [
              { at: at(groovePoint(16, 'major')), label: 'Major groove', detail: '~22 Å wide · base edges exposed', tone: '3' },
              { at: at(groovePoint(7, 'minor')), label: 'Minor groove', detail: '~12 Å · mostly sugar and backbone', tone: '2' }
            ]
          },
          {
            title: 'Looked at end-on, it is a stack',
            body: 'Down the axis the bases are a column of flat rings 3.4 Å apart — ten of them to a turn and 3.4 nm of length — with the sugars and phosphates outside. What holds the duplex shut is mostly this <strong>stacking</strong>: the bonds choose the partner, the stack pays for the stability.',
            camera: [1.4, 26, 1.4], target: [0, 4, 0],
            pins: () => [
              { at: at(basePoint(THREE, 20, 0, SCO)), label: 'Bases on the inside', detail: '3.4 Å per step', tone: '4' },
              { at: at(backbonePoint(THREE, 20, 1, SCO)), label: 'Backbone on the outside', detail: 'chemically identical everywhere', tone: '1' }
            ]
          },
          {
            title: 'Readable without being opened',
            body: 'The outside is monotonous, so the same machinery slides along any sequence — yet the information is legible without opening anything. Each of the four possible pairs shows a different pattern of hydrogen-bond donors, acceptors and methyl groups on its <strong>major-groove edge</strong>, and a protein presses a helix in and feels it.',
            camera: [outsideCam[0], 6, outsideCam[2]], target: [0, 4, 0],
            onEnter() { if (grooveHero) grooveHero.visible = true; },
            onExit() { if (grooveHero) grooveHero.visible = false; },
            pins: () => [
              { at: at(groovePoint(13, 'major')), label: 'What a protein touches', detail: 'the pair edges in the major groove', tone: '3' },
              { at: at(backbonePoint(THREE, 16, 0, SCO)), label: 'What it cannot read', detail: 'the backbone carries no sequence', tone: '1' }
            ]
          }
        ]
      });
      // the showcase's full-bleed margins at narrow widths assume it sits inside a
      // .band, which is what supplies the page gutter it cancels
      root.append(el('section', { class: 'band', style: 'padding-bottom:0' },
        el('div', { class: 'wrap' }, sc.root)));
    }

    /* ============================= 1. the helix ============================ */
    const s1 = el('section', { class: 'band' });
    const w1 = el('div', { class: 'wrap' });
    s1.append(w1);
    w1.append(el('div', { class: 'prose' },
      el('h2', { text: 'The same object, under your control' }),
      el('p', { html: 'That was one fixed stretch of idealised B-form. Put your own sequence into the same model below, and swap the helical form — B is not the only one.' })));

    const f1 = fig({
      title: 'Build a duplex from your own sequence',
      hint: 'drag to orbit · scroll to zoom · hover a base',
      aspect: '4/3',
      legend: [[PAL.A, 'A'], [PAL.T, 'T'], [PAL.C, 'C'], [PAL.G, 'G'], ['#e3f1ff', 'hydrogen bonds'], ['#2ee6c2', 'backbone 5′→3′'], ['#7aa2ff', 'major groove (with Grooves on)'], ['#ff4fa3', 'minor groove']],
      note: 'Geometry is to scale for B-form DNA: 3.4 Å rise per base pair, ~10.5 bp per turn, 20 Å diameter. Sugars and phosphates are drawn as a smooth tube rather than individual atoms, and bases as single spheres sized for purine versus pyrimidine. The two or three hydrogen bonds of a pair are drawn as evenly spaced rods between those sphere surfaces, which is their count but not their true atomic geometry.'
    });
    w1.append(f1.root);

    let seq = DEFAULT_SEQ;
    let style = 'ball';
    let form = 'B';
    let grooves = false;
    let spin = true;
    let helix = null, grooveG = null;
    const FORMS = {
      B: { twist: 34.3, rise: 1.13, radius: 3.3, note: 'B-form — the physiological state: right-handed, 10.5 bp/turn, deep major groove.' },
      A: { twist: 32.7, rise: 0.86, radius: 3.8, note: 'A-form — what DNA adopts when dehydrated, and the shape of RNA:DNA hybrids and double-stranded RNA: shorter, fatter, 11 bp/turn, with a narrow deep major groove.' },
      Z: { twist: -30, rise: 1.24, radius: 3.0, note: 'Z-form — left-handed, 12 bp/turn, favoured by alternating purine–pyrimidine tracts (GCGCGC) under torsional stress. Found transiently behind active polymerases.' }
    };

    const view = makeViewer(ctx, f1.stage, {
      camera: [0, 0, 34], minDistance: 9, maxDistance: 140, autoRotate: spin, autoRotateSpeed: 0.75,
      build(api) {
        rebuild(api);
        api.hover(() => helix ? helix.userData.pairs : [], hit => {
          const d = hit.object.userData;
          if (d.role !== 'base' && d.role !== 'glyco') return null;
          const pair = hit.object.parent.userData;
          const nh = (pair.b1 === 'G' || pair.b1 === 'C') ? 3 : 2;
          return `bp ${pair.i + 1}\n${pair.b1}–${pair.b2}  (${nh} H-bonds)\n${pair.b1 === 'A' || pair.b1 === 'G' ? pair.b1 + ' is a purine' : pair.b1 + ' is a pyrimidine'}`;
        });
      }
    });

    function rebuild(api) {
      if (!api) return;
      if (helix) { api.scene.remove(helix); disposeTree(helix); }
      if (grooveG) { api.scene.remove(grooveG); disposeTree(grooveG); grooveG = null; }
      const o = FORMS[form];
      helix = buildHelix(THREE, seq, { ...o, style, labels: true, detail: seq.length > 90 ? 'low' : 'std' });
      api.scene.add(helix);
      if (grooves) { grooveG = grooveRibbons(THREE, seq.length, o); grooveG.position.y = helix.position.y; api.scene.add(grooveG); }
      fitView(api, seq.length * o.rise + 3.4, o.radius * 2.6, 1.03);
      stats();
    }
    function disposeTree(g) {
      g.traverse(o => { o.geometry?.dispose?.(); const m = o.material; if (Array.isArray(m)) m.forEach(x => x.dispose?.()); else m?.dispose?.(); });
    }

    const out = readout();
    function stats() {
      const gc = gcContent(seq);
      const turns = seq.length / (360 / Math.abs(FORMS[form].twist));
      const nm = seq.length * FORMS[form].rise * 3 / 10; // units→Å→nm
      out.set(`${seq.length} bp · GC ${(gc * 100).toFixed(1)}% · ${turns.toFixed(1)} helical turns · ${nm.toFixed(1)} nm long\n` +
        `H-bonds holding it shut: ${seq.length * 2 + Math.round(gc * seq.length)}`);
    }
    f1.stage.append(el('div', { class: 'overlay' }, out));

    const seqInput = el('textarea', { rows: 2, spellcheck: 'false', 'aria-label': 'DNA sequence' });
    seqInput.value = seq;
    seqInput.addEventListener('input', () => {
      const v = cleanSeq(seqInput.value).slice(0, 160);
      if (!v.length) return;
      seq = v; rebuild(view.api);
    });
    const comp = el('p', { class: 'seq', style: 'margin:8px 0 0;color:var(--ink-3)' });
    const refreshComp = () => { comp.textContent = "3′ " + revComp(seq).split('').reverse().join('') + " 5′"; };

    f1.controls.append(
      el('div', { class: 'ctl', style: 'flex:1 1 280px' },
        el('span', { class: 'lab', text: "Template strand (5′→3′)" }), seqInput, comp),
      segmented({
        label: 'Representation', value: 'ball',
        options: [['ball', 'Ball & stick'], ['ladder', 'Ladder'], ['spacefill', 'Space-fill']],
        onchange: v => { style = v; rebuild(view.api); }
      }),
      segmented({
        label: 'Helical form', value: 'B',
        options: [['B', 'B'], ['A', 'A'], ['Z', 'Z']],
        onchange: v => { form = v; formNote.textContent = FORMS[v].note; rebuild(view.api); }
      }),
      el('div', { class: 'ctl' }, el('span', { class: 'lab', text: 'Display' }),
        toggle({ label: 'Grooves', value: false, onchange: v => { grooves = v; rebuild(view.api); } }),
        toggle({ label: 'Spin', value: true, onchange: v => { spin = v; if (view.api) view.api.controls.autoRotate = v; } })));

    const formNote = el('p', { class: 'fig-note', style: 'border-top:1px solid var(--line);margin:0', text: FORMS.B.note });
    f1.root.append(formNote);
    refreshComp();
    seqInput.addEventListener('input', refreshComp);

    w1.append(el('div', { class: 'prose' },
      el('h3', { text: 'From groove to motif' }),
      el('p', { html: 'The chemical pattern on those major-groove edges is the physical basis of sequence recognition. A transcription factor does not "read letters"; it presses an α-helix into the major groove and tests whether the chemical pattern there matches its own surface. That is why binding is probabilistic and fuzzy — a near-match still fits, just more weakly — and why we describe binding sites as <em>motifs</em> with per-position probabilities rather than exact strings. You will meet that idea again as the first layer of every sequence model in Track&nbsp;4.' })));

    /* ========================= 2. base pair chemistry ====================== */
    const s2 = el('section', { class: 'band', style: 'padding-top:0' });
    const w2 = el('div', { class: 'wrap' });
    s2.append(w2);
    const f2 = fig({
      title: 'Why G–C costs more energy to open',
      hint: 'switch pairs',
      note: 'Schematic, not to atomic scale: rings are simplified polygons and individual atoms are not drawn, so only the hydrogen-bond counts and the purine/pyrimidine ring counts are meant to be read off it. Dashed lines are hydrogen bonds; purple dots mark where the pair faces the major groove.',
      aspect: '16/9'
    });
    w2.append(f2.root);
    let pairKind = 'AT';
    const c2 = canvas2d(ctx, f2.stage, (c, w, h) => drawPair(c, w, h, pairKind));
    f2.controls.append(segmented({
      label: 'Base pair', value: 'AT', options: [['AT', 'A–T  (2 bonds)'], ['GC', 'G–C  (3 bonds)']],
      onchange: v => { pairKind = v; c2.render(); }
    }));

    function drawPair(c, w, h, kind) {
      // the drawing reaches about 5.2 R sideways (the sugar–phosphate captions) and
      // 3.3 R vertically (the groove caption above, the bond count below)
      const cx = w / 2, cy = h / 2, R = Math.min(w / 10.6, h / 6.8);
      c.lineWidth = Math.max(1.6, R * 0.09);
      c.font = `600 ${Math.max(11, R * 0.44)}px Inter, sans-serif`;
      c.textAlign = 'center'; c.textBaseline = 'middle';
      const purine = kind === 'AT' ? 'A' : 'G', pyr = kind === 'AT' ? 'T' : 'C';
      const nh = kind === 'AT' ? 2 : 3;
      // purine (two fused rings) on the left
      ring(c, cx - R * 3.9, cy, R * 0.78, 5, BASE_COLOR[purine]);
      ring(c, cx - R * 2.5, cy, R, 6, BASE_COLOR[purine]);
      // pyrimidine on the right
      ring(c, cx + R * 2.5, cy, R, 6, BASE_COLOR[pyr]);
      c.fillStyle = BASE_COLOR[purine]; c.fillText(purine, cx - R * 2.4, cy);
      c.fillStyle = BASE_COLOR[pyr]; c.fillText(pyr, cx + R * 2.5, cy);
      // hydrogen bonds
      c.setLineDash([R * 0.18, R * 0.16]);
      c.strokeStyle = '#cfe6ff'; c.lineWidth = Math.max(1.4, R * 0.07);
      for (let i = 0; i < nh; i++) {
        const y = cy + (i - (nh - 1) / 2) * R * 0.62;
        c.beginPath(); c.moveTo(cx - R * 1.45, y); c.lineTo(cx + R * 1.45, y); c.stroke();
      }
      c.setLineDash([]);
      // backbone attachment points
      c.strokeStyle = PAL.accent; c.lineWidth = Math.max(2, R * 0.12);
      c.beginPath(); c.moveTo(cx - R * 4.5, cy + R * 1.3); c.lineTo(cx - R * 3.5, cy + R * 0.7); c.stroke();
      c.strokeStyle = '#2b6f8f';
      c.beginPath(); c.moveTo(cx + R * 4.4, cy + R * 1.3); c.lineTo(cx + R * 3.4, cy + R * 0.7); c.stroke();
      c.fillStyle = PAL.ink3; c.font = `500 ${Math.max(10, R * 0.3)}px 'IBM Plex Mono', monospace`;
      c.fillText('sugar–phosphate', cx - R * 4.3, cy + R * 2.0);
      c.fillText('sugar–phosphate', cx + R * 4.3, cy + R * 2.0);
      // groove faces
      c.fillStyle = '#c678ff';
      for (let i = -1; i <= 1; i++) { c.beginPath(); c.arc(cx + i * R * 0.7, cy - R * 1.5, R * 0.1, 0, 7); c.fill(); }
      c.fillStyle = PAL.ink2; c.font = `500 ${Math.max(10, R * 0.32)}px Inter, sans-serif`;
      c.fillText('major-groove face — read by proteins', cx, cy - R * 2.1);
      c.fillStyle = PAL.ink3;
      c.fillText(`${nh} hydrogen bonds · ${kind === 'AT' ? 'opens more easily' : 'holds tighter'}`, cx, cy + R * 2.9);
    }
    function ring(c, x, y, r, n, color) {
      c.strokeStyle = color;
      // a soft bloom around the stroke, so the rings read as lit rather than plotted
      const g = c.createRadialGradient(x - r * 0.3, y - r * 0.4, r * 0.1, x, y, r * 1.15);
      g.addColorStop(0, color + '3a'); g.addColorStop(1, color + '12');
      c.fillStyle = g;
      c.shadowColor = color + '66'; c.shadowBlur = r * 0.5;
      c.beginPath();
      for (let i = 0; i < n; i++) {
        const a = -Math.PI / 2 + i * 2 * Math.PI / n;
        const px = x + Math.cos(a) * r, py = y + Math.sin(a) * r;
        i ? c.lineTo(px, py) : c.moveTo(px, py);
      }
      c.closePath(); c.fill(); c.stroke();
      c.shadowBlur = 0;
    }

    w2.append(el('div', { class: 'prose' },
      el('p', { html: 'Three bonds instead of two sounds minor; across thousands of base pairs it dominates. GC-rich DNA melts at a higher temperature, is harder for a polymerase to unwind, forms more stable secondary structures, and sequences badly on some instruments. The melting temperature below is the temperature at which half the duplexes in a tube have come apart — the number every PCR primer, probe, CRISPR guide and hybridisation experiment is designed around.' })));

    const f3 = fig({
      title: 'Melting temperature as a function of length and GC content',
      hint: 'drag the sliders',
      note: 'Curves use the standard approximations (Wallace rule under 14&nbsp;bp, the GC/length formula above it) at 50&nbsp;mM salt. Real designs use nearest-neighbour thermodynamics, which also account for which bases sit next to which — but the trends here are the ones you need.',
      aspect: '16/8'
    });
    w2.append(f3.root);
    let oligoLen = 20, oligoGC = 0.5;
    const c3 = canvas2d(ctx, f3.stage, (c, w, h) => drawMelt(c, w, h));
    const tmOut = readout();
    f3.stage.append(el('div', { class: 'overlay' }, tmOut));
    f3.controls.append(
      slider({ label: 'Length', min: 8, max: 80, step: 1, value: 20, format: v => v + ' bp', oninput: v => { oligoLen = v; c3.render(); } }),
      slider({ label: 'GC content', min: 0, max: 1, step: 0.01, value: 0.5, format: v => (v * 100).toFixed(0) + '%', oninput: v => { oligoGC = v; c3.render(); } }));

    const tm = (n, gc) => n < 14 ? 2 * (n * (1 - gc)) + 4 * (n * gc) : 64.9 + 41 * (gc * n - 16.4) / n;
    function drawMelt(c, w, h) {
      const pad = { l: 52, r: 16, t: 18, b: 34 };
      const W = w - pad.l - pad.r, H = h - pad.t - pad.b;
      const x = gc => pad.l + gc * W, y = t => pad.t + H * (1 - (t - 20) / 80);
      c.strokeStyle = '#1e2832'; c.lineWidth = 1;
      c.font = "500 11px 'IBM Plex Mono', monospace"; c.textAlign = 'right'; c.textBaseline = 'middle';
      for (let t = 20; t <= 100; t += 20) {
        c.beginPath(); c.moveTo(pad.l, y(t)); c.lineTo(w - pad.r, y(t)); c.stroke();
        c.fillStyle = PAL.ink3; c.fillText(t + '°C', pad.l - 8, y(t));
      }
      c.textAlign = 'center';
      for (let g = 0; g <= 1.001; g += 0.25) c.fillText((g * 100).toFixed(0) + '%', x(g), h - pad.b + 14);
      c.fillStyle = PAL.ink3; c.fillText('GC content', pad.l + W / 2, h - 6);
      [[12, '#ff4d5e'], [20, '#ffb02e'], [40, '#7aa2ff'], [80, '#2ee6c2']].forEach(([n, col]) => {
        c.strokeStyle = col; c.lineWidth = n === Math.round(oligoLen) ? 3 : 1.6;
        c.globalAlpha = Math.abs(n - oligoLen) < 6 ? 1 : 0.5;
        c.beginPath();
        for (let g = 0; g <= 1.001; g += 0.02) {
          const Y = y(Math.max(20, Math.min(100, tm(n, g))));
          g ? c.lineTo(x(g), Y) : c.moveTo(x(g), Y);
        }
        c.stroke();
        c.globalAlpha = 1;
        c.fillStyle = col; c.textAlign = 'left'; c.font = "500 11px 'IBM Plex Mono', monospace";
        c.fillText(n + ' bp', x(1) - 34, y(Math.max(22, Math.min(98, tm(n, 1)))) - 10);
      });
      const T = tm(oligoLen, oligoGC);
      const px = x(oligoGC), py = y(Math.max(20, Math.min(100, T)));
      c.strokeStyle = PAL.accent2; c.setLineDash([3, 3]);
      c.beginPath(); c.moveTo(px, pad.t); c.lineTo(px, pad.t + H); c.stroke(); c.setLineDash([]);
      c.fillStyle = PAL.accent2; c.beginPath(); c.arc(px, py, 5, 0, 7); c.fill();
      tmOut.set(`${oligoLen} bp · GC ${(oligoGC * 100).toFixed(0)}%\nTm ≈ ${T.toFixed(1)} °C`);
    }

    /* =========================== 3. prose: scale ========================== */
    const s3 = el('section', { class: 'band', style: 'padding-top:0' });
    const w3 = el('div', { class: 'wrap' });
    s3.append(w3);
    w3.append(el('div', { class: 'prose' },
      el('h2', { text: 'The numbers worth memorising' })),
      el('div', { class: 'grid', style: 'margin:18px 0 10px' },
        card('3.1 Gb', 'human haploid genome', 'About 2 m of DNA per diploid cell, in 23 chromosome pairs. The T2T-CHM13 assembly closed the last gaps of a haploid genome in 2022, with chromosome Y following in 2023.'),
        card('~20 000', 'protein-coding genes', 'Only ~1.5% of the genome codes for protein. Most of the rest is regulatory, structural, repetitive or not yet understood.'),
        card('50 nm', 'persistence length', 'Below ~150 bp DNA behaves like a stiff rod; above it, like a flexible polymer. This sets the energy cost of every loop and nucleosome.')),
      el('div', { class: 'prose' },
        el('h3', { text: 'Opening and closing is the point' }),
        el('p', { html: 'Hydrogen bonds between base pairs are individually weak — a few kcal/mol, comparable to the thermal energy around them. A duplex is stable because there are many of them, stacked. That makes DNA <strong>reversibly openable</strong>: a helicase can part the strands locally for a few kcal of work, then let them close behind. Every process in the next five chapters depends on that.' }),
        el('p', { html: 'It also hands us our main laboratory tool. Heat a solution until the strands separate, cool it, and complementary strands find each other again. That one behaviour is PCR, Southern blots, microarrays, hybridisation capture, FISH probes and the bridge amplification step inside an Illumina flow cell. If you understand melting and annealing, you understand the chemistry behind most genomics data.' })),
      el('div', { class: 'callout' },
        el('h4', { text: 'Common misconception' }),
        el('p', { html: 'DNA is often drawn as a tidy, static ladder. In a cell it is a crowded, writhing, supercoiled polymer, continuously bent by proteins, locally melted, and under torsional stress that changes as polymerases move along it. The "ladder" is a map, not the territory — keep the dynamics in mind when a model treats sequence as a static string.' })));

    /* ============================== quiz ================================= */
    const s4 = el('section', { class: 'band', style: 'padding-top:0' });
    s4.append(el('div', { class: 'wrap' }, quiz(ctx, [
      {
        q: 'A 60 bp fragment is 70% GC. Compared with a 60 bp fragment at 30% GC, it will…',
        options: ['melt at a lower temperature', 'melt at a higher temperature', 'be physically longer', 'have more base pairs'],
        answer: 1,
        why: 'G–C pairs contribute three hydrogen bonds rather than two (and stack more favourably), so a GC-rich duplex takes more energy to separate. Length is set by base-pair count, not composition: both fragments are ~20 nm long.'
      },
      {
        q: 'A transcription factor binds a specific 8 bp site. What is it physically detecting?',
        options: ['The order of letters in the backbone', 'The pattern of hydrogen-bond donors and acceptors on the base-pair edges exposed in the major groove', 'The ratio of purines to pyrimidines', 'The melting temperature of the site'],
        answer: 1,
        why: 'The sugar–phosphate backbone is identical everywhere, so it carries no sequence information. Each of the four possible base pairs presents a distinct chemical signature on its major-groove edge; proteins read that, which is why binding tolerates near-matches and is best described by a motif.'
      },
      {
        q: 'Why do polymerases synthesise only 5′→3′?',
        options: ['Because the major groove points that way', 'Because new nucleotides are added to the free 3′ hydroxyl, using energy from the incoming nucleotide\'s triphosphate', 'Because A pairs with T', 'By convention — the chemistry is symmetric'],
        answer: 1,
        why: 'The growing chain attacks the α-phosphate of the incoming nucleotide with its 3′-OH; the energy for the bond comes from the incoming triphosphate. Reverse synthesis would leave the energy source on the chain end and make proofreading-by-removal lethal. This chemistry forces the leading/lagging asymmetry you will meet in replication.'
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
