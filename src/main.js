/* main.js — chapter registry, hash router, sidebar, progress. */
import { el, esc } from './kit.js';

export const TRACKS = [
  {
    id: 'foundations', name: 'The molecule',
    blurb: 'What the genome physically is, and how a cell reads it.',
    chapters: [
      ['dna', 'The double helix', 'Bases, pairing, grooves, and why the shape matters'],
      ['packing', 'Packing a genome', 'Two metres of DNA inside a nucleus 6 µm wide'],
      ['replication', 'Copying the code', 'Forks, polymerases, proofreading and the cost of errors'],
      ['transcription', 'Transcription', 'Promoters, polymerase, the bubble, the transcript'],
      ['gene', 'Anatomy of a gene', 'Exons, introns, UTRs, splicing and isoforms'],
      ['rna', 'RNA in its own right', 'Folding, real tRNA and ribozyme structures, the RNA world'],
      ['code', 'The genetic code', 'Codons, frames, degeneracy, and reading an ORF'],
      ['translation', 'Translation', 'The ribosome as a two-site machine'],
      ['protein', 'Protein structure', 'Four levels, real coordinates, a hydrophobic core'],
      ['cell', 'The cell around it', 'Compartments, signalling, and the cell cycle']
    ]
  },
  {
    id: 'control', name: 'Control and variation',
    blurb: 'Why identical genomes build different cells, and how genomes differ.',
    chapters: [
      ['regulation', 'Gene regulation', 'Transcription factors, motifs, enhancers, bursting'],
      ['epigenome', 'The epigenome', 'Methylation, histone marks, accessibility'],
      ['development', 'Building a body', 'Morphogens, Hox genes, lineage trees, reprogramming'],
      ['genome3d', '3D genome', 'Loops, TADs, compartments and Hi-C maps'],
      ['variation', 'Variation', 'SNVs to structural variants, and what they do'],
      ['population', 'Populations', 'Drift, selection, linkage, GWAS and heritability'],
      ['immune', 'Immune diversity', 'V(D)J recombination, antibodies, MHC and T-cell receptors']
    ]
  },
  {
    id: 'measure', name: 'Measuring it',
    blurb: 'Every dataset a model learns from started as a physical measurement.',
    chapters: [
      ['sequencing', 'Reading DNA', 'Sanger, sequencing-by-synthesis, nanopore, reads'],
      ['assembly', 'Reads to genomes', 'Alignment, pileups, variant calls, assembly graphs'],
      ['expression', 'Measuring expression', 'RNA-seq counts, normalisation, differential tests'],
      ['singlecell', 'Single cells', 'From a count matrix to an embedding of cell states']
    ]
  },
  {
    id: 'compute', name: 'Computing with it',
    blurb: 'The machine-learning layer: structure, function, and emergence.',
    chapters: [
      ['ml', 'Learning from sequence', 'One-hot, convolutions, attention, training, honesty'],
      ['languagemodels', 'Language models of life', 'Masked tokens, embeddings, ESM, zero-shot effects'],
      ['alphafold', 'AlphaFold', 'Coevolution, the Evoformer, structure module, pLDDT'],
      ['proteindesign', 'Designing proteins', 'Hallucination, diffusion, inverse folding, binders'],
      ['alphagenome', 'AlphaGenome', 'A million bases in, function out, variants scored'],
      ['automata', 'Cellular automata', 'Rules, emergence, Turing patterns, morphogenesis'],
      ['grn', 'Regulatory networks', 'Switches, oscillators, attractors as cell types'],
      ['design', 'Editing and design', 'CRISPR, base and prime editing, synthetic circuits'],
      ['frontier', 'Open problems', 'What is still unsolved, and how to go deeper']
    ]
  }
];

export const CHAPTERS = TRACKS.flatMap(t => t.chapters.map(([id, title, sub]) => ({ id, title, sub, track: t.id })));
const INDEX = new Map(CHAPTERS.map((c, i) => [c.id, i]));

/* ---------- progress ---------- */
const KEY = 'genome-atlas:done';
const loadDone = () => { try { return new Set(JSON.parse(localStorage.getItem(KEY) || '[]')); } catch { return new Set(); } };
let done = loadDone();
const saveDone = () => { try { localStorage.setItem(KEY, JSON.stringify([...done])); } catch { } };

function paintProgress() {
  const n = done.size, total = CHAPTERS.length;
  document.getElementById('progressText').textContent = `${n} / ${total}`;
  document.getElementById('progressFill').style.width = (100 * n / total) + '%';
  document.querySelectorAll('.nav-link').forEach(a => {
    a.classList.toggle('done', done.has(a.dataset.id));
  });
}

/* ---------- sidebar ---------- */
function buildSidebar() {
  const nav = document.getElementById('sidebar');
  nav.innerHTML = '';
  nav.append(el('a', { class: 'nav-link', href: '#/', 'data-id': '__home' },
    el('span', { class: 'n', text: '•' }), 'Start here'));
  TRACKS.forEach((t, ti) => {
    nav.append(el('div', { class: 'track-label', text: `${ti + 1} · ${t.name}` }));
    t.chapters.forEach(([id, title]) => {
      const i = INDEX.get(id) + 1;
      nav.append(el('a', { class: 'nav-link', href: `#/${id}`, 'data-id': id },
        el('span', { class: 'n', text: String(i).padStart(2, '0') }), title));
    });
  });
  const reset = el('button', {
    type: 'button', class: 'nav-reset',
    text: 'Reset progress'
  });
  reset.addEventListener('click', () => {
    if (!done.size) return;
    done = new Set(); saveDone(); paintProgress();
    document.querySelectorAll('.chapnav .btn.primary').forEach(b => { b.textContent = 'Mark chapter complete'; });
  });
  nav.append(el('div', { class: 'nav-foot' }, reset));
}

/* ---------- lifecycle ---------- */
let cleanups = [];
function makeCtx(chapter) {
  const scored = new Set();
  return {
    chapter,
    onCleanup(fn) { cleanups.push(fn); },
    scored(i) { scored.add(i); },
    markDone() { done.add(chapter.id); saveDone(); paintProgress(); }
  };
}
function teardown() { cleanups.forEach(fn => { try { fn(); } catch (e) { console.warn(e); } }); cleanups = []; }

/* ---------- home ---------- */
async function renderHome(main, ctx) {
  const { makeViewer, fitView } = await import('./kit.js');
  const { buildHelix } = await import('./lib/helix.js');

  const hero = el('section', { class: 'band hero' });
  const stage = el('div', { class: 'viewer' });
  hero.append(el('div', { class: 'wrap hero-grid' },
    el('div', {},
      el('span', { class: 'kicker', text: 'An interactive course in four tracks' }),
      el('h1', { html: 'Understand the <em>genome</em>, in three dimensions' }),
      el('p', {
        class: 'lede',
        text: 'Thirty chapters that start with the chemistry of a base pair and end with the models — AlphaFold, AlphaGenome, regulatory networks — that now predict what a genome does. Every idea comes with something you can rotate, scrub and break.'
      }),
      el('div', { class: 'btn-row' },
        el('a', { class: 'btn primary', href: '#/dna' }, 'Begin with the double helix'),
        el('a', { class: 'btn', href: '#/alphafold' }, 'Jump to AlphaFold'))),
    stage));
  main.append(hero);

  makeViewer(ctx, stage, {
    camera: [0, 0, 30], autoRotate: true, autoRotateSpeed: 0.9, minDistance: 12, maxDistance: 70,
    build(api) {
      const seq = 'ATGGCGCATTAGCCGTTAGCATCGGATCCGTAACGTTACGG';
      const helix = buildHelix(api.THREE, seq, { style: 'ball' });
      api.scene.add(helix);
      fitView(api, seq.length * 1.13 + 2, 9);
    },
    tick(api, dt, t) { api.scene.rotation.y = 0; }
  });

  const intro = el('section', { class: 'band' },
    el('div', { class: 'wrap prose' },
      el('h2', { text: 'How to use this' }),
      el('p', { html: 'The four tracks build on each other. <strong>The molecule</strong> gives you the physical object and the machinery that reads it. <strong>Control and variation</strong> explains why 220 cell types share one genome, and how genomes differ between people. <strong>Measuring it</strong> covers the instruments — because every model you will meet later is trained on the output of these machines, and inherits their blind spots. <strong>Computing with it</strong> is the modern layer: sequence models, structure prediction, emergence and design.' }),
      el('p', { html: 'Each chapter is self-contained: a short lede, the questions it answers, interactive 3D figures with controls, and a short self-check. Mark chapters complete as you go — progress is kept in your browser only. Models are simplified for intuition; where a figure departs from the real geometry, the caption says so.' })));
  main.append(intro);

  const tracks = el('section', { class: 'band', style: 'padding-top:0' },
    el('div', { class: 'wrap' },
      el('div', { class: 'tracks' },
        TRACKS.map((t, ti) => el('article', { class: 'track' },
          el('header', {},
            el('span', { class: 'num', text: `TRACK ${ti + 1}` }),
            el('h3', { text: t.name }),
            el('p', { text: t.blurb })),
          el('ol', {},
            t.chapters.map(([id, title, sub]) => el('li', {},
              el('a', { href: `#/${id}`, title: sub },
                el('span', { class: 'n', text: String(INDEX.get(id) + 1).padStart(2, '0') }),
                el('span', {}, title))))))))));
  main.append(tracks);

  main.append(el('footer', { class: 'site' },
    el('div', { class: 'wrap' },
      el('p', { html: 'Built as a static site — no accounts, no tracking, no server. Source and corrections: <a href="https://github.com/knuppone/genome">github.com/knuppone/genome</a>.' }),
      el('p', { html: 'Numbers quoted for the human genome follow the T2T-CHM13 assembly and GENCODE annotation; counts of genes and elements shift as annotation improves, so treat them as "about".' }))));
}

/* ---------- chapter render ---------- */
function chapterHead(ch, mod) {
  const i = INDEX.get(ch.id) + 1;
  const head = el('header', { class: 'band chapter-head' },
    el('div', { class: 'wrap' },
      el('span', { class: 'kicker', text: `Chapter ${String(i).padStart(2, '0')} · ${TRACKS.find(t => t.id === ch.track).name}` }),
      el('h1', { text: mod.title || ch.title }),
      mod.lede ? el('p', { class: 'lede', html: mod.lede }) : null,
      mod.questions ? el('ul', { class: 'qlist' }, mod.questions.map(q => el('li', { text: q }))) : null));
  return head;
}

function chapterFoot(ch, ctx) {
  const i = INDEX.get(ch.id);
  const prev = CHAPTERS[i - 1], next = CHAPTERS[i + 1];
  const doneBtn = el('button', { class: 'btn primary', type: 'button' }, done.has(ch.id) ? '✓ Marked complete' : 'Mark chapter complete');
  doneBtn.addEventListener('click', () => { ctx.markDone(); doneBtn.textContent = '✓ Marked complete'; });
  return el('section', { class: 'band', style: 'padding-top:4px' },
    el('div', { class: 'wrap' },
      el('div', { style: 'margin-bottom:22px' }, doneBtn),
      el('nav', { class: 'chapnav' },
        prev ? el('a', { href: `#/${prev.id}` }, el('span', { class: 'dir', text: '← Previous' }), el('span', { class: 't', text: prev.title })) : el('span'),
        next ? el('a', { href: `#/${next.id}`, style: 'text-align:right' }, el('span', { class: 'dir', text: 'Next →' }), el('span', { class: 't', text: next.title })) : el('span'))));
}

const loaders = {};
async function loadChapter(id) {
  if (!loaders[id]) loaders[id] = import(`./chapters/${id}.js`);
  return loaders[id];
}

async function route() {
  const main = document.getElementById('main');
  teardown();
  main.innerHTML = '';
  document.body.classList.remove('nav-open');
  document.getElementById('scrim').hidden = true;
  document.getElementById('navToggle').setAttribute('aria-expanded', 'false');

  const hash = location.hash.replace(/^#\/?/, '').split('?')[0];
  const ch = CHAPTERS.find(c => c.id === hash);
  document.querySelectorAll('.nav-link').forEach(a =>
    a.classList.toggle('active', a.dataset.id === (ch ? ch.id : '__home')));

  if (!ch) {
    document.title = 'Genome Atlas';
    const ctx = makeCtx({ id: '__home' });
    await renderHome(main, ctx);
    window.scrollTo(0, 0);
    main.focus({ preventScroll: true });
    return;
  }

  document.title = `${ch.title} · Genome Atlas`;
  main.append(el('div', { class: 'loading', text: 'loading chapter…' }));
  let mod;
  try {
    mod = (await loadChapter(ch.id)).default;
  } catch (err) {
    console.error(err);
    main.innerHTML = '';
    main.append(el('section', { class: 'band' }, el('div', { class: 'wrap prose' },
      el('h2', { text: 'This chapter failed to load' }),
      el('p', { html: `Try a reload. If it keeps happening, the error was: <code>${esc(err.message)}</code>` }))));
    return;
  }
  if (location.hash.replace(/^#\/?/, '').split('?')[0] !== ch.id) return; // navigated away
  main.innerHTML = '';
  const ctx = makeCtx(ch);
  main.append(chapterHead(ch, mod));
  const body = el('div', {});
  main.append(body);
  try {
    await mod.render(body, ctx);
  } catch (err) {
    console.error(err);
    body.append(el('section', { class: 'band' }, el('div', { class: 'wrap prose' },
      el('p', { html: `Part of this chapter failed to draw: <code>${esc(err.message)}</code>` }))));
  }
  main.append(chapterFoot(ch, ctx));
  window.scrollTo(0, 0);
  main.focus({ preventScroll: true });
}

/* ---------- boot ---------- */
buildSidebar();
paintProgress();
window.addEventListener('hashchange', route);
document.getElementById('navToggle').addEventListener('click', e => {
  const open = document.body.classList.toggle('nav-open');
  e.currentTarget.setAttribute('aria-expanded', String(open));
  document.getElementById('scrim').hidden = !open;
});
document.getElementById('scrim').addEventListener('click', () => {
  document.body.classList.remove('nav-open');
  document.getElementById('scrim').hidden = true;
  document.getElementById('navToggle').setAttribute('aria-expanded', 'false');
});
route();
