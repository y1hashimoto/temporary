const CM = require('../js/cubemodel.js'); global.CubeModel = CM;
const Analysis = require('../js/analysis.js'); global.Analysis = Analysis;
global.Cube = require('../vendor/cubejs/cube.js'); require('../vendor/cubejs/solve.js');
const S4 = require('../js/search4.js'); global.Search4 = S4;
const S44 = require('../js/solver4.js');
let t = Date.now(); S44.init(); console.log('init ms', Date.now() - t);
const T = parseInt(process.argv[2] || '30');
let sum = 0, max = 0, maxT = 0, stuck = 0;
const perPhase = {};
for (let i = 0; i < T; i++) {
  const scr = CM.randomScramble(4, 60);
  const st0 = CM.applyMoves(4, CM.solvedState(4), scr);
  const perm = [0,1,2,3,4,5].sort(() => Math.random() - 0.5);
  const scanned = Uint8Array.from(st0, v => perm[v]);
  const v = Analysis.validate(4, scanned);
  if (v.error) { console.log('VALIDATE ERROR', v.error); process.exit(1); }
  const t1 = Date.now();
  let res;
  try { res = S44.solve(v.state); } catch (e) {
    if (e.stuckState) { stuck++; console.log('STUCK case', i, 'paired', S44.pairedMask(e.stuckState).toString(2)); require('fs').appendFileSync('/tmp/claude-0/s/810064919778/scratchpad/stuck.txt', Array.from(e.stuckState).join(',') + '\n'); continue; }
    console.log('ERROR', e.message, CM.algToString(scr)); process.exit(1);
  }
  const dt = Date.now() - t1; maxT = Math.max(maxT, dt);
  const after = CM.applyMoves(4, v.state, res.moves);
  if (!CM.isSolved(after, 4)) { console.log('NOT SOLVED', CM.algToString(scr)); process.exit(1); }
  sum += res.moves.length; max = Math.max(max, res.moves.length);
  for (const p of res.phases) perPhase[p.key] = (perPhase[p.key] || 0) + p.moves.length;
  if (i < 3) console.log(' case', i, 'moves', res.moves.length, 'ms', dt, res.phases.map(p => p.key + '=' + p.moves.length).join(' '));
}
console.log('4x4 done', T, 'stuck', stuck, 'avg moves', (sum / (T - stuck)).toFixed(1), 'max', max, 'max ms', maxT);
console.log('avg per phase', Object.entries(perPhase).map(([k, v]) => k + '=' + (v / (T - stuck)).toFixed(1)).join(' '));
