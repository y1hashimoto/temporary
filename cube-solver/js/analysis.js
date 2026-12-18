/*
 * analysis.js - スキャン結果(色ラベル)の解析・検証・配色スキームの決定
 *
 * 入力の state は facelet ごとの「色ラベル」(0..5) の配列。
 * ラベルは任意だが、解法計算では「面番号 (U=0,R=1,F=2,D=3,L=4,B=5)」に
 * 揃えた状態を使うので、ラベル→面 の対応 (scheme) を決めて relabel する。
 */
(function (root) {
  'use strict';
  const CM = root.CubeModel || (typeof require !== 'undefined' ? require('./cubemodel.js') : null);
  const FACES = CM.FACES;
  const OPP = [3, 4, 5, 0, 1, 2];

  // 各コーナー位置の色 (時計回り, 先頭は U/D 面側)
  function cornerColors(N, state) {
    const g = CM.geometry(N);
    return g.pieces.corners.map(c => ({ slot: c, colors: c.facelets.map(i => state[i]) }));
  }

  // コーナーの色情報から「どの色がどの色の反対か」と「向き(右手系)」を決める。
  // anchor: { d, b, l } ... DBL 位置のコーナーが持つ色を D, B, L に割り当てる
  function deriveScheme(N, state) {
    const corners = cornerColors(N, state);
    const labels = new Set(state);
    if (labels.size !== 6) return { error: '色は 6 種類ちょうど必要です（現在 ' + labels.size + ' 種類）。' };
    // 隣接関係
    const adj = {};
    for (const l of labels) adj[l] = new Set();
    for (const c of corners) {
      const [a, b, d] = c.colors;
      if (a === b || b === d || a === d) return { error: '同じ色が 2 つ以上あるコーナーがあります。読み取りを修正してください。' };
      adj[a].add(b); adj[a].add(d); adj[b].add(a); adj[b].add(d); adj[d].add(a); adj[d].add(b);
    }
    const opp = {};
    for (const l of labels) {
      const others = [...labels].filter(x => x !== l && !adj[l].has(x));
      if (others.length !== 1) return { error: '色の組み合わせが実際のキューブと合いません（反対の面の色が決められません）。コーナーの色を確認してください。' };
      opp[l] = others[0];
    }
    // DBL 位置のコーナーを基準にする
    const dbl = corners.find(c => c.slot.name === 'DBL');
    const dColor = dbl.colors[0];
    // 時計回り [D, B, L] の順 (DBL コーナーの facelets は [D面, 次, 次] の時計回り)
    const faces = dbl.slot.faces; // 例 [3,5,4] = D,B,L の並び (時計回り)
    const map = {};
    for (let k = 0; k < 3; k++) {
      map[dbl.colors[k]] = faces[k];
      map[opp[dbl.colors[k]]] = OPP[faces[k]];
    }
    if (Object.keys(map).length !== 6) return { error: '配色の決定に失敗しました。' };
    return { map, opp };
  }

  // 3×3 はセンターの色でスキームを決める
  function schemeFromCenters(state) {
    const map = {};
    for (let f = 0; f < 6; f++) {
      const c = state[f * 9 + 4];
      if (map[c] !== undefined) return { error: 'センターの色が重複しています（' + FACES[map[c]] + ' 面と ' + FACES[f] + ' 面）。' };
      map[c] = f;
    }
    return { map };
  }

  function relabel(state, map) {
    const out = new Uint8Array(state.length);
    for (let i = 0; i < state.length; i++) {
      const f = map[state[i]];
      if (f === undefined) throw new Error('relabel: unknown label ' + state[i]);
      out[i] = f;
    }
    return out;
  }

  function countCheck(N, state) {
    const cnt = new Array(6).fill(0);
    for (const v of state) cnt[v]++;
    const bad = [];
    for (let i = 0; i < 6; i++) if (cnt[i] !== N * N) bad.push(i);
    return { cnt, bad };
  }

  // コーナーの置換・向きを求める (state は面番号ラベル)
  function cornerPermOri(N, state) {
    const g = CM.geometry(N);
    const corners = g.pieces.corners;
    const byName = {};
    corners.forEach((c, idx) => { byName[c.faces.slice().sort().join(',')] = idx; });
    const cp = [], co = [];
    for (const c of corners) {
      const cols = c.facelets.map(i => state[i]);
      const key = cols.slice().sort().join(',');
      const pid = byName[key];
      if (pid === undefined) return { error: FACES[c.faces[0]] + FACES[c.faces[1]] + FACES[c.faces[2]] + ' の位置のコーナーの色 (' + cols.map(x => FACES[x]).join('') + ') は実在しない組み合わせです。' };
      const o = cols.findIndex(x => x === 0 || x === 3);
      if (o < 0) return { error: 'コーナーに上面/下面の色がありません。' };
      // 色の時計回り順が正しいか (鏡像になっていないか)
      const piece = corners[pid];
      const expect = piece.faces; // 時計回り [UD, a, b]
      const rotated = [cols[o], cols[(o + 1) % 3], cols[(o + 2) % 3]];
      if (rotated[1] !== expect[1]) return { error: 'コーナー ' + cols.map(x => FACES[x]).join('') + ' の色の並びが鏡像になっています（読み取り位置がずれている可能性）。' };
      cp.push(pid); co.push(o);
    }
    return { cp, co };
  }

  function permParity(p) {
    let par = 0;
    const seen = new Array(p.length).fill(false);
    for (let i = 0; i < p.length; i++) {
      if (seen[i]) continue;
      let len = 0, j = i;
      while (!seen[j]) { seen[j] = true; j = p[j]; len++; }
      par ^= (len - 1) & 1;
    }
    return par;
  }

  // 3×3 のエッジ置換・向き (Kociemba の定義: U/D 色が U/D/F/B 面側にあれば向き 0)
  function edgePermOri3(state) {
    const g = CM.geometry(3);
    const edges = g.pieces.edges;
    const byName = {};
    edges.forEach((e, idx) => { byName[e.faces.join(',')] = idx; });
    const ep = [], eo = [];
    for (const e of edges) {
      const cols = e.facelets.map(i => state[i]);
      const key = cols.slice().sort((a, b) => a - b).join(',');
      const pid = byName[key];
      if (pid === undefined || cols[0] === cols[1]) return { error: FACES[e.faces[0]] + FACES[e.faces[1]] + ' の位置のエッジの色 (' + cols.map(x => FACES[x]).join('') + ') は実在しない組み合わせです。' };
      // 向き: facelets[0] は faces[0] 面側。piece の faces[0] 色が位置の faces[0] 側にあれば 0
      const piece = edges[pid];
      let o;
      if (cols[0] === piece.faces[0]) o = 0; else o = 1;
      // Kociemba 流の向きは「U/D の色が U/D 面か, なければ F/B 色が F/B 面か」。
      // 上の定義 (faces の小さい番号側) は、ペアごとに一貫していれば flip 総和の偶奇に関して同値。
      ep.push(pid); eo.push(o);
    }
    return { ep, eo };
  }

  // ---- 検証 ----
  function validate2(state) {
    const c = countCheck(2, state);
    if (c.bad.length) return { error: '各色がちょうど 4 枚ずつ必要です。' };
    const sc = deriveScheme(2, state);
    if (sc.error) return sc;
    const st = relabel(state, sc.map);
    const po = cornerPermOri(2, st);
    if (po.error) return po;
    if (new Set(po.cp).size !== 8) return { error: '同じコーナーが 2 つあります。' };
    if (po.co.reduce((a, b) => a + b, 0) % 3 !== 0) return { error: 'コーナーのねじれが合いません（どれか 1 つのコーナーの色の向きが違います）。' };
    return { state: st, map: sc.map };
  }

  function validate3(state) {
    const c = countCheck(3, state);
    if (c.bad.length) return { error: '各色がちょうど 9 枚ずつ必要です。' };
    const sc = schemeFromCenters(state);
    if (sc.error) return sc;
    const st = relabel(state, sc.map);
    const po = cornerPermOri(3, st);
    if (po.error) return po;
    if (new Set(po.cp).size !== 8) return { error: '同じコーナーが 2 つあります。' };
    if (po.co.reduce((a, b) => a + b, 0) % 3 !== 0) return { error: 'コーナーのねじれが合いません（どれか 1 つのコーナーの色の向きが違います）。' };
    const eo = edgePermOri3(st);
    if (eo.error) return eo;
    if (new Set(eo.ep).size !== 12) return { error: '同じエッジが 2 つあります。' };
    if (eo.eo.reduce((a, b) => a + b, 0) % 2 !== 0) return { error: 'エッジの向きが合いません（どれか 1 つのエッジが裏返っています）。' };
    if (permParity(po.cp) !== permParity(eo.ep)) return { error: 'ピースの入れ替わりの偶奇が合いません（2 つのピースだけが入れ替わった状態は作れません）。' };
    return { state: st, map: sc.map };
  }

  // 4×4 のウィング(エッジピース)識別
  function wingIdentity(g, e, cols) {
    // cols = [faces[0] 側の色, faces[1] 側の色]
    const a = cols[0], b = cols[1];
    if (a === b) return -1;
    const lo = Math.min(a, b), hi = Math.max(a, b);
    const pairId = lo * 6 + hi;
    // 色の小さい方を基準にしたキラリティ
    const chir = (a < b) ? e.chir : -e.chir;
    return pairId * 2 + (chir > 0 ? 1 : 0);
  }

  function validate4(state) {
    const c = countCheck(4, state);
    if (c.bad.length) return { error: '各色がちょうど 16 枚ずつ必要です。' };
    const sc = deriveScheme(4, state);
    if (sc.error) return sc;
    const st = relabel(state, sc.map);
    const po = cornerPermOri(4, st);
    if (po.error) return po;
    if (new Set(po.cp).size !== 8) return { error: '同じコーナーが 2 つあります。' };
    if (po.co.reduce((a, b) => a + b, 0) % 3 !== 0) return { error: 'コーナーのねじれが合いません（どれか 1 つのコーナーの色の向きが違います）。' };
    const g = CM.geometry(4);
    const ids = new Set();
    for (const e of g.pieces.edges) {
      const cols = e.facelets.map(i => st[i]);
      if (OPP[cols[0]] === cols[1] || cols[0] === cols[1]) return { error: FACES[e.faces[0]] + FACES[e.faces[1]] + ' の位置のエッジの色 (' + cols.map(x => FACES[x]).join('') + ') は実在しない組み合わせです。' };
      const id = wingIdentity(g, e, cols);
      if (ids.has(id)) return { error: '同じエッジピース (' + cols.map(x => FACES[x]).join('') + ') が 2 つあります。エッジの色の向きを確認してください。' };
      ids.add(id);
    }
    if (ids.size !== 24) return { error: 'エッジピースの組み合わせが合いません。' };
    const cc = new Array(6).fill(0);
    for (const i of g.pieces.centers) cc[st[i]]++;
    if (cc.some(v => v !== 4)) return { error: 'センターの各色は 4 枚ずつ必要です。' };
    return { state: st, map: sc.map };
  }

  function validate(N, state) {
    if (N === 2) return validate2(state);
    if (N === 3) return validate3(state);
    if (N === 4) return validate4(state);
    return { error: '未対応のサイズです。' };
  }

  const Analysis = { deriveScheme, schemeFromCenters, relabel, countCheck, cornerPermOri, edgePermOri3, permParity, wingIdentity, validate, OPP };
  if (typeof module !== 'undefined' && module.exports) module.exports = Analysis;
  else root.Analysis = Analysis;
})(typeof self !== 'undefined' ? self : globalThis);
