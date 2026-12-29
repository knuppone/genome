import {
  el, fig, makeViewer, slider, segmented, toggle, button, readout,
  canvas2d, quiz, rng, mat, PAL, THREE
} from '../kit.js';

/* ------------------------------------------------------------- helpers */
/* Both grids in this chapter are flat fields seen from above. Frame them by
   solving for the distance at which the grid's projected height and its width
   both land inside the frame, rather than fitting a bounding sphere. */
/* Re-run a fit whenever the canvas changes size. A one-shot fit a few frames
   after build is not enough: the stage can still be laid out at a different
   aspect then, and a fit solved for a wide canvas overflows a narrow one. */
function sizeWatch(api, fit) {
  let lw = -1, lh = -1;
  const check = () => {
    const cv = api.renderer.domElement;
    const w = cv.clientWidth || cv.width, h = cv.clientHeight || cv.height;
    if (!w || !h) return;
    if (w !== lw || h !== lh) { lw = w; lh = h; fit(); }
  };
  check();
  return check;
}

function angleView(api, halfW, halfD, elevDeg, pad = 1.04) {
  const cam = api.camera, cv = api.renderer.domElement;
  const w = cv.clientWidth || cv.width, h = cv.clientHeight || cv.height;
  if (w && h) { cam.aspect = w / h; cam.updateProjectionMatrix(); }
  const e = THREE.MathUtils.degToRad(elevDeg);
  const dir = new THREE.Vector3(0, Math.sin(e), Math.cos(e));
  /* Solving the distance from the grid's half-extents is wrong for a tilted
     camera: the near edge of the field is much closer than its centre, so it
     projects wider and runs off the sides. Project the eight corners instead
     and shrink until the worst of them sits inside the frame. */
  const corners = [];
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) for (const sy of [0, 2])
    corners.push(new THREE.Vector3(sx * halfW, sy, sz * halfD));
  let d = Math.max(halfD, halfW) * 2;
  for (let it = 0; it < 24; it++) {
    cam.position.copy(dir).multiplyScalar(d);
    cam.lookAt(0, 0, 0);
    cam.updateMatrixWorld(true);
    let m = 0;
    for (const c of corners) {
      const q = c.clone().project(cam);
      m = Math.max(m, Math.abs(q.x), Math.abs(q.y));
    }
    if (!isFinite(m) || m <= 0) break;
    d *= m * pad;
  }
  cam.position.copy(dir).multiplyScalar(d);
  api.controls.target.set(0, 0, 0);
  api.controls.update();
  api.setHome();
}

function loopWhileVisible(ctx, node, fn) {
  let raf = 0, last = 0, on = false, paused = false;
  const frame = t => {
    raf = requestAnimationFrame(frame);
    const dt = last ? Math.min(0.05, (t - last) / 1000) : 0;
    last = t;
    if (!paused) fn(dt);
  };
  const io = new IntersectionObserver(es => {
    const vis = es[es.length - 1].isIntersecting;
    if (vis && !on) { on = true; last = 0; raf = requestAnimationFrame(frame); }
    else if (!vis && on) { on = false; cancelAnimationFrame(raf); }
  }, { rootMargin: '150px' });
  io.observe(node);
  ctx.onCleanup(() => { io.disconnect(); cancelAnimationFrame(raf); });
  return { pause: v => { paused = v; }, get paused() { return paused; } };
}

/* classifications that are standard in the literature; everything else is
   left unlabelled rather than guessed */
const KNOWN_CLASS = {
  0: 'I — dies', 4: 'II — frozen', 8: 'I — dies', 18: 'III — chaotic', 22: 'III — chaotic',
  30: 'III — chaotic (used as a PRNG)', 45: 'III — chaotic', 54: 'IV — complex',
  60: 'III — nested (Sierpinski-like)', 90: 'III — nested (Sierpinski triangle)',
  110: 'IV — complex, proven Turing-complete', 122: 'III — chaotic',
  126: 'III — nested', 150: 'III — nested (XOR of three)', 184: 'II — traffic / particle conserving',
  250: 'II — simple growth', 254: 'I — fills', 255: 'I — fills'
};

export default {
  title: 'Cellular automata',
  lede: 'A genome does not contain a picture of the organism. It contains rules that each cell runs on local information, and the body is what those rules compute. Cellular automata are the cleanest place to develop an intuition for that, because the rule is small enough to read and the result is not.',
  questions: ['How can a trivial rule be complex?', 'What is a Turing pattern?', 'Where does form come from?', 'What do these models not explain?'],

  async render(root, ctx) {

    /* ================================================ 1. elementary CA */
    const s1 = el('section', { class: 'band' });
    const w1 = el('div', { class: 'wrap' });
    s1.append(w1);
    w1.append(el('div', { class: 'prose' },
      el('h2', { text: 'Eight bits of rule' }),
      el('p', { html: 'Take a row of cells, each 0 or 1. To get the next row, look at each cell together with its two neighbours — three cells, so eight possible patterns — and decide the new state for each of those eight cases. Eight binary answers make one byte, so there are exactly <strong>256 elementary cellular automata</strong>, conventionally numbered by that byte. The entire specification fits in the table below the figure.' }),
      el('p', { html: 'Stephen Wolfram\'s classification sorts what they do into four kinds: <strong>class I</strong> collapses to a uniform state, <strong>class II</strong> settles into stripes or periodic structures, <strong>class III</strong> produces apparent randomness, and <strong>class IV</strong> produces localised structures that move, collide and persist. Class IV is the interesting one: rule 110 was proved Turing-complete in 2004 (Cook), meaning that a one-dimensional row of cells following one byte of rule can compute anything computable. Nothing is hidden in that result — the rule really is that small.' }),
      el('p', { html: 'The relevance to biology is not that cells are literally automata. It is the demonstration that <em>local rules with no global plan can produce structure whose description is longer than the rule</em>. A genome is about 3 Gb; a human body has on the order of 3×10¹³ cells in precise arrangement. The information gap is closed by running rules, not by storing an answer.' })));

    const W = 101, G = 92;
    let rule = 110, initKind = 'seed', reveal = 1, animating = true;
    let grid = [];
    function computeCA() {
      const bits = Array.from({ length: 8 }, (_, i) => (rule >> i) & 1);
      const row0 = new Uint8Array(W);
      if (initKind === 'seed') row0[W >> 1] = 1;
      else if (initKind === 'random') { const r = rng(12); for (let i = 0; i < W; i++) row0[i] = r() < 0.5 ? 1 : 0; }
      else { row0[Math.floor(W * 0.3)] = 1; row0[Math.floor(W * 0.68)] = 1; }
      grid = [row0];
      for (let g = 1; g < G; g++) {
        const prev = grid[g - 1], cur = new Uint8Array(W);
        for (let i = 0; i < W; i++) {
          const l = prev[(i - 1 + W) % W], c = prev[i], r = prev[(i + 1) % W];
          cur[i] = bits[(l << 2) | (c << 1) | r];
        }
        grid.push(cur);
      }
    }

    const f1 = fig({
      title: 'Spacetime of one elementary rule',
      hint: 'drag to orbit · change the rule number',
      aspect: '4/3',
      legend: [[PAL.accent, 'generation 1'], ['#7a66ee', 'middle generations'], [PAL.accent2, `generation ${G}`]],
      note: 'Each row is one generation, running away from you in depth; colour runs from the first generation to the last. The lookup table under the controls is the complete definition of the rule — there is nothing else. Boundaries wrap around.'
    });
    w1.append(f1.root);

    let inst = null, dummy = null, colorA = null, colorB = null, refit1 = null;
    const view1 = makeViewer(ctx, f1.stage, {
      camera: [0, 40, 70], fov: 34,
      build(api) {
        dummy = new THREE.Object3D();
        colorA = new THREE.Color(PAL.accent);
        colorB = new THREE.Color(PAL.accent2);
        const geo = new THREE.BoxGeometry(0.92, 0.5, 0.92);
        /* ~9,300 lit boxes filling the frame is fragment-bound on a software
           rasteriser: the standard shader samples the environment probe per
           fragment. `bulk` swaps in Phong, which is indistinguishable on cells
           this size and takes the figure from 16 fps back over 30. */
        inst = new THREE.InstancedMesh(geo, mat(0xffffff, { rough: 0.5, metal: 0.02, bulk: true }), W * G);
        inst.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
        api.scene.add(inst);
        /* the plate is the background, not an object: matte and almost
           unlit, so the cells are the only thing catching light */
        /* the plate covers most of the frame, so a lit material makes it the
           single most expensive thing on screen for no visual gain */
        const plate = new THREE.Mesh(new THREE.BoxGeometry(W + 2, 0.2, G + 2),
          mat(0x0d141c, { flat: true }));
        plate.position.set(0, -0.52, 0);
        api.scene.add(plate);
        const grid = new THREE.GridHelper(G + 2, (G + 2) / 2, 0x1b2630, 0x151e27);
        grid.position.y = -0.4;
        grid.material.transparent = true; grid.material.opacity = 0.35;
        api.scene.add(grid);
        computeCA(); paint();
        refit1 = sizeWatch(api, () => angleView(api, (W + 2) / 2, (G + 2) / 2, 60, 1.09));
      },
      tick(api, dt) {
        if (refit1) refit1();
        if (animating && reveal < G) { reveal = Math.min(G, reveal + 0.9); paint(); }
      }
    });
    function paint() {
      if (!inst) return;
      let n = 0;
      const c = new THREE.Color();
      for (let g = 0; g < Math.floor(reveal); g++) {
        for (let i = 0; i < W; i++) {
          if (!grid[g][i]) continue;
          dummy.position.set(i - W / 2, 0, g - G / 2);
          dummy.updateMatrix();
          inst.setMatrixAt(n, dummy.matrix);
          c.copy(colorA).lerpHSL(colorB, g / G).multiplyScalar(0.82);
          inst.setColorAt(n, c);
          n++;
        }
      }
      inst.count = n;
      inst.instanceMatrix.needsUpdate = true;
      if (inst.instanceColor) inst.instanceColor.needsUpdate = true;
      const alive = grid.slice(0, Math.floor(reveal)).reduce((s, r) => s + r.reduce((a, b) => a + b, 0), 0);
      out1.set(`rule ${rule}  ·  generation ${Math.floor(reveal)}/${G}\nlive cells ${alive}` +
        (KNOWN_CLASS[rule] ? `\nclass ${KNOWN_CLASS[rule]}` : ''));
    }
    const out1 = readout();
    f1.stage.append(el('div', { class: 'overlay', style: 'inset:auto auto 10px 10px' }, out1));

    /* lookup-table display */
    const table = el('div', { style: 'display:flex;flex-wrap:wrap;gap:8px' });
    function drawTable() {
      table.innerHTML = '';
      for (let p = 7; p >= 0; p--) {
        const out = (rule >> p) & 1;
        const cells = [(p >> 2) & 1, (p >> 1) & 1, p & 1];
        const topRow = el('div', { style: 'display:flex;gap:1px' },
          cells.map(v => el('span', {
            style: `width:11px;height:11px;border-radius:2px;display:block;background:${v ? PAL.accent : '#1e2832'}`
          })));
        const outCell = el('span', {
          style: `width:11px;height:11px;border-radius:2px;display:block;margin:2px auto 0;background:${out ? PAL.accent2 : '#1e2832'}`
        });
        table.append(el('div', { style: 'text-align:center' }, topRow, outCell));
      }
    }
    const ruleSlider = slider({
      label: 'Rule number', min: 0, max: 255, step: 1, value: 110, format: v => '#' + v,
      oninput: v => { rule = v; reveal = 1; computeCA(); drawTable(); paint(); }
    });
    f1.controls.append(
      ruleSlider,
      el('div', { class: 'ctl' }, el('span', { class: 'lab', text: 'Famous rules' }),
        el('div', { class: 'btn-row' },
          [30, 90, 110, 184].map(r => button('#' + r, () => {
            rule = r; ruleSlider.set(r); reveal = 1; computeCA(); drawTable(); paint();
          })))),
      segmented({
        label: 'Initial row', value: 'seed',
        options: [['seed', 'Single cell'], ['two', 'Two cells'], ['random', 'Random']],
        onchange: v => { initKind = v; reveal = 1; computeCA(); paint(); }
      }),
      el('div', { class: 'ctl' }, el('span', { class: 'lab', text: 'Rule table  (3 neighbours → next)' }), table),
      el('div', { class: 'ctl' }, el('span', { class: 'lab', text: 'Playback' }),
        toggle({ label: 'Grow', value: true, onchange: v => { animating = v; if (!v) { reveal = G; paint(); } } })));
    drawTable();

    /* ====================================================== 2. Life 3D */
    const s2 = el('section', { class: 'band', style: 'padding-top:0' });
    const w2 = el('div', { class: 'wrap' });
    s2.append(w2);
    w2.append(el('div', { class: 'prose' },
      el('h2', { text: 'Two dimensions, and machines appear' }),
      el('p', { html: 'Conway\'s Game of Life uses one rule on a square grid: a live cell with two or three live neighbours survives, a dead cell with exactly three is born, everything else dies. From that come <strong>still lifes</strong> that never change, <strong>oscillators</strong> that cycle, and <strong>gliders</strong> that translate across the grid — patterns that behave like objects even though the grid has no concept of an object.' }),
      el('p', { html: 'The glider gun below emits one glider every 30 generations, which is the key to the universality proof: gliders are signals, collisions are logic gates, and still lifes are memory. Life is Turing-complete, so there exist Life patterns that compute anything. Again, the rule is three lines long.' }),
      el('p', { html: 'The biological reading is deliberate but limited. Cells really do act on local signals — contact inhibition, juxtacrine Notch signalling, diffusible morphogens over short ranges — and tissue-level behaviour really is emergent. But living cells are not on a lattice, do not update synchronously, move, divide, die, and carry internal state far richer than one bit. Treat Life as a proof of possibility, not as a model of tissue.' })));

    const f2 = fig({
      title: 'Game of Life — height shows how long a cell has been alive',
      hint: 'pick a pattern · drag to orbit',
      aspect: '4/3',
      legend: [[PAL.accent, 'just born'], ['#8fd36a', 'a few generations old'], [PAL.warn, 'alive 25+ generations']],
      note: 'A 44×44 grid with hard boundaries, so patterns that reach the edge die there. Cell height encodes age in generations, which is a visualisation choice — the rule itself only ever sees the binary state.'
    });
    w2.append(f2.root);

    const N = 44;
    let life = new Uint8Array(N * N), age = new Uint8Array(N * N);
    let lifeSpeed = 14, lifeGen = 0, acc = 0;
    const GLIDER = [[1, 0], [2, 1], [0, 2], [1, 2], [2, 2]];
    const GUN = [[0, 4], [0, 5], [1, 4], [1, 5], [10, 4], [10, 5], [10, 6], [11, 3], [11, 7], [12, 2], [12, 8],
    [13, 2], [13, 8], [14, 5], [15, 3], [15, 7], [16, 4], [16, 5], [16, 6], [17, 5], [20, 2], [20, 3],
    [20, 4], [21, 2], [21, 3], [21, 4], [22, 1], [22, 5], [24, 0], [24, 1], [24, 5], [24, 6],
    [34, 2], [34, 3], [35, 2], [35, 3]];
    const ZOO = [[2, 2], [3, 2], [2, 3], [3, 3],       // block (still life)
    [9, 2], [10, 2], [8, 3], [11, 3], [9, 4], [11, 4], [10, 5],   // loaf (still life)
    [16, 2], [16, 3], [16, 4],                          // blinker (period 2)
    [22, 2], [23, 2], [22, 3], [23, 3], [24, 4], [25, 4], [24, 5], [25, 5]]; // beacon (period 2)
    function setPattern(kind) {
      life = new Uint8Array(N * N); age = new Uint8Array(N * N); lifeGen = 0;
      const put = (list, ox, oy) => list.forEach(([x, y]) => {
        const X = x + ox, Y = y + oy;
        if (X >= 0 && X < N && Y >= 0 && Y < N) life[Y * N + X] = 1;
      });
      if (kind === 'gun') put(GUN, 2, 2);
      else if (kind === 'glider') { put(GLIDER, 4, 4); put(GLIDER, 20, 10); }
      else if (kind === 'zoo') put(ZOO, 6, 16);
      else { const r = rng(21); for (let i = 0; i < N * N; i++) life[i] = r() < 0.28 ? 1 : 0; }
      paintLife();
    }
    function stepLife() {
      const next = new Uint8Array(N * N);
      for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
        let c = 0;
        for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
          if (!dx && !dy) continue;
          const X = x + dx, Y = y + dy;
          if (X >= 0 && X < N && Y >= 0 && Y < N) c += life[Y * N + X];
        }
        const i = y * N + x;
        next[i] = life[i] ? (c === 2 || c === 3 ? 1 : 0) : (c === 3 ? 1 : 0);
        age[i] = next[i] ? Math.min(60, age[i] + 1) : 0;
      }
      life = next; lifeGen++;
    }
    let linst = null, ldummy = null, refit2 = null;
    const view2 = makeViewer(ctx, f2.stage, {
      camera: [0, 40, 60], fov: 34,
      build(api) {
        ldummy = new THREE.Object3D();
        linst = new THREE.InstancedMesh(new THREE.BoxGeometry(0.88, 1, 0.88),
          mat(0xffffff, { rough: 0.42, metal: 0.03, bulk: true }), N * N);
        linst.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
        api.scene.add(linst);
        const plate = new THREE.Mesh(new THREE.BoxGeometry(N + 1.5, 0.3, N + 1.5),
          mat(0x0d141c, { flat: true }));
        plate.position.y = -0.32;
        api.scene.add(plate);
        const grid = new THREE.GridHelper(N, N / 2, 0x1b2630, 0x151e27);
        grid.position.y = -0.16;
        grid.material.transparent = true; grid.material.opacity = 0.35;
        api.scene.add(grid);
        setPattern('gun');
        /* run the gun in before the reader arrives: an empty board with one
           machine in the corner says much less than a board full of gliders */
        for (let k = 0; k < 170; k++) stepLife();
        paintLife();
        refit2 = sizeWatch(api, () => angleView(api, (N + 1.5) / 2, (N + 1.5) / 2, 58, 1.09));
      },
      tick(api, dt) {
        if (refit2) refit2();
        if (!lifeRunning) return;
        acc += dt * lifeSpeed;
        let steps = 0;
        while (acc >= 1 && steps < 4) { stepLife(); acc -= 1; steps++; }
        if (steps) paintLife();
      }
    });
    function paintLife() {
      if (!linst) return;
      let n = 0;
      const c = new THREE.Color(), young = new THREE.Color(PAL.accent), old = new THREE.Color(PAL.warn);
      for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
        const i = y * N + x;
        if (!life[i]) continue;
        const a = Math.min(1, age[i] / 25);
        const hgt = 0.6 + a * 2.6;
        ldummy.position.set(x - N / 2, hgt / 2, y - N / 2);
        ldummy.scale.set(1, hgt, 1);
        ldummy.updateMatrix();
        linst.setMatrixAt(n, ldummy.matrix);
        c.copy(young).lerpHSL(old, a).multiplyScalar(0.85);
        linst.setColorAt(n, c);
        n++;
      }
      linst.count = n;
      linst.instanceMatrix.needsUpdate = true;
      if (linst.instanceColor) linst.instanceColor.needsUpdate = true;
      out2.set(`generation ${lifeGen}  ·  live cells ${n}`);
    }
    let lifeRunning = true;
    const out2 = readout();
    f2.stage.append(el('div', { class: 'overlay', style: 'inset:auto auto 10px 10px' }, out2));
    f2.controls.append(
      segmented({
        label: 'Pattern', value: 'gun',
        options: [['gun', 'Glider gun'], ['glider', 'Gliders'], ['zoo', 'Still lifes & oscillators'], ['soup', 'Random soup']],
        onchange: setPattern
      }),
      slider({ label: 'Speed', min: 1, max: 24, step: 1, value: 14, format: v => v + ' gen/s', oninput: v => { lifeSpeed = v; } }),
      el('div', { class: 'ctl' }, el('span', { class: 'lab', text: 'Run' }),
        el('div', { class: 'btn-row' },
          button('Pause', function () { lifeRunning = !lifeRunning; this.textContent = lifeRunning ? 'Pause' : 'Run'; }),
          button('Step', () => { stepLife(); paintLife(); }))));

    /* ========================================= 3. reaction–diffusion */
    const s3 = el('section', { class: 'band', style: 'padding-top:0' });
    const w3 = el('div', { class: 'wrap' });
    s3.append(w3);
    w3.append(el('div', { class: 'prose' },
      el('h2', { text: 'Turing patterns: chemistry that breaks its own symmetry' }),
      el('p', { html: 'In 1952 Alan Turing showed something counter-intuitive: diffusion, which we think of as the great smoother, can <em>create</em> pattern. Take two interacting species — a short-range <strong>activator</strong> that promotes both itself and an <strong>inhibitor</strong>, and a long-range inhibitor that suppresses the activator — and a uniform mixture becomes unstable. Any tiny fluctuation grows into spots or stripes with a characteristic spacing set by the two diffusion rates, not by any pre-existing map.' }),
      el('p', { html: 'The model below is Gray–Scott, the standard two-species reaction–diffusion system. Two parameters, feed and kill, decide the regime. Small moves across that plane take you from isolated spots to labyrinthine stripes to self-replicating blobs — a reminder that "spots versus stripes" need not mean different genes, only different parameters.' }),
      el('p', { html: 'Real examples have now been identified. Zebrafish stripes arise from short-range activation and long-range inhibition between pigment-cell types. Digit number and spacing in the limb behave as a Turing system involving BMP, SOX9 and WNT — change the parameters and you get more, thinner digits. Hair-follicle and feather-bud spacing follow the same logic. Where biology differs from the clean mathematics is that it is heavily buffered: gradients, boundaries and feedback constrain the pattern so that the result is reproducible rather than merely typical.' })));

    const f3 = fig({
      title: 'Gray–Scott reaction–diffusion',
      hint: 'drag on the canvas to seed · move feed and kill',
      aspect: '16/9',
      legend: [['#0a1016', 'V absent'], ['#2ee6c2', 'V at maximum']],
      note: 'A 170×170 periodic lattice integrated in your browser (Du=0.16, Dv=0.08, dt=1, 8 steps per frame). Colour shows the concentration of V, the autocatalytic species that consumes the fed substrate U. The lattice is periodic, so it is drawn scaled to fill the frame with the overflow cropped — what you see is a true window on the field. Presets are the commonly quoted parameter regimes; between them the behaviour changes continuously.'
    });
    w3.append(f3.root);

    const RD = 170;
    let U = new Float32Array(RD * RD).fill(1), V = new Float32Array(RD * RD);
    let feed = 0.037, kill = 0.06;
    function seedRD(seed = 5) {
      U = new Float32Array(RD * RD).fill(1);
      V = new Float32Array(RD * RD);
      const r = rng(seed);
      for (let k = 0; k < 24; k++) {
        const cx = Math.floor(r() * RD), cy = Math.floor(r() * RD), s = 4 + Math.floor(r() * 5);
        for (let y = -s; y <= s; y++) for (let x = -s; x <= s; x++) {
          const X = (cx + x + RD) % RD, Y = (cy + y + RD) % RD;
          V[Y * RD + X] = 1; U[Y * RD + X] = 0;
        }
      }
    }
    function stepRD() {
      const Du = 0.16, Dv = 0.08;
      const nU = new Float32Array(U), nV = new Float32Array(V);
      for (let y = 0; y < RD; y++) {
        const ym = ((y - 1 + RD) % RD) * RD, yp = ((y + 1) % RD) * RD, y0 = y * RD;
        for (let x = 0; x < RD; x++) {
          const xm = (x - 1 + RD) % RD, xp = (x + 1) % RD;
          const i = y0 + x;
          const lu = U[y0 + xm] + U[y0 + xp] + U[ym + x] + U[yp + x] - 4 * U[i];
          const lv = V[y0 + xm] + V[y0 + xp] + V[ym + x] + V[yp + x] - 4 * V[i];
          const uvv = U[i] * V[i] * V[i];
          nU[i] = Math.min(1, Math.max(0, U[i] + Du * lu - uvv + feed * (1 - U[i])));
          nV[i] = Math.min(1, Math.max(0, V[i] + Dv * lv + uvv - (kill + feed) * V[i]));
        }
      }
      U = nU; V = nV;
    }
    seedRD();
    const c3 = canvas2d(ctx, f3.stage, (c, w, h) => {
      /* the lattice is periodic, so filling the frame by scaling to the larger
         side and cropping the overflow shows a true piece of the field */
      const side = Math.max(w, h);
      const img = c.createImageData(RD, RD);
      for (let i = 0; i < RD * RD; i++) {
        const v = Math.min(1, V[i] * 2.4);
        img.data[i * 4] = 10 + v * 240 * 0.18;
        img.data[i * 4 + 1] = 16 + v * 210;
        img.data[i * 4 + 2] = 22 + v * 180;
        img.data[i * 4 + 3] = 255;
      }
      const off = document.createElement('canvas');
      off.width = off.height = RD;
      off.getContext('2d').putImageData(img, 0, 0);
      c.imageSmoothingEnabled = true;
      c.fillStyle = '#070a0e'; c.fillRect(0, 0, w, h);
      c.drawImage(off, (w - side) / 2, (h - side) / 2, side, side);
    });
    // paint seeds with the pointer
    (() => {
      const cv = c3.canvas;
      let down = false;
      const paintAt = ev => {
        const r = cv.getBoundingClientRect();
        const side = Math.max(r.width, r.height);
        const x = (ev.clientX - r.left - (r.width - side) / 2) / side;
        const y = (ev.clientY - r.top - (r.height - side) / 2) / side;
        if (x < 0 || x > 1 || y < 0 || y > 1) return;
        const cx = Math.floor(x * RD), cy = Math.floor(y * RD);
        for (let dy = -5; dy <= 5; dy++) for (let dx = -5; dx <= 5; dx++) {
          if (dx * dx + dy * dy > 25) continue;
          const X = (cx + dx + RD) % RD, Y = (cy + dy + RD) % RD;
          V[Y * RD + X] = 1; U[Y * RD + X] = 0;
        }
      };
      const dn = ev => { down = true; cv.setPointerCapture?.(ev.pointerId); paintAt(ev); };
      const mv = ev => { if (down) paintAt(ev); };
      const up = () => { down = false; };
      cv.style.cursor = 'crosshair';
      cv.addEventListener('pointerdown', dn);
      cv.addEventListener('pointermove', mv);
      cv.addEventListener('pointerup', up);
      cv.addEventListener('pointerleave', up);
      ctx.onCleanup(() => {
        cv.removeEventListener('pointerdown', dn);
        cv.removeEventListener('pointermove', mv);
        cv.removeEventListener('pointerup', up);
        cv.removeEventListener('pointerleave', up);
      });
    })();

    const rdRunner = loopWhileVisible(ctx, f3.stage, () => {
      for (let k = 0; k < 8; k++) stepRD();
      c3.render();
    });
    const PRESETS_RD = {
      spots: [0.035, 0.065], stripes: [0.037, 0.06], worms: [0.054, 0.063],
      mitosis: [0.0367, 0.0649], coral: [0.0545, 0.062]
    };
    const fSl = slider({ label: 'Feed', min: 0.01, max: 0.08, step: 0.0005, value: feed, format: v => v.toFixed(4), oninput: v => { feed = v; } });
    const kSl = slider({ label: 'Kill', min: 0.045, max: 0.07, step: 0.0005, value: kill, format: v => v.toFixed(4), oninput: v => { kill = v; } });
    f3.controls.append(
      segmented({
        label: 'Regime', value: 'stripes',
        options: [['spots', 'Spots'], ['stripes', 'Stripes'], ['worms', 'Worms'], ['mitosis', 'Mitosis'], ['coral', 'Coral']],
        onchange: v => { [feed, kill] = PRESETS_RD[v]; fSl.set(feed); kSl.set(kill); seedRD(); }
      }),
      fSl, kSl,
      el('div', { class: 'ctl' }, el('span', { class: 'lab', text: 'Field' }),
        el('div', { class: 'btn-row' },
          button('Re-seed', () => seedRD(Math.floor(Math.random() * 999) + 1), { primary: true }),
          button('Pause', function () { rdRunner.pause(!rdRunner.paused); this.textContent = rdRunner.paused ? 'Resume' : 'Pause'; }))));

    /* ============================================ 4. positional info */
    const s4 = el('section', { class: 'band', style: 'padding-top:0' });
    const w4 = el('div', { class: 'wrap' });
    s4.append(w4);
    w4.append(el('div', { class: 'prose' },
      el('h2', { text: 'The other half: being told where you are' }),
      el('p', { html: 'Self-organisation is only one of the two mechanisms development uses. The other is <strong>positional information</strong>: a morphogen is produced at one end of a field of cells and diffuses, each cell reads the local concentration, and thresholds in its gene network convert that number into a discrete fate. Lewis Wolpert called it the French flag model — one gradient, two thresholds, three stripes.' }),
      el('p', { html: 'This is real chemistry with real molecules: Bicoid in the fly embryo, Sonic hedgehog across the neural tube, retinoic acid along the body axis. And the <strong>Hox cluster</strong> is the classic readout — genes physically ordered along the chromosome in the same order as the body segments they specify, switched on in sequence as the embryo extends. Colinearity of that kind is one of the few places where genome <em>arrangement</em>, not just content, is clearly functional (see <em>3D genome</em> for why the cluster\'s folding matters too).' }),
      el('p', { html: 'Pure gradient reading is fragile: noise in the gradient would scramble the boundaries. Move the noise slider and watch the stripes fray. Real embryos sharpen boundaries with feedback — mutual repression between the genes on either side of a boundary turns a noisy threshold into a crisp line, which is precisely the toggle-switch circuit of the next chapter.' })));

    const f4 = fig({
      title: 'French flag: one gradient, two thresholds',
      hint: 'add noise, then switch on feedback',
      aspect: '16/7',
      legend: [[PAL.warn, 'morphogen concentration'], [PAL.accent, 'fate A · above threshold 1'], ['#9aa8b5', 'fate B · between'], [PAL.accent2, 'fate C · below threshold 2']],
      note: 'An illustrative model, not fitted data: an exponential gradient with multiplicative noise, read by two thresholds. "Feedback" applies three rounds of local mutual repression between neighbouring fates, which is the standard mechanism for boundary sharpening.'
    });
    w4.append(f4.root);
    let noise = 0.0, decay = 3.2, feedback = false;
    const FATE_COL = [PAL.accent, '#9aa8b5', PAL.accent2];
    const c4 = canvas2d(ctx, f4.stage, (c, w, h) => {
      const padL = 54, padR = 18;
      const n = 120, cellW = (w - padL - padR) / n;
      const r = rng(31);
      const conc = Array.from({ length: n }, (_, i) => Math.exp(-decay * i / n) * (1 + noise * (r() * 2 - 1)));
      let fate = conc.map(v => v > 0.45 ? 0 : v > 0.14 ? 1 : 2);
      if (feedback) {
        for (let pass = 0; pass < 3; pass++) {
          fate = fate.map((f, i) => {
            const l = fate[Math.max(0, i - 1)], rr = fate[Math.min(n - 1, i + 1)];
            if (l === rr && l !== f) return l;      // local majority = mutual repression
            return f;
          });
        }
      }
      c.fillStyle = '#070a0e'; c.fillRect(0, 0, w, h);
      c.textBaseline = 'middle';
      const gy = 30, gh = Math.max(44, h * 0.44);
      const Y = v => gy + gh * (1 - Math.min(1.2, v) / 1.2);
      const X = i => padL + i * cellW;
      /* concentration axis: gridlines with values, not a bare curve */
      c.font = "500 10.5px 'IBM Plex Mono', monospace";
      for (let v = 0; v <= 1.2001; v += 0.3) {
        c.strokeStyle = '#1a232c'; c.lineWidth = 1;
        c.beginPath(); c.moveTo(padL, Y(v)); c.lineTo(padL + n * cellW, Y(v)); c.stroke();
        c.fillStyle = PAL.ink3; c.textAlign = 'right';
        c.fillText(v.toFixed(1), padL - 8, Y(v));
      }
      /* thresholds, drawn in the colour of the fate they create */
      [[0.45, 'threshold 1', FATE_COL[0]], [0.14, 'threshold 2', FATE_COL[2]]].forEach(([t, lab, col]) => {
        c.strokeStyle = col; c.globalAlpha = 0.55; c.setLineDash([5, 4]); c.lineWidth = 1.3;
        c.beginPath(); c.moveTo(padL, Y(t)); c.lineTo(padL + n * cellW, Y(t)); c.stroke();
        c.setLineDash([]); c.globalAlpha = 1;
        c.fillStyle = col; c.font = "500 10px 'IBM Plex Mono', monospace"; c.textAlign = 'right';
        c.fillText(`${lab} (${t})`, padL + n * cellW - 4, Y(t) - 9);
      });
      /* the gradient */
      c.strokeStyle = PAL.warn; c.lineWidth = 2.4; c.lineJoin = 'round'; c.beginPath();
      conc.forEach((v, i) => { const px = X(i), py = Y(v); i ? c.lineTo(px, py) : c.moveTo(px, py); });
      c.stroke();
      c.save();
      c.translate(16, gy + gh / 2); c.rotate(-Math.PI / 2);
      c.textAlign = 'center'; c.font = "600 11px Inter, sans-serif"; c.fillStyle = PAL.ink2;
      c.fillText('morphogen (relative)', 0, 0);
      c.restore();
      /* fates */
      const fy = gy + gh + 22, fh = Math.max(26, h - fy - 48);
      fate.forEach((f, i) => { c.fillStyle = FATE_COL[f]; c.fillRect(X(i), fy, Math.ceil(cellW) + 0.5, fh); });
      c.strokeStyle = '#2a3744'; c.lineWidth = 1; c.strokeRect(padL, fy, n * cellW, fh);
      c.fillStyle = PAL.ink2; c.font = "600 11px Inter, sans-serif"; c.textAlign = 'left';
      c.fillText('cell fate along the axis', padL, fy - 11);
      /* position axis under the field */
      c.font = "500 10.5px 'IBM Plex Mono', monospace"; c.textAlign = 'center';
      for (let i = 0; i <= n; i += 30) {
        c.fillStyle = PAL.ink3; c.fillText(String(i), X(i), fy + fh + 14);
      }
      c.fillStyle = PAL.ink2; c.font = "600 11px Inter, sans-serif";
      c.fillText('cell position along the axis  →  source at the left', padL + n * cellW / 2, fy + fh + 32);
      const breaks = fate.reduce((s, f, i) => s + (i && f !== fate[i - 1] ? 1 : 0), 0);
      out4.set(`boundaries in the field: ${breaks}\n(three clean stripes means 2)`);
    });
    const out4 = readout();
    out4.setAttribute('style', 'flex:1 1 100%');
    f4.controls.append(
      out4,
      slider({ label: 'Gradient steepness', min: 1, max: 6, step: 0.1, value: 3.2, format: v => v.toFixed(1), oninput: v => { decay = v; c4.render(); } }),
      slider({ label: 'Noise', min: 0, max: 0.9, step: 0.02, value: 0, format: v => (v * 100).toFixed(0) + '%', oninput: v => { noise = v; c4.render(); } }),
      el('div', { class: 'ctl' }, el('span', { class: 'lab', text: 'Sharpening' }),
        toggle({ label: 'Mutual repression feedback', value: false, onchange: v => { feedback = v; c4.render(); } })));

    w4.append(el('div', { class: 'callout warn' },
      el('h4', { text: 'How far the analogy goes' }),
      el('p', { html: 'Cellular automata are <em>demonstrations</em>, not fitted models: nobody measures a rule table in a mouse. Their value is to kill a bad intuition — that complex form needs a complex blueprint — and to supply vocabulary (local rules, emergence, attractors, pattern wavelength) that the fitted models then use. The modern descendant is the <strong>neural cellular automaton</strong>, where the update rule is a small differentiable network trained by gradient descent to grow a target pattern and regenerate it after damage. That work is interesting precisely because it recovers regeneration without any global coordinate system — but it is trained on pictures, not embryos.' })));

    w4.append(el('div', { class: 'grid', style: 'margin-top:22px' },
      cardOf('256', 'elementary rules', 'Three neighbours, two states, eight cases: one byte specifies the entire universe of one-dimensional automata.'),
      cardOf('110', 'Turing-complete', 'Proved by Matthew Cook; the smallest known universal cellular automaton in one dimension.'),
      cardOf('1952', 'Turing’s paper', '"The Chemical Basis of Morphogenesis" predicted reaction–diffusion patterning decades before the molecules were found.'),
      cardOf('2 genes', 'can hold a memory', 'Mutual repression gives a bistable switch — the sharpening mechanism above, and the subject of the next chapter.')));

    /* =========================================================== quiz */
    const s5 = el('section', { class: 'band', style: 'padding-top:0' });
    s5.append(el('div', { class: 'wrap' }, quiz(ctx, [
      {
        q: 'Rule 110 is Turing-complete. What does that establish about biology?',
        options: [
          'That cells are cellular automata',
          'That arbitrarily complex behaviour can follow from a rule small enough to write down, so a compact genome is not evidence against complex form',
          'That development is deterministic',
          'That DNA can be simulated on a one-dimensional grid'
        ],
        answer: 1,
        why: 'It is an existence proof about the relationship between rule size and behaviour, nothing more. The genome is not a blueprint being copied into a body; it specifies rules that cells run, and the rules can be far smaller than the thing they generate. Cells are not automata — they are asynchronous, mobile and carry continuous internal state.'
      },
      {
        q: 'In a Turing reaction–diffusion system, what sets the spacing of the spots or stripes?',
        options: [
          'A pre-existing map of positions in the genome',
          'The ratio of the two diffusion rates together with the reaction kinetics',
          'The number of cells in the tissue',
          'The direction of the morphogen gradient'
        ],
        answer: 1,
        why: 'The wavelength emerges from the physics: a short-range activator and a long-range inhibitor make the uniform state unstable at a characteristic length scale. No cell knows where it is. That is why changing one parameter in limb patterning changes digit number without needing a new gene for each digit.'
      },
      {
        q: 'A boundary between two cell fates stays sharp despite noisy morphogen levels. The most likely mechanism is…',
        options: [
          'A steeper gradient',
          'Mutual repression between the two fates, which turns a noisy threshold into a bistable decision',
          'Faster diffusion',
          'More copies of the morphogen gene'
        ],
        answer: 1,
        why: 'Steepening the gradient helps a little, but the robust solution is dynamical: two genes that repress each other have two stable states and no stable intermediate, so each cell commits and neighbours reinforce the commitment. This is the toggle switch of the next chapter, and the reason differentiation is hard to reverse.'
      }
    ])));

    root.append(s1, s2, s3, s4, s5);
  }
};

function cardOf(stat, title, body) {
  return el('article', { class: 'card' },
    el('span', { class: 'stat', style: 'font-size:clamp(22px,3vw,34px)', text: stat }),
    el('h4', { text: title }),
    el('p', { text: body }));
}
