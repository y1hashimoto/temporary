/*
 * cubemodel.js - 汎用 N×N×N キューブモデル（2×2 / 3×3 / 4×4 共通）
 *
 * 面の番号:  U=0  R=1  F=2  D=3  L=4  B=5
 * ステッカー(facelet)番号: face*N*N + row*N + col
 *   各面の row/col の向きは Kociemba / cubejs と同じ展開図の向き:
 *     U: 上から見て B が上, L が左     R: 右から見て U が上, F が左
 *     F: 正面から見て U が上, L が左   D: 下から見て F が上, L が左
 *     L: 左から見て U が上, B が左     B: 後ろから見て U が上, R が左
 * 3D 座標系: x→R, y→U, z→F (右手系)。キュービー座標は 2 倍した整数で持つ。
 */
(function (root) {
  'use strict';

  const FACES = ['U', 'R', 'F', 'D', 'L', 'B'];
  const NORMALS = [
    [0, 1, 0],  // U
    [1, 0, 0],  // R
    [0, 0, 1],  // F
    [0, -1, 0], // D
    [-1, 0, 0], // L
    [0, 0, -1], // B
  ];

  const cache = {};

  function cross(a, b) {
    return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  }
  function dot(a, b) { return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]; }

  // 面 f の法線方向から見て時計回りに 90° 回す回転（ベクトル用, 成分は整数）
  function rotCW(n, v) {
    // v' = -(n × v) + n (n·v)
    const c = cross(n, v);
    const d = dot(n, v);
    return [-c[0] + n[0] * d, -c[1] + n[1] * d, -c[2] + n[2] * d];
  }

  function key(p, n) {
    return p[0] + ',' + p[1] + ',' + p[2] + '|' + n[0] + ',' + n[1] + ',' + n[2];
  }

  // 幾何情報を構築
  function geometry(N) {
    if (cache[N]) return cache[N];
    const count = 6 * N * N;
    const M = N - 1; // 2倍座標での最大値 (= 2*(N-1)/2)
    const pos = new Array(count);  // キュービー中心座標 (2倍)
    const nrm = new Array(count);  // 法線
    const face = new Uint8Array(count);
    const row = new Uint8Array(count);
    const col = new Uint8Array(count);
    const lookup = new Map();
    for (let f = 0; f < 6; f++) {
      for (let r = 0; r < N; r++) {
        for (let c = 0; c < N; c++) {
          const i = f * N * N + r * N + c;
          let p;
          // 2倍座標: a = 2c-(N-1), b = 2r-(N-1)
          const a = 2 * c - M, b = 2 * r - M;
          switch (f) {
            case 0: p = [a, M, b]; break;          // U: x=col, z=row(B→F)
            case 1: p = [M, -b, -a]; break;        // R: z=-col(F→B), y=-row
            case 2: p = [a, -b, M]; break;         // F
            case 3: p = [a, -M, -b]; break;        // D: z=-row (F→B)
            case 4: p = [-M, -b, a]; break;        // L: z=col (B→F)
            case 5: p = [-a, -b, -M]; break;       // B: x=-col (R→L)
          }
          pos[i] = p; nrm[i] = NORMALS[f]; face[i] = f; row[i] = r; col[i] = c;
          lookup.set(key(p, NORMALS[f]), i);
        }
      }
    }
    // 1層だけ時計回りに回す置換 layerPerm[f][d] : perm[i] = 移動先
    const layerPerm = [];
    for (let f = 0; f < 6; f++) {
      layerPerm[f] = [];
      const n = NORMALS[f];
      const axis = n[0] !== 0 ? 0 : (n[1] !== 0 ? 1 : 2);
      const sign = n[axis];
      for (let d = 0; d < N; d++) {
        const coord = sign * (M - 2 * d);
        const perm = new Uint16Array(count);
        for (let i = 0; i < count; i++) {
          if (pos[i][axis] === coord) {
            const p2 = rotCW(n, pos[i]);
            const n2 = rotCW(n, nrm[i]);
            const j = lookup.get(key(p2, n2));
            if (j === undefined) throw new Error('geometry error');
            perm[i] = j;
          } else perm[i] = i;
        }
        layerPerm[f][d] = perm;
      }
    }
    const g = { N, count, pos, nrm, face, row, col, layerPerm, lookup, moveCache: new Map() };
    g.pieces = analyzePieces(g);
    cache[N] = g;
    return g;
  }

  // ピース解析: コーナー / エッジ(ウィング) / センター
  function analyzePieces(g) {
    const { N, count, pos, nrm } = g;
    const M = N - 1;
    const byCubie = new Map();
    for (let i = 0; i < count; i++) {
      const k = pos[i].join(',');
      if (!byCubie.has(k)) byCubie.set(k, []);
      byCubie.get(k).push(i);
    }
    const corners = [], edges = [], centers = [];
    for (const [k, fl] of byCubie) {
      const p = pos[fl[0]];
      const onFace = fl.length;
      if (onFace === 3) {
        // U/D ステッカーを先頭に、外から見て時計回りに並べる
        let a = fl.find(i => nrm[i][1] !== 0);
        const rest = fl.filter(i => i !== a);
        let b = rest[0], c = rest[1];
        if (dot(cross(nrm[a], nrm[b]), p) > 0) { const t = b; b = c; c = t; }
        corners.push({ facelets: [a, b, c], pos: p });
      } else if (onFace === 2) {
        edges.push({ facelets: fl.slice(), pos: p });
      } else if (onFace === 1) {
        centers.push(fl[0]);
      }
    }
    // 安定した並び順にする
    const sortKey = o => o.pos.join(',');
    corners.sort((x, y) => sortKey(x) < sortKey(y) ? -1 : 1);
    edges.sort((x, y) => sortKey(x) < sortKey(y) ? -1 : 1);
    centers.sort((x, y) => x - y);
    // エッジの並び: 同じ「エッジ位置(2面の組)」ごとにまとめる
    for (const e of edges) {
      const fa = g.face[e.facelets[0]], fb = g.face[e.facelets[1]];
      e.faces = [fa, fb].sort((x, y) => x - y);
      // facelets を faces の順に並べ替え
      if (g.face[e.facelets[0]] !== e.faces[0]) e.facelets.reverse();
      // エッジ軸方向の位置 t = p · (n_a × n_b)  (a<b の順)
      const d = cross(nrm[e.facelets[0]], nrm[e.facelets[1]]);
      e.t = dot(p3(e), d);
      function p3(ed) { return ed.pos; }
      // 4×4 ではウィングのキラリティ (t の符号) が piece の種類になる
      e.chir = e.t > 0 ? 1 : (e.t < 0 ? -1 : 0);
      // 位置ラベル (例 "UF") とエッジ位置 id
      e.name = FACES[e.faces[0]] + FACES[e.faces[1]];
    }
    for (const c of corners) {
      c.faces = c.facelets.map(i => g.face[i]);
      c.name = c.faces.map(f => FACES[f]).join('');
    }
    return { corners, edges, centers };
  }

  // ---- 手順(ムーブ)の表現 ----
  // move = { face: 0..5, layers: [depth...], amount: 1|2|3 }  amount は時計回り 90° の回数
  // 記法:  R  R2  R'  Rw  Rw2  Rw'  2R (内側1層のみ)  3Rw(3層)  x y z (全体回転)
  const MOVE_RE = /^(\d*)([URFDLBurfdlbxyz])(w?)(2|'|3)?$/;
  const ROT_FACE = { x: 1, y: 0, z: 2 };

  function parseMove(str, N) {
    const m = MOVE_RE.exec(str.trim());
    if (!m) throw new Error('不正な手順: ' + str);
    let num = m[1] ? parseInt(m[1], 10) : 0;
    let ch = m[2];
    let wide = m[3] === 'w';
    let amount = m[4] === '2' ? 2 : (m[4] === "'" || m[4] === '3') ? 3 : 1;
    let layers;
    let face;
    if ('xyz'.indexOf(ch) >= 0) {
      face = ROT_FACE[ch];
      layers = []; for (let d = 0; d < N; d++) layers.push(d);
      return { face, layers, amount, rotation: true, name: str.trim() };
    }
    if (ch === ch.toLowerCase()) { // 小文字 = wide (SiGN)
      ch = ch.toUpperCase(); wide = true;
    }
    face = FACES.indexOf(ch);
    if (wide) {
      const n = num || 2;
      layers = []; for (let d = 0; d < n; d++) layers.push(d);
    } else if (num > 1) {
      layers = [num - 1];
    } else layers = [0];
    return { face, layers, amount, name: str.trim() };
  }

  function moveName(mv) {
    if (mv.rotation) {
      const r = ['y', 'x', 'z'][mv.face];
      return r + (mv.amount === 2 ? '2' : mv.amount === 3 ? "'" : '');
    }
    let s = '';
    const L = mv.layers;
    if (L.length === 1) {
      s = (L[0] === 0 ? '' : (L[0] + 1)) + FACES[mv.face];
    } else {
      s = (L.length === 2 ? '' : L.length) + FACES[mv.face] + 'w';
    }
    return s + (mv.amount === 2 ? '2' : mv.amount === 3 ? "'" : '');
  }

  function identity(count) {
    const p = new Uint16Array(count);
    for (let i = 0; i < count; i++) p[i] = i;
    return p;
  }
  function composePerm(a, b) { // 先に a, 次に b
    const c = new Uint16Array(a.length);
    for (let i = 0; i < a.length; i++) c[i] = b[a[i]];
    return c;
  }
  function movePerm(N, mv) {
    const g = geometry(N);
    const k = mv.face + ':' + mv.layers.join('.') + ':' + mv.amount;
    let p = g.moveCache.get(k);
    if (p) return p;
    let q = identity(g.count);
    for (const d of mv.layers) {
      for (let a = 0; a < mv.amount; a++) q = composePerm(q, g.layerPerm[mv.face][d]);
    }
    g.moveCache.set(k, q);
    return q;
  }
  function applyPerm(state, perm) {
    const out = new Uint8Array(state.length);
    for (let i = 0; i < state.length; i++) out[perm[i]] = state[i];
    return out;
  }
  function applyMoves(N, state, moves) {
    let s = state;
    for (const m of moves) {
      const mv = typeof m === 'string' ? parseMove(m, N) : m;
      s = applyPerm(s, movePerm(N, mv));
    }
    return s;
  }
  function parseAlg(str, N) {
    return str.trim().split(/\s+/).filter(Boolean).map(t => parseMove(t, N));
  }
  function solvedState(N) {
    const s = new Uint8Array(6 * N * N);
    for (let i = 0; i < s.length; i++) s[i] = Math.floor(i / (N * N));
    return s;
  }
  function isSolved(state, N) {
    for (let f = 0; f < 6; f++) {
      const c = state[f * N * N];
      for (let i = 1; i < N * N; i++) if (state[f * N * N + i] !== c) return false;
    }
    return true;
  }
  function invertMoves(moves) {
    return moves.slice().reverse().map(m => ({ face: m.face, layers: m.layers, amount: (4 - m.amount) % 4 || 0, rotation: m.rotation }))
      .filter(m => m.amount !== 0);
  }
  // 同じ層の連続する手を結合 (R R → R2, R R' → 消去)
  function simplify(moves) {
    const out = [];
    for (const m of moves) {
      const last = out[out.length - 1];
      if (last && last.face === m.face && last.layers.join() === m.layers.join() && !last.rotation && !m.rotation) {
        const a = (last.amount + m.amount) % 4;
        out.pop();
        if (a !== 0) out.push({ face: m.face, layers: m.layers, amount: a });
      } else out.push({ face: m.face, layers: m.layers, amount: m.amount, rotation: m.rotation });
    }
    // 2 回繰り返して連鎖的な消去にも対応
    let changed = true;
    while (changed) {
      changed = false;
      for (let i = 0; i + 1 < out.length; i++) {
        const a = out[i], b = out[i + 1];
        if (a.face === b.face && a.layers.join() === b.layers.join() && !a.rotation && !b.rotation) {
          const am = (a.amount + b.amount) % 4;
          out.splice(i, 2);
          if (am !== 0) out.splice(i, 0, { face: a.face, layers: a.layers, amount: am });
          changed = true; break;
        }
      }
    }
    return out;
  }
  function algToString(moves) { return moves.map(moveName).join(' '); }

  // 乱数スクランブル (テスト用)
  function randomScramble(N, len, rng) {
    rng = rng || Math.random;
    const moves = [];
    let lastFace = -1;
    for (let i = 0; i < len; i++) {
      let f;
      do { f = Math.floor(rng() * 6); } while (f === lastFace);
      lastFace = f;
      const amount = 1 + Math.floor(rng() * 3);
      let layers = [0];
      if (N >= 4 && rng() < 0.4) layers = [0, 1];
      moves.push({ face: f, layers, amount });
    }
    return moves;
  }

  const CubeModel = {
    FACES, NORMALS, geometry, parseMove, parseAlg, moveName, movePerm, applyPerm, applyMoves,
    solvedState, isSolved, invertMoves, simplify, algToString, randomScramble, composePerm, identity,
    cross, dot,
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = CubeModel;
  else root.CubeModel = CubeModel;
})(typeof self !== 'undefined' ? self : globalThis);
