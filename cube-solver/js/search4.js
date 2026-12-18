/*
 * search4.js - 4×4×4 センター段階用の探索エンジン
 *   24 個のセンターの位置をビットマスクで表し、組合せ番号で索引する枝刈り表 + IDA*。
 *   手の集合: 外側 1 層 (R) と 2 層 (Rw) × 6 面 × {90,180,270} = 36 手
 */
(function (root) {
  'use strict';
  const CM = root.CubeModel || require('./cubemodel.js');
  const N = 4;

  // ---- 手の定義 ----
  const AXIS = [1, 0, 2, 1, 0, 2];               // U,R,F,D,L,B → y,x,z
  // 同じ軸の層に順番を付ける (L=0, Lw=1, Rw=2, R=3 など)
  function layerId(face, wide) {
    const positive = (face === 0 || face === 1 || face === 2); // U,R,F
    if (positive) return wide ? 2 : 3;
    return wide ? 1 : 0;
  }
  const MOVES = [];
  for (let face = 0; face < 6; face++) {
    for (let wide = 0; wide < 2; wide++) {
      for (let amount = 1; amount <= 3; amount++) {
        const mv = { face, layers: wide ? [0, 1] : [0], amount, axis: AXIS[face], layerId: layerId(face, wide), wide: !!wide };
        mv.name = CM.moveName(mv);
        mv.parityFlip = wide && amount !== 2 ? 1 : 0;
        MOVES.push(mv);
      }
    }
  }
  const ALL = MOVES.map((_, i) => i);
  // U/D センターを動かさない手: F,B,R,L の外側 + Uw, Dw
  const KEEP_UD = MOVES.map((m, i) => ((m.face !== 0 && m.face !== 3 && !m.wide) || ((m.face === 0 || m.face === 3) && m.wide)) ? i : -1).filter(i => i >= 0);

  // ---- センタースロット ----
  const g = CM.geometry(N);
  // F,R,B,L を先 (bit 0..15), U,D を後 (bit 16..23)
  const faceOrder = [2, 1, 5, 4, 0, 3];
  const centerSlots = [];
  for (const f of faceOrder) for (const i of g.pieces.centers) if (g.face[i] === f) centerSlots.push(i);
  const slotOfFacelet = new Map(centerSlots.map((fi, s) => [fi, s]));
  const faceMask = new Array(6).fill(0);
  centerSlots.forEach((fi, s) => { faceMask[g.face[fi]] |= (1 << s); });

  // 各手のスロット置換 → バイト表
  const T = new Array(MOVES.length * 3);
  MOVES.forEach((mv, m) => {
    const perm = CM.movePerm(N, mv);
    const sp = new Array(24);
    centerSlots.forEach((fi, s) => { sp[s] = slotOfFacelet.get(perm[fi]); });
    for (let b = 0; b < 3; b++) {
      const tab = new Uint32Array(256);
      for (let v = 0; v < 256; v++) {
        let out = 0;
        for (let bit = 0; bit < 8; bit++) if (v & (1 << bit)) out |= (1 << sp[b * 8 + bit]);
        tab[v] = out;
      }
      T[m * 3 + b] = tab;
    }
  });
  function permMask(m, mask) {
    return (T[m * 3] [mask & 255] | T[m * 3 + 1][(mask >>> 8) & 255] | T[m * 3 + 2][(mask >>> 16) & 255]) >>> 0;
  }

  // ---- 組合せ番号 ----
  const C = [];
  for (let n = 0; n <= 24; n++) { C[n] = []; for (let k = 0; k <= 8; k++) C[n][k] = (k === 0) ? 1 : (n === 0 ? 0 : (C[n - 1][k - 1] + C[n - 1][k])); }
  function rankSub(mask) {
    let r = 0, i = 1;
    while (mask) {
      const b = mask & -mask;
      const pos = 31 - Math.clz32(b);
      r += C[pos][i]; i++;
      mask ^= b;
    }
    return r;
  }
  const POP16 = new Uint8Array(65536);
  for (let i = 1; i < 65536; i++) POP16[i] = POP16[i >> 1] + (i & 1);
  function pext16(maskB, maskA) { // maskA のビットを除いた位置に詰める
    let out = 0;
    let mb = maskB;
    while (mb) {
      const b = mb & -mb;
      const pos = 31 - Math.clz32(b);
      const below = POP16[maskA & ((1 << pos) - 1)];
      out |= 1 << (pos - below);
      mb ^= b;
    }
    return out;
  }
  const C16_4 = 1820, C12_4 = 495;
  function rankPair(maskA, maskB) { return rankSub(maskA & 0xFFFF) * C12_4 + rankSub(pext16(maskB & 0xFFFF, maskA & 0xFFFF)); }

  // ---- 枝刈り表 (BFS) ----
  // kind: 'sub' (1 マスク) / 'pair' (2 マスク: 下位16bit ずつ 1 つの 32bit に詰める)
  function buildTable(kind, size, goal, moveSet, rankFn) {
    const dist = new Uint8Array(size).fill(255);
    let frontier = new Uint32Array(1);
    frontier[0] = goal >>> 0;
    dist[rankFn(goal)] = 0;
    let depth = 0, count = 1;
    while (frontier.length) {
      let next = new Uint32Array(Math.min(size, frontier.length * 12 + 16));
      let nn = 0;
      for (let i = 0; i < frontier.length; i++) {
        const st = frontier[i];
        for (let k = 0; k < moveSet.length; k++) {
          const m = moveSet[k];
          let ns;
          if (kind === 'sub') ns = permMask(m, st);
          else ns = (permMask(m, st & 0xFFFF) | (permMask(m, st >>> 16) << 16)) >>> 0;
          const r = rankFn(ns);
          if (dist[r] === 255) {
            dist[r] = depth + 1; count++;
            if (nn >= next.length) { const t = new Uint32Array(next.length * 2); t.set(next); next = t; }
            next[nn++] = ns;
          }
        }
      }
      frontier = next.subarray(0, nn);
      depth++;
    }
    return { dist, count, maxDepth: depth - 1 };
  }

  let tables = null;
  function init(progress) {
    if (tables) return tables;
    const t0 = Date.now();
    const rankSubFn = m => rankSub(m);
    const rankPairFn = st => rankPair(st & 0xFFFF, st >>> 16);
    tables = {};
    tables.U4 = buildTable('sub', 10626, faceMask[0], ALL, rankSubFn);
    tables.D4 = buildTable('sub', 10626, faceMask[3], ALL, rankSubFn);
    if (progress) progress('UD4');
    tables.UD8 = buildTable('sub', 735471, faceMask[0] | faceMask[3], ALL, rankSubFn);
    if (progress) progress('UD8');
    tables.FB = buildTable('pair', C16_4 * C12_4, (faceMask[2] | (faceMask[5] << 16)) >>> 0, KEEP_UD, rankPairFn);
    if (progress) progress('FBRL');
    tables.buildMs = Date.now() - t0;
    return tables;
  }

  // ---- state (面番号ラベル) → センターマスク ----
  function centerMasks(state) {
    const masks = [0, 0, 0, 0, 0, 0];
    centerSlots.forEach((fi, s) => { masks[state[fi]] |= (1 << s); });
    return masks.map(m => m >>> 0);
  }

  // ---- IDA* ----
  // phase: { moveSet, h(masks,parity), isGoal(masks,parity), maxDepth }
  function idaStar(masks0, parity0, phase) {
    const moveSet = phase.moveSet;
    const path = [];
    let nodes = 0;
    const mk = new Array(60);
    for (let i = 0; i < 60; i++) mk[i] = [0, 0, 0, 0, 0, 0];
    const par = new Uint8Array(60);
    for (let i = 0; i < 6; i++) mk[0][i] = masks0[i];
    par[0] = parity0;

    function dfs(depth, bound, prevAxis, prevLayer) {
      nodes++;
      const m = mk[depth];
      const h = phase.h(m, par[depth]);
      if (h === 0 && phase.isGoal(m, par[depth])) return true;
      if (depth + h > bound) return false;
      const nm = mk[depth + 1];
      for (let k = 0; k < moveSet.length; k++) {
        const mi = moveSet[k];
        const mv = MOVES[mi];
        if (mv.axis === prevAxis && mv.layerId <= prevLayer) continue;
        for (let c = 0; c < 6; c++) nm[c] = permMask(mi, m[c]);
        par[depth + 1] = par[depth] ^ mv.parityFlip;
        path.push(mi);
        if (dfs(depth + 1, bound, mv.axis, mv.layerId)) return true;
        path.pop();
      }
      return false;
    }
    const h0 = phase.h(masks0, parity0);
    if (h0 === 0 && phase.isGoal(masks0, parity0)) return { moves: [], nodes: 0 };
    for (let bound = Math.max(1, h0); bound <= (phase.maxDepth || 30); bound++) {
      if (dfs(0, bound, -1, -1)) return { moves: path.map(i => MOVES[i]), nodes };
    }
    return null;
  }

  function makePhases() {
    const tb = init();
    const U = faceMask[0], D = faceMask[3], F = faceMask[2], B = faceMask[5], R = faceMask[1], L = faceMask[4];
    const hU = m => tb.U4.dist[rankSub(m[0])];
    const hD = m => tb.D4.dist[rankSub(m[3])];
    const hUD = m => tb.UD8.dist[rankSub((m[0] | m[3]) >>> 0)];
    const hFB = m => tb.FB.dist[rankPair(m[2], m[5])];
    return [
      { // A1: U/D 色のセンターを U/D 面に集める
        key: 'ud8', label: '上下のセンター色を上下面に集める', moveSet: ALL,
        h: m => hUD(m), isGoal: m => ((m[0] | m[3]) >>> 0) === ((U | D) >>> 0), maxDepth: 30,
      },
      { // A2: U と D を分離
        key: 'ud', label: '上面と下面のセンターを完成', moveSet: ALL,
        h: m => Math.max(hU(m), hD(m), hUD(m)), isGoal: m => m[0] === U && m[3] === D, maxDepth: 30,
      },
      { // B1: F,B + エッジのパリティを偶数にそろえる (B2 は表引きなのでここで調整)
        key: 'fb', label: '前面と後面のセンターを完成', moveSet: KEEP_UD,
        h: (m, p) => Math.max(hFB(m), p), isGoal: (m, p) => m[2] === F && m[5] === B && p === 0, maxDepth: 30,
      },
    ];
  }

  const Search4 = { MOVES, ALL, KEEP_UD, init, centerMasks, idaStar, makePhases, faceMask, centerSlots, rankSub, rankPair, permMask };
  if (typeof module !== 'undefined' && module.exports) module.exports = Search4;
  else root.Search4 = Search4;
})(typeof self !== 'undefined' ? self : globalThis);
