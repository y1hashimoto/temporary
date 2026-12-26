// 先生エンジン: ランダム状態から plan → 手を適用 を繰り返して必ず完成するか
const CM = require('../js/cubemodel.js'); globalThis.CubeModel = CM;
const T = require('../learn/tutor.js');
const mode = process.argv[2] || '3';
const TRIALS = parseInt(process.argv[3] || '200');
let maxMoves = 0, sumMoves = 0, maxCalls = 0, worst = null;
const t0 = Date.now();
for (let t = 0; t < TRIALS; t++) {
  const N = mode === '2' ? 2 : 3;
  let st = CM.applyMoves(N, CM.solvedState(N), CM.randomScramble(N, 40));
  // 白の面番号ラベルはランダムに (読み取り時の持ち方が違う想定): 全体回転でセンターを動かす
  const rot = CM.randomScramble(3, 3).map(m => ({ face: m.face, layers: [0, 1, 2], amount: m.amount, rotation: true }));
  let st3 = mode === '2' ? T.embed2(st) : st;
  st3 = CM.applyMoves(3, st3, rot);
  let moves = 0, calls = 0, lastStep = -1;
  const seen = new Set();
  while (true) {
    const p = T.plan(st3, { mode, white: 0 });
    if (p.done) break;
    calls++;
    if (!p.phrases) { console.log('NO PLAN at step', p.stepId); process.exit(1); }
    if (p.stepIndex < lastStep) { console.log('STEP WENT BACK', lastStep, '->', p.stepIndex, 'trial', t); process.exit(1); }
    lastStep = p.stepIndex;
    const mv = p.phrases.flatMap(ph => ph.moves);
    if (!mv.length) { console.log('EMPTY MOVES at', p.stepId, JSON.stringify(p.phrases.map(x => x.text))); process.exit(1); }
    const key = p.stepId + ':' + Array.from(st3).join('');
    if (seen.has(key)) { console.log('LOOP at', p.stepId, 'trial', t); process.exit(1); }
    seen.add(key);
    st3 = CM.applyMoves(3, st3, mv);
    moves += mv.filter(m => !m.rotation).length;
    if (calls > 200) { console.log('TOO MANY CALLS trial', t, 'step', p.stepId); process.exit(1); }
  }
  sumMoves += moves; if (moves > maxMoves) { maxMoves = moves; worst = t; } maxCalls = Math.max(maxCalls, calls);
}
console.log(`tutor ${mode}x${mode}: ${TRIALS} trials OK, avg moves ${(sumMoves / TRIALS).toFixed(1)}, max ${maxMoves}, max plan calls ${maxCalls}, ${Date.now() - t0} ms`);
