/*
 * solver2.js - 2×2×2 の最適解ソルバー (DBL コーナー固定, U/R/F の手のみ, BFS 全探索表)
 */
(function (root) {
  'use strict';
  const CM = root.CubeModel || require('./cubemodel.js');
  const Analysis = root.Analysis || require('./analysis.js');

  const N = 2;
  const MOVES = [];
  for (const f of [0, 1, 2]) for (const a of [1, 2, 3]) MOVES.push({ face: f, layers: [0], amount: a });

  let table = null;        // Uint8Array(3674160) 距離
  let permMove = null;     // Uint16Array(5040*9)
  let oriMove = null;      // Uint16Array(729*9)
  let slotOrder = null;    // DBL 以外の 7 スロット index (geometry corners 配列の index)
  let g = null;

  function fact(n) { let r = 1; for (let i = 2; i <= n; i++) r *= i; return r; }

  // 置換 (7 要素) → Lehmer コード
  function permRank(p) {
    let r = 0;
    for (let i = 0; i < 7; i++) {
      let c = 0;
      for (let j = i + 1; j < 7; j++) if (p[j] < p[i]) c++;
      r = r * (7 - i) + c;
    }
    return r;
  }
  function permUnrank(r) {
    const p = new Array(7);
    const digits = new Array(7);
    for (let i = 6; i >= 0; i--) { digits[i] = r % (7 - i); r = Math.floor(r / (7 - i)); }
    const avail = [0, 1, 2, 3, 4, 5, 6];
    for (let i = 0; i < 7; i++) { p[i] = avail.splice(digits[i], 1)[0]; }
    return p;
  }
  function oriRank(o) { let r = 0; for (let i = 0; i < 6; i++) r = r * 3 + o[i]; return r; }
  function oriUnrank(r) {
    const o = new Array(7); let s = 0;
    for (let i = 5; i >= 0; i--) { o[i] = r % 3; s += o[i]; r = Math.floor(r / 3); }
    o[6] = (3 - s % 3) % 3;
    return o;
  }

  function init() {
    if (table) return;
    g = CM.geometry(N);
    const corners = g.pieces.corners;
    const dblIdx = corners.findIndex(c => c.name === 'DBL');
    slotOrder = [];
    for (let i = 0; i < 8; i++) if (i !== dblIdx) slotOrder.push(i);
    // state(面番号) ← (perm, ori) 構築
    function build(perm, ori) {
      const st = new Uint8Array(24);
      // DBL は固定
      const dbl = corners[dblIdx];
      for (let k = 0; k < 3; k++) st[dbl.facelets[k]] = dbl.faces[k];
      for (let s = 0; s < 7; s++) {
        const slot = corners[slotOrder[s]];
        const piece = corners[slotOrder[perm[s]]];
        for (let k = 0; k < 3; k++) st[slot.facelets[(ori[s] + k) % 3]] = piece.faces[k];
      }
      return st;
    }
    function extract(st) {
      const po = Analysis.cornerPermOri(N, st);
      const perm = slotOrder.map(si => slotOrder.indexOf(po.cp[si]));
      const ori = slotOrder.map(si => po.co[si]);
      return { perm, ori };
    }
    const perms = MOVES.map(m => CM.movePerm(N, m));
    permMove = new Uint16Array(5040 * 9);
    const idOri = [0, 0, 0, 0, 0, 0, 0];
    for (let r = 0; r < 5040; r++) {
      const p = permUnrank(r);
      const st = build(p, idOri);
      for (let m = 0; m < 9; m++) {
        const e = extract(CM.applyPerm(st, perms[m]));
        permMove[r * 9 + m] = permRank(e.perm);
      }
    }
    oriMove = new Uint16Array(729 * 9);
    const idPerm = [0, 1, 2, 3, 4, 5, 6];
    for (let r = 0; r < 729; r++) {
      const o = oriUnrank(r);
      const st = build(idPerm, o);
      for (let m = 0; m < 9; m++) {
        const e = extract(CM.applyPerm(st, perms[m]));
        oriMove[r * 9 + m] = oriRank(e.ori);
      }
    }
    // BFS
    const SIZE = 5040 * 729;
    table = new Uint8Array(SIZE).fill(255);
    let frontier = new Uint32Array([0]); // perm 0, ori 0 → index 0
    table[0] = 0;
    let depth = 0;
    let total = 1;
    while (frontier.length) {
      const next = [];
      for (let i = 0; i < frontier.length; i++) {
        const idx = frontier[i];
        const pr = Math.floor(idx / 729), or = idx % 729;
        for (let m = 0; m < 9; m++) {
          const nidx = permMove[pr * 9 + m] * 729 + oriMove[or * 9 + m];
          if (table[nidx] === 255) { table[nidx] = depth + 1; next.push(nidx); total++; }
        }
      }
      frontier = Uint32Array.from(next);
      depth++;
    }
    return total;
  }

  // state: 面番号ラベルの 24 要素 (validate2 済み)
  function solve(state) {
    init();
    const po = Analysis.cornerPermOri(N, state);
    if (po.error) throw new Error(po.error);
    const dblIdx = g.pieces.corners.findIndex(c => c.name === 'DBL');
    if (po.cp[dblIdx] !== dblIdx || po.co[dblIdx] !== 0) throw new Error('internal: DBL corner not fixed');
    let pr = permRank(slotOrder.map(si => slotOrder.indexOf(po.cp[si])));
    let or = oriRank(slotOrder.map(si => po.co[si]));
    const moves = [];
    let d = table[pr * 729 + or];
    if (d === 255) throw new Error('この状態は解けません（読み取りを確認してください）。');
    while (d > 0) {
      let found = false;
      for (let m = 0; m < 9; m++) {
        const npr = permMove[pr * 9 + m], nor = oriMove[or * 9 + m];
        if (table[npr * 729 + nor] === d - 1) {
          moves.push(MOVES[m]); pr = npr; or = nor; d--; found = true; break;
        }
      }
      if (!found) throw new Error('internal: table descent failed');
    }
    return moves;
  }

  const Solver2 = { init, solve, MOVES };
  if (typeof module !== 'undefined' && module.exports) module.exports = Solver2;
  else root.Solver2 = Solver2;
})(typeof self !== 'undefined' ? self : globalThis);
