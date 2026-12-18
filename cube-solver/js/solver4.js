/*
 * solver4.js - 4×4×4 ソルバー (還元法: センター → エッジのペア化 → 3×3 として解く)
 */
(function (root) {
  'use strict';
  const CM = root.CubeModel || require('./cubemodel.js');
  const Analysis = root.Analysis || require('./analysis.js');
  const Search4 = root.Search4 || require('./search4.js');
  const DATA_B2 = root.DATA_B2 || require('./data_b2.js');
  const getCube = () => root.Cube || require('../vendor/cubejs/cube.js');

  const N = 4;
  const g = CM.geometry(N);
  const FACES = CM.FACES;

  // ---- エッジ(ウィング)の位置情報 ----
  const wings = g.pieces.edges; // 24
  const locations = {};         // name → [slotIdx, slotIdx]
  wings.forEach((w, i) => { (locations[w.name] = locations[w.name] || []).push(i); });
  const locList = Object.keys(locations).sort().map(k => locations[k]);
  // 面の組 (lo*6+hi) → 0..11
  const pairIndex = {};
  locList.forEach((pair, idx) => { const w = wings[pair[0]]; pairIndex[w.faces[0] * 6 + w.faces[1]] = idx; });
  const wingFacelets = [];
  for (const w of wings) wingFacelets.push(w.facelets[0], w.facelets[1]);
  // 解けた状態での各ウィング識別子 → スロット (パリティ計算用)
  const solved = CM.solvedState(N);
  const homeSlot = {};
  wings.forEach((w, i) => { homeSlot[Analysis.wingIdentity(g, w, w.facelets.map(k => solved[k]))] = i; });

  function wingParity(state) {
    const p = wings.map((w, i) => homeSlot[Analysis.wingIdentity(g, w, w.facelets.map(k => state[k]))]);
    return Analysis.permParity(p);
  }

  // ペアになっているエッジ(色の組)のビットマスク
  function pairedMask(state) {
    let mask = 0;
    for (let i = 0; i < 12; i++) {
      const [a, b] = locList[i];
      const wa = wings[a], wb = wings[b];
      const c0 = state[wa.facelets[0]], c1 = state[wa.facelets[1]];
      if (c0 === state[wb.facelets[0]] && c1 === state[wb.facelets[1]]) {
        const lo = Math.min(c0, c1), hi = Math.max(c0, c1);
        const pi = pairIndex[lo * 6 + hi];
        if (pi !== undefined) mask |= (1 << pi);
      }
    }
    return mask;
  }
  function popcount(x) { let c = 0; while (x) { x &= x - 1; c++; } return c; }

  // ---- マクロ (スライス → 差し替え → スライス戻し) ----
  let macros = null;   // [{moves, perm, invPerm, len, name}]
  let setups = null;   // [{moves, perm, invPerm, len}]  外側の手のみ, 長さ 0..3
  let setupsByLen = null;

  function buildMacroList() {
    const list = [];
    const S = ['Uw', "Uw'", 'Uw2', 'Dw', "Dw'", 'Dw2'];
    const inv = { 'Uw': "Uw'", "Uw'": 'Uw', 'Uw2': 'Uw2', 'Dw': "Dw'", "Dw'": 'Dw', 'Dw2': 'Dw2' };
    const X = [];
    for (const f of ['R', 'L', 'F', 'B']) {
      for (const ud of ['U', 'D']) {
        for (const a of ['', '2', "'"]) {
          X.push(`${f} ${ud}${a} ${f}'`);
          X.push(`${f}' ${ud}${a} ${f}`);
        }
      }
    }
    // 2 組同時にペアにするタイプ: R F' U R' F など
    for (const f1 of ['R', "R'", 'L', "L'"]) {
      for (const f2 of ['F', "F'", 'B', "B'"]) {
        for (const u of ['U', "U'", 'D', "D'"]) {
          const i1 = f1.endsWith("'") ? f1[0] : f1 + "'";
          const i2 = f2.endsWith("'") ? f2[0] : f2 + "'";
          X.push(`${f1} ${f2} ${u} ${i1} ${i2}`);
        }
      }
    }
    // 最後の 2 組用 (フリップ): R U R' F R' F' R など
    const flips = ["R U R' F R' F' R", "R U' R' F R' F' R", "L' U' L F' L F L'", "L' U L F' L F L'",
      "R' D' R F' R F R'", "R' D R F' R F R'", "L D L' F L' F' L", "L D' L' F L' F' L",
      "R U R' B' R B R'", "L' U' L B L' B' L", "F U F' R' F R F'", "F' U' F R F' R' F"];
    for (const x of flips) X.push(x);
    for (const s of S) for (const x of X) list.push(`${s} ${x} ${inv[s]}`);
    return list;
  }

  function prepare() {
    if (macros) return;
    const solvedC = CM.solvedState(N);
    macros = [];
    for (const alg of buildMacroList()) {
      const moves = CM.parseAlg(alg, N);
      let perm = CM.identity(g.count);
      for (const m of moves) perm = CM.composePerm(perm, CM.movePerm(N, m));
      // センターを保存するか確認
      const after = CM.applyPerm(solvedC, perm);
      let ok = true;
      for (const ci of g.pieces.centers) if (after[ci] !== solvedC[ci]) { ok = false; break; }
      if (!ok) continue;
      const invPerm = new Uint16Array(g.count);
      for (let i = 0; i < g.count; i++) invPerm[perm[i]] = i;
      macros.push({ moves, perm, invPerm, len: moves.length, name: alg });
    }
    // セットアップ (外側のみ)
    const outer = [];
    for (let f = 0; f < 6; f++) for (let a = 1; a <= 3; a++) outer.push({ face: f, layers: [0], amount: a });
    setups = [];
    setupsByLen = [[], [], [], []];
    function rec(seq, perm, lastFace) {
      const invPerm = new Uint16Array(g.count);
      for (let i = 0; i < g.count; i++) invPerm[perm[i]] = i;
      const e = { moves: seq.slice(), perm, invPerm, len: seq.length };
      setups.push(e); setupsByLen[seq.length].push(e);
      if (seq.length === 3) return;
      for (const m of outer) {
        if (m.face === lastFace) continue;
        // 向かい合う面は順序を固定 (U<D, R<L, F<B) して重複を除く
        if (lastFace >= 0 && Analysis.OPP[lastFace] === m.face && lastFace > m.face) continue;
        seq.push(m);
        rec(seq, CM.composePerm(perm, CM.movePerm(N, m)), m.face);
        seq.pop();
      }
    }
    rec([], CM.identity(g.count), -1);
  }

  // 最良の (セットアップ, マクロ) を 1 つ選ぶ
  function bestStep(state, maxSetupLen) {
    const before = pairedMask(state);
    const nBefore = popcount(before);
    let best = null;
    const tmp = new Uint8Array(g.count);
    for (let L = 0; L <= maxSetupLen; L++) {
      for (const su of setupsByLen[L]) {
        // state を setup で動かした後の値: after[k] = state[su.invPerm[k]]
        for (const mac of macros) {
          // 2 段階の逆置換: result[k] = state[su.invPerm[mac.invPerm[k]]]
          let mask = 0;
          for (let i = 0; i < 12; i++) {
            const [a, b] = locList[i];
            const wa = wings[a], wb = wings[b];
            const c0 = state[su.invPerm[mac.invPerm[wa.facelets[0]]]];
            const d0 = state[su.invPerm[mac.invPerm[wb.facelets[0]]]];
            if (c0 !== d0) continue;
            const c1 = state[su.invPerm[mac.invPerm[wa.facelets[1]]]];
            const d1 = state[su.invPerm[mac.invPerm[wb.facelets[1]]]];
            if (c1 !== d1) continue;
            const lo = Math.min(c0, c1), hi = Math.max(c0, c1);
            const pi = pairIndex[lo * 6 + hi];
            if (pi !== undefined) mask |= (1 << pi);
          }
          if ((mask & before) !== before) continue;
          const gain = popcount(mask) - nBefore;
          if (gain <= 0) continue;
          const cost = L + mac.len;
          const score = gain / cost;
          if (!best || score > best.score + 1e-9 || (Math.abs(score - best.score) < 1e-9 && gain > best.gain)) {
            best = { setup: su, macro: mac, gain, cost, score };
          }
        }
      }
      if (best && L >= 1) break; // 短いセットアップで見つかれば十分
    }
    return best;
  }

  function pairEdges(state) {
    prepare();
    const moves = [];
    let st = state;
    let guard = 0;
    while (popcount(pairedMask(st)) < 12) {
      if (++guard > 40) throw new Error('エッジのペア化が収束しません');
      let step = bestStep(st, 2);
      if (!step) step = bestStep(st, 3);
      if (!step) return { moves, state: st, stuck: true };
      for (const m of step.setup.moves) moves.push(m);
      for (const m of step.macro.moves) moves.push(m);
      st = CM.applyPerm(st, step.setup.perm);
      st = CM.applyPerm(st, step.macro.perm);
    }
    return { moves, state: st, stuck: false };
  }

  // ---- 4×4 → 3×3 ----
  const IDX = [0, 1, 3];
  function to3x3String(state) {
    let s = '';
    for (let f = 0; f < 6; f++) for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) {
      s += 'URFDLB'[state[f * 16 + IDX[r] * 4 + IDX[c]]];
    }
    return s;
  }
  function to3x3State(state) {
    const out = new Uint8Array(54);
    let k = 0;
    for (let f = 0; f < 6; f++) for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) out[k++] = state[f * 16 + IDX[r] * 4 + IDX[c]];
    return out;
  }
  function isReduced(state) {
    for (const ci of g.pieces.centers) if (state[ci] !== g.face[ci]) return false;
    return popcount(pairedMask(state)) === 12;
  }

  // パリティ手順 (初期化時にシミュレーションで検証する)
  const PLL_PARITY_ALGS = ["2R2 U2 2R2 Uw2 2R2 2U2", "Rw2 R2 U2 Rw2 R2 Uw2 Rw2 R2 Uw2 U2"];
  const OLL_PARITY_ALGS = ["Rw U2 x Rw U2 Rw U2 Rw' U2 Lw U2 Rw' U2 Rw U2 Rw' U2 Rw'", "Rw U2 Rw U2 Rw U2 Rw' U2 Lw U2 Rw' U2 Rw U2 Rw' U2 Rw'"];
  let pllParity = null, ollParity = null;

  function verifyParityAlgs() {
    const solvedC = CM.solvedState(N);
    for (const alg of PLL_PARITY_ALGS) {
      const mv = CM.parseAlg(alg, N);
      const st = CM.applyMoves(N, solvedC, mv);
      if (!isReduced(st)) continue;
      const s3 = to3x3State(st);
      const co = Analysis.cornerPermOri(3, s3), eo = Analysis.edgePermOri3(s3);
      if (co.error || eo.error) continue;
      if (Analysis.permParity(co.cp) !== Analysis.permParity(eo.ep) && eo.eo.reduce((a, b) => a + b) % 2 === 0) { pllParity = mv; break; }
    }
    for (const alg of OLL_PARITY_ALGS) {
      let mv;
      try { mv = CM.parseAlg(alg, N); } catch (e) { continue; }
      const st = CM.applyMoves(N, solvedC, mv);
      if (!isReduced(st)) continue;
      const s3 = to3x3State(st);
      const co = Analysis.cornerPermOri(3, s3), eo = Analysis.edgePermOri3(s3);
      if (co.error || eo.error) continue;
      if (eo.eo.reduce((a, b) => a + b) % 2 === 1) { ollParity = mv; break; }
    }
    if (!pllParity) throw new Error('PLL パリティ手順の検証に失敗');
  }

  let initialized = false;
  function init(progress) {
    if (initialized) return;
    Search4.init(progress);
    prepare();
    verifyParityAlgs();
    const Cube = getCube();
    if (!Cube._solverReady) { Cube.initSolver(); Cube._solverReady = true; }
    initialized = true;
  }

  // state: 面番号ラベル (validate4 済み)
  function solve(state) {
    init();
    const phases = [];
    let st = state;
    let parity = wingParity(st);
    // センター
    const ph = Search4.makePhases();
    const centerMoves = [];
    for (const p of ph) {
      const res = Search4.idaStar(Search4.centerMasks(st), parity, p);
      if (!res) throw new Error('センターの探索に失敗 (' + p.key + ')');
      st = CM.applyMoves(N, st, res.moves);
      for (const m of res.moves) parity ^= m.parityFlip;
      phases.push({ key: 'center-' + p.key, label: p.label, moves: res.moves.map(m => ({ face: m.face, layers: m.layers, amount: m.amount })) });
    }
    // 最後の R/L センター: 表引き
    {
      const slots = Search4.centerSlots.slice(0, 16);
      const rlSlots = []; slots.forEach((fi, i) => { if (g.face[fi] === 1 || g.face[fi] === 4) rlSlots.push(fi); });
      let mask = 0;
      rlSlots.forEach((fi, b) => { if (st[fi] === 1) mask |= (1 << b); });
      if (parity !== 0) throw new Error('internal: parity not fixed before B2');
      const alg = DATA_B2[mask + ':' + parity];
      if (alg === undefined) throw new Error('internal: no B2 entry for ' + mask);
      const mv = alg ? CM.parseAlg(alg, N) : [];
      st = CM.applyMoves(N, st, mv);
      phases.push({ key: 'center-rl', label: '左右面のセンターを完成', moves: mv });
    }
    for (const ci of g.pieces.centers) if (st[ci] !== g.face[ci]) throw new Error('internal: centers not solved');
    if (wingParity(st) !== 0) throw new Error('internal: wing parity odd after centers');
    // エッジのペア化
    const pe = pairEdges(st);
    if (pe.stuck) { const e = new Error('エッジのペア化に失敗しました'); e.stuckState = pe.state; throw e; }
    st = pe.state;
    phases.push({ key: 'edges', label: 'エッジを 2 枚ずつペアにする', moves: pe.moves });
    if (!isReduced(st)) throw new Error('internal: not reduced');
    // パリティ
    let s3 = to3x3State(st);
    let co = Analysis.cornerPermOri(3, s3), eo = Analysis.edgePermOri3(s3);
    if (co.error || eo.error) throw new Error('internal: 3x3 conversion failed');
    const parityMoves = [];
    if (eo.eo.reduce((a, b) => a + b) % 2 === 1) {
      if (!ollParity) throw new Error('internal: OLL parity encountered');
      st = CM.applyMoves(N, st, ollParity); parityMoves.push(...ollParity);
      s3 = to3x3State(st); co = Analysis.cornerPermOri(3, s3); eo = Analysis.edgePermOri3(s3);
    }
    if (Analysis.permParity(co.cp) !== Analysis.permParity(eo.ep)) {
      st = CM.applyMoves(N, st, pllParity); parityMoves.push(...pllParity);
    }
    if (parityMoves.length) phases.push({ key: 'parity', label: 'パリティ（4×4 特有のずれ）を修正', moves: parityMoves });
    // 3×3 として解く
    const Cube = getCube();
    const cube = Cube.fromString(to3x3String(st));
    const sol = cube.solve();
    const mv3 = sol.trim() ? CM.parseAlg(sol, 3) : [];
    st = CM.applyMoves(N, st, mv3);
    phases.push({ key: 'cube3', label: '3×3 として仕上げる', moves: mv3 });
    if (!CM.isSolved(st, N)) throw new Error('internal: final state not solved');
    const moves = [];
    for (const p of phases) { p.moves = CM.simplify(p.moves); for (const m of p.moves) moves.push(m); }
    return { phases, moves };
  }

  const Solver4 = { init, solve, pairEdges, wingParity, pairedMask, isReduced, to3x3String, to3x3State };
  if (typeof module !== 'undefined' && module.exports) module.exports = Solver4;
  else root.Solver4 = Solver4;
})(typeof self !== 'undefined' ? self : globalThis);
