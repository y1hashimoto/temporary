/*
 * tutor.js - 初心者向け「段階的に揃える」先生エンジン (3×3 LBL 法 / 2×2 はコーナーだけ)
 *
 * 状態は面番号空間 (0..5 = 揃った向きでの U R F D L B の色) の Uint8Array(54)。
 * 2×2 は 3×3 に埋め込み (コーナーだけ見る) で扱う。
 *
 * plan(state, opts) は「いまの状態から次にやること」を返す (履歴を持たない):
 *   { done, stepId, stepIndex, steps, title, phrases:[{text, moves}], highlight:[facelet...], caseText }
 * 子ども向けの説明文は、注目する場所 (highlight) + ゴール + 動かし方の 3 点セットで組み立てる。
 */
(function (root) {
  'use strict';
  const CM = root.CubeModel || (typeof require === 'function' ? require('../js/cubemodel.js') : null);
  const N = 3;
  const g = CM.geometry(N);
  const CORNERS = g.pieces.corners;   // 8: {facelets:[UD面, a, b] (外から見て時計回り)}
  const EDGES = g.pieces.edges;       // 12: {facelets:[a, b], faces:[fa, fb] (昇順)}
  const OPP = [3, 4, 5, 0, 1, 2];
  const U = 0, R = 1, F = 2, D = 3, L = 4, B = 5;
  const SIDE_CYCLE = [F, L, B, R];    // U を時計回りに回すと、この順にピースが移る (前→左→後→右)
  const FACE_JA = ['上', '右', '前', '下', '左', 'うしろ'];
  const DEFAULT_NAMES = ['白', '赤', '緑', '黄色', 'オレンジ', '青'];

  const mv = (face, amount, rotation) => ({ face, layers: rotation ? [0, 1, 2] : [0], amount, rotation: !!rotation });
  const alg = s => CM.parseAlg(s, N);
  const faceOf = i => g.face[i];
  const center = (st, f) => st[f * 9 + 4];
  const apply = (st, moves) => CM.applyMoves(N, st, moves);
  const sameSet = (a, b) => a.length === b.length && a.slice().sort().join() === b.slice().sort().join();

  // ---- わざ (アルゴリズム) ----
  const ALGS = {
    sexy: { name: '右手のわざ', moves: "R U R' U'", desc: '右を上げて、上を左へ、右を下げて、上を右へ。白いかどを下にはめるときに、はまるまでくり返す。' },
    insR: { name: '2だんめのわざ（右）', moves: "U R U' R' U' F' U F", desc: '上のエッジを、右のまんなかの段に入れる。' },
    insL: { name: '2だんめのわざ（左）', moves: "U' L' U L U F U' F'", desc: '上のエッジを、左のまんなかの段に入れる。' },
    cross: { name: '十字のわざ', moves: "F R U R' U' F'", desc: '前を回して、右手のわざをして、前をもどす。黄色いエッジを上に向ける。' },
    sune: { name: 'さかなのわざ', moves: "R U R' U R U2 R'", desc: '黄色いかどを上に向ける。さかなの形（黄色いかどが 1 つ）から 1 回でそろう。' },
    asune: { name: 'さかなのわざ（ぎゃく）', moves: "R U2 R' U' R U' R'", desc: 'さかなのわざを、ぎゃくからやる形。' },
    cperm: { name: 'かど入れかえのわざ', moves: "R' F R' B2 R F' R' B2 R2", desc: '左手前のかどはそのままで、ほかの 3 つのかどの場所を入れかえる。' },
    eperm: { name: 'ふち入れかえのわざ', moves: "R U' R U R U R U' R' U' R2", desc: 'うしろのエッジはそのままで、ほかの 3 つのエッジの場所を入れかえる。' },
  };
  for (const k in ALGS) ALGS[k].list = alg(ALGS[k].moves);

  // ---- ステップの説明 (小学 3 年生向け) ----
  const STEPS3 = [
    { id: 'hold', title: '持ち方', short: '持ち方', focus: '白いまんなかと、黄色いまんなか', goal: '白いまんなかが下、黄色いまんなかが上になるように持つ。', tech: '', hidden: true },
    { id: 'daisy', title: '① 白いお花（デイジー）を作る', short: 'お花', focus: '白いシールのついた「ふち（エッジ）」4 つ', goal: '上の黄色いまんなかのまわりに、白いエッジを 4 つ集めて、お花の形にする。', tech: '白いエッジを見つけて、上にあげる。白がもう上にあるところは、先に上を回してあけておく。' },
    { id: 'cross', title: '② 白い十字を作る', short: '白い十字', focus: 'お花の花びら（白いエッジ）の、横の色', goal: '白いエッジの横の色を、同じ色のまんなかに合わせてから下におろして、下の面に白い十字を作る。', tech: '上を回して色を合わせる → その面を半回転。' },
    { id: 'corners1', title: '③ 白いかどを入れる', short: '白いかど', focus: '白いシールのついた「かど（コーナー）」4 つ', goal: '下の段の 4 つのかどを入れて、白い面と、1 だんめを完成させる。', tech: 'かどを、ゴールの真上にもってきて、「右手のわざ」をはまるまでくり返す。' },
    { id: 'middle', title: '④ 2 だんめをそろえる', short: '2だんめ', focus: '白も黄色もついていないエッジ 4 つ', goal: 'まんなかの段のエッジ 4 つを入れて、2 だんめまで完成させる。', tech: '上のエッジの色をまんなかに合わせて、右か左の「2 だんめのわざ」。' },
    { id: 'ycross', title: '⑤ 黄色い十字を作る', short: '黄色い十字', focus: '上の面の、黄色いエッジ', goal: '上の面に黄色い十字を作る。（場所はまだ合わなくていい）', tech: '点 → L → 一直線 → 十字 と進む。「十字のわざ」をくり返す。' },
    { id: 'yface', title: '⑥ 黄色い面をそろえる', short: '黄色い面', focus: '上の面の、黄色いかど', goal: '上の面をぜんぶ黄色にする。', tech: '「さかなのわざ」を、持ち方を変えながらくり返す。' },
    { id: 'cpos', title: '⑦ かどの場所を合わせる', short: 'かどの場所', focus: '上の段のかどの、横の色', goal: '上の段の 4 つのかどを、正しい場所に入れかえる。', tech: '正しい場所にあるかどを左手前にして、「かど入れかえのわざ」。' },
    { id: 'epos', title: '⑧ ふちの場所を合わせて完成', short: 'ふちの場所', focus: '上の段のエッジの、横の色', goal: '上の段の 4 つのエッジを正しい場所に入れかえて、完成！', tech: '正しい場所にあるエッジをうしろにして、「ふち入れかえのわざ」。' },
  ];
  const STEPS2 = [
    STEPS3[0],
    { id: 'corners1', title: '① 白い面をそろえる', short: '白い面', focus: '白いシールのついたかど 4 つ', goal: '下の段に白いかどを 4 つ入れて、白い面と横の色をそろえる。', tech: 'かどを、ゴールの真上にもってきて、「右手のわざ」をはまるまでくり返す。' },
    { id: 'yface', title: '② 黄色い面をそろえる', short: '黄色い面', focus: '上の面の、黄色いかど', goal: '上の面をぜんぶ黄色にする。', tech: '「さかなのわざ」を、持ち方を変えながらくり返す。' },
    { id: 'cpos', title: '③ かどの場所を合わせて完成', short: 'かどの場所', focus: '上の段のかどの、横の色', goal: '上の段の 4 つのかどを正しい場所に入れかえて、完成！', tech: '正しい場所にあるかどを左手前にして、「かど入れかえのわざ」。' },
  ];

  // ---- ピースの観察 ----
  function cornerColors(st, c) { return c.facelets.map(i => st[i]); }
  function edgeColors(st, e) { return e.facelets.map(i => st[i]); }
  function cornerSlotColors(st, c) { return c.facelets.map(i => center(st, faceOf(i))); } // そのスロットの正しい色 (センターから)
  function edgeSlotColors(st, e) { return e.facelets.map(i => center(st, faceOf(i))); }
  function cornerSolved(st, c) { const a = cornerColors(st, c), b = cornerSlotColors(st, c); return a.every((v, i) => v === b[i]); }
  function edgeSolved(st, e) { const a = edgeColors(st, e), b = edgeSlotColors(st, e); return a.every((v, i) => v === b[i]); }
  function cornerPositioned(st, c) { return sameSet(cornerColors(st, c), cornerSlotColors(st, c)); }
  function edgePositioned(st, e) { return sameSet(edgeColors(st, e), edgeSlotColors(st, e)); }
  function findCorner(st, cols) { return CORNERS.find(c => sameSet(cornerColors(st, c), cols)); }
  function findEdge(st, cols) { return EDGES.find(e => sameSet(edgeColors(st, e), cols)); }
  function cornerFaces(c) { return c.facelets.map(faceOf); }
  function edgeFaces(e) { return e.facelets.map(faceOf); }
  const inLayer = (faces, f) => faces.indexOf(f) >= 0;
  function whiteCorners(st, w) { return CORNERS.filter(c => cornerColors(st, c).indexOf(w) >= 0); }
  function whiteEdges(st, w) { return EDGES.filter(e => edgeColors(st, e).indexOf(w) >= 0); }
  // 上の段にあって白が上を向いているエッジ (花びら)
  function isPetal(st, e, w) { const fs = edgeFaces(e); const k = fs.indexOf(U); return k >= 0 && st[e.facelets[k]] === w; }
  function petalCount(st, w) { return EDGES.filter(e => isPetal(st, e, w)).length; }
  function crossEdgeSolved(st, e, w) { return inLayer(edgeFaces(e), D) && edgeSolved(st, e) && edgeColors(st, e).indexOf(w) >= 0; }
  function crossScore(st, w) { return EDGES.filter(e => isPetal(st, e, w) || crossEdgeSolved(st, e, w)).length; }

  // U を k 回 (時計回り) 回すと、側面 s のピースは side(s, k) へ移る
  function sideAfterU(s, k) { const i = SIDE_CYCLE.indexOf(s); return SIDE_CYCLE[(i + k) % 4]; }
  function uTurnsFromTo(s, t) { return (SIDE_CYCLE.indexOf(t) - SIDE_CYCLE.indexOf(s) + 4) % 4; }
  const uMoves = k => k % 4 === 0 ? [] : [mv(U, k % 4)];
  // 全体回転 y を m 回すると、側面 s のセンターは side(s, m) へ移る (U と同じ向き)
  const yMoves = m => m % 4 === 0 ? [] : [mv(U, m % 4, true)];
  // 面 t を正面 (F) にもってくる y の回数
  function yToFront(t) { return uTurnsFromTo(t, F); }

  // 位置の言葉
  function placeWords(faces) {
    const layer = inLayer(faces, U) ? '上の段' : inLayer(faces, D) ? '下の段' : 'まんなかの段';
    const sides = faces.filter(f => f !== U && f !== D).map(f => FACE_JA[f]);
    return `${layer}の、${sides.join('と')}のあいだ`;
  }
  const cornerPlaceU = { '0,2,4': '左手前', '0,1,2': '右手前', '0,4,5': '左うしろ', '0,1,5': '右うしろ' };
  function uCornerWord(c) { const fs = cornerFaces(c); return cornerPlaceU[fs.slice().sort((a, b) => a - b).join(',')] || placeWords(fs); }

  // ---- 探索 (短い手順を見つける) ----
  const FACE_MOVES = [];
  for (let f = 0; f < 6; f++) for (let a = 1; a <= 3; a++) FACE_MOVES.push(mv(f, a));
  function search(st, goal, maxDepth, moveSet) {
    moveSet = moveSet || FACE_MOVES;
    if (goal(st)) return [];
    const perms = moveSet.map(m => CM.movePerm(N, m));
    const path = [];
    function dfs(s, depth, lastFace) {
      if (depth === 0) return goal(s);
      for (let i = 0; i < moveSet.length; i++) {
        if (moveSet[i].face === lastFace) continue;
        const ns = CM.applyPerm(s, perms[i]);
        path.push(moveSet[i]);
        if (dfs(ns, depth - 1, moveSet[i].face)) return true;
        path.pop();
      }
      return false;
    }
    for (let d = 1; d <= maxDepth; d++) { path.length = 0; if (dfs(st, d, -1)) return path.slice(); }
    return null;
  }

  // ---- 各ステップの判定 ----
  function holdOk(st, w) { return center(st, D) === w; }
  function daisyDone(st, w) { return crossScore(st, w) === 4; }
  function crossDone(st, w) { return EDGES.filter(e => crossEdgeSolved(st, e, w)).length === 4; }
  function corners1Done(st, w) { return whiteCorners(st, w).every(c => inLayer(cornerFaces(c), D) && cornerSolved(st, c)); }
  function middleEdges() { return EDGES.filter(e => !inLayer(edgeFaces(e), U) && !inLayer(edgeFaces(e), D)); }
  function middleDone(st) { return middleEdges().every(e => edgeSolved(st, e)); }
  function uEdges() { return EDGES.filter(e => inLayer(edgeFaces(e), U)); }
  function uCorners() { return CORNERS.filter(c => inLayer(cornerFaces(c), U)); }
  function yEdgesUp(st, y) { return uEdges().filter(e => st[e.facelets[edgeFaces(e).indexOf(U)]] === y); }
  function yCornersUp(st, y) { return uCorners().filter(c => st[c.facelets[0]] === y); }
  function ycrossDone(st, y) { return yEdgesUp(st, y).length === 4; }
  function yfaceDone(st, y) { return yCornersUp(st, y).length === 4; }
  function cposDone(st) { return uCorners().every(c => cornerPositioned(st, c)); }
  function eposDone(st) { return uEdges().every(e => edgePositioned(st, e)); }
  function cornersAllSolved(st) { return CORNERS.every(c => cornerSolved(st, c)); }

  // ---- 各ステップの「次にやること」 ----
  function planHold(st, w, names) {
    const f = [0, 1, 2, 3, 4, 5].find(x => center(st, x) === w);
    const rot = { [U]: [mv(R, 2, true)], [F]: [mv(R, 3, true)], [B]: [mv(R, 1, true)], [R]: [mv(F, 1, true)], [L]: [mv(F, 3, true)] }[f];
    return {
      phrases: [{ text: `まず持ち方。${names[w]}のまんなか（いまは${FACE_JA[f]}にあるね）が下、${names[OPP[w]]}のまんなかが上になるように、キューブ全体を持ちかえよう。レッスンの間は、「全体を回す」と言われたとき以外、キューブの向きを変えないでね。`, moves: rot }],
      highlight: [U, R, F, D, L, B].map(x => x * 9 + 4),
      caseText: '持ち方をそろえる',
    };
  }

  function planDaisy(st, w, names) {
    const before = crossScore(st, w);
    let best = null;
    for (const e of whiteEdges(st, w)) {
      if (isPetal(st, e, w) || crossEdgeSolved(st, e, w)) continue;
      const cols = edgeColors(st, e);
      const goal = s => { const ee = findEdge(s, cols); return isPetal(s, ee, w) && crossScore(s, w) === before + 1; };
      const sol = search(st, goal, 5);
      if (sol && (!best || sol.length < best.sol.length)) best = { e, sol, cols };
    }
    if (!best) return null;
    const { e, sol, cols } = best;
    const other = cols.find(c => c !== w);
    const fs = edgeFaces(e);
    const wFace = fs[cols.indexOf(w)];
    let why;
    if (inLayer(fs, D) && wFace === D) why = '白が下を向いているから、その面を半回転すれば上に来るよ。ただし、行き先の上の場所に、もう白いエッジがあるときは、先に上を回してあけておこう。';
    else if (inLayer(fs, D)) why = '白が横を向いているから、いちど回してまんなかの段に出してから、上にあげるよ。';
    else if (inLayer(fs, U)) why = '上の段にあるけど白が横を向いているから、いちどまんなかの段におろしてから、上げなおすよ。';
    else why = 'まんなかの段にあるから、白のついている面のとなりの面を回すと上にあがるよ。行き先があいているか見てね。';
    return {
      phrases: [
        { text: `白と${names[other]}のエッジを見つけよう。いまは${placeWords(fs)}にあって、白は${FACE_JA[wFace]}を向いているね。`, moves: [] },
        { text: `${why}`, moves: sol },
      ],
      highlight: e.facelets.slice(),
      caseText: `お花の花びら ${before} / 4`,
    };
  }

  function planCross(st, w, names) {
    const petals = EDGES.filter(e => isPetal(st, e, w));
    if (!petals.length) return null;
    let best = null;
    for (const e of petals) {
      const fs = edgeFaces(e), cols = edgeColors(st, e);
      const s = fs.find(f => f !== U), c = cols[fs.indexOf(s)];
      const t = SIDE_CYCLE.find(f => center(st, f) === c);
      const k = uTurnsFromTo(s, t);
      if (!best || k < best.k) best = { e, s, c, t, k };
    }
    const { e, c, t, k } = best;
    const phrases = [];
    phrases.push({ text: k === 0 ? `白と${names[c]}のエッジは、もう${names[c]}のまんなかの真上にあるね。` : `上を回して、白と${names[c]}のエッジを、${names[c]}のまんなか（${FACE_JA[t]}）の真上にもってこよう。横の色とまんなかの色が合えば OK。`, moves: uMoves(k) });
    phrases.push({ text: `${FACE_JA[t]}の面を半回転（2 回）回すと、白が下に行って、十字の 1 本ができるよ。`, moves: [mv(t, 2)] });
    return { phrases, highlight: e.facelets.concat([t * 9 + 4]), caseText: `白い十字 ${EDGES.filter(x => crossEdgeSolved(st, x, w)).length} / 4` };
  }

  function planCorners1(st, w, names, mode2) {
    const wc = whiteCorners(st, w);
    const inU = wc.filter(c => inLayer(cornerFaces(c), U));
    const solvedN = wc.filter(c => inLayer(cornerFaces(c), D) && cornerSolved(st, c)).length;
    const caseText = `${mode2 ? '白い面' : '白いかど'} ${solvedN} / 4`;
    if (inU.length) {
      // 手数が少ないものを選ぶ
      let best = null;
      for (const c of inU) {
        const cols = cornerColors(st, c);
        const others = cols.filter(x => x !== w);
        const target = CORNERS.find(d => inLayer(cornerFaces(d), D) && sameSet(cornerSlotColors(st, d), cols));
        const tFaces = cornerFaces(target).filter(f => f !== D);
        // ゴールを右手前 (DFR) に: {F,R} になる y の回数
        let m = 0; for (; m < 4; m++) { if (sameSet(tFaces.map(f => sideAfterU(f, m)), [F, R])) break; }
        let s1 = apply(st, yMoves(m));
        const c1 = findCorner(s1, cols);
        const uc = [U, F, R].slice().sort().join();
        let k = 0; for (; k < 4; k++) { const cc = findCorner(apply(s1, uMoves(k)), cols); if (cornerFaces(cc).slice().sort().join() === uc) break; }
        let s2 = apply(s1, uMoves(k));
        const reps = []; let n = 0;
        while (n < 6) { const cc = findCorner(s2, cols); if (inLayer(cornerFaces(cc), D) && cornerSolved(s2, cc)) break; s2 = apply(s2, ALGS.sexy.list); reps.push(...ALGS.sexy.list); n++; }
        const total = m + k + n;
        if (!best || total < best.total) best = { c, cols, others, target, m, k, n, reps, c1 };
      }
      const { c, others, target, m, k, n, reps } = best;
      const phrases = [];
      phrases.push({ text: `白と${names[others[0]]}と${names[others[1]]}のかどを見つけよう（いまは${uCornerWord(c)}）。このかどのゴールは、${names[others[0]]}と${names[others[1]]}のまんなかのあいだの、下の場所だよ。`, moves: [] });
      phrases.push({ text: m === 0 ? 'ゴールは、もう右手前の下にあるね。' : 'キューブ全体を回して、ゴールが右手前（下）に来るように持ちかえよう。', moves: yMoves(m) });
      phrases.push({ text: k === 0 ? 'かどは、もうゴールの真上にあるね。' : '上を回して、かどをゴールの真上（右手前の上）にもってこよう。', moves: uMoves(k) });
      phrases.push({ text: `「右手のわざ」（R U R' U'）を、白が下を向いてピタッとはまるまでくり返そう。今回は ${n} 回でぴったり。`, moves: reps });
      return { phrases, highlight: c.facelets.concat(target.facelets), caseText };
    }
    // 下の段にあるが場所や向きがちがう → いったん上に出す
    const bad = wc.find(c => inLayer(cornerFaces(c), D) && !cornerSolved(st, c));
    if (!bad) return null;
    const cols = cornerColors(st, bad), others = cols.filter(x => x !== w);
    const bFaces = cornerFaces(bad).filter(f => f !== D);
    let m = 0; for (; m < 4; m++) { if (sameSet(bFaces.map(f => sideAfterU(f, m)), [F, R])) break; }
    return {
      phrases: [
        { text: `白と${names[others[0]]}と${names[others[1]]}のかどは下の段にあるけど、場所か向きがちがうね。いったん上の段に出そう。`, moves: [] },
        { text: m === 0 ? 'このかどは右手前にあるね。' : 'キューブ全体を回して、このかどが右手前（下）に来るように持ちかえよう。', moves: yMoves(m) },
        { text: '「右手のわざ」を 1 回すると、かどが上の段に出てくるよ。', moves: ALGS.sexy.list },
      ],
      highlight: bad.facelets.slice(), caseText,
    };
  }

  function planMiddle(st, w, y, names) {
    const solvedN = middleEdges().filter(e => edgeSolved(st, e)).length;
    const caseText = `2 だんめ ${solvedN} / 4`;
    const cand = uEdges().filter(e => edgeColors(st, e).indexOf(y) < 0 && edgeColors(st, e).indexOf(w) < 0);
    if (cand.length) {
      let best = null;
      for (const e of cand) {
        const fs = edgeFaces(e), cols = edgeColors(st, e);
        const s = fs.find(f => f !== U), c = cols[fs.indexOf(s)], d = cols[fs.indexOf(U)];
        const t = SIDE_CYCLE.find(f => center(st, f) === c);
        const k = uTurnsFromTo(s, t), m = yToFront(t);
        const s1 = apply(st, uMoves(k).concat(yMoves(m)));
        const right = center(s1, R) === d;
        const total = k + m;
        if (!best || total < best.total) best = { e, cols, c, d, t, k, m, right, total };
      }
      const { e, c, d, t, k, m, right } = best;
      const a = right ? ALGS.insR : ALGS.insL;
      return {
        phrases: [
          { text: `白も黄色もついていないエッジを上の段からさがそう。${names[c]}と${names[d]}のエッジがあるね。`, moves: [] },
          { text: k === 0 ? `横の色（${names[c]}）は、もう${names[c]}のまんなかと合っているね。` : `上を回して、横の色（${names[c]}）を、${names[c]}のまんなかに合わせよう。`, moves: uMoves(k) },
          { text: m === 0 ? 'そのエッジが前の面の上にあるね。' : 'キューブ全体を回して、そのエッジが前の面の上に来るように持ちかえよう。', moves: yMoves(m) },
          { text: `上を向いている色は${names[d]}。${names[d]}のまんなかは${right ? '右' : '左'}にあるから、「${a.name}」でそっちに入れるよ。`, moves: a.list },
        ],
        highlight: e.facelets.concat([t * 9 + 4]), caseText,
      };
    }
    // まんなかの段に、まちがって入っている (または裏返し) エッジを出す
    const bad = middleEdges().find(e => !edgeSolved(st, e));
    if (!bad) return null;
    const fs = edgeFaces(bad);
    let m = 0; for (; m < 4; m++) { if (sameSet(fs.map(f => sideAfterU(f, m)), [F, R])) break; }
    return {
      phrases: [
        { text: 'まんなかの段に、ちがう向きや場所で入っているエッジがあるね。上のエッジを入れるふりをして、押し出そう。', moves: [] },
        { text: m === 0 ? 'そのエッジは右手前にあるね。' : 'キューブ全体を回して、そのエッジが前と右のあいだに来るように持ちかえよう。', moves: yMoves(m) },
        { text: '「2 だんめのわざ（右）」をすると、上のエッジと入れかわって出てくるよ。', moves: ALGS.insR.list },
      ],
      highlight: bad.facelets.slice(), caseText,
    };
  }

  function yCrossShape(st, y) {
    const up = yEdgesUp(st, y).map(e => edgeFaces(e).find(f => f !== U));
    if (up.length === 4) return 'cross';
    if (up.length === 0) return 'dot';
    if (up.length === 2) return OPP[up[0]] === up[1] ? 'line' : 'L';
    return 'other';
  }
  const SHAPE_SCORE = { cross: 3, line: 2, L: 1, dot: 0, other: 0 };
  function planYcross(st, w, y, names) {
    const shape = yCrossShape(st, y);
    let best = null;
    for (let m = 0; m < 4; m++) {
      const s1 = apply(st, yMoves(m).concat(ALGS.cross.list));
      const sc = SHAPE_SCORE[yCrossShape(s1, y)];
      if (!best || sc > best.sc) best = { m, sc };
    }
    const m = best.m;
    const s1 = apply(st, yMoves(m));
    const upFaces = yEdgesUp(s1, y).map(e => edgeFaces(e).find(f => f !== U));
    const front = names[center(s1, F)];
    let text;
    if (shape === 'dot') text = '黄色いエッジが上に 1 つもないね（点の形）。この形のときは、どの持ち方でもいいから「十字のわざ」をすると、L の形になるよ。';
    else if (shape === 'L') text = `L の形だね。黄色いエッジが${upFaces.map(f => FACE_JA[f]).join('と')}に来るように持って（${front}のまんなかを前に）、「十字のわざ」をすると、一直線になるよ。`;
    else text = `一直線だね。線が${upFaces.map(f => FACE_JA[f]).join('と')}をむすぶ横一文字になるように持って（${front}のまんなかを前に）、「十字のわざ」で黄色い十字のできあがり。`;
    return {
      phrases: [
        { text, moves: yMoves(m) },
        { text: '「十字のわざ」（F R U R\' U\' F\'）。前を回す → 右手のわざ → 前をもどす、だよ。', moves: ALGS.cross.list },
      ],
      highlight: uEdges().map(e => e.facelets[edgeFaces(e).indexOf(U)]), caseText: { dot: '点の形', L: 'L の形', line: '一直線' }[shape] || '',
    };
  }

  // 黄色い面: (y^m + さかな / ぎゃく) の列を 3 回まで探す
  function planYface(st, w, y, names) {
    const k0 = yCornersUp(st, y).length;
    // おぼえるわざは少ないほうがよいので、まず「さかなのわざ」だけで 3 回以内をさがし、だめなら「ぎゃく」も使う
    let best = null, options;
    function rec(s, depth, path) {
      if (yfaceDone(s, y)) { if (!best || path.length < best.length) best = path.slice(); return; }
      if (depth === 0) return;
      for (let m = 0; m < 4; m++) for (const a of options) { path.push({ m, a }); rec(apply(s, yMoves(m).concat(a.list)), depth - 1, path); path.pop(); }
    }
    options = [ALGS.sune];
    for (let d = 1; d <= 3 && !best; d++) rec(st, d, []);
    options = [ALGS.sune, ALGS.asune];
    for (let d = 1; d <= 3 && !best; d++) rec(st, d, []);
    if (!best) return null;
    const { m, a } = best[0];
    const s1 = apply(st, yMoves(m));
    const front = names[center(s1, F)];
    const fl = CORNERS.find(c => sameSet(cornerFaces(c), [U, F, L]));
    const flCols = cornerColors(s1, fl), flFaces = cornerFaces(fl);
    let hold;
    if (k0 === 1) hold = `黄色いかどが 1 つだけ（さかなの形）。その黄色いかどが${uCornerWord(findCorner(s1, cornerColors(st, yCornersUp(st, y)[0])))}に来るように持って（${front}のまんなかを前に）`;
    else { const side = flCols.indexOf(y); hold = `黄色いかどは ${k0} 個。${front}のまんなかを前にして持つと、左手前のかどの${side >= 0 ? FACE_JA[flFaces[side]] + '側' : '横'}に黄色があるはず。その持ち方で`; }
    const after = best.length === 1 ? '黄色い面のできあがり！' : (yCornersUp(apply(s1, a.list), y).length === 1 ? 'さかなの形になるよ。' : 'つぎの形になるよ。');
    return {
      phrases: [
        { text: `${hold}、「${a.name}」。${after}`, moves: yMoves(m) },
        { text: `「${a.name}」（${a.moves}）`, moves: a.list },
      ],
      highlight: uCorners().map(c => c.facelets[0]), caseText: `黄色いかど ${k0} / 4`,
    };
  }

  // かど / ふちの場所: (U^k, y^m, わざ) の列を 3 回まで探す
  function planPerm(st, names, kind) {
    const a = kind === 'c' ? ALGS.cperm : ALGS.eperm;
    const done = kind === 'c' ? cposDone : eposDone;
    const countOk = s => (kind === 'c' ? uCorners().filter(c => cornerPositioned(s, c)) : uEdges().filter(e => edgePositioned(s, e))).length;
    let best = null;
    function rec(s, depth, path) {
      if (done(s)) { if (!best || path.length < best.length) best = path.slice(); return; }
      if (depth === 0) return;
      // かどの場所合わせでは U を回して「正しいかどが 1 つ」の持ち方をさがしてよい。ふちのときはかどが崩れるので U は回さない
      const kMax = kind === 'c' ? 4 : 1;
      for (let k = 0; k < kMax; k++) for (let m = 0; m < 4; m++) { path.push({ k, m }); rec(apply(s, uMoves(k).concat(yMoves(m), a.list)), depth - 1, path); path.pop(); }
    }
    for (let d = 1; d <= 3 && !best; d++) rec(st, d, []);
    if (!best) return null;
    const { k, m } = best[0];
    const s1 = apply(st, uMoves(k));
    const okN = countOk(s1);
    const s2 = apply(s1, yMoves(m));
    const front = names[center(s2, F)];
    const what = kind === 'c' ? 'かど' : 'エッジ';
    const fixedWord = kind === 'c' ? '左手前' : 'うしろ';
    const phrases = [];
    if (k > 0) phrases.push({ text: `上を回して、正しい場所にある${what}を数えよう。上を ${k} 回回すと、正しい${what}が ${okN} 個になるよ。`, moves: uMoves(k) });
    else phrases.push({ text: `正しい場所にある${what}（横の色がまんなかの色と合っている${what}）は ${okN} 個。`, moves: [] });
    if (okN === 0) phrases.push({ text: `正しい${what}が 1 つもないときは、どの持ち方でもいいから「${a.name}」を 1 回。すると 1 つ正しくなるよ。`, moves: yMoves(m) });
    else phrases.push({ text: m === 0 ? `正しい${what}が${fixedWord}にあるね。この持ち方で「${a.name}」。` : `正しい${what}が${fixedWord}に来るように、キューブ全体を回そう（${front}のまんなかを前に）。「${a.name}」は${fixedWord}の${what}を動かさずに、ほかの 3 つを入れかえるよ。`, moves: yMoves(m) });
    phrases.push({ text: `「${a.name}」（${a.moves}）${best.length > 1 ? '。もう 1 回いるかもしれないよ。' : '。これで完成！'}`, moves: a.list });
    const hl = kind === 'c' ? uCorners().flatMap(c => c.facelets) : uEdges().flatMap(e => e.facelets);
    return { phrases, highlight: hl, caseText: `正しい${what} ${countOk(st)} / 4` };
  }

  // ---- 2×2 ↔ 3×3 埋め込み ----
  function embed2(state2) {
    const st = CM.solvedState(3);
    for (let f = 0; f < 6; f++) for (let r = 0; r < 2; r++) for (let c = 0; c < 2; c++) st[f * 9 + (r * 2) * 3 + c * 2] = state2[f * 4 + r * 2 + c];
    return st;
  }
  function project2(state3) {
    const st = new Uint8Array(24);
    for (let f = 0; f < 6; f++) for (let r = 0; r < 2; r++) for (let c = 0; c < 2; c++) st[f * 4 + r * 2 + c] = state3[f * 9 + (r * 2) * 3 + c * 2];
    return st;
  }
  // 3×3 の facelet 番号 → 2×2 の facelet 番号 (コーナー以外は -1)
  function facelet3to2(i) {
    const f = Math.floor(i / 9), r = Math.floor((i % 9) / 3), c = i % 3;
    if (r === 1 || c === 1) return -1;
    return f * 4 + (r / 2) * 2 + c / 2;
  }

  // ---- メイン ----
  // opts: {mode: '3'|'2', white: 面番号空間での白ラベル (既定 0), names: 6 色の名前 (面番号空間)}
  function plan(state, opts) {
    opts = opts || {};
    const mode2 = opts.mode === '2' || opts.mode === 2;
    const st = state.length === 24 ? embed2(state) : state;
    const w = opts.white === undefined ? 0 : opts.white;
    const y = OPP[w];
    const names = opts.names || DEFAULT_NAMES;
    const steps = mode2 ? STEPS2 : STEPS3;
    const out = (idx, p) => Object.assign({ done: false, steps, stepIndex: idx, stepId: steps[idx].id, title: steps[idx].title, step: steps[idx] }, p);
    const solved = mode2 ? cornersAllSolved(st) : CM.isSolved(st, 3);
    if (solved) return { done: true, steps, stepIndex: steps.length, stepId: 'done', title: '完成！', phrases: [{ text: 'ぜんぶそろった！おめでとう！', moves: [] }], highlight: [], caseText: '' };
    if (!holdOk(st, w)) return out(0, planHold(st, w, names));
    if (mode2) {
      if (!corners1Done(st, w)) return out(1, planCorners1(st, w, names, true));
      if (!yfaceDone(st, y)) return out(2, planYface(st, w, y, names));
      return out(3, planPerm(st, names, 'c'));
    }
    if (!daisyDone(st, w)) return out(1, planDaisy(st, w, names));
    if (!crossDone(st, w)) return out(2, planCross(st, w, names));
    if (!corners1Done(st, w)) return out(3, planCorners1(st, w, names, false));
    if (!middleDone(st)) return out(4, planMiddle(st, w, y, names));
    if (!ycrossDone(st, y)) return out(5, planYcross(st, w, y, names));
    if (!yfaceDone(st, y)) return out(6, planYface(st, w, y, names));
    if (!cposDone(st)) return out(7, planPerm(st, names, 'c'));
    return out(8, planPerm(st, names, 'e'));
  }

  // 手の日本語 (子ども向け)
  function moveJa(m) {
    if (m.rotation) {
      const r = ['y', 'x', 'z'][m.face];
      const amt = m.amount === 2 ? '半回転' : '';
      if (r === 'y') return m.amount === 2 ? 'キューブ全体を、上から見て半回転' : `キューブ全体を、上から見て${m.amount === 1 ? '時計回り（前の面が左へ）' : '反時計回り（前の面が右へ）'}`;
      if (r === 'x') return m.amount === 2 ? 'キューブ全体を、上下ひっくり返す（前はそのまま）' : `キューブ全体を、${m.amount === 1 ? '手前に倒す（前の面が上へ）' : 'むこうに倒す（前の面が下へ）'}`;
      return m.amount === 2 ? 'キューブ全体を、前から見て半回転' : `キューブ全体を、前から見て${m.amount === 1 ? '時計回り（左の面が上へ）' : '反時計回り（右の面が上へ）'}` + amt;
    }
    const face = FACE_JA[m.face];
    const dir = m.amount === 2 ? '半回転（2 回）' : m.amount === 1 ? 'その面を見て時計回りに 1 回' : 'その面を見て反時計回りに 1 回';
    return `${face}の面を、${dir}`;
  }

  const Tutor = { plan, ALGS, STEPS3, STEPS2, embed2, project2, facelet3to2, moveJa, FACE_JA, DEFAULT_NAMES, OPP };
  if (typeof module !== 'undefined' && module.exports) module.exports = Tutor;
  else root.Tutor = Tutor;
})(typeof window !== 'undefined' ? window : globalThis);
