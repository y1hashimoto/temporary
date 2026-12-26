/* learn.js - そろえかた教室の画面 */
(function () {
  'use strict';
  const CM = window.CubeModel, Analysis = window.Analysis, T = window.Tutor;
  const $ = id => document.getElementById(id);
  const COLOR_NAMES = ['白', '赤', '緑', '黄色', 'オレンジ', '青'];
  const DEFAULT_PALETTE = ['#f4f4f0', '#d8232a', '#1aa34a', '#f2c200', '#ef7a1a', '#1f5fd6'];
  const FACE_JA = T.FACE_JA;

  const app = { N: 3, view: 'home' };
  // レッスンの状態
  const L = {
    N: 3, state: null, start: null, faceToLabel: [0, 1, 2, 3, 4, 5], white: 0, names: COLOR_NAMES.slice(), palette: DEFAULT_PALETTE.slice(),
    plan: null, queue: [], qi: 0, history: [], auto: false, timer: null, scramble: null, busy: false,
  };
  let R = null; // Renderer
  let toastTimer = null;
  function toast(msg, ms) { const t = $('toast'); t.textContent = msg; t.classList.remove('hidden'); clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.add('hidden'), ms || 2500); }

  function showView(name) {
    for (const v of document.querySelectorAll('.view')) v.classList.add('hidden');
    $('view-' + name).classList.remove('hidden');
    app.view = name;
    stopAuto();
    window.scrollTo(0, 0);
  }

  // お使いのキューブの色 (解法アプリが保存したもの) があれば使う
  function storedPalette(N) {
    try { const ps = JSON.parse(localStorage.getItem('cubeguide.palettes') || 'null'); if (ps && ps[N] && ps[N].length === 6) return ps[N]; } catch (e) { /* ignore */ }
    return null;
  }

  // ---- ホーム ----
  function renderHome() {
    for (const card of document.querySelectorAll('.card[data-n]')) {
      const n = +card.dataset.n;
      const r = new window.Renderer(card.querySelector('canvas'), n, { interactive: false, palette: storedPalette(n) || DEFAULT_PALETTE });
      r.setState(CM.applyMoves(n, CM.solvedState(n), CM.randomScramble(n, 12)));
      card.classList.toggle('current', n === app.N);
      card.addEventListener('click', () => { app.N = n; for (const c of document.querySelectorAll('.card[data-n]')) c.classList.toggle('current', +c.dataset.n === n); renderOverview(); });
    }
    renderOverview();
  }
  function renderOverview() {
    const steps = (app.N === 2 ? T.STEPS2 : T.STEPS3).filter(s => !s.hidden);
    const ol = $('steps-overview'); ol.innerHTML = '';
    for (const s of steps) {
      const li = document.createElement('li');
      li.innerHTML = `<strong>${s.title.replace(/^[①-⑧]\s*/, '')}</strong><br><span class="goal">${s.goal}</span>`;
      ol.appendChild(li);
    }
  }

  // ---- レッスンの開始 ----
  // labels: 解法アプリの色ラベル (0 白 1 赤 2 緑 3 黄 4 橙 5 青) の配列 / null なら乱数
  function startLesson(N, labels, palette, scrambleMoves) {
    L.N = N;
    L.palette = (palette || storedPalette(N) || DEFAULT_PALETTE).slice();
    if (labels) {
      const v = Analysis.validate(N, Uint8Array.from(labels));
      if (v.error) { toast('この色の配置は読み取りがまちがっているみたい: ' + v.error, 5000); return false; }
      L.faceToLabel = new Array(6); for (const k in v.map) L.faceToLabel[v.map[k]] = +k;
      L.white = v.map[0] !== undefined ? v.map[0] : 0;
      L.state = N === 2 ? T.embed2(v.state) : v.state;
      L.scramble = null;
    } else {
      L.faceToLabel = [0, 1, 2, 3, 4, 5]; L.white = 0;
      const scr = scrambleMoves || CM.randomScramble(N, N === 2 ? 15 : 25);
      const st = CM.applyMoves(N, CM.solvedState(N), scr);
      L.state = N === 2 ? T.embed2(st) : st;
      L.scramble = scr;
    }
    L.names = L.faceToLabel.map(l => COLOR_NAMES[l]);
    L.start = L.state.slice();
    L.history = [];
    if (!R || R.N !== N) { R = new window.Renderer($('cube-canvas'), N, { palette: displayPalette() }); }
    R.setPalette(displayPalette());
    R.resetView();
    showView('lesson');
    $('done-card').classList.add('hidden');
    // 本物のキューブ用のスクランブル
    const sb = $('scramble-box');
    if (L.scramble) {
      sb.classList.remove('hidden'); sb.open = false;
      $('scramble-front').textContent = COLOR_NAMES[2];
      $('scramble-moves').innerHTML = L.scramble.map(m => `<span class="mv">${CM.moveName(m)}<small>${shortJa(m)}</small></span>`).join('');
    } else sb.classList.add('hidden');
    replan();
    return true;
  }
  function displayPalette() { return L.faceToLabel.map(l => L.palette[l]); }
  function displayState() { return L.N === 2 ? T.project2(L.state) : L.state; }
  function rendererMove(m) { return m.rotation ? { face: m.face, layers: Array.from({ length: L.N }, (_, i) => i), amount: m.amount, rotation: true } : m; }

  // ---- 計画と表示 ----
  function replan() {
    L.plan = T.plan(L.state, { mode: String(L.N), white: L.white, names: L.names });
    L.queue = []; L.qi = 0;
    if (L.plan.phrases) L.plan.phrases.forEach((ph, pi) => ph.moves.forEach(m => L.queue.push({ m, pi })));
    render();
  }
  function render() {
    const p = L.plan;
    R.setState(displayState());
    // 注目するステッカー
    if (p.highlight && p.highlight.length && !p.done) {
      const hl = new Set();
      for (const i of p.highlight) { const j = L.N === 2 ? T.facelet3to2(i) : i; if (j >= 0) hl.add(j); }
      R.highlight = hl;
    } else R.highlight = null;
    R.render();
    // 進み具合
    const steps = p.steps.filter(s => !s.hidden);
    const prog = $('progress'); prog.innerHTML = '';
    steps.forEach((s, i) => {
      const idx = p.steps.indexOf(s);
      const el = document.createElement('span');
      el.className = 'step' + (p.done || idx < p.stepIndex ? ' done' : idx === p.stepIndex ? ' current' : '');
      el.textContent = (i + 1) + ' ' + s.short;
      prog.appendChild(el);
    });
    // 持ち方
    const top = L.state[0 * 9 + 4], front = L.state[2 * 9 + 4];
    $('frame-info').innerHTML = `<span>上: ${L.names[top]}<i style="background:${displayPalette()[top]}"></i></span><span>前: ${L.names[front]}<i style="background:${displayPalette()[front]}"></i></span>`;
    // ステップの説明
    if (p.done) {
      $('step-title').textContent = '完成！'; $('step-case').textContent = ''; $('step-focus').textContent = 'ぜんぶの面が 1 色ずつになった。'; $('step-goal').textContent = 'おめでとう！'; $('step-tech').textContent = '';
      $('phrases').innerHTML = '';
      $('done-card').classList.remove('hidden');
      $('btn-step').disabled = true; $('btn-auto').disabled = true;
      stopAuto();
    } else {
      const s = p.step;
      $('step-title').textContent = s.title; $('step-case').textContent = p.caseText || '';
      $('step-focus').textContent = s.focus; $('step-goal').textContent = s.goal; $('step-tech').textContent = s.tech;
      $('done-card').classList.add('hidden');
      $('btn-step').disabled = false; $('btn-auto').disabled = false;
      renderPhrases();
    }
    $('btn-undo').disabled = L.history.length === 0;
  }
  function renderPhrases() {
    const box = $('phrases'); box.innerHTML = '';
    const p = L.plan;
    // いまの手が属する文。手のない説明文は、直前に実行した手の文より後ろなら「いま」扱い
    const next = L.queue[L.qi];
    const curPi = next ? next.pi : p.phrases.length - 1;
    const lastDonePi = L.qi > 0 ? L.queue[L.qi - 1].pi : -1;
    let qIndex = 0;
    p.phrases.forEach((ph, pi) => {
      const el = document.createElement('div');
      const isCur = pi === curPi || (!ph.moves.length && pi < curPi && pi > lastDonePi);
      el.className = 'phrase' + (isCur ? ' current' : pi < curPi ? ' done' : '');
      let html = `<div class="ptext"><span class="n">${pi + 1}</span>${esc(ph.text)}</div>`;
      if (ph.moves.length) {
        html += '<div class="moves">' + ph.moves.map(m => {
          const k = qIndex++;
          const cls = 'mv' + (k < L.qi ? ' done' : k === L.qi ? ' now' : '') + (m.rotation ? ' rot' : '');
          return `<span class="${cls}">${CM.moveName(m)}<small>${shortJa(m)}</small></span>`;
        }).join('') + '</div>';
      }
      el.innerHTML = html;
      box.appendChild(el);
    });
  }
  function esc(s) { return s.replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c])); }
  function shortJa(m) {
    if (m.rotation) { const r = ['y', 'x', 'z'][m.face]; if (m.amount === 2) return r === 'x' ? '上下を入れかえ' : '全体を半回転'; return '全体を' + (r === 'y' ? (m.amount === 1 ? '左へ' : '右へ') : r === 'x' ? (m.amount === 1 ? '手前に' : 'むこうに') : (m.amount === 1 ? '右に' : '左に')); }
    return FACE_JA[m.face] + (m.amount === 2 ? ' 半回転' : m.amount === 1 ? ' ↻' : ' ↺');
  }

  // ---- 手の実行 ----
  function speedMs() { return 1500 - (+$('speed').value) * 120; }
  function applyMove(m, cb) {
    if (L.busy) return;
    L.busy = true;
    R.highlight = null;
    R.animateMove(rendererMove(m), speedMs(), () => {
      L.state = CM.applyMoves(3, L.state, [m]);
      L.history.push(m);
      L.busy = false;
      if (cb) cb();
    });
  }
  function stepOnce(cb) {
    if (L.plan.done) { stopAuto(); return; }
    if (L.qi >= L.queue.length) { replan(); if (L.plan.done || !L.queue.length) { stopAuto(); return; } }
    const q = L.queue[L.qi];
    applyMove(q.m, () => {
      L.qi++;
      if (L.qi >= L.queue.length) replan(); else render();
      if (cb) cb();
    });
  }
  function startAuto() {
    if (L.plan.done) return;
    L.auto = true; $('btn-auto').textContent = 'とめる ⏸';
    const loop = () => { if (!L.auto) return; if (L.plan.done) { stopAuto(); return; } stepOnce(() => { if (L.auto) L.timer = setTimeout(loop, Math.max(100, speedMs() * 0.3)); }); };
    loop();
  }
  function stopAuto() { L.auto = false; clearTimeout(L.timer); const b = $('btn-auto'); if (b) b.textContent = 'じどうで見る ▶▶'; }
  function undo() {
    if (L.busy || !L.history.length) return;
    stopAuto();
    const m = L.history.pop();
    const inv = { face: m.face, layers: m.layers, amount: (4 - m.amount) % 4, rotation: m.rotation };
    L.busy = true; R.highlight = null;
    R.animateMove(rendererMove(inv), speedMs() * 0.7, () => { L.state = CM.applyMoves(3, L.state, [inv]); L.busy = false; replan(); });
  }
  function manualMove(m) {
    if (L.busy) return;
    stopAuto();
    applyMove(m, () => replan());
  }

  // ---- じぶんで回すボタン ----
  function buildManual() {
    const grid = $('manual-grid'); grid.innerHTML = '';
    const faces = [0, 1, 2, 3, 4, 5];
    for (const f of faces) {
      for (const a of [1, 3]) {
        const b = document.createElement('button'); b.type = 'button'; b.className = 'mbtn';
        const m = { face: f, layers: [0], amount: a };
        b.innerHTML = `<b>${CM.moveName(m)}</b><small>${FACE_JA[f]} ${a === 1 ? '↻' : '↺'}</small>`;
        b.addEventListener('click', () => manualMove(m));
        grid.appendChild(b);
      }
    }
    for (const a of [1, 3]) {
      const b = document.createElement('button'); b.type = 'button'; b.className = 'mbtn rot';
      const m = { face: 0, layers: [0, 1, 2], amount: a, rotation: true };
      b.innerHTML = `<b>${a === 1 ? 'y' : "y'"}</b><small>全体を${a === 1 ? '左へ' : '右へ'}</small>`;
      b.addEventListener('click', () => manualMove(m));
      grid.appendChild(b);
    }
    const b2 = document.createElement('button'); b2.type = 'button'; b2.className = 'mbtn rot';
    b2.innerHTML = '<b>x2</b><small>上下を 入れかえ</small>';
    b2.addEventListener('click', () => manualMove({ face: 1, layers: [0, 1, 2], amount: 2, rotation: true }));
    grid.appendChild(b2);
  }

  // ---- わざカード ----
  function renderAlgs() {
    const box = $('alg-cards'); box.innerHTML = '';
    for (const key in T.ALGS) {
      const a = T.ALGS[key];
      const card = document.createElement('div'); card.className = 'alg-card';
      card.innerHTML = `<h3>${a.name}</h3><div class="moves">${a.list.map(m => `<span class="mv">${CM.moveName(m)}<small>${shortJa(m)}</small></span>`).join('')}</div><canvas class="alg-canvas"></canvas><p class="desc">${a.desc}</p><div class="btnrow"><button class="btn primary">うごきを見る</button><button class="btn ghost">もどす</button></div>`;
      box.appendChild(card);
      const r = new window.Renderer(card.querySelector('canvas'), 3, { palette: storedPalette(3) || DEFAULT_PALETTE });
      const [play, reset] = card.querySelectorAll('button');
      let busy = false;
      play.addEventListener('click', () => {
        if (busy) return; busy = true; let i = 0;
        const next = () => { if (i >= a.list.length) { busy = false; return; } r.animateMove(a.list[i++], 650, next); };
        next();
      });
      reset.addEventListener('click', () => { if (busy) return; r.setState(CM.solvedState(3)); });
    }
  }

  // ---- URL から状態を受け取る (解法アプリの「このキューブで そろえかたを学ぶ」) ----
  function parseHash() {
    const h = location.hash.replace(/^#/, '');
    if (!h) return null;
    const q = {}; for (const kv of h.split('&')) { const [k, v] = kv.split('='); q[k] = decodeURIComponent(v || ''); }
    if (!q.s || !q.n) return null;
    const N = +q.n; if (N !== 2 && N !== 3) { toast('そろえかた教室は 2×2 と 3×3 だけだよ'); return null; }
    const labels = q.s.split('').map(Number);
    if (labels.length !== 6 * N * N || labels.some(x => !(x >= 0 && x <= 5))) return null;
    const palette = q.p ? q.p.split(',').map(x => '#' + x) : null;
    return { N, labels, palette };
  }

  // ---- イベント ----
  $('btn-home').addEventListener('click', () => showView('home'));
  $('btn-done-home').addEventListener('click', () => showView('home'));
  $('btn-algs-home').addEventListener('click', () => showView('home'));
  $('btn-algs').addEventListener('click', () => { showView('algs'); renderAlgs(); });
  $('btn-start-random').addEventListener('click', () => startLesson(app.N, null, null, null));
  $('btn-start-solved').addEventListener('click', () => startLesson(app.N, null, null, []));
  $('btn-step').addEventListener('click', () => { stopAuto(); stepOnce(); });
  $('btn-auto').addEventListener('click', () => { if (L.auto) stopAuto(); else startAuto(); });
  $('btn-undo').addEventListener('click', undo);
  $('btn-view-reset').addEventListener('click', () => R && R.resetView());
  $('btn-toggle-manual').addEventListener('click', () => $('manual').classList.toggle('hidden'));
  $('btn-restart').addEventListener('click', () => { stopAuto(); if (L.busy) return; L.state = L.start.slice(); L.history = []; replan(); });
  $('btn-new').addEventListener('click', () => { stopAuto(); if (L.busy) return; startLesson(L.N, null, null, null); });
  $('btn-again').addEventListener('click', () => { startLesson(L.N, null, null, null); });
  window.addEventListener('resize', () => { if (R && app.view === 'lesson') R.render(); });

  buildManual();
  renderHome();
  const fromHash = parseHash();
  if (fromHash) { app.N = fromHash.N; if (!startLesson(fromHash.N, fromHash.labels, fromHash.palette, null)) showView('home'); }
  window.__learn = { L, replan, stepOnce, get R() { return R; } };
})();
