/* worker.js - 解法計算用 Web Worker (UI をブロックしないため) */
/* global importScripts */
(function () {
  'use strict';
  if (typeof importScripts === 'function' && !self.CubeModel) {
    importScripts('cubemodel.js', 'analysis.js', '../vendor/cubejs/cube.js', '../vendor/cubejs/solve.js', 'search4.js', 'data_b2.js', 'solver2.js', 'solver4.js');
  }
  const CM = self.CubeModel, Analysis = self.Analysis, Solver2 = self.Solver2, Solver4 = self.Solver4, Search4 = self.Search4;
  const ready = { 2: false, 3: false, 4: false };

  function ensure(N, post) {
    if (ready[N]) return;
    const t0 = Date.now();
    if (N === 2) { Solver2.init(); }
    else if (N === 3) { if (!self.Cube._solverReady) { self.Cube.initSolver(); self.Cube._solverReady = true; } }
    else if (N === 4) { Solver4.init(k => post({ cmd: 'progress', N, stage: k })); }
    ready[N] = true;
    post({ cmd: 'ready', N, ms: Date.now() - t0 });
  }

  function solve3(state) {
    const str = Array.from(state).map(v => 'URFDLB'[v]).join('');
    const cube = self.Cube.fromString(str);
    const sol = cube.solve();
    const mv = sol.trim() ? CM.parseAlg(sol, 3) : [];
    const after = CM.applyMoves(3, state, mv);
    if (!CM.isSolved(after, 3)) throw new Error('internal: 3x3 solution check failed');
    return { phases: [{ key: 'cube3', label: '3×3 を解く（Kociemba 2 段階法）', moves: mv }], moves: mv };
  }

  self.onmessage = function (ev) {
    const msg = ev.data;
    const post = m => self.postMessage(m);
    try {
      if (msg.cmd === 'init') { ensure(msg.N, post); return; }
      if (msg.cmd === 'solve') {
        const N = msg.N;
        ensure(N, post);
        const v = Analysis.validate(N, Uint8Array.from(msg.labels));
        if (v.error) { post({ cmd: 'solved', id: msg.id, error: v.error }); return; }
        const t0 = Date.now();
        let res;
        if (N === 2) { const mv = Solver2.solve(v.state); res = { phases: [{ key: 'cube2', label: '2×2 を最短手順で解く', moves: mv }], moves: mv }; }
        else if (N === 3) res = solve3(v.state);
        else res = Solver4.solve(v.state);
        // 面番号 → 色ラベル の対応も返す (表示用)
        const faceToLabel = {};
        for (const k in v.map) faceToLabel[v.map[k]] = +k;
        post({ cmd: 'solved', id: msg.id, N, phases: res.phases.map(p => ({ key: p.key, label: p.label, moves: p.moves.map(m => ({ face: m.face, layers: m.layers, amount: m.amount })) })), state: Array.from(v.state), faceToLabel, ms: Date.now() - t0 });
      }
    } catch (e) {
      post({ cmd: 'solved', id: msg.id, error: (e && e.message) || String(e) });
    }
  };
})();
