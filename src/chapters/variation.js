import {
  el, fig, makeViewer, fitView, slider, segmented, toggle, button, readout,
  canvas2d, quiz, mat, label, rng, translate, CODON_TABLE, AA_NAME, AA_CLASS, CLASS_COLOR,
  PAL, THREE
} from '../kit.js';
import { fitObject } from '../lib/pdb.js';

/* A bevelled block: a plain box edge reads as a diagram under the studio probe. */
function bevelBox(w, h, d, r = 0.5) {
  const hx = Math.max(0.01, w / 2 - r), hy = Math.max(0.01, h / 2 - r);
  const sh = new THREE.Shape();
  sh.moveTo(-hx - r, -hy);
  sh.lineTo(-hx - r, hy);
  sh.quadraticCurveTo(-hx - r, hy + r, -hx, hy + r);
  sh.lineTo(hx, hy + r);
  sh.quadraticCurveTo(hx + r, hy + r, hx + r, hy);
  sh.lineTo(hx + r, -hy);
  sh.quadraticCurveTo(hx + r, -hy - r, hx, -hy - r);
  sh.lineTo(-hx, -hy - r);
  sh.quadraticCurveTo(-hx - r, -hy - r, -hx - r, -hy);
  const g = new THREE.ExtrudeGeometry(sh, {
    depth: d, bevelEnabled: true, bevelThickness: 0.18, bevelSize: 0.18,
    bevelSegments: 3, curveSegments: 5
  });
  g.center();
  return g;
}

/* ---------------- a model gene with a real, translatable CDS ---------------- */
const NON_STOP = Object.keys(CODON_TABLE).filter(c => CODON_TABLE[c] !== '*');
const CDS = (() => {
  const r = rng(404);
  let s = 'ATG';
  for (let i = 0; i < 58; i++) s += NON_STOP[Math.floor(r() * NON_STOP.length)];
  return s + 'TAA';                                   // 60 codons, 180 nt
})();
const EXONS = [[0, 45], [45, 102], [102, 146], [146, 180]];   // CDS coordinates of each exon
const EX_LEN = EXONS.map(([a, b]) => b - a);
const WT_PROT = translate(CDS).replace(/\*.*$/, '');

/* variants, positioned in CDS coordinates unless kind says otherwise */
const VARIANTS = [
  { id: 'c.24C>T', pos: 23, alt: 'T', kind: 'sub' },
  { id: 'c.46G>T', pos: 45, alt: 'T', kind: 'sub' },
  { id: 'c.58T>G', pos: 57, alt: 'G', kind: 'sub' },
  { id: 'c.88T>C', pos: 87, alt: 'C', kind: 'sub' },
  { id: 'c.103C>T', pos: 102, alt: 'T', kind: 'sub' },
  { id: 'c.112C>T', pos: 111, alt: 'T', kind: 'sub' },
  { id: 'c.122T>A', pos: 121, alt: 'A', kind: 'sub' },
  { id: 'c.140G>C', pos: 139, alt: 'C', kind: 'sub' },
  { id: 'c.75dupC', pos: 74, kind: 'ins' },
  { id: 'c.131delA', pos: 130, kind: 'del' },
  { id: 'c.102+1G>T', pos: 101, kind: 'splice', exon: 1 },
  { id: 'c.146+1G>A', pos: 145, kind: 'splice', exon: 2 },
  { id: 'promoter -112C>T', pos: -112, kind: 'reg' },
  { id: 'enhancer, 42 kb upstream', pos: -42000, kind: 'reg' }
];
const KIND_COLOR = {
  synonymous: 0x7aa2ff, missense: 0xffb02e, nonsense: 0xff4d5e,
  frameshift: 0xff4fa3, splice: 0xc678ff, regulatory: 0x2ee6c2
};

function consequence(v) {
  if (v.kind === 'reg') return {
    class: 'regulatory', protein: WT_PROT,
    text: `No change to the protein sequence. This variant sits in a regulatory element, so its effect is on how much protein is made, in which cells — which the sequence alone does not tell you. Most GWAS associations look like this.`
  };
  if (v.kind === 'splice') {
    const skipped = EX_LEN[v.exon];
    const rest = EXONS.filter((_, i) => i !== v.exon).map(([a, b]) => CDS.slice(a, b)).join('');
    const prot = translate(rest);
    const stop = prot.indexOf('*');
    const fs = skipped % 3 !== 0;
    return {
      class: 'splice', protein: stop >= 0 ? prot.slice(0, stop) : prot,
      text: `Destroys the invariant GT at the start of intron ${v.exon + 1}. The likely outcome is skipping of exon ${v.exon + 1} (${skipped} nt). ` +
        (fs ? `Because ${skipped} is not a multiple of three, the downstream sequence is read in a shifted frame: ${stop >= 0 ? `a premature stop appears after ${stop} residues` : 'no stop is reached in this model'}.`
          : `${skipped} is a multiple of three, so the rest of the protein stays in frame — an internal deletion of ${skipped / 3} residues rather than a truncation.`)
    };
  }
  let mut;
  if (v.kind === 'sub') mut = CDS.slice(0, v.pos) + v.alt + CDS.slice(v.pos + 1);
  else if (v.kind === 'ins') mut = CDS.slice(0, v.pos) + CDS[v.pos] + CDS.slice(v.pos);
  else mut = CDS.slice(0, v.pos) + CDS.slice(v.pos + 1);
  const prot = translate(mut);
  const stop = prot.indexOf('*');
  const trimmed = stop >= 0 ? prot.slice(0, stop) : prot;
  if (v.kind === 'sub') {
    const ci = Math.floor(v.pos / 3);
    const wtCodon = CDS.slice(ci * 3, ci * 3 + 3), muCodon = mut.slice(ci * 3, ci * 3 + 3);
    const wtAA = CODON_TABLE[wtCodon], muAA = CODON_TABLE[muCodon];
    if (wtAA === muAA) return {
      class: 'synonymous', protein: trimmed,
      text: `${wtCodon} → ${muCodon}, both encoding ${AA_NAME[wtAA]}. The protein is unchanged. "Silent" is not the same as "harmless": synonymous changes can alter splicing enhancers, mRNA structure and translation speed — but the first-order prediction is no effect.`
    };
    if (muAA === '*') return {
      class: 'nonsense', protein: trimmed,
      text: `${wtCodon} → ${muCodon}: ${AA_NAME[wtAA]} becomes a stop codon at residue ${ci + 1} of ${WT_PROT.length}. ` + nmd(ci * 3)
    };
    const same = AA_CLASS[wtAA] === AA_CLASS[muAA];
    return {
      class: 'missense', protein: trimmed,
      text: `${wtCodon} → ${muCodon}: ${AA_NAME[wtAA]} → ${AA_NAME[muAA]} at residue ${ci + 1}. ` +
        (same ? `Both are ${AA_CLASS[wtAA]}, so this is a conservative substitution and more likely tolerated.`
          : `${AA_CLASS[wtAA]} → ${AA_CLASS[muAA]}: a chemically non-conservative change, which is where structure-aware predictors earn their keep.`) +
        ` Whether it matters depends on where the residue sits in the folded protein — see AlphaFold.`
    };
  }
  const first = v.kind === 'ins' ? 'Insertion' : 'Deletion';
  return {
    class: 'frameshift', protein: trimmed,
    text: `${first} of one base at position ${v.pos + 1}. Everything downstream is read in a new frame, so the protein is nonsense from residue ${Math.floor(v.pos / 3) + 1} and ` +
      (stop >= 0 ? `hits a premature stop after ${trimmed.length} residues instead of ${WT_PROT.length}. ` + nmd(stop * 3) : 'runs past the normal stop.')
  };
}
function nmd(cdsPos) {
  const lastJunction = EXONS[EXONS.length - 1][0];
  return cdsPos < lastJunction - 55
    ? 'Because the premature stop is more than ~55 nt upstream of the last exon–exon junction, the transcript is a target for nonsense-mediated decay: the cell degrades it rather than making a truncated protein, so the usual outcome is loss of one gene copy.'
    : 'The premature stop is close to the final exon junction, so nonsense-mediated decay is likely to be escaped and a truncated protein will actually be produced — which can be worse than making nothing, if the fragment interferes.';
}

export default {
  title: 'Variation',
  lede: 'Your genome differs from the reference at four to five million positions, and from your neighbour\'s at roughly the same number. Almost all of it is harmless. The work of human genetics is deciding which handful of differences are not.',
  questions: ['How different are two people?', 'What kinds of variant exist?', 'Why are most disease variants non-coding?', 'What makes a variant interpretable?'],

  async render(root, ctx) {
    /* ===================== 1. the catalogue ===================== */
    const s1 = el('section', { class: 'band' });
    const w1 = el('div', { class: 'wrap' });
    s1.append(w1);
    w1.append(el('div', { class: 'prose' },
      el('h2', { text: 'What a genome actually differs by' }),
      el('p', { html: 'Sequence a person against the reference and you find a predictable catalogue. Most numerous by far are <strong>single-nucleotide variants</strong>, then short <strong>insertions and deletions</strong>, then a much smaller number of larger rearrangements that nonetheless account for more differing base pairs in total than all the SNVs combined. Any two unrelated people differ at roughly 0.1% of positions by substitution, but around 0.5% of the genome once insertions, deletions and other structural differences are counted — a figure that moves with how insertions are ascertained.' })),
      el('div', { class: 'bars' },
        barRow('SNVs', 4600000, 4600000, '≈ 4.6 million'),
        barRow('Short indels (<50 bp)', 700000, 4600000, '≈ 700 000'),
        barRow('Mobile element insertions', 2500, 4600000, '≈ 2 500'),
        barRow('Deletions / duplications >50 bp', 12000, 4600000, '≈ 12 000'),
        barRow('Inversions', 100, 4600000, '≈ 100'),
        barRow('De novo mutations (per child)', 70, 4600000, '≈ 70')),
      el('p', { class: 'fig-note', style: 'padding:0;margin:-6px 0 0', html: 'Order-of-magnitude per-genome counts from large short-read and long-read surveys (1000 Genomes, gnomAD-SV and long-read callsets). The structural-variant rows are the least settled: counts rose several-fold when long reads replaced short ones, and inversions in particular remain hard to detect. Bars are on one linear scale, so the small classes are deliberately almost invisible — that is the point: rare classes are rare in number but large in impact per event.' }));

    /* ===================== 2. variant inspector (3D) ===================== */
    const f1 = fig({
      title: 'A model gene, and what each variant does to it',
      hint: 'click a variant marker · filter by class',
      legend: Object.entries(KIND_COLOR).map(([k, c]) => ['#' + c.toString(16).padStart(6, '0'), k]),
      note: 'The gene is a model: a synthetic but fully translatable 180 nt coding sequence in four exons, drawn with introns compressed. Every consequence shown is computed from that sequence by the page — translation, frameshifts, premature stops and the nonsense-mediated decay rule (a stop more than ~55 nt before the last exon junction). The variants are invented, and exon skipping is assumed rather than predicted; the rest of the logic is the logic a variant annotator uses.'
    });
    w1.append(f1.root);

    let selected = 3, filter = 'all';
    let markers = [], protBeads = [], gene = null;
    const out1 = readout();
    f1.stage.append(el('div', { class: 'overlay' }, out1));
    const expl = el('p', { class: 'fig-note', style: 'border-top:1px solid var(--line);margin:0' });

    const GW = 60;                                   // gene width in world units
    const xOfCds = p => -GW / 2 + (p / 180) * GW;    // CDS coordinate → x
    let api1 = null, refit = 0;
    const fitNow = api => {
      fitObject(api, api.scene, 1.05);
      /* the overlay readout is anchored across the bottom of the stage */
      api.camera.position.y -= 2.4; api.controls.target.y -= 2.4;
      api.controls.update(); api.setHome();
    };

    makeViewer(ctx, f1.stage, {
      camera: [0, 0, 60], minDistance: 14, maxDistance: 220,
      tick(api) { if (refit > 0) { refit--; fitNow(api); } },
      build(api) {
        api1 = api;
        gene = new THREE.Group();
        // UTRs + exons + introns
        const exMat = mat(0x3d8bff, { rough: 0.3, metal: 0.04, physical: true, clearcoat: 0.5 });
        const utrMat = mat(0x2a4a68, { rough: 0.42, metal: 0.03, physical: true, clearcoat: 0.35 });
        const intronMat = mat(0x3c4c5c, { rough: 0.6 });
        EXONS.forEach(([a, b], i) => {
          const wdt = (b - a) / 180 * GW;
          const m = new THREE.Mesh(bevelBox(wdt, 4.6, 3.4, 0.6), exMat);
          m.position.set(xOfCds((a + b) / 2), 0, 0);
          gene.add(m);
          const l = label('exon ' + (i + 1), { color: PAL.ink3, size: 1.7 });
          l.position.set(xOfCds((a + b) / 2), -3.6, 0);
          gene.add(l);
          if (i < EXONS.length - 1) {
            const ln = new THREE.Mesh(new THREE.CapsuleGeometry(0.42, 1.6, 5, 14).rotateZ(Math.PI / 2), intronMat);
            ln.position.set(xOfCds(b), 0, 0);
            gene.add(ln);
          }
        });
        [[-GW / 2 - 5, "5′ UTR"], [GW / 2 + 5, "3′ UTR"]].forEach(([x, t]) => {
          const m = new THREE.Mesh(bevelBox(8, 3.0, 2.6, 0.5), utrMat);
          m.position.set(x, 0, 0); gene.add(m);
          const l = label(t, { color: PAL.ink3, size: 1.6 });
          l.position.set(x, -3.4, 0); gene.add(l);
        });
        const prom = new THREE.Mesh(new THREE.ConeGeometry(2.0, 4.0, 24), mat(PAL.accent, { rough: 0.28, metal: 0.04, physical: true, clearcoat: 0.6 }));
        prom.position.set(-GW / 2 - 13, 1.4, 0);
        prom.rotation.z = -Math.PI / 2;
        gene.add(prom);
        const pl = label('promoter', { color: PAL.accent, size: 1.7 });
        pl.position.set(-GW / 2 - 13, -3.4, 0); gene.add(pl);
        api.scene.add(gene);

        // variant markers
        const mg = new THREE.SphereGeometry(1.35, 28, 20);
        VARIANTS.forEach((v, i) => {
          const cls = consequence(v).class;
          const m = new THREE.Mesh(mg, mat(KIND_COLOR[cls], { rough: 0.26, metal: 0.04, physical: true, clearcoat: 0.65 }));
          const x = v.pos < 0 ? -GW / 2 - (v.pos < -1000 ? 17 : 13) : xOfCds(v.pos);
          m.position.set(x, 6.5 + (i % 3) * 2.4, 0);
          m.userData = { i, cls };
          gene.add(m); markers.push(m);
          const stem = new THREE.Mesh(new THREE.CapsuleGeometry(0.16, 6.5 + (i % 3) * 2.4, 4, 12), intronMat);
          stem.position.set(x, (6.5 + (i % 3) * 2.4) / 2, 0);
          gene.add(stem);
        });

        api.hover(() => markers, hit => {
          const v = VARIANTS[hit.object.userData.i];
          return `${v.id}\n${hit.object.userData.cls}\nclick to inspect`;
        });
        const click = ev => {
          const r = f1.stage.getBoundingClientRect();
          const ptr = new THREE.Vector2(((ev.clientX - r.left) / r.width) * 2 - 1, -((ev.clientY - r.top) / r.height) * 2 + 1);
          const ray = new THREE.Raycaster(); ray.setFromCamera(ptr, api.camera);
          const hits = ray.intersectObjects(markers.filter(m => m.visible), false);
          if (hits.length) { selected = hits[0].object.userData.i; show(); }
        };
        api.renderer.domElement.addEventListener('click', click);
        ctx.onCleanup(() => api.renderer?.domElement.removeEventListener('click', click));

        buildProtein(api);
        show();
        fitNow(api); refit = 2;
      }
    });

    function buildProtein(api) {
      const g = new THREE.Group();
      g.name = 'prot';
      g.position.y = -12;
      api.scene.add(g);
      const geo = new THREE.SphereGeometry(0.95, 20, 16);
      const link = new THREE.CapsuleGeometry(0.34, 1, 4, 12);
      let prev = null;
      for (let i = 0; i < WT_PROT.length; i++) {
        const m = new THREE.Mesh(geo, mat(0x3a4854, { rough: 0.5 }));
        const p = new THREE.Vector3(-GW / 2 + (i / (WT_PROT.length - 1)) * GW, Math.sin(i * 0.6) * 1.8, Math.cos(i * 0.45) * 1.4);
        m.position.copy(p);
        g.add(m); protBeads.push(m);
        if (prev) {                                  // a backbone, so the chain is a chain
          const seg = new THREE.Mesh(link, mat(0x2c3845, { rough: 0.6 }));
          const d = new THREE.Vector3().subVectors(p, prev);
          const len = d.length();
          seg.position.copy(prev).add(p).multiplyScalar(0.5);
          seg.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.clone().normalize());
          seg.scale.y = len / 1.68;
          g.add(seg);
        }
        prev = p;
      }
      const l = label('protein product', { color: PAL.ink3, size: 1.7 });
      l.position.set(-GW / 2 - 9, 0, 0); g.add(l);
    }

    function show() {
      const v = VARIANTS[selected];
      const c = consequence(v);
      markers.forEach((m, i) => {
        m.scale.setScalar(i === selected ? 1.6 : 1);
        m.material.emissiveIntensity = i === selected ? 0.8 : 0.06;
      });
      protBeads.forEach((b, i) => {
        const aa = c.protein[i];
        const wt = WT_PROT[i];
        if (i >= c.protein.length) { b.visible = true; b.material = lostMat; }
        else { b.visible = true; b.material = aa === wt ? sameMat : changedMat; }
      });
      out1.set(`${v.id}\nconsequence: ${c.class}\nprotein: ${c.protein.length} residues (wild type ${WT_PROT.length})`);
      expl.textContent = c.text;
    }
    const sameMat = mat(0x3a4854, { rough: 0.5 });
    const changedMat = mat(0xffb02e, { rough: 0.35 });
    const lostMat = mat(0x1a222a, { rough: 0.9, transparent: true, opacity: 0.25 });

    f1.controls.append(
      segmented({
        label: 'Show variant classes', value: 'all',
        options: [['all', 'All'], ['coding', 'Coding only'], ['lof', 'Loss of function'], ['reg', 'Non-coding']],
        onchange: v => {
          filter = v;
          markers.forEach((m, i) => {
            const cls = m.userData.cls;
            m.visible = v === 'all' ||
              (v === 'coding' && cls !== 'regulatory') ||
              (v === 'lof' && ['nonsense', 'frameshift', 'splice'].includes(cls)) ||
              (v === 'reg' && cls === 'regulatory');
          });
        }
      }),
      el('div', { class: 'ctl', style: 'flex:1 1 300px' }, el('span', { class: 'lab', text: 'Variants' }),
        el('div', { class: 'btn-row' },
          ...VARIANTS.map((v, i) => button(v.id.length > 12 ? v.id.slice(0, 11) + '…' : v.id, () => { selected = i; show(); })))));
    f1.root.append(expl);

    w1.append(el('div', { class: 'prose' },
      el('h3', { text: 'Why the coding story is the easy half' }),
      el('p', { html: 'Everything the inspector just computed is deterministic: given the sequence, you can say exactly which amino acid changes and where a frameshift stops. That is why loss-of-function variants in coding exons were the first things human genetics solved, and why clinical labs can classify them with some confidence. But coding exons are about 1.5% of the genome, and the great majority of variants associated with common disease fall outside them, in enhancers, promoters and untranslated regions — where no comparable rule exists. "This changes a base in an enhancer" does not tell you which gene, in which cell type, by how much. Closing that gap is the explicit goal of the sequence models in <em>AlphaGenome</em>.' })));

    /* ===================== 3. somatic lineage (3D) ===================== */
    const s2 = el('section', { class: 'band', style: 'padding-top:0' });
    const w2 = el('div', { class: 'wrap' });
    s2.append(w2);
    w2.append(el('div', { class: 'prose' },
      el('h2', { text: 'Germline, somatic, mosaic' }),
      el('p', { html: 'A <strong>germline</strong> variant is in every cell and can be inherited: you got it from a parent, or it arose as one of the ~70 <strong>de novo</strong> mutations in the gamete that made you — a number that rises with paternal age, because sperm precursors keep dividing. A <strong>somatic</strong> mutation arises in one cell during your life and is present only in that cell\'s descendants. If it happens early in development you become a <strong>mosaic</strong>, with a patch of tissue carrying it; if it happens in a stem cell and confers a growth advantage, its descendants expand clonally — the first step of cancer, and also a normal feature of ageing tissue.' })));

    const f2 = fig({
      title: 'One cell dividing, mutations accumulating',
      hint: 'grow the lineage · give one clone an advantage',
      legend: [['#3d8bff', 'no driver'], [PAL.accent2, 'carries a driver mutation'], ['#73848f', 'bead size = passenger mutation burden']],
      note: 'A branching-process simulation (deterministic seed): each division adds Poisson-distributed passenger mutations, and a driver — if enabled — gives its clone a higher division probability. Bead size encodes mutation burden. Illustrative; real clonal dynamics involve many more cells and competition between drivers.'
    });
    w2.append(f2.root);

    let depth = 0, mutRate = 1.6, driverAdv = 0.0, cells = [], cellMeshes = [], edges = [];
    const out2 = readout();
    f2.stage.append(el('div', { class: 'overlay' }, out2));
    let api2 = null, rr = rng(909);

    let refit2 = 0;
    makeViewer(ctx, f2.stage, {
      camera: [0, 0, 70], minDistance: 18, maxDistance: 240, autoRotate: true, autoRotateSpeed: 0.4,
      dof: { aperture: 0.00035, maxblur: 0.0032 },
      build(api) {
        api2 = api;
        resetTree();
        for (let i = 0; i < 3; i++) grow();      // open mid-lineage, not as a single dot
        refit2 = 2;
      },
      tick(api) { if (refit2 > 0) { refit2--; fitObject(api, api.scene, 1.04); } }
    });
    function resetTree() {
      cellMeshes.forEach(m => api2.scene.remove(m));
      edges.forEach(m => api2.scene.remove(m));
      cellMeshes = []; edges = []; depth = 0; rr = rng(909);
      cells = [{ x: 0, y: -20, z: 0, muts: 0, driver: false, angle: 0, spread: 16 }];
      drawCells();
      refresh2();
    }
    function grow() {
      if (depth >= 7 || cells.length > 150) return;
      depth++;
      const next = [];
      let needDriver = driverAdv > 0 && !cells.some(c => c.driver);
      cells.forEach((c, ci) => {
        // a driver clone divides reliably; everyone else sometimes fails to
        const kids = c.driver ? 2 : (rr() < driverAdv ? 1 : 2);
        for (let k = 0; k < kids; k++) {
          let driver = c.driver;
          if (needDriver && ci === (cells.length >> 1) && k === 0) { driver = true; needDriver = false; }
          const a = c.angle + (k ? 1 : -1) * (c.spread / 40);
          next.push({
            x: c.x + Math.sin(a) * c.spread * 0.6,
            y: c.y + 6,
            z: c.z + Math.cos(a * 1.7) * c.spread * 0.25,
            muts: c.muts + poisson(mutRate, rr),
            driver, angle: a, spread: c.spread * 0.62, parent: c
          });
        }
      });
      cells = next.length ? next : cells;
      drawCells();
      refresh2();
    }
    function poisson(lam, r) { let L = Math.exp(-lam), k = 0, p = 1; do { k++; p *= r(); } while (p > L); return k - 1; }
    const cellGeo = new THREE.SphereGeometry(1, 24, 18);
    const branchGeo = new THREE.CapsuleGeometry(0.42, 1, 5, 14);
    const driverMat = mat(PAL.accent2, { rough: 0.26, metal: 0.04, physical: true, clearcoat: 0.6 });
    const plainMat = mat(0x3d8bff, { rough: 0.3, metal: 0.04, physical: true, clearcoat: 0.5 });
    const branchMat = mat(0x46586a, { rough: 0.5, metal: 0.03, physical: true, clearcoat: 0.25 });
    function drawCells() {
      cells.forEach(c => {
        const m = new THREE.Mesh(cellGeo, c.driver ? driverMat : plainMat);
        m.position.set(c.x, c.y, c.z);
        m.scale.setScalar(1.1 + Math.min(2.4, c.muts * 0.09));
        api2.scene.add(m); cellMeshes.push(m);
        if (c.parent) {
          const a = new THREE.Vector3(c.parent.x, c.parent.y, c.parent.z), b = new THREE.Vector3(c.x, c.y, c.z);
          const d = new THREE.Vector3().subVectors(b, a);
          const ln = new THREE.Mesh(branchGeo, branchMat);
          ln.position.copy(a).add(b).multiplyScalar(0.5);
          ln.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.clone().normalize());
          ln.scale.y = d.length() / 1.84;
          api2.scene.add(ln); edges.push(ln);
        }
      });
      refit2 = 2;
    }
    function refresh2() {
      const drivers = cells.filter(c => c.driver).length;
      const mean = cells.reduce((a, c) => a + c.muts, 0) / cells.length;
      out2.set(`divisions: ${depth} · cells shown: ${cells.length}\n` +
        `mean mutations per cell: ${mean.toFixed(1)}\n` +
        `driver clone: ${drivers} / ${cells.length} cells (${(100 * drivers / cells.length).toFixed(0)}%)`);
    }
    f2.controls.append(
      slider({ label: 'Mutations per division', min: 0, max: 5, step: 0.1, value: 1.6, format: v => v.toFixed(1), oninput: v => { mutRate = v; } }),
      slider({ label: 'Driver advantage', min: 0, max: 0.45, step: 0.01, value: 0, format: v => v === 0 ? 'none' : '+' + (v * 100).toFixed(0) + '%', oninput: v => { driverAdv = v; } }),
      el('div', { class: 'ctl' }, el('span', { class: 'lab', text: 'Lineage' }),
        el('div', { class: 'btn-row' },
          button('Divide once', () => grow(), { primary: true }),
          button('×4', () => { for (let i = 0; i < 4; i++) grow(); }),
          button('Reset', () => resetTree()))));

    /* ===================== 4. frequency vs effect ===================== */
    const s3 = el('section', { class: 'band', style: 'padding-top:0' });
    const w3 = el('div', { class: 'wrap' });
    s3.append(w3);
    w3.append(el('div', { class: 'prose' },
      el('h2', { text: 'Frequency against effect, and why study designs differ' }),
      el('p', { html: 'Almost every variant you can detect sits somewhere on a plane of <strong>allele frequency</strong> against <strong>effect size</strong>, and selection keeps the top-right corner nearly empty: a common variant with a large harmful effect would have been removed. What remains are rare variants with large effects (classical Mendelian disease), common variants with tiny effects (the raw material of GWAS), and an under-explored middle.' })));

    const f3 = fig({
      title: 'The allele-frequency / effect-size plane',
      hint: 'switch study design to see what it can detect',
      aspect: '16/9',
      note: 'Axes and the detectability contour are schematic, following the standard depiction of study power; the named examples are real variant classes, placed approximately. The vertical axis mixes odds ratios with standardised effects, so heights are indicative only, and allele frequencies differ between populations — ΔF508, plotted here at its global frequency, is several times commoner in European-ancestry samples. Power depends on sample size, which is why the GWAS region has expanded downward over two decades.'
    });
    w3.append(f3.root);
    let design = 'gwas';
    const POINTS = [
      { x: -2.4, y: 1.4, t: 'CFTR ΔF508 (cystic fibrosis)' },
      { x: -4.8, y: 2.1, t: 'BRCA1 frameshift' },
      { x: -4.2, y: 1.1, t: 'Huntington repeat expansion' },
      { x: -0.85, y: 3, t: 'APOE ε4 (Alzheimer risk)' },
      { x: -1.1, y: 0.22, t: 'TCF7L2 (type 2 diabetes)' },
      { x: -0.9, y: 0.1, t: 'height-associated SNP' },
      { x: -0.5, y: 0.06, t: 'typical GWAS hit' },
      { x: -3.0, y: 0.1, t: 'rare, weak — essentially invisible' }
    ];
    const c3 = canvas2d(ctx, f3.stage, (c, w, h) => {
      const pad = { l: 58, r: 26, t: 28, b: 46 };
      const W = w - pad.l - pad.r, H = h - pad.t - pad.b;
      const X = lf => pad.l + ((lf + 5) / 5) * W;                 // log10 frequency, 1e-5 … 1
      const Y = ef => pad.t + H - ((Math.log10(ef) + 1.4) / 2.6) * H;
      // detectable region
      const regions = {
        gwas: { label: 'Common-variant GWAS (n ≈ 500 000)', path: [[-2.3, 0.02], [0, 0.02], [0, 3], [-2.3, 3]], col: 'rgba(46,230,194,0.14)', edge: 'rgba(46,230,194,0.5)' },
        exome: { label: 'Rare-variant burden testing (exomes)', path: [[-5, 0.35], [-2, 0.35], [-2, 3], [-5, 3]], col: 'rgba(122,162,255,0.14)', edge: 'rgba(122,162,255,0.5)' },
        family: { label: 'Family-based Mendelian mapping', path: [[-5, 0.9], [-3, 0.9], [-3, 3], [-5, 3]], col: 'rgba(255,79,163,0.14)', edge: 'rgba(255,79,163,0.5)' }
      };
      const R = regions[design];
      c.save();
      c.beginPath(); c.rect(pad.l, pad.t, W, H); c.clip();     // keep the region inside the axes
      c.fillStyle = R.col;
      c.beginPath();
      R.path.forEach(([lf, ef], i) => { const px = X(lf), py = Y(ef); i ? c.lineTo(px, py) : c.moveTo(px, py); });
      c.closePath(); c.fill();
      c.strokeStyle = R.edge; c.lineWidth = 1.4; c.stroke();
      c.restore();
      c.strokeStyle = '#1e2832';
      for (let lf = -5; lf <= 0; lf++) {
        c.beginPath(); c.moveTo(X(lf), pad.t); c.lineTo(X(lf), pad.t + H); c.stroke();
        c.fillStyle = PAL.ink3; c.font = "500 11px 'IBM Plex Mono', monospace"; c.textAlign = 'center';
        c.fillText(lf === 0 ? '100%' : `10^${lf}`, X(lf), h - pad.b + 16);
      }
      [0.05, 0.2, 1, 5, 20].forEach(ef => {
        c.strokeStyle = '#1e2832';
        c.beginPath(); c.moveTo(pad.l, Y(ef)); c.lineTo(w - pad.r, Y(ef)); c.stroke();
        c.fillStyle = PAL.ink3; c.textAlign = 'right';
        c.fillText(String(ef), pad.l - 8, Y(ef) + 4);
      });
      c.fillStyle = PAL.ink3; c.textAlign = 'center';
      c.fillText('allele frequency', pad.l + W / 2, h - 10);
      c.save(); c.translate(16, pad.t + H / 2); c.rotate(-Math.PI / 2);
      c.fillText('effect size (odds ratio / SD)', 0, 0); c.restore();
      POINTS.forEach(p => {
        const inside = p.x >= R.path[0][0] && p.x <= R.path[1][0] && p.y >= R.path[0][1];
        c.fillStyle = inside ? PAL.accent : '#4b5a66';
        c.beginPath(); c.arc(X(p.x), Y(p.y), 5, 0, 7); c.fill();
        c.fillStyle = inside ? PAL.ink : PAL.ink3;
        c.font = "500 11px Inter, sans-serif";
        const right = X(p.x) > w * 0.66;
        c.textAlign = right ? 'right' : 'left';
        c.fillText(p.t, X(p.x) + (right ? -9 : 9), Y(p.y) + 4);
      });
      c.fillStyle = PAL.accent2; c.font = "600 12px 'IBM Plex Mono', monospace"; c.textAlign = 'left';
      c.fillText(R.label, pad.l + 8, pad.t + 16);
    });
    f3.controls.append(segmented({
      label: 'Study design', value: 'gwas',
      options: [['gwas', 'GWAS'], ['exome', 'Rare-variant burden'], ['family', 'Family mapping']],
      onchange: v => { design = v; c3.render(); }
    }));

    w3.append(el('div', { class: 'prose' },
      el('h3', { text: 'Interpretation, and the variant of uncertain significance' }),
      el('p', { html: 'Clinical classification follows ACMG-style rules that weigh independent lines of evidence: how often the variant appears in population databases such as gnomAD, whether the position is conserved across species, whether it is a known loss-of-function class, whether it segregates with disease in families, whether functional assays show an effect, and what computational predictors say. The verdict is one of five: pathogenic, likely pathogenic, <strong>uncertain significance</strong>, likely benign, benign.' }),
      el('p', { html: 'The uncomfortable fact is how many land in the middle. Most missense variants that have been <em>classified</em> in ClinVar come back as a <strong>variant of uncertain significance</strong> — not enough evidence either way — and the great majority of missense variants seen in sequencing have never been classified at all. That is the practical motivation behind both deep mutational scanning (measure every possible variant of a gene in an assay) and structure- and sequence-based predictors. When you read the AlphaFold and AlphaGenome chapters, this is the problem they are aimed at: converting "we have never seen this change before" into a calibrated estimate.' })),
      el('div', { class: 'callout warn' },
        el('h4', { text: 'Reference bias' }),
        el('p', { html: 'Everything above is phrased as "differs from the reference" — but the reference is a mosaic stitched from a small number of donors, with most of it from a single individual, and it represents the diversity of human populations very unevenly. It is now being supplemented by a <strong>pangenome</strong> of many assemblies. Variants absent from the reference are systematically harder to detect, which has made some populations look less variable than they are. The measurement shapes the catalogue.' })));

    /* ===================== quiz ===================== */
    const s4 = el('section', { class: 'band', style: 'padding-top:0' });
    s4.append(el('div', { class: 'wrap' }, quiz(ctx, [
      {
        q: 'A single-base deletion occurs in the second of three exons, 100 nt before the final exon junction. Translation hits a premature stop shortly after. What is the most likely outcome?',
        options: ['A truncated protein accumulates', 'The transcript is degraded by nonsense-mediated decay, so the allele makes nothing', 'The spliceosome removes the deletion', 'The protein is normal because the deletion is in an intron'],
        answer: 1,
        why: 'A stop more than ~50–55 nt upstream of the last exon–exon junction marks the transcript for nonsense-mediated decay. This is why most frameshift and nonsense alleles behave as simple loss of one copy rather than as dominant-negative toxic fragments — and why a stop in the last exon can be more dangerous than one in the middle.'
      },
      {
        q: 'Why are most variants identified by GWAS located outside coding exons?',
        options: ['Because coding exons do not vary between people', 'Because non-coding regions are much larger and regulatory variants tend to have small, survivable effects — exactly the profile a common-variant study can detect', 'Because sequencing cannot read exons accurately', 'Because non-coding variants have bigger effects'],
        answer: 1,
        why: 'Coding variants with large effects are kept rare by selection, so they fall outside the frequency range GWAS is powered for. The non-coding genome is ~98% of the sequence and tolerates small-effect regulatory changes, which survive to common frequency. The consequence is that a GWAS hit usually needs a further step to identify the gene it acts on.'
      },
      {
        q: 'A healthy 70-year-old\'s blood shows a TET2 mutation in 8% of cells. What is this?',
        options: ['A germline variant inherited from a parent', 'A sequencing error', 'A somatic clonal expansion — clonal haematopoiesis', 'Evidence of leukaemia'],
        answer: 2,
        why: 'Clonal haematopoiesis of indeterminate potential: a somatic driver in a blood stem cell whose descendants have expanded. It is common with age, is not leukaemia, but does raise the risk of later blood cancer and, interestingly, of cardiovascular disease. A germline variant would be in every cell — at about 50% of sequencing reads if heterozygous — which is how allele fraction distinguishes the two.'
      }
    ])));

    root.append(s1, s2, s3, s4);
  }
};

function barRow(label, value, max, text) {
  return el('div', { class: 'row' },
    el('span', { text: label }),
    el('div', { class: 'barwrap' },
      el('div', { class: 'bar', style: `width:${Math.max(0.6, 100 * value / max)}%` }),
      el('span', { class: 'barlab', text })));
}
