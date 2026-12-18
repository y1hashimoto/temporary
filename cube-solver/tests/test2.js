const CM = require('../js/cubemodel.js');
global.CubeModel = CM;
const Analysis = require('../js/analysis.js');
global.Analysis = Analysis;
const S2 = require('../js/solver2.js');
let t = Date.now();
const total = S2.init();
console.log('2x2 table built: states', total, 'ms', Date.now() - t);
let maxLen = 0, sum = 0;
const T = 300;
for (let i = 0; i < T; i++) {
  const scr = CM.randomScramble(2, 25);
  const st = CM.applyMoves(2, CM.solvedState(2), scr);
  // ラベルをシャッフルしてスキャン結果を模擬
  const perm = [0,1,2,3,4,5].sort(() => Math.random() - 0.5);
  const scanned = Uint8Array.from(st, v => perm[v]);
  const v = Analysis.validate(2, scanned);
  if (v.error) { console.log('VALIDATE ERROR', v.error); process.exit(1); }
  const sol = S2.solve(v.state);
  const after = CM.applyMoves(2, v.state, sol);
  if (!CM.isSolved(after, 2)) { console.log('FAIL', CM.algToString(scr), CM.algToString(sol)); process.exit(1); }
  maxLen = Math.max(maxLen, sol.length); sum += sol.length;
}
console.log('2x2 OK', T, 'random cases; max', maxLen, 'avg', (sum / T).toFixed(2));
// 不正な状態の検出
const bad = CM.solvedState(2); const g = CM.geometry(2); const c = g.pieces.corners[7];
const tmp = bad[c.facelets[0]]; bad[c.facelets[0]] = bad[c.facelets[1]]; bad[c.facelets[1]] = tmp;
console.log('twisted corner detected:', Analysis.validate(2, bad).error);
