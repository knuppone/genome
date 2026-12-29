import {
  el, fig, makeViewer, segmented, slider, canvas2d, quiz,
  label, mat, groundGrid, PAL, THREE
} from '../kit.js';
import { CHAPTERS } from '../main.js';

/* ---------------------------------------------------------------------------
   A map of prediction tasks. Placement is a judgement call, deliberately
   hedged, and the hover text says what the number rests on.
   x: biological level (0 molecule … 4 organism)
   y: how well the field currently does (0 … 1)
   z: how well we can check an answer (0 no blind benchmark … 1 routine blind test)
--------------------------------------------------------------------------- */
const TASKS = [
  { n: 'Single-domain structure', x: 0, y: 0.92, z: 0.95, t: 'With a deep alignment, predictions are routinely close to experiment. Checked every two years in CASP, which is as close to a blind test as biology gets.' },
  { n: 'Complex and interface structure', x: 0.8, y: 0.62, z: 0.8, t: 'Much better than a decade ago and improving, but interfaces, stoichiometry and induced fit are still where predictions fail, and antibody–antigen remains hard.' },
  { n: 'Disordered ensembles', x: 0.3, y: 0.22, z: 0.35, t: 'Roughly a third of human proteins carry long disordered regions. A single confident coordinate set is the wrong answer shape; what is wanted is a distribution, and the experimental reference data are sparse.' },
  { n: 'Missense pathogenicity', x: 1.1, y: 0.6, z: 0.7, t: 'Conservation plus structure gets you a good ranking, and deep mutational scans now give true held-out tests for individual genes. Calibration across genes, and anything rarer than missense, is weaker.' },
  { n: 'Binder / enzyme design', x: 0.6, y: 0.5, z: 0.95, t: 'Success rates per design are low but you can test thousands, and the answer is unambiguous when it works. Evaluability is the reason this field moves fast.' },
  { n: 'Accessibility, trained cell type', x: 2, y: 0.72, z: 0.75, t: 'Predicting ATAC or ChIP signal in a cell type the model was trained on is largely solved; much of the accuracy comes from local sequence composition rather than regulatory logic.' },
  { n: 'Expression, held-out cell type', x: 2.2, y: 0.33, z: 0.6, t: 'Across-gene correlation looks impressive; the harder question — how expression of one gene differs between individuals or cell types — is where current models are weak.' },
  { n: 'Non-coding variant effect', x: 2.4, y: 0.3, z: 0.5, t: 'Most trait-associated variants are non-coding. Massively parallel reporter assays give partial ground truth, but reporter context is not native chromatin context.' },
  { n: 'Unseen perturbation response', x: 2.6, y: 0.2, z: 0.6, t: 'Perturb-seq atlases make this measurable, and models still struggle to generalise to perturbations, doses or cell types outside the training set.' },
  { n: 'Enhancer design in vivo', x: 3, y: 0.2, z: 0.55, t: 'Synthetic regulatory elements can be made to work in reporters; getting the right expression pattern in a developing animal first try is not something anyone can promise.' },
  { n: 'Mendelian diagnosis', x: 3.6, y: 0.55, z: 0.8, t: 'For known disease genes with clear loss-of-function variants this is clinical routine, with roughly a third to a half of rare-disease cases solved; the unsolved remainder is exactly the hard part.' },
  { n: 'Complex-trait prediction', x: 4, y: 0.2, z: 0.65, t: 'Polygenic scores capture a real but modest fraction of variance for most traits, and transfer poorly across ancestries. Individual-level prediction remains far from clinical use for most traits.' },
  { n: 'Whole-cell simulation', x: 2.8, y: 0.12, z: 0.3, t: 'Whole-cell models exist for the smallest bacteria. For a human cell, we lack both parameters and a way to falsify the result.' }
];

const GLOSSARY = [
  ['2′-OH', 'The hydroxyl on RNA\'s ribose that DNA lacks: it makes RNA reactive, less stable and able to catalyse.', 'rna'],
  ['A-form helix', 'The wider, shorter duplex that double-stranded RNA adopts, with about 11 base pairs per turn.', 'rna'],
  ['Affinity maturation', 'Rounds of somatic hypermutation and selection that improve an antibody\'s binding during an immune response.', 'immune'],
  ['AID', 'The deaminase that mutates cytosines in antibody variable regions, driving somatic hypermutation.', 'immune'],
  ['Allele', 'One of the alternative sequences found at a given position in a population.', 'population'],
  ['AlphaFold 3', 'A co-folding model whose diffusion module predicts proteins together with nucleic acids, ions and ligands.', 'proteindesign'],
  ['Alternative splicing', 'Joining different subsets of exons from one gene to make different mRNAs.', 'gene'],
  ['Antiparallel', 'The two strands of a duplex run in opposite 5′→3′ directions.', 'dna'],
  ['Assembly', 'Reconstructing a genome sequence from overlapping reads.', 'assembly'],
  ['ATAC-seq', 'An assay that maps which regions of chromatin are open to enzymes.', 'epigenome'],
  ['Attention', 'A neural-network operation letting every position weigh every other position directly.', 'ml'],
  ['Base editor', 'A deaminase fused to a Cas9 nickase that converts one base to another without a double-strand break.', 'design'],
  ['Base pair', 'A hydrogen-bonded A–T or G–C unit holding the two strands together.', 'dna'],
  ['Bursting', 'Transcription happening in intermittent bursts rather than at a steady rate.', 'transcription'],
  ['CDR', 'The complementarity-determining loops of an antibody that contact antigen; CDR3 is the most variable.', 'immune'],
  ['Cellular automaton', 'A grid of cells updated by a local rule, producing global pattern.', 'automata'],
  ['Chromatin', 'DNA together with the histones and other proteins packaging it.', 'packing'],
  ['Co-folding model', 'A structure predictor that takes a whole complex — protein plus ligand or nucleic acid — as one input.', 'proteindesign'],
  ['Codon', 'Three bases specifying one amino acid or a stop.', 'code'],
  ['Compartment (A/B)', 'Megabase-scale active and inactive regions seen in Hi-C contact maps.', 'genome3d'],
  ['Coverage', 'The average number of reads overlapping each base of a genome.', 'assembly'],
  ['CpG island', 'A CG-dense region, usually at a promoter, usually unmethylated when active.', 'epigenome'],
  ['CRISPR–Cas9', 'An RNA-guided nuclease used to cut a chosen DNA address.', 'design'],
  ['CTCF', 'A DNA-binding protein whose oriented sites stall cohesin and bound loop domains.', 'genome3d'],
  ['Diffusion model', 'A generative model that learns to denoise, used here to produce protein backbones from noise.', 'proteindesign'],
  ['Embedding', 'The vector a language model assigns to a residue or a whole sequence, usable as a feature for other tasks.', 'languagemodels'],
  ['Enhancer', 'A regulatory element that raises transcription of a gene, sometimes from far away.', 'regulation'],
  ['Epigenetic mark', 'A chemical modification of DNA or histones that is heritable through cell division without changing sequence.', 'epigenome'],
  ['Evoformer', 'The AlphaFold 2 trunk that exchanges information between the alignment and the residue-pair representation.', 'alphafold'],
  ['Exon', 'A segment of a gene retained in the mature mRNA.', 'gene'],
  ['Frameshift', 'An indel not a multiple of three, which changes every codon downstream.', 'code'],
  ['GWAS', 'A scan of common variants for statistical association with a trait.', 'population'],
  ['Hallucination (design)', 'Optimising a sequence until a structure predictor is confident about it — which can fool the predictor.', 'proteindesign'],
  ['Hi-C', 'A method measuring how often pairs of genomic loci are near each other in 3D.', 'genome3d'],
  ['Histone', 'A protein forming the spool that DNA wraps around in a nucleosome.', 'packing'],
  ['Hox genes', 'Clustered transcription factors expressed in the order of their position along both the chromosome and the body axis.', 'development'],
  ['Indel', 'An insertion or deletion of a small number of bases.', 'variation'],
  ['Intron', 'A segment transcribed but spliced out before translation.', 'gene'],
  ['Inverse folding', 'Predicting a sequence that will fold to a given backbone; ProteinMPNN is the standard learned model.', 'proteindesign'],
  ['Lateral inhibition', 'A Notch–Delta rule in which a cell adopting a fate stops its neighbours from doing the same.', 'development'],
  ['Linkage disequilibrium', 'Correlation between nearby variants caused by shared ancestry and limited recombination.', 'population'],
  ['Loop extrusion', 'Cohesin pulling DNA through itself to form a loop until it meets a boundary.', 'genome3d'],
  ['Masked language modelling', 'Hiding tokens in a sequence and training a model to predict them from context, with no labels.', 'languagemodels'],
  ['MHC', 'The cell-surface groove that presents a short peptide to a T-cell receptor; the most polymorphic human locus.', 'immune'],
  ['Morphogen', 'A diffusible signal whose concentration gradient is read as positional information by thresholds.', 'development'],
  ['Motif', 'A short sequence pattern recognised by a protein, described probabilistically.', 'regulation'],
  ['MSA', 'A multiple sequence alignment of homologous sequences across species.', 'alphafold'],
  ['Nucleosome', 'About 147 bp of DNA wrapped around a histone octamer.', 'packing'],
  ['Okazaki fragment', 'A short piece synthesised discontinuously on the lagging strand.', 'replication'],
  ['One-hot encoding', 'Representing each base as a 4-element indicator vector for a model.', 'ml'],
  ['ORF', 'An open reading frame: a stretch of codons from a start to the next stop.', 'code'],
  ['PAM', 'The short motif next to a target site that Cas9 must find before it will unwind DNA.', 'design'],
  ['pLDDT', 'AlphaFold\'s per-residue confidence estimate, which also flags disorder.', 'alphafold'],
  ['Polygenic score', 'A weighted sum of trait-associated alleles across the genome.', 'population'],
  ['Promoter', 'The region where transcription machinery assembles at a gene\'s start.', 'transcription'],
  ['Pseudoknot', 'A base-paired RNA structure in which a loop pairs with sequence outside its own stem.', 'rna'],
  ['Pseudotime', 'An ordering of single cells along an inferred trajectory of change.', 'singlecell'],
  ['Read', 'One contiguous sequence produced by a sequencing instrument.', 'sequencing'],
  ['Receptive field', 'How much input sequence a given unit of a network can see.', 'ml'],
  ['Reprogramming', 'Returning a differentiated cell to pluripotency, classically with Oct4, Sox2, Klf4 and c-Myc.', 'development'],
  ['Ribosome', 'The RNA–protein machine that translates mRNA into protein.', 'translation'],
  ['Riboswitch', 'An mRNA element that binds a small molecule and changes its own gene\'s expression, with no protein involved.', 'rna'],
  ['Ribozyme', 'An RNA that catalyses a chemical reaction; the ribosome\'s peptidyl transferase centre is one.', 'rna'],
  ['RNA-seq', 'Sequencing cDNA from RNA to measure transcript abundance.', 'expression'],
  ['Somatic hypermutation', 'Targeted mutation of antibody variable regions at far above the background mutation rate.', 'immune'],
  ['Splice site', 'The conserved sequence at an intron boundary used by the spliceosome.', 'gene'],
  ['Structural variant', 'A large change: deletion, duplication, inversion or translocation.', 'variation'],
  ['TAD', 'A topologically associating domain: a region of elevated self-contact.', 'genome3d'],
  ['Transcription factor', 'A protein that binds DNA and changes transcription of nearby genes.', 'regulation'],
  ['UMI', 'A random barcode marking an original molecule so PCR duplicates can be collapsed.', 'singlecell'],
  ['UTR', 'Untranslated region at either end of an mRNA, carrying regulatory signals.', 'gene'],
  ['V(D)J recombination', 'The RAG-mediated cutting and rejoining of gene segments that builds each lymphocyte\'s receptor.', 'immune'],
  ['Variant of uncertain significance', 'A variant seen in a patient that current evidence cannot classify.', 'variation'],
  ['Wobble pair', 'A non-Watson–Crick pair, most often G·U, that is common and structurally important in folded RNA.', 'rna'],
  ['Zero-shot variant effect', 'Scoring a mutation by a language model\'s likelihood ratio, without any experimental training data.', 'languagemodels'],
];

export default {
  title: 'Open problems',
  lede: 'The honest closing chapter: what the field still cannot do, why the data we train on bends the answers, and where to go next. Most of the hard problems left are not about reading DNA — they are about predicting what it does in a context nobody has measured.',
  questions: ['What is genuinely unsolved?', 'Why do benchmarks flatter us?', 'Whose genomes are in the data?', 'Where should I read next?'],

  async render(root, ctx) {

    /* ========================= 1. what is unsolved ========================= */
    const s1 = el('section', { class: 'band' });
    const w1 = el('div', { class: 'wrap' });
    s1.append(w1);
    w1.append(el('div', { class: 'prose' },
      el('h2', { text: 'Solved, nearly solved, and not solved' }),
      el('p', { html: 'It is worth being precise about what the last decade actually delivered. Sequencing a genome is solved. Assembling one end to end is solved for a reference-quality sample. Predicting the folded structure of a well-aligned single domain is, for most practical purposes, solved. Each of those is a problem with a <strong>clean input, a single answer, and a way to check it</strong>.' }),
      el('p', { html: 'Almost everything still open fails at least one of those three conditions. Predicting what a non-coding variant does requires knowing the cell type, the developmental stage and the environment. Predicting a protein\'s <em>function</em> from its sequence is not the same problem as predicting its shape, and is far less constrained by data. Predicting how a cell responds to a perturbation it has never seen asks a model to extrapolate rather than interpolate. And for most of these, there is no CASP — no regular blind test where everyone\'s predictions are scored on data nobody had. Without that, apparent progress and benchmark drift are hard to tell apart.' }),
      el('p', { html: 'A second structural problem: much of biology\'s ground truth is itself a model. Gene annotations change between GENCODE releases. "Cell type" is a clustering decision (<a href="#/singlecell">Single cells</a>). Pathogenicity labels in clinical databases are partly derived from the same computational predictors we then evaluate against them, which quietly inflates every reported accuracy. When you see a genomics model reporting 0.95 AUROC, the first question is not "how was it trained" but "what exactly is the label, and who made it".' })));

    const f1 = fig({
      title: 'What we can predict, and how well we can check it',
      hint: 'orbit · hover a task',
      aspect: '16/9',
      legend: [['#2ee6c2', 'largely works'], ['#ffb02e', 'partial'], ['#ff4d5e', 'open problem']],
      note: 'Placement is an editorial judgement, hedged on purpose, reflecting the state of the field as of the mid-2020s — not a measurement. The third axis is the one usually left out: whether an independent party can check an answer. Tasks with cheap, unambiguous tests improve fastest, which is itself a lesson about where to work.'
    });
    w1.append(f1.root);

    /* Exact front-on framing: fitObject() in pdb.js samples every 11th vertex,
       which skews the centre on scenes of a few primitives. */
    function fitBox(api, obj, pad = 1.03) {
      obj.updateWorldMatrix(true, true);
      const bb = new THREE.Box3().setFromObject(obj);
      if (!isFinite(bb.min.x)) return;
      const c = bb.getCenter(new THREE.Vector3());
      const sz = bb.getSize(new THREE.Vector3());
      const cam = api.camera, cv = api.renderer.domElement;
      const w = cv.clientWidth || cv.width, h = cv.clientHeight || cv.height;
      if (w && h) { cam.aspect = w / h; cam.updateProjectionMatrix(); }
      const t = Math.tan(THREE.MathUtils.degToRad(cam.fov) / 2);
      const d = Math.max((sz.y / 2) / t, (sz.x / 2) / (t * Math.max(0.3, cam.aspect))) * pad + sz.z / 2;
      cam.position.set(c.x, c.y, c.z + d);
      api.controls.target.copy(c);
      api.controls.update();
      api.setHome();
    }

    /* Hand-placed number offsets. Several tasks sit within a sphere radius of
       each other, so an automatic rule either collides or looks arbitrary. */
    const TAG_OFF = [
      [0, 3.0], [-2.7, 2.8], [-2.5, 2.6], [2.7, 2.8], [-2.7, 2.6], [0, 3.2],
      [-2.9, 2.4], [2.5, 3.6], [-3.6, -2.4], [2.5, 2.8], [0, 3.2], [2.5, 2.8], [0.6, -3.4]
    ];
    let markers = [];
    let mapRefit = null;
    makeViewer(ctx, f1.stage, {
      camera: [0, 0, 60],
      build(api) {
        const SX = 13, SY = 30, SZ = 8;
        const FLOOR = -13;
        const gx = v => (v - 2) * SX, gy = v => v * SY + FLOOR, gz = v => (v - 0.5) * SZ * 2;
        const g = new THREE.Group();
        const floor = groundGrid(42, 12, FLOOR);
        g.add(floor);

        /* a value axis on the left, so "how well it works" is a readable number
           rather than a height you have to guess at */
        const axMat = mat(0x44566a, { rough: 0.55 });
        const axis = new THREE.Mesh(new THREE.CapsuleGeometry(0.16, SY, 6, 12), axMat);
        axis.position.set(gx(-0.55), gy(0.5), 0);
        g.add(axis);
        const tickGeo = new THREE.CapsuleGeometry(0.1, 1.1, 4, 8);
        [0, 0.25, 0.5, 0.75, 1].forEach(v => {
          const t = new THREE.Mesh(tickGeo, axMat);
          t.rotation.z = Math.PI / 2;
          t.position.set(gx(-0.55) - 0.75, gy(v), 0);
          g.add(t);
          const l = label(v.toFixed(2), { color: PAL.ink3, size: 1.9 });
          l.center.set(1, 0.5);
          l.position.set(gx(-0.55) - 1.8, gy(v), 0);
          g.add(l);
        });

        const sphere = new THREE.SphereGeometry(1, 24, 18);
        const dropGeo = new THREE.CylinderGeometry(0.085, 0.085, 1, 8);
        markers = TASKS.map((t, i) => {
          const col = t.y > 0.55 ? PAL.accent : t.y > 0.3 ? PAL.warn : '#ff4d5e';
          const m = new THREE.Mesh(sphere, mat(col, {
            rough: 0.26, metal: 0.05, physical: true, clearcoat: 0.6,
            emissive: col, emissiveIntensity: 0.3
          }));
          m.position.set(gx(t.x), gy(t.y), gz(t.z));
          m.scale.setScalar(1.5);
          m.userData = t;
          g.add(m);
          const len = Math.max(0.2, m.position.y - FLOOR);
          const drop = new THREE.Mesh(dropGeo,
            mat(col, { rough: 0.7, transparent: true, opacity: 0.4, env: 0.3 }));
          drop.scale.y = len;
          drop.position.set(m.position.x, FLOOR + len / 2, m.position.z);
          g.add(drop);
          /* number tags alternate side so neighbouring markers do not collide */
          const tag = label(String(i + 1), { color: PAL.ink, size: 2.2, weight: 800 });
          const off = TAG_OFF[i] || [0, 2.8];
          tag.position.set(m.position.x + off[0], m.position.y + off[1], m.position.z);
          g.add(tag);
          return m;
        });

        /* axis captions, placed below the floor so nothing sits on the data */
        const cap = (text, y, size, color) => {
          const l = label(text, { color, size });
          l.position.set(0, y, gz(1) + 1.5);
          g.add(l);
        };
        cap('molecule   →   cell   →   organism', FLOOR - 2.8, 2.7, PAL.ink2);
        cap('near edge: no blind test   ·   far edge: blind tests exist', FLOOR - 5.2, 2.0, PAL.ink3);
        const yl = label('↑ how well the field does it', { color: PAL.ink2, size: 1.9 });
        yl.position.set(gx(-0.55) + 9, gy(1) + 4.2, 0);
        g.add(yl);

        api.scene.add(g);
        const fit = () => fitBox(api, g, 1.02);
        fit();
        let t0 = 0, done = false;
        mapRefit = dt => { if (done) return; t0 += dt || 0.016; if (t0 > 0.4) { done = true; fit(); } };
        api.hover(() => markers, hit => {
          const d = hit.object.userData;
          return `${TASKS.indexOf(d) + 1}. ${d.n}\n\n${d.t}`;
        });
      },
      tick(api, dt) { if (mapRefit) mapRefit(dt); }
    });

    f1.root.append(el('div', {
      class: 'fig-note',
      style: 'border-top:1px solid var(--line);columns:330px;column-gap:28px'
    }, TASKS.map((t, i) => el('p', { style: 'margin:0 0 9px;break-inside:avoid' },
      el('strong', { style: 'color:var(--ink)', text: `${i + 1}. ${t.n} — ` }), t.t))));

    w1.append(el('div', { class: 'callout warn' },
      el('h4', { text: 'The evaluation trap, in one sentence' }),
      el('p', { html: 'A random train/test split of genomic regions leaks, because nearby regions are correlated by linkage and distant ones by homology — hold out <strong>whole chromosomes</strong>, and where you can, whole species or whole cell types, or you are measuring memorisation with extra steps.' })));

    /* ========================== 2. the data problem ======================== */
    const s2 = el('section', { class: 'band', style: 'padding-top:0' });
    const w2 = el('div', { class: 'wrap' });
    s2.append(w2);
    w2.append(el('div', { class: 'prose' },
      el('h2', { text: 'Whose genomes, whose cells' }),
      el('p', { html: 'Every model in <a href="#/ml">Track 4</a> inherits the shape of the data it was trained on, and genomics data are not a random sample of biology. Participants in published genome-wide association studies are overwhelmingly of European ancestry — analyses of the GWAS Catalogue have repeatedly put the figure around four-fifths, improving slowly. The consequence is mechanical rather than political: a polygenic score built from one population loses accuracy in proportion to genetic distance from it, typically by a factor of two to five in individuals of African ancestry, because the tag variants used as proxies are in different linkage with the causal variants (<a href="#/population">Populations</a>).' }),
      el('p', { html: 'The same problem recurs at every level. A single linear reference genome makes reads from under-represented haplotypes align worse, which is the argument for pangenome references. Functional genomics leans heavily on a handful of immortalised cell lines — K562, HepG2, GM12878 — whose karyotypes and regulatory states are not those of primary tissue. Bulk measurements of a tissue are a weighted average over cell types, so a difference between samples can be a difference in composition, not in regulation. And batch effects correlate with everything, because samples are processed in the order they arrive.' }),
      el('p', { html: 'None of this makes the data useless. It makes the <strong>scope of a claim</strong> smaller than the headline: this model predicts this assay in these cell lines for these haplotypes. Saying so is not hedging — it is the actual result.' })));

    const f2 = fig({
      title: 'Two consequences of an unrepresentative sample',
      hint: 'switch panel · drag the slider',
      aspect: '16/8',
      legend: [[PAL.accent2, 'European ancestry'], [PAL.accent3, 'every other group'], [PAL.accent, 'polygenic-score accuracy (second panel)']],
      note: 'Left: approximate ancestry shares among participants in published GWAS, as reported in analyses of the GWAS Catalogue over roughly 2016–2021; the exact split depends on the snapshot and on whether studies or individuals are counted, so read the orders of magnitude. Right: an illustrative curve of the widely reported attenuation of polygenic score accuracy with genetic distance from the discovery cohort — a sketch of a documented effect, not a fit to a specific dataset.'
    });
    w2.append(f2.root);
    let panel = 'ancestry', dist = 0.5;
    const ANC = [['European', 80], ['East Asian', 11], ['African', 2.5], ['Hispanic / Latin American', 1.5], ['South Asian', 1.5], ['Other / unreported', 3.5]];
    const c2 = canvas2d(ctx, f2.stage, (c, w, h) => {
      c.textBaseline = 'middle';
      if (panel === 'ancestry') {
        const pad = { l: Math.min(190, w * 0.3), r: 70, t: 46, b: 46 };
        const W = Math.max(40, w - pad.l - pad.r);
        c.fillStyle = PAL.ink; c.font = "600 13.5px Inter, sans-serif"; c.textAlign = 'left';
        c.fillText('Ancestry of GWAS participants (approximate)', 14, 22);
        /* a percentage scale behind the bars: without it "~80%" is a number
           beside a bar rather than a length you can compare */
        for (let v = 0; v <= 100.01; v += 20) {
          const px = pad.l + W * v / 100;
          c.strokeStyle = v === 0 ? '#36485a' : '#1a232c'; c.lineWidth = 1;
          c.beginPath(); c.moveTo(px, pad.t - 8); c.lineTo(px, h - pad.b + 6); c.stroke();
          c.fillStyle = PAL.ink3; c.font = "500 10.5px 'IBM Plex Mono', monospace"; c.textAlign = 'center';
          c.fillText(v + '%', px, h - pad.b + 18);
        }
        c.fillStyle = PAL.ink2; c.font = "600 11px Inter, sans-serif"; c.textAlign = 'center';
        c.fillText('share of participants', pad.l + W / 2, h - pad.b + 34);
        ANC.forEach((a, i) => {
          const rowH = (h - pad.t - pad.b) / ANC.length;
          const y = pad.t + i * rowH + rowH / 2, bh = Math.min(26, rowH - 8);
          c.fillStyle = PAL.ink2; c.font = "500 12.5px Inter, sans-serif"; c.textAlign = 'right';
          c.fillText(a[0], pad.l - 12, y);
          c.fillStyle = '#1e2832';
          c.beginPath(); c.roundRect(pad.l, y - bh / 2, W, bh, 5); c.fill();
          c.fillStyle = i === 0 ? PAL.accent2 : PAL.accent3;
          c.beginPath(); c.roundRect(pad.l, y - bh / 2, Math.max(3, W * a[1] / 100), bh, 5); c.fill();
          c.fillStyle = PAL.ink; c.font = "500 11.5px 'IBM Plex Mono', monospace"; c.textAlign = 'left';
          c.fillText(`~${a[1]}%`, pad.l + W * a[1] / 100 + 8, y);
        });
      } else {
        const pad = { l: 58, r: 20, t: 44, b: 44 };
        const W = Math.max(40, w - pad.l - pad.r), H = Math.max(30, h - pad.t - pad.b);
        const x = d => pad.l + d * W, y = v => pad.t + H * (1 - v);
        c.fillStyle = PAL.ink; c.font = "600 13.5px Inter, sans-serif"; c.textAlign = 'left';
        c.fillText('Relative accuracy of a polygenic score away from its discovery cohort', 14, 22);
        c.strokeStyle = '#1e2832'; c.lineWidth = 1;
        for (let v = 0; v <= 1.001; v += 0.25) {
          c.beginPath(); c.moveTo(pad.l, y(v)); c.lineTo(w - pad.r, y(v)); c.stroke();
          c.fillStyle = PAL.ink3; c.font = "500 11px 'IBM Plex Mono', monospace"; c.textAlign = 'right';
          c.fillText((v * 100).toFixed(0) + '%', pad.l - 8, y(v));
        }
        const f = d => Math.exp(-1.6 * d);
        c.strokeStyle = PAL.accent; c.lineWidth = 2.6;
        c.beginPath();
        for (let d = 0; d <= 1.001; d += 0.02) { const px = x(d), py = y(f(d)); d ? c.lineTo(px, py) : c.moveTo(px, py); }
        c.stroke();
        c.strokeStyle = PAL.accent2; c.setLineDash([3, 3]); c.lineWidth = 1.4;
        c.beginPath(); c.moveTo(x(dist), pad.t); c.lineTo(x(dist), pad.t + H); c.stroke(); c.setLineDash([]);
        c.fillStyle = PAL.accent2;
        c.beginPath(); c.arc(x(dist), y(f(dist)), 5.5, 0, 7); c.fill();
        c.font = "500 12px 'IBM Plex Mono', monospace"; c.textAlign = 'left';
        c.fillText(`${(f(dist) * 100).toFixed(0)}% of original accuracy`, Math.min(w - 190, x(dist) + 10), y(f(dist)) - 16);
        c.strokeStyle = '#36485a'; c.lineWidth = 1;
        c.beginPath(); c.moveTo(pad.l, y(0)); c.lineTo(w - pad.r, y(0)); c.stroke();
        for (let d = 0; d <= 1.001; d += 0.25) {
          c.beginPath(); c.moveTo(x(d), y(0)); c.lineTo(x(d), y(0) + 5); c.stroke();
        }
        c.save();
        c.translate(15, pad.t + H / 2); c.rotate(-Math.PI / 2);
        c.textAlign = 'center'; c.font = "600 11px Inter, sans-serif"; c.fillStyle = PAL.ink2;
        c.fillText('accuracy, relative to the discovery cohort', 0, 0);
        c.restore();
        c.fillStyle = PAL.ink3; c.font = "500 11.5px Inter, sans-serif"; c.textAlign = 'center';
        c.fillText('same population as discovery cohort', x(0.2), h - 16);
        c.fillText('genetically distant population', x(0.84), h - 16);
        c.fillStyle = PAL.ink2; c.font = "600 11px Inter, sans-serif";
        c.fillText('genetic distance  →', x(0.5), h - 31);
      }
    });
    const distSlider = slider({
      label: 'Genetic distance', min: 0, max: 1, step: 0.01, value: 0.5,
      format: v => v.toFixed(2), oninput: v => { dist = v; c2.render(); }
    });
    f2.controls.append(
      segmented({
        label: 'Panel', value: 'ancestry',
        options: [['ancestry', 'Who is in the data'], ['pgs', 'What it costs']],
        onchange: v => { panel = v; distSlider.style.display = v === 'pgs' ? '' : 'none'; c2.render(); }
      }), distSlider);
    distSlider.style.display = 'none';

    /* ============================ 3. where next ============================ */
    const s3 = el('section', { class: 'band', style: 'padding-top:0' });
    const w3 = el('div', { class: 'wrap' });
    s3.append(w3);
    w3.append(el('div', { class: 'prose' },
      el('h2', { text: 'Where the field is pushing' }),
      el('p', { html: 'Four directions are absorbing most of the effort. <strong>Virtual-cell and foundation-model programmes</strong> aim at one model spanning sequence, expression, perturbation and imaging, on the bet that joint training transfers across assays; the open question is whether the available data constrain such a model enough to make it predictive rather than merely fluent. <strong>Perturbation atlases</strong> — large Perturb-seq and chemical-screen panels — are being built precisely because interventional data, unlike observational data, support causal claims. <strong>Long-read pangenomes</strong> replace the single reference with a graph of many haplotypes, which fixes a bias rather than adding a capability, and is probably the highest-value unglamorous work in the field. <strong>Generative protein design</strong> — diffusion and flow models producing backbones, then sequences — has already yielded binders and enzymes validated in the lab, helped enormously by the fact that a design either binds or it does not.' }),
      el('p', { html: 'The methodological shift worth noticing is <strong>lab-in-the-loop</strong>: a model proposes, a robotic or pooled assay measures thousands of proposals, and the measurements retrain the model. That loop converts an evaluation problem into a data-generation problem, and it is why the tasks at the "blind test exists" end of the map above improve so much faster than the rest.' }),
      el('h3', { text: 'Safety, briefly and plainly' }),
      el('p', { html: 'The same tools that design a binder can in principle be misused, and the field\'s response has converged on a few practical controls: screening of commercial DNA synthesis orders against sequences of concern, staged or gated access to the most capable design models, and biosafety review before wet-lab work. These are policy and process questions rather than technical ones, and they are a reason some capabilities are deliberately not distributed as open weights. This chapter will not go further than naming them — that is the right level of detail for a course.' })));

    w3.append(el('div', { class: 'grid', style: 'margin:22px 0 6px' },
      card('~1/3', 'of human proteins', 'carry long intrinsically disordered regions, for which a single predicted structure is the wrong kind of answer.'),
      card('~80%', 'of GWAS participants', 'are of European ancestry in catalogue-wide analyses — the main reason polygenic scores transfer badly.'),
      card('2 yr', 'between CASP rounds', 'is how often structure prediction gets a genuine blind test. Most genomics tasks never get one.'),
      card('~50%', 'of rare-disease cases', 'remain unsolved after whole-genome sequencing, which is the clearest measure of how much of the non-coding genome we still cannot read.')));

    /* =========================== 4. going deeper =========================== */
    const s4 = el('section', { class: 'band', style: 'padding-top:0' });
    const w4 = el('div', { class: 'wrap' });
    s4.append(w4);
    const link = (name, url, what) => el('li', {},
      el('a', { href: url, target: '_blank', rel: 'noopener', text: name }), ' — ', what);
    w4.append(el('div', { class: 'prose' },
      el('h2', { text: 'How to go deeper' }),
      el('p', { html: 'The fastest way to make any of this concrete is to load real data and look at it. Everything below is free and public.' }),
      el('h3', { text: 'Browse and query' }),
      el('ul', {},
        link('UCSC Genome Browser', 'https://genome.ucsc.edu', 'the canonical way to look at a locus with annotation tracks stacked under it'),
        link('Ensembl', 'https://www.ensembl.org', 'genes, transcripts, comparative genomics, and a usable REST API'),
        link('NCBI', 'https://www.ncbi.nlm.nih.gov', 'sequence archives, PubMed, BLAST, and the rest of the plumbing'),
        link('IGV', 'https://igv.org', 'desktop and web viewer for your own BAM, VCF and bigWig files')),
      el('h3', { text: 'Variation, expression, regulation' }),
      el('ul', {},
        link('gnomAD', 'https://gnomad.broadinstitute.org', 'population allele frequencies — the first stop for "is this variant rare?"'),
        link('ClinVar', 'https://www.ncbi.nlm.nih.gov/clinvar/', 'submitted clinical interpretations, with all the inconsistency that implies'),
        link('GTEx', 'https://gtexportal.org', 'expression and eQTLs across dozens of human tissues'),
        link('ENCODE', 'https://www.encodeproject.org', 'chromatin, binding and accessibility data across cell types'),
        link('Human Cell Atlas', 'https://www.humancellatlas.org', 'single-cell reference atlases by tissue'),
        link('DepMap', 'https://depmap.org', 'CRISPR knockout screens across hundreds of cancer cell lines')),
      el('h3', { text: 'Structure' }),
      el('ul', {},
        link('RCSB PDB', 'https://www.rcsb.org', 'every experimentally determined structure, with the coordinates this course uses'),
        link('AlphaFold DB', 'https://alphafold.ebi.ac.uk', 'predicted structures with per-residue confidence, for most known proteins'),
        link('UniProt', 'https://www.uniprot.org', 'protein sequences with curated functional annotation')),
      el('h3', { text: 'Learn by doing' }),
      el('ul', {},
        link('Rosalind', 'https://rosalind.info', 'bioinformatics problems solved by writing code, starting from counting nucleotides'),
        link('Biopython', 'https://biopython.org', 'sequence and file-format handling in Python'),
        link('pysam', 'https://pysam.readthedocs.io', 'reading BAM/CRAM/VCF properly instead of parsing text'),
        link('scanpy', 'https://scanpy.readthedocs.io', 'the standard single-cell analysis stack in Python'),
        link('Bioconductor', 'https://bioconductor.org', 'the equivalent ecosystem in R, including DESeq2 and limma'),
        link('nf-core', 'https://nf-co.re', 'maintained, reproducible pipelines for the standard workflows')),
      el('h3', { text: 'Books worth the time' }),
      el('ul', {},
        el('li', {}, el('strong', { text: 'Molecular Biology of the Cell' }), ' (Alberts et al.) — the reference for Track 1, readable in pieces.'),
        el('li', {}, el('strong', { text: 'An Introduction to Systems Biology' }), ' (Uri Alon) — network motifs and dynamics, and the clearest derivations in the field.'),
        el('li', {}, el('strong', { text: 'Biological Sequence Analysis' }), ' (Durbin, Eddy, Krogh, Mitchison) — the probabilistic foundations under alignment and HMMs.'),
        el('li', {}, el('strong', { text: 'Bioinformatics Data Skills' }), ' (Vince Buffalo) — the practical craft: file formats, pipelines, not losing your own data.'))));

    /* ============================= 5. glossary ============================= */
    const s5 = el('section', { class: 'band', style: 'padding-top:0' });
    const w5 = el('div', { class: 'wrap' });
    s5.append(w5);
    w5.append(el('div', { class: 'prose' }, el('h2', { text: 'Glossary' }),
      el('p', { text: 'Every term used across the thirty chapters, with the chapter where it is explained properly.' })));
    const filterInput = el('input', { type: 'text', placeholder: 'Filter terms…', 'aria-label': 'Filter glossary' });
    w5.append(el('div', { style: 'max-width:420px;margin:18px 0 6px' }, filterInput));
    const tbody = el('tbody');
    const count = el('p', { class: 'fig-note', style: 'padding-left:0;border:0' });
    /* titles come from the registry, so the glossary cannot drift from the nav */
    const chapterTitle = Object.fromEntries(CHAPTERS.map(c => [c.id, c.title]));
    function paint(q = '') {
      const needle = q.trim().toLowerCase();
      tbody.innerHTML = '';
      const rows = GLOSSARY.filter(([t, d]) => !needle || t.toLowerCase().includes(needle) || d.toLowerCase().includes(needle));
      rows.forEach(([t, d, ch]) => tbody.append(el('tr', {},
        el('td', { style: 'white-space:nowrap' }, el('strong', { text: t })),
        el('td', { text: d }),
        el('td', { style: 'white-space:nowrap' }, el('a', { href: `#/${ch}`, text: chapterTitle[ch] || ch })))));
      count.textContent = `${rows.length} of ${GLOSSARY.length} terms`;
      if (!rows.length) tbody.append(el('tr', {}, el('td', { colspan: 3, text: 'No term matches that.' })));
    }
    filterInput.addEventListener('input', () => paint(filterInput.value));
    paint();
    w5.append(el('div', { class: 'tablewrap' },
      el('table', { class: 'stack' },
        el('thead', {}, el('tr', {}, el('th', { text: 'Term' }), el('th', { text: 'Definition' }), el('th', { text: 'Chapter' }))),
        tbody)), count);

    w5.append(el('div', { class: 'callout', style: 'margin-top:28px' },
      el('h4', { text: 'Where to stop reading and start doing' }),
      el('p', { html: 'Pick one locus you care about — a gene behind a disease in your family, a crop trait, anything — and follow it through the whole course: find it in the UCSC browser, look at its variants in gnomAD, its expression in GTEx, its structure in AlphaFold DB, and the regulatory elements near it in ENCODE. One gene understood end to end teaches more than twenty summaries.' })));

    /* =============================== quiz ================================== */
    const s6 = el('section', { class: 'band', style: 'padding-top:0' });
    s6.append(el('div', { class: 'wrap' }, quiz(ctx, [
      {
        q: 'A model predicts chromatin accessibility from sequence with 0.93 AUROC on a random held-out split. What is the first thing to check?',
        options: [
          'Whether the learning rate was tuned',
          'Whether held-out regions are independent of training regions, and what a GC-content-only baseline scores',
          'Whether the model has enough parameters',
          'Whether the ROC curve was plotted correctly'
        ],
        answer: 1,
        why: 'Neighbouring regions share sequence composition and are often paralogous, so a random split leaks. And accessibility is strongly predictable from CpG and GC content alone — a trivial baseline frequently reaches a surprisingly high AUROC, so the real question is how much the model adds above it. Chromosome-held-out splits plus a composition baseline are the minimum honest evaluation.'
      },
      {
        q: 'AlphaFold returns a structure for a protein at pLDDT 45 across most of its length. The best reading is:',
        options: [
          'The prediction failed and should be rerun',
          'The protein is probably disordered or conformationally heterogeneous in that region',
          'The sequence contains an error',
          'The structure is correct but low resolution'
        ],
        answer: 1,
        why: 'Low pLDDT is informative rather than merely disappointing: it correlates well with intrinsic disorder, so a long low-confidence stretch is evidence about the protein, not only about the model. The right next step is a disorder-aware analysis, not a rerun — and it is a reminder that a single static structure is the wrong representation for about a third of the human proteome.'
      },
      {
        q: 'A polygenic score for a trait explains 12% of variance in the cohort it was derived from. Applied in a genetically distant population, you should expect:',
        options: [
          'About the same performance, since the causal biology is shared',
          'Substantially lower performance, largely because tag variants are in different linkage with causal variants',
          'Better performance, because of greater genetic diversity',
          'No performance at all'
        ],
        answer: 1,
        why: 'Most GWAS hits are tags, not causal variants, and the correlation between a tag and its causal neighbour depends on local linkage structure, which differs between populations. Allele frequencies and effect modification also differ. The effect is well documented — commonly a two- to five-fold drop — and it is a data problem, not a biological statement about the populations involved.'
      }
    ])));

    root.append(s1, s2, s3, s4, s5, s6);
  }
};

function card(stat, title, body) {
  return el('article', { class: 'card' },
    el('span', { class: 'stat', text: stat }),
    el('h4', { text: title }),
    el('p', { text: body }));
}
