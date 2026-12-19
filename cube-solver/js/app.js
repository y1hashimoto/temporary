/* app.js - 画面の制御 (ホーム → スキャン → 確認 → 解法) */
(function () {
  'use strict';
  const CM = window.CubeModel, CS = window.ColorScan, Analysis = window.Analysis;
  const $ = id => document.getElementById(id);

  const FACE_JA = ['上面(U)', '右面(R)', '正面(F)', '下面(D)', '左面(L)', '後面(B)'];
  const FACE_SHORT = ['上', '右', '正面', '下', '左', '後'];
  const COLOR_NAMES = ['白', '赤', '緑', '黄', '橙', '青'];
  const SCAN_ORDER = [2, 1, 5, 4, 0, 3];
  const UP_FOR = { 2: 0, 1: 0, 5: 0, 4: 0, 0: 5, 3: 2 };
  const HINTS = {
    2: '<strong>① 正面</strong><br>揃えたいキューブのどれか 1 面をカメラに向けます。この面を「正面(F)」、上を向いている面を「上面(U)」と呼びます。<br>以後、持ち方を変えずに進めます。',
    1: '<strong>② 右面</strong><br>上面はそのまま、キューブを<strong>左へ 90°</strong> 回して、右側にあった面をカメラに向けます。',
    5: '<strong>③ 後面</strong><br>さらに<strong>左へ 90°</strong> 回します（最初の正面の裏側）。',
    4: '<strong>④ 左面</strong><br>さらに<strong>左へ 90°</strong> 回します。',
    0: '<strong>⑤ 上面</strong><br>最初の正面(F)を手前に戻してから、キューブを<strong>手前に倒し</strong>、上面をカメラに向けます。画面の上側に後面(B)が来ます。',
    3: '<strong>⑥ 下面</strong><br>正面(F)を手前に戻してから、キューブを<strong>奥へ倒し</strong>、下面をカメラに向けます。画面の上側に正面(F)が来ます。',
  };

  const DEFAULT_PALETTE = ['#f4f4f0', '#d8232a', '#1aa34a', '#f2c200', '#ef7a1a', '#1f5fd6'];

  const app = {
    N: 3, view: 'home',
    scans: {},      // face → labels[]
    samples: {},    // face → rgb[]
    faceIdx: 0,
    palettes: { 2: DEFAULT_PALETTE.slice(), 3: DEFAULT_PALETTE.slice(), 4: DEFAULT_PALETTE.slice() },
    calibrated: { 2: false, 3: false, 4: false },
    calibrating: false,
    settingsN: 3,
    measured: null, // 読み取りから推定した 6 色 (hex)
    selectedColor: 0,
    solution: null,
    worker: null, workerReady: {}, pending: null,
    mode: 'none',   // live | photo | none
    squareFrac: 0.62, squareOffset: { x: 0, y: 0 },
    photoImage: null,
  };

  // ---- 保存/復元 ----
  function savePrefs() {
    try {
      localStorage.setItem('cubeguide.palettes', JSON.stringify(app.palettes));
      localStorage.setItem('cubeguide.calibrated', JSON.stringify(app.calibrated));
    } catch (e) { /* ignore */ }
  }
  function loadPrefs() {
    try {
      const old = JSON.parse(localStorage.getItem('cubeguide.palette') || 'null'); // 旧形式 (全サイズ共通)
      if (Array.isArray(old) && old.length === 6) for (const n of [2, 3, 4]) app.palettes[n] = old.slice();
      const ps = JSON.parse(localStorage.getItem('cubeguide.palettes') || 'null');
      if (ps) for (const n of [2, 3, 4]) if (Array.isArray(ps[n]) && ps[n].length === 6) app.palettes[n] = ps[n];
      const cal = JSON.parse(localStorage.getItem('cubeguide.calibrated') || 'null');
      if (cal) for (const n of [2, 3, 4]) app.calibrated[n] = !!cal[n];
    } catch (e) { /* ignore */ }
  }
  // 今選んでいるキューブの見本色
  Object.defineProperty(app, 'palette', { get() { return app.palettes[app.N] || DEFAULT_PALETTE; }, set(v) { app.palettes[app.N] = v; } });

  // ---- 共通 UI ----
  function showView(name) {
    for (const v of document.querySelectorAll('.view')) v.classList.add('hidden');
    $('view-' + name).classList.remove('hidden');
    app.view = name;
    $('topbar-title').textContent = { home: 'キューブ解法ガイド', scan: app.N + '×' + app.N + ' の読み取り', review: '読み取り結果', solve: app.N + '×' + app.N + ' の解法', settings: '設定' }[name];
    if (name !== 'scan') stopCamera();
    window.scrollTo(0, 0);
  }
  let toastTimer = null;
  function toast(msg, ms) {
    const t = $('toast'); t.textContent = msg; t.classList.remove('hidden');
    clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.add('hidden'), ms || 2600);
  }
  function colorOfLabel(l) { return (l >= 0 && l <= 5) ? app.palette[l] : '#8b8f98'; }

  // ---- Worker ----
  function getWorker() {
    if (app.worker) return app.worker;
    let w;
    if (window.__WORKER_SRC__) {
      const blob = new Blob([window.__WORKER_SRC__], { type: 'text/javascript' });
      w = new Worker(URL.createObjectURL(blob));
    } else {
      w = new Worker('js/worker.js');
    }
    w.onmessage = ev => {
      const m = ev.data;
      if (m.cmd === 'ready') { app.workerReady[m.N] = true; }
      else if (m.cmd === 'progress') { if (app.view === 'solve' && !app.solution) $('now-desc').textContent = '準備中（' + m.stage + '）…'; }
      else if (m.cmd === 'solved') { if (app.pending && app.pending.id === m.id) { const cb = app.pending.cb; app.pending = null; cb(m); } }
    };
    w.onerror = e => { toast('計算中にエラーが発生しました: ' + (e.message || '')); if (app.pending) { const cb = app.pending.cb; app.pending = null; cb({ error: e.message || 'worker error' }); } };
    app.worker = w;
    return w;
  }
  function prepareSolver(N) { getWorker().postMessage({ cmd: 'init', N }); }

  // ---- ホーム ----
  function initHome() {
    for (const card of document.querySelectorAll('.card')) {
      const N = +card.dataset.n;
      const cv = card.querySelector('canvas');
      new window.Renderer(cv, N, { interactive: false, palette: app.palettes[N] });
      card.addEventListener('click', () => { app.N = N; prepareSolver(N); startScan(false); });
    }
    $('btn-demo').addEventListener('click', () => {
      const N = app.N || 3;
      loadDemo(N);
    });
  }
  function loadDemo(N) {
    app.N = N; prepareSolver(N);
    const st = CM.applyMoves(N, CM.solvedState(N), CM.randomScramble(N, 30));
    app.scans = {}; app.samples = {}; app.measured = null;
    for (let f = 0; f < 6; f++) app.scans[f] = Array.from(st.subarray(f * N * N, (f + 1) * N * N));
    showReview();
  }

  // ---- スキャン ----
  const video = $('video'), overlay = $('overlay'), photoCanvas = $('photo-canvas');
  const work = document.createElement('canvas');
  let feed = null, previewTimer = null, hintR = null;

  const CALIB_HINT = '<strong>色見本の登録</strong><br><strong>揃った状態</strong>のキューブの 6 面を、1 面ずつ枠に合わせて読み取ります。持ち方は自由です（1 面が 1 色ならどの順でも構いません）。<br>普段使う場所の明るさで、影や反射が入らないように撮ってください。';
  function startScan(calibrating) {
    app.calibrating = !!calibrating;
    app.scans = {}; app.samples = {}; app.measured = null; app.faceIdx = 0; app.photoImage = null; app.squareOffset = { x: 0, y: 0 };
    showView('scan');
    $('btn-manual').classList.toggle('hidden', app.calibrating);
    $('btn-to-review').textContent = app.calibrating ? '色見本を登録する' : '読み取り結果を確認';
    buildNet($('net-scan'), false);
    if (!hintR || hintR.N !== app.N) { hintR = new window.Renderer($('hint-canvas'), app.N, { interactive: false, faceLabels: true, palette: app.palette }); }
    hintR.setPalette(app.palette);
    updateScanUI();
    startCamera();
  }
  function currentFace() { return SCAN_ORDER[app.faceIdx]; }
  function allScanned() { return SCAN_ORDER.every(f => app.scans[f]); }

  async function startCamera() {
    if (!CS.CameraFeed.available()) { setPhotoMode('この環境ではカメラ映像を直接使えません。「写真を撮る / 選ぶ」で各面の写真を読み込んでください。'); return; }
    try {
      feed = feed || new CS.CameraFeed(video);
      await feed.start(app.cameraId);
      app.cameraId = feed.deviceId;
      app.mode = 'live';
      video.classList.remove('hidden'); photoCanvas.classList.add('hidden'); $('camera-msg').classList.add('hidden');
      startPreview();
      try { app.cameras = await CS.CameraFeed.listCameras(); } catch (e) { app.cameras = []; }
      $('btn-switch-cam').classList.toggle('hidden', !(app.cameras && app.cameras.length > 1));
    } catch (e) {
      setPhotoMode('カメラを起動できませんでした（' + (e && e.name ? e.name : 'エラー') + '）。「写真を撮る / 選ぶ」で各面の写真を読み込んでください。');
    }
  }
  function stopCamera() {
    if (feed) feed.stop();
    if (previewTimer) { clearInterval(previewTimer); previewTimer = null; }
  }
  function setPhotoMode(msg) {
    app.mode = app.photoImage ? 'photo' : 'none';
    video.classList.add('hidden');
    if (msg) { $('camera-msg').textContent = msg; $('camera-msg').classList.remove('hidden'); }
    startPreview();
  }

  // 現在の映像/写真のソース
  function source() {
    if (app.mode === 'live' && video.videoWidth) return { el: video, w: video.videoWidth, h: video.videoHeight };
    if (app.photoImage) return { el: app.photoImage, w: app.photoImage.width, h: app.photoImage.height };
    return null;
  }
  function squareIn(src) {
    const size = Math.min(src.w, src.h) * app.squareFrac;
    return { x: (src.w - size) / 2 + app.squareOffset.x, y: (src.h - size) / 2 + app.squareOffset.y, size };
  }
  // 表示上のソース矩形 (object-fit: contain)
  function displayRect(src) {
    const box = $('camera-box').getBoundingClientRect();
    const scale = Math.min(box.width / src.w, box.height / src.h);
    const w = src.w * scale, h = src.h * scale;
    return { x: (box.width - w) / 2, y: (box.height - h) / 2, scale, boxW: box.width, boxH: box.height };
  }
  function drawSourceToWork(src) {
    work.width = src.w; work.height = src.h;
    const ctx = work.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(src.el, 0, 0, src.w, src.h);
    return ctx;
  }
  function startPreview() {
    if (previewTimer) clearInterval(previewTimer);
    previewTimer = setInterval(drawOverlay, 120);
    drawOverlay();
  }
  function drawOverlay() {
    const src = source();
    const dpr = window.devicePixelRatio || 1;
    const box = $('camera-box').getBoundingClientRect();
    if (overlay.width !== Math.round(box.width * dpr) || overlay.height !== Math.round(box.height * dpr)) { overlay.width = Math.round(box.width * dpr); overlay.height = Math.round(box.height * dpr); }
    const ctx = overlay.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, box.width, box.height);
    if (!src) return;
    const N = app.N;
    const sq = squareIn(src), dr = displayRect(src);
    const X = dr.x + sq.x * dr.scale, Y = dr.y + sq.y * dr.scale, S = sq.size * dr.scale;
    // サンプリング (ライブ: フレームを取り込む, 写真: photoCanvas から)
    let labels = null;
    try {
      const wctx = app.mode === 'live' ? drawSourceToWork(src) : photoCanvas.getContext('2d', { willReadFrequently: true });
      const samples = CS.sampleGrid(wctx, sq, N);
      labels = CS.nearestLabels(samples, app.measured || app.palette);
      app.lastSamples = samples;
    } catch (e) { /* クロスオリジン等 */ }
    ctx.strokeStyle = 'rgba(255,255,255,0.9)'; ctx.lineWidth = 2;
    ctx.strokeRect(X, Y, S, S);
    ctx.strokeStyle = 'rgba(255,255,255,0.5)'; ctx.lineWidth = 1;
    const cell = S / N;
    for (let i = 1; i < N; i++) { ctx.beginPath(); ctx.moveTo(X + i * cell, Y); ctx.lineTo(X + i * cell, Y + S); ctx.moveTo(X, Y + i * cell); ctx.lineTo(X + S, Y + i * cell); ctx.stroke(); }
    if (labels) {
      for (let r = 0; r < N; r++) for (let c = 0; c < N; c++) {
        const l = labels[r * N + c];
        ctx.fillStyle = colorOfLabel(l);
        ctx.beginPath(); ctx.arc(X + (c + 0.5) * cell, Y + (r + 0.5) * cell, Math.max(5, cell * 0.16), 0, Math.PI * 2); ctx.fill();
        ctx.strokeStyle = 'rgba(0,0,0,0.6)'; ctx.stroke();
      }
    }
    // 上側の目印
    ctx.fillStyle = 'rgba(255,255,255,0.85)'; ctx.font = '12px sans-serif'; ctx.textAlign = 'center';
    const f = currentFace();
    ctx.fillText('↑ ' + FACE_SHORT[UP_FOR[f]] + '面側', X + S / 2, Y - 6);
  }

  // 枠のドラッグ
  (function bindOverlayDrag() {
    let drag = null;
    overlay.addEventListener('pointerdown', e => { drag = { x: e.clientX, y: e.clientY }; overlay.setPointerCapture(e.pointerId); });
    overlay.addEventListener('pointermove', e => {
      if (!drag) return; const src = source(); if (!src) return;
      const dr = displayRect(src);
      app.squareOffset.x += (e.clientX - drag.x) / dr.scale; app.squareOffset.y += (e.clientY - drag.y) / dr.scale;
      drag = { x: e.clientX, y: e.clientY };
      drawOverlay();
    });
    const end = () => { drag = null; };
    overlay.addEventListener('pointerup', end); overlay.addEventListener('pointercancel', end);
    $('square-size').addEventListener('input', e => { app.squareFrac = e.target.value / 100; drawOverlay(); });
  })();

  $('file-input').addEventListener('change', e => {
    const file = e.target.files && e.target.files[0];
    if (!file) return;
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      // 大きすぎる写真は縮小
      const maxSide = 1280;
      const scale = Math.min(1, maxSide / Math.max(img.width, img.height));
      photoCanvas.width = Math.round(img.width * scale); photoCanvas.height = Math.round(img.height * scale);
      photoCanvas.getContext('2d', { willReadFrequently: true }).drawImage(img, 0, 0, photoCanvas.width, photoCanvas.height);
      app.photoImage = { el: photoCanvas, width: photoCanvas.width, height: photoCanvas.height };
      app.squareOffset = { x: 0, y: 0 };
      if (feed) feed.stop();
      app.mode = 'photo';
      video.classList.add('hidden'); photoCanvas.classList.remove('hidden'); $('camera-msg').classList.add('hidden');
      URL.revokeObjectURL(url);
      startPreview();
      toast('枠を面に合わせて「この面を読み取る」を押してください');
    };
    img.onerror = () => toast('画像を読み込めませんでした');
    img.src = url;
    e.target.value = '';
  });

  $('btn-capture').addEventListener('click', () => {
    const src = source();
    if (!src) { toast('カメラ映像か写真が必要です'); return; }
    const N = app.N;
    const wctx = app.mode === 'live' ? drawSourceToWork(src) : photoCanvas.getContext('2d', { willReadFrequently: true });
    const samples = CS.sampleGrid(wctx, squareIn(src), N);
    const f = currentFace();
    app.samples[f] = samples;
    app.scans[f] = app.calibrating ? new Array(N * N).fill(f) : CS.nearestLabels(samples, app.measured || app.palette);
    // 次の面へ
    const next = SCAN_ORDER.findIndex(ff => !app.scans[ff]);
    if (next >= 0) app.faceIdx = next;
    if (app.mode === 'photo') { // 写真モードでは次の写真を促す
      app.photoImage = null; photoCanvas.classList.add('hidden'); app.mode = 'none';
      if (CS.CameraFeed.available() && feed) { feed.stop(); startCamera(); } else $('camera-msg').classList.remove('hidden');
    }
    updateScanUI();
    if (allScanned()) finishScan();
  });
  $('btn-redo-face').addEventListener('click', () => {
    const f = currentFace();
    delete app.scans[f]; delete app.samples[f];
    updateScanUI();
  });
  $('btn-manual').addEventListener('click', () => {
    // 未読み取りの面は 1 色で埋めて確認画面へ
    const N = app.N;
    for (const f of SCAN_ORDER) if (!app.scans[f]) app.scans[f] = new Array(N * N).fill(f);
    showReview();
  });
  $('btn-to-review').addEventListener('click', () => finishScan());
  $('btn-switch-cam').addEventListener('click', async () => {
    if (!app.cameras || app.cameras.length < 2) return;
    const idx = app.cameras.findIndex(c => c.deviceId === app.cameraId);
    app.cameraId = app.cameras[(idx + 1) % app.cameras.length].deviceId;
    try { await feed.start(app.cameraId); app.mode = 'live'; video.classList.remove('hidden'); photoCanvas.classList.add('hidden'); }
    catch (e) { toast('カメラを切り替えられませんでした'); }
  });
  document.addEventListener('visibilitychange', () => { if (!document.hidden && app.view === 'scan' && app.mode === 'live') startCamera(); });

  function finishScan() {
    const N = app.N;
    const faces = [0, 1, 2, 3, 4, 5];
    if (app.calibrating) {
      if (!faces.every(f => app.samples[f] && app.samples[f].length === N * N)) { toast('6 面すべてを読み取ってください'); return; }
      app.palettes[N] = CS.calibrate(faces.map(f => app.samples[f]), DEFAULT_PALETTE);
      app.calibrated[N] = true;
      app.calibrating = false;
      savePrefs();
      if (feed) feed.stop();
      toast(`${N}×${N} の色見本を登録しました`);
      app.settingsN = N;
      showSettings();
      return;
    }
    if (faces.every(f => app.samples[f] && app.samples[f].length === N * N)) {
      const all = []; for (const f of faces) all.push(...app.samples[f]);
      const res = CS.classify(all, N, app.palette, { calibrated: !!app.calibrated[N] });
      for (const f of faces) app.scans[f] = res.labels.slice(f * N * N, (f + 1) * N * N);
      app.measured = res.measured;
      app.confidence = res.confidence;
    }
    showReview();
  }

  function updateScanUI() {
    const f = currentFace();
    const steps = $('face-steps'); steps.innerHTML = '';
    SCAN_ORDER.forEach((ff, i) => {
      const s = document.createElement('span'); s.className = 'step' + (app.scans[ff] ? ' done' : '') + (i === app.faceIdx ? ' current' : '');
      s.textContent = (i + 1) + ' ' + FACE_JA[ff];
      s.addEventListener('click', () => { app.faceIdx = i; updateScanUI(); });
      steps.appendChild(s);
    });
    $('hint-text').innerHTML = app.calibrating ? CALIB_HINT : HINTS[f];
    // ヒント用 3D: 読み取った面は色付き、他はグレー
    const N = app.N; const st = new Uint8Array(6 * N * N).fill(255);
    for (const ff in app.scans) for (let i = 0; i < N * N; i++) st[ff * N * N + i] = app.scans[ff][i];
    hintR.setBaseRot(window.Renderer.frontView(f, UP_FOR[f], true));
    hintR.dimExcept = f;
    hintR.setState(st);
    fillNet($('net-scan'), app.scans, false);
    $('btn-to-review').classList.toggle('hidden', !allScanned());
    drawOverlay();
  }

  // ---- 展開図 ----
  function buildNet(container, editable) {
    const N = app.N;
    container.innerHTML = '';
    for (let f = 0; f < 6; f++) {
      const face = document.createElement('div'); face.className = 'face'; face.dataset.f = f;
      face.style.gridTemplateColumns = `repeat(${N}, 1fr)`;
      const lab = document.createElement('span'); lab.className = 'face-label'; lab.textContent = CM.FACES[f]; face.appendChild(lab);
      for (let i = 0; i < N * N; i++) {
        const b = document.createElement(editable ? 'button' : 'div'); b.className = 'sticker'; b.dataset.f = f; b.dataset.i = i;
        if (editable) {
          b.type = 'button'; b.setAttribute('aria-label', FACE_JA[f] + ' ' + (i + 1));
          b.addEventListener('click', () => {
            const cur = app.scans[f][i];
            app.scans[f][i] = app.selectedColor >= 0 ? app.selectedColor : (cur + 1) % 6;
            if (app.confidence) app.confidence[f * N * N + i] = 1;
            fillNet(container, app.scans, true); updateCounts();
          });
        }
        face.appendChild(b);
      }
      container.appendChild(face);
    }
  }
  function fillNet(container, scans, editable) {
    const N = app.N;
    for (const b of container.querySelectorAll('.sticker')) {
      const f = +b.dataset.f, i = +b.dataset.i;
      const l = scans[f] ? scans[f][i] : -1;
      b.style.background = colorOfLabel(l);
      b.classList.toggle('low', !!(editable && app.confidence && app.confidence[f * N * N + i] < 0.25));
    }
  }

  // ---- 確認 ----
  function showReview() {
    showView('review');
    buildNet($('net-review'), true);
    fillNet($('net-review'), app.scans, true);
    const pal = $('palette'); pal.innerHTML = '';
    for (let l = 0; l < 6; l++) {
      const c = document.createElement('button'); c.type = 'button'; c.className = 'chip' + (l === app.selectedColor ? ' selected' : ''); c.style.background = app.palette[l];
      c.setAttribute('aria-label', COLOR_NAMES[l]);
      const s = document.createElement('span'); s.textContent = COLOR_NAMES[l]; c.appendChild(s);
      c.addEventListener('click', () => { app.selectedColor = l; for (const x of pal.children) x.classList.remove('selected'); c.classList.add('selected'); });
      pal.appendChild(c);
    }
    updateCounts();
  }
  function labelsFlat() {
    const N = app.N; const out = new Uint8Array(6 * N * N);
    for (let f = 0; f < 6; f++) for (let i = 0; i < N * N; i++) out[f * N * N + i] = app.scans[f] ? app.scans[f][i] : 0;
    return out;
  }
  function updateCounts() {
    const N = app.N; const flat = labelsFlat();
    const cnt = new Array(6).fill(0); for (const v of flat) cnt[v]++;
    const el = $('counts'); el.innerHTML = '';
    for (let l = 0; l < 6; l++) {
      const s = document.createElement('span'); s.className = 'c' + (cnt[l] !== N * N ? ' bad' : '');
      s.innerHTML = `<i style="background:${app.palette[l]}"></i>${COLOR_NAMES[l]} ${cnt[l]}/${N * N}`;
      el.appendChild(s);
    }
    const v = Analysis.validate(N, flat);
    const msg = $('review-msg');
    if (v.error) { msg.textContent = v.error; msg.classList.remove('ok'); }
    else { msg.textContent = '読み取り結果は正しい状態です。'; msg.classList.add('ok'); }
  }
  $('btn-back-scan').addEventListener('click', () => { showView('scan'); updateScanUI(); startCamera(); });
  $('btn-solve').addEventListener('click', () => {
    const N = app.N; const flat = labelsFlat();
    const v = Analysis.validate(N, flat);
    if (v.error) { toast(v.error, 4000); return; }
    requestSolve(flat);
  });

  // ---- 解法 ----
  let solveR = null;
  const player = { moves: [], index: 0, playing: false, baseState: null, timer: null };

  function requestSolve(flat) {
    showView('solve');
    app.solution = null;
    $('now-move').textContent = '…'; $('now-desc').textContent = '計算中…（4×4 は初回のみ数秒かかります）';
    $('phases').innerHTML = '';
    const id = Date.now() + Math.random();
    app.pending = { id, cb: m => {
      if (m.error) { $('now-desc').textContent = 'エラー: ' + m.error; toast(m.error, 5000); return; }
      setupPlayer(m);
    } };
    getWorker().postMessage({ cmd: 'solve', id, N: app.N, labels: Array.from(flat) });
  }

  function setupPlayer(m) {
    const N = app.N;
    app.solution = m;
    // 表示用: 面番号 → 色ラベル
    const base = new Uint8Array(m.state.map(f => m.faceToLabel[f]));
    player.baseState = base; player.moves = []; player.index = 0; player.playing = false;
    for (const p of m.phases) for (const mv of p.moves) player.moves.push(mv);
    if (!solveR || solveR.N !== N) solveR = new window.Renderer($('solve-canvas'), N, { palette: app.palette });
    solveR.setPalette(app.palette);
    solveR.setState(base);
    // フェーズ一覧
    const ph = $('phases'); ph.innerHTML = '';
    let idx = 0;
    m.phases.forEach(p => {
      const d = document.createElement('div'); d.className = 'phase'; d.dataset.start = idx;
      const h = document.createElement('h4'); h.innerHTML = `${p.label}<span>${p.moves.length} 手</span>`; d.appendChild(h);
      const mvs = document.createElement('div'); mvs.className = 'moves';
      p.moves.forEach(mv => {
        const b = document.createElement('button'); b.type = 'button'; b.className = 'mv'; b.dataset.i = idx; b.textContent = CM.moveName(mv);
        const i = idx; b.addEventListener('click', () => { jumpTo(i); });
        mvs.appendChild(b); idx++;
      });
      d.appendChild(mvs); ph.appendChild(d);
    });
    if (player.moves.length === 0) { $('now-move').textContent = '✓'; $('now-desc').textContent = 'すでに揃っています。'; }
    updatePlayerUI();
  }

  function stateAt(i) { return CM.applyMoves(app.N, player.baseState, player.moves.slice(0, i)); }
  function jumpTo(i) {
    pause();
    solveR.finishAnim();
    player.index = Math.max(0, Math.min(player.moves.length, i));
    solveR.setState(stateAt(player.index));
    updatePlayerUI();
  }
  function moveDuration() { const s = +$('speed').value; return 1300 - s * 110; }
  function stepForward(cb) {
    if (player.index >= player.moves.length) { pause(); return; }
    const mv = player.moves[player.index];
    solveR.animateMove(mv, moveDuration(), () => { player.index++; updatePlayerUI(); if (cb) cb(); });
    updatePlayerUI(mv);
  }
  function stepBack() {
    if (player.index <= 0) return;
    pause();
    const mv = player.moves[player.index - 1];
    const inv = { face: mv.face, layers: mv.layers, amount: (4 - mv.amount) % 4 };
    solveR.animateMove(inv, moveDuration() * 0.7, () => { player.index--; updatePlayerUI(); });
  }
  function play() {
    if (player.index >= player.moves.length) jumpTo(0);
    player.playing = true; $('btn-play').textContent = '⏸';
    const loop = () => {
      if (!player.playing) return;
      if (player.index >= player.moves.length) { pause(); return; }
      stepForward(() => { if (player.playing) player.timer = setTimeout(loop, Math.max(120, moveDuration() * 0.35)); });
    };
    loop();
  }
  function pause() { player.playing = false; clearTimeout(player.timer); $('btn-play').textContent = '▶'; }

  function describeMove(mv) {
    const face = FACE_JA[mv.face];
    const L = mv.layers;
    let what;
    if (L.length === 1 && L[0] === 0) what = face + 'を';
    else if (L.length === 1) what = face + 'から ' + (L[0] + 1) + ' 層目だけを';
    else what = face + '側の ' + L.length + ' 層を';
    const how = mv.amount === 1 ? 'その面から見て時計回りに 90°' : mv.amount === 2 ? '180°' : 'その面から見て反時計回りに 90°';
    return what + how;
  }
  function updatePlayerUI(animatingMove) {
    const total = player.moves.length;
    const i = player.index;
    $('progress-text').textContent = Math.min(i + (animatingMove ? 1 : 0), total) + ' / ' + total;
    $('progress-bar').style.width = (total ? (i / total) * 100 : 100) + '%';
    const cur = animatingMove || player.moves[i];
    if (cur) { $('now-move').textContent = CM.moveName(cur); $('now-desc').textContent = describeMove(cur) + (animatingMove ? '' : '（次の手）'); }
    else if (total) { $('now-move').textContent = '✓'; $('now-desc').textContent = '完成です！'; }
    const showIdx = animatingMove ? i : i; // 現在ハイライトする手
    let curEl = null;
    for (const b of document.querySelectorAll('#phases .mv')) {
      const k = +b.dataset.i;
      b.classList.toggle('done', k < i);
      b.classList.toggle('current', k === showIdx && k < total);
      if (k === showIdx) curEl = b;
    }
    for (const p of document.querySelectorAll('#phases .phase')) {
      const start = +p.dataset.start, count = p.querySelectorAll('.mv').length;
      p.classList.toggle('current', showIdx >= start && showIdx < start + count);
    }
    if (curEl && curEl.scrollIntoView) { try { curEl.scrollIntoView({ block: 'nearest', inline: 'nearest' }); } catch (e) { /* ignore */ } }
    $('btn-prev').disabled = i <= 0; $('btn-first').disabled = i <= 0;
    $('btn-next').disabled = i >= total; $('btn-last').disabled = i >= total;
  }
  $('btn-play').addEventListener('click', () => { if (player.playing) pause(); else play(); });
  $('btn-next').addEventListener('click', () => { pause(); stepForward(); });
  $('btn-prev').addEventListener('click', () => stepBack());
  $('btn-first').addEventListener('click', () => jumpTo(0));
  $('btn-last').addEventListener('click', () => jumpTo(player.moves.length));
  $('btn-restart').addEventListener('click', () => jumpTo(0));
  $('btn-another').addEventListener('click', () => { pause(); showView('home'); });
  $('speed').addEventListener('input', () => { /* 次の手から反映 */ });

  // ---- 設定 ----
  function showSettings() {
    showView('settings');
    app.calibrating = false;
    const n = app.settingsN;
    for (const b of document.querySelectorAll('#settings-size .seg')) b.classList.toggle('current', +b.dataset.n === n);
    $('calib-status').textContent = app.calibrated[n]
      ? `${n}×${n}: カメラで登録した色見本を使っています。`
      : `${n}×${n}: 初期値の色見本を使っています。認識がうまくいかない場合は、揃った状態のキューブをカメラで撮って登録してください。`;
    const box = $('palette-edit'); box.innerHTML = '';
    for (let l = 0; l < 6; l++) {
      const lab = document.createElement('label');
      lab.innerHTML = `<input type="color" id="pal-${l}" value="${app.palettes[n][l]}"> <span>${COLOR_NAMES[l]}</span>`;
      lab.querySelector('input').addEventListener('input', e => { app.palettes[n][l] = e.target.value; savePrefs(); });
      box.appendChild(lab);
    }
  }
  for (const b of document.querySelectorAll('#settings-size .seg')) {
    b.addEventListener('click', () => { app.settingsN = +b.dataset.n; showSettings(); });
  }
  $('btn-calibrate').addEventListener('click', () => { app.N = app.settingsN; prepareSolver(app.N); startScan(true); });
  $('btn-settings').addEventListener('click', () => { app.settingsN = app.N || 3; showSettings(); });
  $('btn-settings-close').addEventListener('click', () => { showView('home'); initHomeCanvases(); });
  $('btn-palette-reset').addEventListener('click', () => { app.palettes[app.settingsN] = DEFAULT_PALETTE.slice(); app.calibrated[app.settingsN] = false; savePrefs(); showSettings(); });
  $('btn-home').addEventListener('click', () => { pause(); app.calibrating = false; showView('home'); });
  function initHomeCanvases() { for (const card of document.querySelectorAll('.card')) { new window.Renderer(card.querySelector('canvas'), +card.dataset.n, { interactive: false, palette: app.palettes[+card.dataset.n] }); } }

  // ---- 起動 ----
  function boot(saved) {
    loadPrefs();
    if (saved && saved.palettes) app.palettes = saved.palettes;
    if (saved && saved.calibrated) app.calibrated = saved.calibrated;
    initHome();
    if (saved && saved.N && saved.scans && Object.keys(saved.scans).length === 6) {
      app.N = saved.N; app.scans = saved.scans; prepareSolver(app.N); showReview();
    } else showView('home');
    if ('serviceWorker' in navigator && location.protocol === 'https:' && !window.__WORKER_SRC__) {
      navigator.serviceWorker.register('sw.js').catch(() => { /* 対応していない環境 */ });
    }
    window.addEventListener('resize', () => { if (solveR) solveR.render(); if (hintR) hintR.render(); });
  }
  const hot = window.claude && window.claude.hot;
  if (hot && hot.snapshot) hot.snapshot(() => ({ N: app.N, scans: allScanned() ? app.scans : null, palettes: app.palettes, calibrated: app.calibrated }));
  if (hot && hot.ready) hot.ready(d => boot(d || {})); else boot({});
})();
