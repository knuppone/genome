# Genome Atlas

An interactive, 3D course on the genome — from the chemistry of a base pair to AlphaFold,
AlphaGenome, regulatory networks and cellular automata. Thirty chapters, each with
written explanation and WebGL figures you can orbit, scrub and edit.

**Live site:** https://knuppone.github.io/genome/ (once Pages is enabled — see below)

## What is in it

| Track | Chapters |
| --- | --- |
| 1 · The molecule | double helix · packing · replication · transcription · gene anatomy · RNA in its own right · the genetic code · translation · protein structure · the cell |
| 2 · Control and variation | gene regulation · the epigenome · building a body · 3D genome · variation · populations · immune diversity |
| 3 · Measuring it | sequencing · assembly and variant calling · expression · single cells |
| 4 · Computing with it | learning from sequence · language models of life · AlphaFold · designing proteins · AlphaGenome · cellular automata · regulatory networks · editing and design · open problems |

Things that actually compute in your browser, rather than being pictures of computation:

- a B-DNA duplex built to scale from any sequence you type
- a protein folded from nothing but its contact map, scored by RMSD against the experiment
- Ramachandran angles, burial and hydropathy measured live from real PDB coordinates
- a replication fork, a polymerase, a ribosome elongation cycle
- loop extrusion producing a Hi-C-style contact map from the simulated polymer
- a small neural network trained live on sequences with a planted motif
- reaction–diffusion, elementary cellular automata, and gene-circuit ODEs
- real tRNA, ribozyme, antibody and peptide–MHC structures, with base pairs found from the coordinates
- V(D)J recombination sampled thousands of times to build a repertoire by hand
- a backbone redesigned by burial rules, scored against the native sequence

## Running it locally

There is no build step. Any static server works:

```bash
python3 -m http.server 8080
# then open http://localhost:8080
```

(Opening `index.html` from the filesystem will not work — ES modules and `fetch` need
an HTTP origin.)

## Deploying

The workflow in `.github/workflows/pages.yml` publishes the repository root on every push
to `main`. Enable it once in **Settings → Pages → Build and deployment → Source: GitHub
Actions**. Everything is relative-path, so it also works from a project subpath.

## Structure

```
index.html            shell, import map, nav
assets/app.css        the whole design system, one dark theme
src/main.js           chapter registry, hash router, progress
src/kit.js            3D viewer factory, 2D canvas helper, controls, quizzes, palette
src/lib/helix.js      parameterised B/A/Z-DNA model
src/lib/pdb.js        PDB parser, cartoon ribbon, nucleic cartoon, base pairs, contact maps
src/chapters/*.js     one file per chapter
data/pdb/*.pdb        real structures from the RCSB PDB
vendor/three/         three.js r188, vendored (MIT)
```

## Data and accuracy

Structures are real coordinate files from the [RCSB PDB](https://www.rcsb.org/) — 1CRN,
1UBQ, 4PTI, 1MBN, 2HHB, 1XQ8, 1BNA, 1AAY, 1EHZ, 2GDI, 1IGT, 1HHK — trimmed for size
to the coordinate and secondary-structure records of the first model and the first altloc,
with 1IGT and 1HHK reduced further to the atoms the figures draw. No coordinate is altered.
Confidence statistics in the AlphaFold
chapter come from the [AlphaFold DB API](https://alphafold.ebi.ac.uk/). Everything else
drawn as data is either computed from those files in the browser or explicitly labelled as
simulated — figures that show a simulation say so in the caption, and quoted biological
numbers are given as approximations because annotation keeps moving.

Corrections are welcome as issues or pull requests.

## Licence

Course text and code: MIT. Structure files are from the PDB and carry their own terms.
three.js is MIT, bundled under `vendor/`.
