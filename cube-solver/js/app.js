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
    autoCapture: true, autoFit: true,
    scanPhase: 'colors',     // colors (6 色の確認) → faces (1 面ずつ) / iso (斜めから 2 枚)
    scanMode: 'faces',
    reg: null,               // 6 色の登録 {idx, colors[6], window, cooldown, lastReg, moved, live, pending}
    iso: { idx: 1, offset: { x: 0, y: 0 }, w: 0.3, k: 0.8 },
    ranked: null, fixed: null,
    fitSquare: null,        // 自動調整後の枠 (ソース座標)
    live: { labels: null, stable: 0, lastKey: '', cooldown: 0, movedSince: true, exposure: null },
    photoImage: null,
  };

  // ---- 保存/復元 ----
  function savePrefs() {
    try {
      localStorage.setItem('cubeguide.palettes', JSON.stringify(app.palettes));
      localStorage.setItem('cubeguide.calibrated', JSON.stringify(app.calibrated));
      localStorage.setItem('cubeguide.auto', JSON.stringify({ capture: app.autoCapture, fit: app.autoFit }));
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
      const auto = JSON.parse(localStorage.getItem('cubeguide.auto') || 'null');
      if (auto) { app.autoCapture = auto.capture !== false; app.autoFit = auto.fit !== false; }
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
    app.fitSquare = null; app.live = { labels: null, stable: 0, lastKey: '', cooldown: 0, movedSince: true, exposure: null };
    app.ranked = null; app.fixed = null; app.iso.idx = 1; app.iso.offset = { x: 0, y: 0 };
    app.reg = newReg();
    showView('scan');
    if (!hintR || hintR.N !== app.N) { hintR = new window.Renderer($('hint-canvas'), app.N, { interactive: false, faceLabels: true, palette: app.palette }); }
    hintR.setPalette(app.palette);
    buildNet($('net-scan'), !app.calibrating);
    $('auto-capture').checked = app.autoCapture;
    $('btn-to-review').textContent = app.calibrating ? '色見本を登録する' : '読み取り結果を確認';
    setScanPhase(app.calibrating ? 'faces' : 'colors');
    startCamera();
  }
  const ISO_HINTS = {
    1: '<strong>① 斜め上から</strong><br><strong>上面(U)</strong>が上、<strong>正面(F)</strong>が左下、<strong>右面(R)</strong>が右下に見えるように、キューブの角を手前にして斜め上から映します。六角形の枠の各マスにステッカーが入るように、ドラッグで位置、スライダーで大きさと傾きを合わせてください。',
    2: '<strong>② 裏返して</strong><br>キューブを持ち替えて、<strong>下面(D)</strong>が上、<strong>左面(L)</strong>が左下、<strong>後面(B)</strong>が右下に見えるようにします（①で見えていなかった 3 面）。',
  };
  function setScanPhase(phase) {
    app.scanPhase = phase;
    const colors = phase === 'colors', iso = phase === 'iso';
    $('color-check').classList.toggle('hidden', !colors);
    $('reg-strip').classList.toggle('hidden', !colors);
    $('camera-box').classList.toggle('registering', colors);
    $('square-size').parentElement.classList.toggle('hidden', colors);
    $('face-steps').classList.toggle('hidden', colors || iso);
    $('hint-box').classList.toggle('hidden', colors);
    $('hint-canvas').classList.toggle('hidden', iso);
    $('net-scan').classList.toggle('hidden', colors);
    $('btn-capture').classList.toggle('hidden', colors);
    $('btn-manual').classList.toggle('hidden', colors || app.calibrating);
    $('btn-redo-face').classList.toggle('hidden', colors || iso);
    $('auto-capture').parentElement.classList.toggle('hidden', colors || iso);
    $('iso-k-label').classList.toggle('hidden', !iso);
    $('scan-mode').classList.toggle('hidden', app.calibrating);
    for (const b of document.querySelectorAll('#scan-mode .seg')) b.classList.toggle('current', b.dataset.mode === app.scanMode);
    $('btn-capture').textContent = iso ? `この写真を取り込む（${app.iso.idx}/2）` : 'この面を読み取る';
    if (colors) renderSwatches();
    app.live.window = []; app.live.stable = 0; app.live.cooldown = 4;
    updateScanUI();
  }
  // ---- 6 色の登録: 白 → 赤 → 緑 → 黄 → 橙 → 青 の順に、その色のステッカーを枠の中央に合わせてもらう ----
  function newReg() { return { idx: 0, colors: [null, null, null, null, null, null], window: [], cooldown: 0, lastReg: null, moved: true, live: null, pending: null }; }
  const REG_WINDOW = 6, REG_DEV = 18, REG_Y = 0.4; // REG_Y: 登録用の丸の縦位置 (映像の高さに対する割合)
  function nextUnregistered(reg, from) { for (let k = 0; k < 6; k++) { const l = (from + k) % 6; if (!reg.colors[l]) return l; } return -1; }
  function renderSwatches() {
    const reg = app.reg; if (!reg) return;
    // 毎フレーム呼ばれるので、構成が変わらないときは「いま映っている色」のプレビューだけ更新する (ボタンを作り直すとタップが取りこぼされる)
    const sig = `${reg.idx}|${reg.colors.join(',')}|${reg.pending ? 1 : 0}`;
    if (reg.sig === sig) {
      if (reg.idx >= 0 && !reg.colors[reg.idx]) {
        const bg = reg.live ? `rgb(${reg.live.map(Math.round).join(',')})` : 'transparent';
        for (const el of document.querySelectorAll(`#swatches .swatch[data-l="${reg.idx}"] i, #reg-strip .rs[data-l="${reg.idx}"] i`)) el.style.background = bg;
      }
      return;
    }
    reg.sig = sig;
    const box = $('swatches'); box.innerHTML = '';
    let n = 0;
    for (let l = 0; l < 6; l++) {
      const c = reg.colors[l];
      const el = document.createElement('button'); el.type = 'button'; el.dataset.l = l;
      el.className = 'swatch' + (c ? ' found' : '') + (l === reg.idx ? ' current' : '');
      const preview = !c && l === reg.idx && reg.live ? `rgb(${reg.live.map(Math.round).join(',')})` : (c || 'transparent');
      el.innerHTML = `<i style="background:${preview}"></i><span>${COLOR_NAMES[l]}</span>${c ? '<b>✓</b>' : (l === reg.idx ? '<b class="now">←</b>' : '')}`;
      if (c) n++;
      el.addEventListener('click', () => { reg.idx = l; reg.window = []; reg.pending = null; reg.moved = true; renderSwatches(); });
      box.appendChild(el);
    }
    const ok = n === 6;
    $('btn-colors-ok').disabled = !ok;
    const warnEl = $('color-warn'); let warn = '';
    if (ok) {
      const chk = CS.paletteCheck(reg.colors);
      if (chk.min < 14) warn = `${COLOR_NAMES[chk.pair[0]]}と${COLOR_NAMES[chk.pair[1]]}の色がとても似ています。読み取りで取り違えやすいので、照明や角度を変えて、その色をタップして登録し直すのがおすすめです。`;
    }
    if (reg.pending && reg.idx >= 0) {
      const p = CS.plausibleAs(reg.pending, reg.idx);
      warn = `いま合わせている色は「${COLOR_NAMES[reg.idx]}」ではなさそうです（${COLOR_NAMES[p.nearest]}に見えます）。「${COLOR_NAMES[reg.idx]}」のステッカーを合わせ直すか、これでよければ下のボタンで登録してください。`;
      $('btn-colors-force').textContent = `これを「${COLOR_NAMES[reg.idx]}」として登録する`;
    }
    warnEl.textContent = warn; warnEl.classList.toggle('hidden', !warn);
    $('btn-colors-force').classList.toggle('hidden', !reg.pending);
    $('color-check-text').textContent = ok
      ? '6 色を登録しました。色が合っていれば「この 6 色で読み取りを始める」を押してください（登録し直したい色はタップ）。'
      : `「${COLOR_NAMES[reg.idx]}」のステッカーを、映像の中の丸に合わせてください（3×3 ならセンターがおすすめ）。色が安定すると自動で登録して、次の色に進みます（${n} / 6 色）。`;
    // カメラ映像の上に重ねる小さな色見本 (スマホで映像と同時に見えるように)
    const strip = $('reg-strip');
    const stripText = reg.pending && reg.idx >= 0 ? `「${COLOR_NAMES[reg.idx]}」ではなさそうです。合わせ直すか →`
      : ok ? '6 色そろいました。下の「この 6 色で読み取りを始める」へ' : `${COLOR_NAMES[reg.idx]} のステッカーを丸に合わせてください（${n} / 6）`;
    let html = `<p class="reg-text">${stripText}${reg.pending ? ` <button type="button" class="btn warn small" id="reg-force">「${COLOR_NAMES[reg.idx]}」として登録</button>` : ''}</p><div class="reg-row">`;
    for (let l = 0; l < 6; l++) {
      const c = reg.colors[l];
      const preview = !c && l === reg.idx && reg.live ? `rgb(${reg.live.map(Math.round).join(',')})` : (c || 'transparent');
      html += `<button type="button" class="rs${c ? ' found' : ''}${l === reg.idx ? ' current' : ''}" data-l="${l}"><i style="background:${preview}"></i><span>${COLOR_NAMES[l]}</span>${c ? '<b>✓</b>' : (l === reg.idx ? '<b class="now">▲</b>' : '<b>&nbsp;</b>')}</button>`;
    }
    strip.innerHTML = html + '</div>';
    for (const b of strip.querySelectorAll('.rs')) b.addEventListener('click', () => { const l = Number(b.dataset.l); reg.idx = l; reg.window = []; reg.pending = null; reg.moved = true; renderSwatches(); });
    const fb = strip.querySelector('#reg-force');
    if (fb) fb.addEventListener('click', () => { if (reg.pending) registerColor(reg.pending); });
    $('btn-colors-skip').textContent = app.calibrated[app.N] ? '前回の色で始める' : '見本色のまま始める';
  }
  // 毎フレーム: 枠の中央の色 rgb を見て、安定したら登録する
  function registerTick(rgb) {
    const reg = app.reg; if (!reg || reg.idx < 0 || reg.idx > 5) return;
    reg.live = rgb;
    if (reg.cooldown > 0) { reg.cooldown--; reg.window = []; return; }
    // 直前に登録したステッカーから十分色が変わるまで (別のステッカーを合わせるまで) は数えない
    if (!reg.moved) { if (reg.lastReg && Math.hypot(rgb[0] - reg.lastReg[0], rgb[1] - reg.lastReg[1], rgb[2] - reg.lastReg[2]) > 40) reg.moved = true; else { reg.window = []; return; } }
    reg.window.push(rgb);
    if (reg.window.length > REG_WINDOW) reg.window.shift();
    if (reg.window.length < REG_WINDOW) return;
    const med = [0, 1, 2].map(k => { const v = reg.window.map(s => s[k]).sort((a, b) => a - b); return v[v.length >> 1]; });
    let maxDev = 0; for (const f of reg.window) maxDev = Math.max(maxDev, Math.hypot(f[0] - med[0], f[1] - med[1], f[2] - med[2]));
    if (maxDev > REG_DEV) return;
    // 大きな取り違え (緑を白として登録など) は止めて、人に確認してもらう
    if (!CS.plausibleAs(med, reg.idx).ok) { if (!reg.pending) { reg.pending = med; renderSwatches(); } return; }
    registerColor(med);
  }
  function registerColor(rgb) {
    const reg = app.reg;
    reg.colors[reg.idx] = CS.rgbToHex(rgb.map(Math.round));
    reg.lastReg = rgb; reg.moved = false; reg.cooldown = 6; reg.window = []; reg.pending = null;
    const nxt = nextUnregistered(reg, reg.idx + 1);
    reg.idx = nxt;
    if (navigator.vibrate) { try { navigator.vibrate(40); } catch (e) { /* ignore */ } }
    flash();
    renderSwatches();
    if (nxt < 0) toast('6 色を登録しました');
  }
  function confirmColors(usePalette) {
    if (usePalette) {
      const reg = app.reg;
      if (!reg || reg.colors.some(c => !c)) { toast('6 色すべてを登録してください'); return; }
      app.palettes[app.N] = reg.colors.slice(); app.calibrated[app.N] = true; savePrefs();
      if (hintR) hintR.setPalette(app.palette);
      toast('6 色を登録しました。面の読み取りを始めます。');
    }
    setScanPhase(app.scanMode);
  }
  $('btn-colors-force').addEventListener('click', () => { const reg = app.reg; if (reg && reg.pending && reg.idx >= 0) registerColor(reg.pending); });
  $('btn-colors-ok').addEventListener('click', () => confirmColors(true));
  $('btn-colors-skip').addEventListener('click', () => confirmColors(false));
  for (const b of document.querySelectorAll('#scan-mode .seg')) {
    b.addEventListener('click', () => { app.scanMode = b.dataset.mode; if (app.scanPhase !== 'colors') setScanPhase(app.scanMode); else for (const x of document.querySelectorAll('#scan-mode .seg')) x.classList.toggle('current', x.dataset.mode === app.scanMode); });
  }
  // ---- 斜めから 2 枚 (3 面ずつ) ----
  function isoHex(src) {
    const w = Math.min(src.w, src.h) * app.iso.w;
    return CS.isoHexagon(src.w / 2 + app.iso.offset.x, src.h / 2 + app.iso.offset.y, w, app.iso.k);
  }
  // 今の写真/映像から 3 面分の色を取る → {face: samples}
  function sampleIso(src) {
    const N = app.N;
    let ctx, k;
    if (app.mode === 'live') { ctx = drawSourceToWork(src); k = ctx.k; } else { ctx = photoCanvas.getContext('2d', { willReadFrequently: true }); k = 1; }
    const hex = isoHex(src);
    const out = {};
    for (const spec of CS.ISO_VIEWS[app.iso.idx].faces) {
      const cells = CS.isoCells(hex, spec, N);
      out[spec.face] = CS.samplePoints(ctx, cells.points.map(p => [p[0] * k, p[1] * k]), Math.max(2, cells.size * k * 0.2));
    }
    return out;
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
    if (app.scanPhase === 'colors' && app.view === 'scan') { setScanPhase(app.scanMode); toast('写真モードでは色の確認を省略します（読み取り後にまとめて判定します）', 3500); }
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
  function baseSquare(src) {
    const size = Math.min(src.w, src.h) * app.squareFrac;
    return { x: (src.w - size) / 2 + app.squareOffset.x, y: (src.h - size) / 2 + app.squareOffset.y, size };
  }
  function squareIn(src) { return app.fitSquare || baseSquare(src); }
  // 自動調整: 縮小フレームで枠の位置と大きさを探し、前回の結果となめらかにつなぐ
  const fitCanvas = document.createElement('canvas');
  function updateFit(src) {
    if (!app.autoFit) { app.fitSquare = null; return; }
    const W = 240, H = Math.round(src.h / src.w * W);
    if (fitCanvas.width !== W || fitCanvas.height !== H) { fitCanvas.width = W; fitCanvas.height = H; }
    const fctx = fitCanvas.getContext('2d', { willReadFrequently: true });
    fctx.drawImage(src.el, 0, 0, W, H);
    const k = W / src.w;
    const base = baseSquare(src);
    const start = app.fitSquare || base;
    const r = CS.autoFit(fctx, W, H, { x: start.x * k, y: start.y * k, size: start.size * k }, app.N);
    app.live.present = r.present; app.live.edge = r.edge;
    const sq = { x: r.square.x / k, y: r.square.y / k, size: r.square.size / k };
    // 手で置いた枠から離れすぎないようにする (±25%)
    const lim = base.size * 0.25;
    sq.x = Math.max(base.x - lim, Math.min(base.x + lim, sq.x)); sq.y = Math.max(base.y - lim, Math.min(base.y + lim, sq.y));
    sq.size = Math.max(base.size * 0.75, Math.min(base.size * 1.25, sq.size));
    const prev = app.fitSquare;
    app.fitSquare = prev ? { x: prev.x * 0.5 + sq.x * 0.5, y: prev.y * 0.5 + sq.y * 0.5, size: prev.size * 0.5 + sq.size * 0.5 } : sq;
  }
  // 表示上のソース矩形 (object-fit: contain)
  function displayRect(src) {
    const box = $('camera-box').getBoundingClientRect();
    const scale = Math.min(box.width / src.w, box.height / src.h);
    const w = src.w * scale, h = src.h * scale;
    return { x: (box.width - w) / 2, y: (box.height - h) / 2, scale, boxW: box.width, boxH: box.height };
  }
  // 解析用に縮小して取り込む (長辺 640px まで)。戻り値の ctx と倍率 k (作業座標 = ソース座標 × k)
  function drawSourceToWork(src) {
    const k = Math.min(1, 640 / Math.max(src.w, src.h));
    const w = Math.round(src.w * k), h = Math.round(src.h * k);
    if (work.width !== w || work.height !== h) { work.width = w; work.height = h; }
    const ctx = work.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(src.el, 0, 0, w, h);
    ctx.k = k;
    return ctx;
  }
  function scaled(sq, k) { return { x: sq.x * k, y: sq.y * k, size: sq.size * k }; }
  // 今のフレーム/写真から N×N の色を取る
  function sampleCurrent(src) {
    if (app.mode === 'live') { const wctx = drawSourceToWork(src); return CS.sampleGrid(wctx, scaled(squareIn(src), wctx.k), app.N); }
    return CS.sampleGrid(photoCanvas.getContext('2d', { willReadFrequently: true }), squareIn(src), app.N);
  }
  // 読み取り済みの面 + 今映っている面をまとめて分類 (ライブ表示と、読み取り済み面のラベル更新に使う)
  function liveLabels(samples, extraFaces) {
    const faces = {}; for (const f in app.samples) faces[f] = app.samples[f];
    const cur = currentFace();
    if (samples) faces[cur] = samples;
    if (extraFaces) for (const f in extraFaces) faces[f] = extraFaces[f];
    const r = CS.classifyPartial(faces, app.N, app.palette, { calibrated: !!app.calibrated[app.N] });
    return r.labels;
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
    if (app.scanPhase === 'iso') { drawIsoOverlay(ctx, src); return; }
    let labels = null, samples = null;
    const colorsPhase = app.scanPhase === 'colors';
    try {
      if (app.mode === 'live') updateFit(src);
      samples = sampleCurrent(src);
      app.lastSamples = samples;
      labels = (app.calibrating || colorsPhase) ? new Array(N * N).fill(currentFace()) : liveLabels(samples)[currentFace()];
      app.live.exposure = CS.exposureCheck(samples);
      if (colorsPhase && app.mode === 'live') {
        // 登録用の丸は映像の少し上寄り (下端に重ねる色見本と重ならないように)
        const wctx = drawSourceToWork(src);
        const ww = src.w * wctx.k, wh = src.h * wctx.k;
        const c = CS.sampleAt(wctx, ww / 2, wh * REG_Y, Math.min(ww, wh) * 0.045);
        // キューブが枠に入っていないとき (背景だけ) は登録しない
        if (app.live.present === false) { app.reg.window = []; app.reg.live = null; } else registerTick(c);
        renderSwatches();
      }
    } catch (e) { /* クロスオリジン等 */ }
    const sq = squareIn(src), dr = displayRect(src);
    const X = dr.x + sq.x * dr.scale, Y = dr.y + sq.y * dr.scale, S = sq.size * dr.scale;
    const cell = S / N;
    // 6 色の登録中: 枠の中央に「ここに合わせる」丸を描く
    if (colorsPhase) {
      const reg = app.reg;
      const vw = src.w * dr.scale, vh = src.h * dr.scale;
      const cx = dr.x + vw / 2, cy = dr.y + vh * REG_Y, rr = Math.min(vw, vh) * 0.07;
      ctx.beginPath(); ctx.arc(cx, cy, rr, 0, Math.PI * 2);
      ctx.strokeStyle = reg && reg.pending ? 'rgba(255,120,80,0.95)' : 'rgba(255,255,255,0.95)'; ctx.lineWidth = 3; ctx.stroke();
      if (reg && reg.idx >= 0) {
        ctx.fillStyle = 'rgba(0,0,0,0.55)'; const label = COLOR_NAMES[reg.idx] + ' をここに';
        ctx.font = 'bold 14px sans-serif'; ctx.textAlign = 'center';
        const tw = ctx.measureText(label).width + 12;
        roundRect(ctx, cx - tw / 2, cy - rr - 30, tw, 22, 6); ctx.fill();
        ctx.fillStyle = '#fff'; ctx.fillText(label, cx, cy - rr - 14);
        // 登録までの進み具合
        if (reg.window.length) { ctx.strokeStyle = 'rgba(80,220,120,0.9)'; ctx.lineWidth = 4; ctx.beginPath(); ctx.arc(cx, cy, rr + 5, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * Math.min(1, reg.window.length / REG_WINDOW)); ctx.stroke(); }
      }
      return;
    }
    // 認識した色をマスに重ねる (キャリブレーション中は実測色をそのまま)
    if (labels) {
      for (let r = 0; r < N; r++) for (let c = 0; c < N; c++) {
        const l = labels[r * N + c];
        ctx.fillStyle = (app.calibrating || colorsPhase) && samples ? `rgb(${samples[r * N + c].map(Math.round).join(',')})` : colorOfLabel(l);
        ctx.globalAlpha = 0.6;
        const pad = cell * 0.18;
        roundRect(ctx, X + c * cell + pad, Y + r * cell + pad, cell - 2 * pad, cell - 2 * pad, cell * 0.12); ctx.fill();
        ctx.globalAlpha = 1;
      }
    }
    // 枠
    const ready = app.live.stable >= STABLE_TICKS;
    ctx.strokeStyle = ready ? 'rgba(80,220,120,0.95)' : 'rgba(255,255,255,0.9)'; ctx.lineWidth = ready ? 4 : 2;
    ctx.strokeRect(X, Y, S, S);
    ctx.strokeStyle = 'rgba(255,255,255,0.45)'; ctx.lineWidth = 1;
    for (let i = 1; i < N; i++) { ctx.beginPath(); ctx.moveTo(X + i * cell, Y); ctx.lineTo(X + i * cell, Y + S); ctx.moveTo(X, Y + i * cell); ctx.lineTo(X + S, Y + i * cell); ctx.stroke(); }
    // 安定度 (自動読み取りまでの進み具合)
    if (app.mode === 'live' && app.autoCapture && app.live.stable > 0 && !ready) {
      ctx.strokeStyle = 'rgba(80,220,120,0.9)'; ctx.lineWidth = 4;
      ctx.beginPath(); ctx.moveTo(X, Y + S + 6); ctx.lineTo(X + S * Math.min(1, app.live.stable / STABLE_TICKS), Y + S + 6); ctx.stroke();
    }
    // 上側の目印
    ctx.fillStyle = 'rgba(255,255,255,0.85)'; ctx.font = '12px sans-serif'; ctx.textAlign = 'center';
    const f = currentFace();
    ctx.fillText('↑ ' + FACE_SHORT[UP_FOR[f]] + '面側', X + S / 2, Y - 6);
    // 明るさの注意
    const ex = app.live.exposure;
    const warn = ex && ex.bright > 0.3 ? '明るすぎます（反射・白飛び）。角度を変えるか照明から離してください' : ex && ex.dark > 0.3 ? '暗すぎます。明るい場所で読み取ってください' : '';
    const noCube = app.mode === 'live' && app.autoFit && app.live.present === false;
    const el = $('scan-warn'); el.textContent = warn || (noCube ? 'キューブの面を枠いっぱいに合わせてください' : ''); el.classList.toggle('hidden', !(warn || noCube));
    // 自動読み取りの判定 (キューブが枠に入っていないときは数えない)
    if (app.mode === 'live' && labels && samples && !colorsPhase) autoCaptureTick(labels, samples, !!warn || noCube);
  }
  // 六角形テンプレートの描画 (斜めから 2 枚モード)
  function drawIsoOverlay(ctx, src) {
    const N = app.N, dr = displayRect(src);
    const hex = isoHex(src);
    const P = pt => [dr.x + pt[0] * dr.scale, dr.y + pt[1] * dr.scale];
    let faces = null;
    try { faces = sampleIso(src); } catch (e) { /* ignore */ }
    let labels = null;
    if (faces) { try { labels = liveLabels(null, faces); } catch (e) { /* ignore */ } }
    ctx.lineWidth = 2; ctx.strokeStyle = 'rgba(255,255,255,0.9)';
    const outline = ['T', 'Ru', 'Rd', 'Bt', 'Ld', 'Lu'].map(k => P(hex[k]));
    ctx.beginPath(); outline.forEach((p, i) => i ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1])); ctx.closePath(); ctx.stroke();
    const C = P(hex.C);
    for (const k of ['T', 'Ld', 'Rd']) { const q = P(hex[k]); ctx.beginPath(); ctx.moveTo(C[0], C[1]); ctx.lineTo(q[0], q[1]); ctx.stroke(); }
    ctx.lineWidth = 1; ctx.strokeStyle = 'rgba(255,255,255,0.45)';
    for (const spec of CS.ISO_VIEWS[app.iso.idx].faces) {
      const cells = CS.isoCells(hex, spec, N);
      const o = hex[spec.o], ac = cells.ac, ar = cells.ar;
      for (let i = 1; i < N; i++) {
        let a = P([o[0] + ac[0] * i, o[1] + ac[1] * i]), b = P([o[0] + ac[0] * i + ar[0] * N, o[1] + ac[1] * i + ar[1] * N]);
        ctx.beginPath(); ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]); ctx.stroke();
        a = P([o[0] + ar[0] * i, o[1] + ar[1] * i]); b = P([o[0] + ar[0] * i + ac[0] * N, o[1] + ar[1] * i + ac[1] * N]);
        ctx.beginPath(); ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]); ctx.stroke();
      }
      const rad = Math.max(4, cells.size * dr.scale * 0.22);
      cells.points.forEach((pt, idx) => {
        const q = P(pt);
        if (labels && labels[spec.face]) {
          ctx.fillStyle = colorOfLabel(labels[spec.face][idx]); ctx.globalAlpha = 0.65;
          roundRect(ctx, q[0] - rad, q[1] - rad, rad * 2, rad * 2, rad * 0.3); ctx.fill(); ctx.globalAlpha = 1;
        }
      });
      // 面の記号
      const cen = P([o[0] + (ac[0] + ar[0]) * N / 2, o[1] + (ac[1] + ar[1]) * N / 2]);
      ctx.fillStyle = 'rgba(0,0,0,0.55)'; ctx.beginPath(); ctx.arc(cen[0], cen[1], 13, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#fff'; ctx.font = 'bold 14px sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText(CM.FACES[spec.face], cen[0], cen[1]);
      ctx.textBaseline = 'alphabetic';
    }
    $('scan-warn').classList.add('hidden');
  }
  // 3 面分を確定
  function captureIso() {
    const src = source(); if (!src) { toast('カメラ映像か写真が必要です'); return; }
    const faces = sampleIso(src);
    for (const f in faces) app.samples[f] = faces[f];
    const labels = liveLabels(null);
    for (const f in labels) app.scans[f] = labels[f];
    flash();
    if (app.iso.idx === 1) { app.iso.idx = 2; $('btn-capture').textContent = 'この写真を取り込む（2/2）'; updateScanUI(); }
    else finishScan();
  }
  function roundRect(ctx, x, y, w, h, r) {
    ctx.beginPath(); ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r); ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath();
  }

  // ---- 自動読み取り ----
  // 直近 WINDOW 回分の各マスの色が安定していたら (中央値からのずれが小さい) 読み取る。
  // 判定はラベルではなく実測色で行う (色名が境界でちらついても読み取れる)。
  // 読み取り後はキューブが動く (色が大きく変わる / いったん枠から外れる) まで次を読まない
  const WINDOW = 7, MAX_DEV = 28; // 120ms × 7 ≒ 0.85 秒
  const STABLE_TICKS = WINDOW;
  function medianSamples(frames) {
    return frames[0].map((_, i) => [0, 1, 2].map(k => { const v = frames.map(f => f[i][k]).sort((a, b) => a - b); return v[Math.floor(v.length / 2)]; }));
  }
  function autoCaptureTick(labels, samples, blocked) {
    const lv = app.live;
    if (!lv.window) lv.window = [];
    if (lv.cooldown > 0) { lv.cooldown--; lv.window = []; lv.stable = 0; return; }
    if (blocked) { lv.window = []; lv.stable = 0; return; }
    if (!lv.movedSince) {
      // 読み取った面と色が十分違う (別の面になった / いったん枠から外れた) まで、同じ面を二度読みしない
      lv.absent = lv.present === false ? (lv.absent || 0) + 1 : 0;
      if (lv.absent >= 3) lv.movedSince = true;
      else if (lv.capturedSamples) {
        let changed = 0;
        for (let i = 0; i < samples.length; i++) { const a = samples[i], b = lv.capturedSamples[i]; if (Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) > 60) changed++; }
        if (changed >= Math.max(2, Math.round(samples.length * 0.4))) lv.movedSince = true;
      } else lv.movedSince = true;
      if (!lv.movedSince) { lv.window = []; lv.stable = 0; return; }
    }
    lv.window.push(samples);
    if (lv.window.length > WINDOW) lv.window.shift();
    const med = medianSamples(lv.window);
    let maxDev = 0;
    for (const f of lv.window) for (let i = 0; i < med.length; i++) { const d = Math.hypot(f[i][0] - med[i][0], f[i][1] - med[i][1], f[i][2] - med[i][2]); if (d > maxDev) maxDev = d; }
    const full = lv.window.length >= WINDOW;
    lv.stable = !full ? lv.window.length - 1 : (maxDev <= MAX_DEV ? WINDOW : WINDOW - 1);
    if (!app.autoCapture || allScanned()) { lv.stable = Math.min(lv.stable, STABLE_TICKS - 1); return; }
    if (full && maxDev <= MAX_DEV) {
      // 先に状態を切り替えてから確定する (確定処理の中で再描画 → この関数が再び呼ばれるため)
      lv.capturedSamples = med; lv.movedSince = false; lv.stable = 0; lv.cooldown = 8; lv.window = []; lv.absent = 0;
      captureFace(med);
      if (navigator.vibrate) { try { navigator.vibrate(60); } catch (e) { /* ignore */ } }
      flash();
    }
  }
  function flash() {
    const el = $('camera-box'); el.classList.remove('flash'); void el.offsetWidth; el.classList.add('flash');
  }
  // 1 面を確定して次の面へ
  function captureFace(samples) {
    const N = app.N;
    const f = currentFace();
    app.samples[f] = samples;
    if (app.calibrating) {
      app.scans[f] = new Array(N * N).fill(f);
    } else {
      // 読み取り済みの面もまとめて分類し直す (面が増えるほど正確になる)
      const labels = liveLabels(null);
      for (const ff in labels) app.scans[ff] = labels[ff];
    }
    const next = SCAN_ORDER.findIndex(ff => !app.scans[ff]);
    if (next >= 0) app.faceIdx = next;
    updateScanUI();
    if (allScanned()) { if (app.mode === 'live') setTimeout(() => { if (allScanned() && app.view === 'scan') finishScan(); }, 600); else finishScan(); }
  }

  // 枠のドラッグ
  (function bindOverlayDrag() {
    let drag = null;
    overlay.addEventListener('pointerdown', e => { drag = { x: e.clientX, y: e.clientY }; overlay.setPointerCapture(e.pointerId); });
    overlay.addEventListener('pointermove', e => {
      if (!drag) return; const src = source(); if (!src) return;
      const dr = displayRect(src);
      if (app.scanPhase === 'iso') { app.iso.offset.x += (e.clientX - drag.x) / dr.scale; app.iso.offset.y += (e.clientY - drag.y) / dr.scale; }
      else { app.squareOffset.x += (e.clientX - drag.x) / dr.scale; app.squareOffset.y += (e.clientY - drag.y) / dr.scale; app.fitSquare = null; }
      drag = { x: e.clientX, y: e.clientY };
      drawOverlay();
    });
    const end = () => { drag = null; };
    overlay.addEventListener('pointerup', end); overlay.addEventListener('pointercancel', end);
    $('square-size').addEventListener('input', e => { if (app.scanPhase === 'iso') app.iso.w = 0.12 + (e.target.value / 100) * 0.33; else { app.squareFrac = e.target.value / 100; app.fitSquare = null; } drawOverlay(); });
    $('iso-k').addEventListener('input', e => { app.iso.k = e.target.value / 100; drawOverlay(); });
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
      app.squareOffset = { x: 0, y: 0 }; app.fitSquare = null;
      try { if (app.autoFit) { const src = { el: photoCanvas, w: photoCanvas.width, h: photoCanvas.height }; for (let i = 0; i < 3; i++) updateFit(src); } } catch (e) { /* ignore */ }
      if (feed) feed.stop();
      app.mode = 'photo';
      video.classList.add('hidden'); photoCanvas.classList.remove('hidden'); $('camera-msg').classList.add('hidden');
      URL.revokeObjectURL(url);
      // 写真を選んだら色の確認フェーズは省略 (読み取り後にまとめて判定する)
      if (app.scanPhase === 'colors') setScanPhase(app.scanMode);
      startPreview();
      toast(app.scanPhase === 'iso' ? '六角形の枠を 3 面に合わせて「この写真を取り込む」を押してください' : '枠を面に合わせて「この面を読み取る」を押してください');
    };
    img.onerror = () => toast('画像を読み込めませんでした');
    img.src = url;
    e.target.value = '';
  });

  $('btn-capture').addEventListener('click', () => {
    if (app.scanPhase === 'iso') {
      captureIso();
      if (app.mode === 'photo') { app.photoImage = null; photoCanvas.classList.add('hidden'); app.mode = 'none'; app.fitSquare = null; if (CS.CameraFeed.available() && feed) { feed.stop(); startCamera(); } else $('camera-msg').classList.remove('hidden'); }
      return;
    }
    const src = source();
    if (!src) { toast('カメラ映像か写真が必要です'); return; }
    const samples = sampleCurrent(src);
    app.live.capturedSamples = samples; app.live.movedSince = false; app.live.stable = 0; app.live.cooldown = 8; app.live.window = [];
    captureFace(samples);
    if (app.mode === 'photo') { // 写真モードでは次の写真を促す
      app.photoImage = null; photoCanvas.classList.add('hidden'); app.mode = 'none'; app.fitSquare = null;
      if (CS.CameraFeed.available() && feed) { feed.stop(); startCamera(); } else $('camera-msg').classList.remove('hidden');
    }
  });
  $('auto-capture').addEventListener('change', e => { app.autoCapture = e.target.checked; savePrefs(); });
  $('btn-redo-face').addEventListener('click', () => {
    const f = currentFace();
    delete app.scans[f]; delete app.samples[f];
    app.live.stable = 0; app.live.movedSince = true; app.live.cooldown = 4; app.live.window = [];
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
      app.ranked = res.ranked;
      app.fixed = null;
      // 実在しない状態なら、怪しいマスの入れ替えで直せるか試す
      if (Analysis.validate(N, res.labels).error) {
        const fx = Analysis.autoFix(N, res.labels, res.ranked, res.confidence);
        if (fx.changed.length) {
          for (const f of faces) app.scans[f] = fx.labels.slice(f * N * N, (f + 1) * N * N);
          app.fixed = fx.changed.map(c => c.index);
          setTimeout(() => toast(fx.error ? `${fx.changed.length} マスを修正しましたが、まだ合いません。点線のマスを確認してください。` : `${fx.changed.length} マスの色を自動で修正しました（点線のマス）。`, 4000), 300);
        }
      }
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
    $('hint-text').innerHTML = app.calibrating ? CALIB_HINT : (app.scanPhase === 'iso' ? ISO_HINTS[app.iso.idx] : HINTS[f]);
    // ヒント用 3D: 読み取った面は色付き、他はグレー
    const N = app.N; const st = new Uint8Array(6 * N * N).fill(255);
    for (const ff in app.scans) for (let i = 0; i < N * N; i++) st[ff * N * N + i] = app.scans[ff][i];
    if (hintR) { hintR.setBaseRot(window.Renderer.frontView(f, UP_FOR[f], true)); hintR.dimExcept = f; hintR.setState(st); }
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
            if (!app.scans[f]) return;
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
      b.classList.toggle('fixed', !!(editable && app.fixed && app.fixed.indexOf(f * N * N + i) >= 0));
    }
  }

  // ---- 確認 ----
  function showReview() {
    showView('review');
    $('btn-learn').classList.toggle('hidden', app.N === 4);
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
    if (app.view !== 'review') return;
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
  $('btn-autofix').addEventListener('click', () => {
    const N = app.N; const flat = labelsFlat();
    if (!Analysis.validate(N, flat).error) { toast('すでに正しい状態です'); return; }
    const fx = Analysis.autoFix(N, flat, app.ranked, app.confidence);
    if (!fx.changed.length) { toast('自動では直せませんでした。違うマスをタップして直してください。', 4000); return; }
    for (let f = 0; f < 6; f++) app.scans[f] = fx.labels.slice(f * N * N, (f + 1) * N * N);
    app.fixed = (app.fixed || []).concat(fx.changed.map(c => c.index));
    fillNet($('net-review'), app.scans, true); updateCounts();
    toast(fx.error ? `${fx.changed.length} マスを修正しましたが、まだ合いません。` : `${fx.changed.length} マスを修正しました。`, 3500);
  });
  $('btn-learn').addEventListener('click', () => {
    const N = app.N; const flat = [];
    for (let f = 0; f < 6; f++) { const sc = app.scans[f]; for (let i = 0; i < N * N; i++) flat.push(sc ? sc[i] : 9); }
    if (flat.some(v => v > 5)) { toast('先に 6 面すべての色をそろえてください'); return; }
    const v = Analysis.validate(N, Uint8Array.from(flat));
    if (v.error) { toast('実在しない状態です: ' + v.error, 4000); return; }
    location.href = 'learn/index.html#n=' + N + '&s=' + flat.join('') + '&p=' + app.palette.map(h => h.replace('#', '')).join(',');
  });
  $('btn-solve').addEventListener('click', () => {
    const N = app.N; const flat = labelsFlat();
    const v = Analysis.validate(N, flat);
    if (v.error) { toast(v.error, 4000); return; }
    learnPalette(flat);
    requestSolve(flat);
  });

  // 正しい状態として確定した読み取りから、このカメラでの各色の実測値を見本色として覚える (次回から精度が上がる)
  function learnPalette(flat) {
    const N = app.N;
    if (![0, 1, 2, 3, 4, 5].every(f => app.samples[f] && app.samples[f].length === N * N)) return;
    const sum = Array.from({ length: 6 }, () => [0, 0, 0, 0]);
    for (let f = 0; f < 6; f++) for (let i = 0; i < N * N; i++) { const l = flat[f * N * N + i], s = app.samples[f][i]; sum[l][0] += s[0]; sum[l][1] += s[1]; sum[l][2] += s[2]; sum[l][3]++; }
    if (sum.some(a => a[3] === 0)) return;
    const learned = sum.map(a => CS.rgbToHex([a[0] / a[3], a[1] / a[3], a[2] / a[3]]));
    const first = !app.calibrated[N];
    // 既に見本があるときは 7:3 で混ぜる (照明の違いで揺れすぎないように)
    app.palettes[N] = learned.map((h, l) => first ? h : mixHex(app.palettes[N][l], h, 0.3));
    app.calibrated[N] = true;
    savePrefs();
    if (first) toast('このキューブの色をカメラから覚えました。次回から認識しやすくなります。', 3500);
  }
  function mixHex(a, b, t) { const x = CS.hexToRgb(a), y = CS.hexToRgb(b); return CS.rgbToHex([0, 1, 2].map(k => x[k] * (1 - t) + y[k] * t)); }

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
  // アニメーション完了時: 手の番号を進め、表示状態を手順から計算し直して同期する
  // (連打などで途中終了した場合でも、3D の状態が手順とずれないようにする)
  function syncRenderer() { solveR.setState(stateAt(player.index)); }
  function stepForward(cb) {
    // 前の手がまだ動いていれば先に完了させる (完了時に index が進む)。その後で次の手を取る
    solveR.finishAnim();
    if (player.index >= player.moves.length) { pause(); return; }
    const mv = player.moves[player.index];
    solveR.animateMove(mv, moveDuration(), () => { player.index++; syncRenderer(); updatePlayerUI(); if (cb) cb(); });
    updatePlayerUI(mv);
  }
  function stepBack() {
    pause();
    solveR.finishAnim();
    if (player.index <= 0) return;
    const mv = player.moves[player.index - 1];
    const inv = { face: mv.face, layers: mv.layers, amount: (4 - mv.amount) % 4 };
    solveR.animateMove(inv, moveDuration() * 0.7, () => { player.index--; syncRenderer(); updatePlayerUI(); });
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
  function scrollListTo(el) {
    const box = $('phases');
    const top = el.getBoundingClientRect().top - box.getBoundingClientRect().top + box.scrollTop, bottom = top + el.offsetHeight;
    if (top < box.scrollTop + 8) box.scrollTop = Math.max(0, top - 8);
    else if (bottom > box.scrollTop + box.clientHeight - 8) box.scrollTop = bottom - box.clientHeight + 8;
  }
  // スマホ (縦並び) でキューブが画面から外れていたら、キューブが見える位置までページを戻す
  function keepCubeVisible() {
    const cv = $('solve-canvas');
    const r = cv.getBoundingClientRect();
    const topbar = document.querySelector('.topbar');
    const minY = (topbar ? topbar.getBoundingClientRect().bottom : 0) + 4;
    if (r.top >= minY && r.bottom <= window.innerHeight) return;
    const y = window.scrollY + r.top - minY;
    try { window.scrollTo({ top: Math.max(0, y), behavior: 'smooth' }); } catch (e) { window.scrollTo(0, Math.max(0, y)); }
  }
  function updatePlayerUI(animatingMove) {
    const total = player.moves.length;
    const i = player.index;
    $('progress-text').textContent = Math.min(i + (animatingMove ? 1 : 0), total) + ' / ' + total;
    $('progress-bar').style.width = (total ? (i / total) * 100 : 100) + '%';
    const cur = animatingMove || player.moves[i];
    if (cur) { $('now-move').textContent = CM.moveName(cur); $('now-desc').textContent = describeMove(cur) + (animatingMove ? '' : '（次の手）'); }
    else if (total) {
      const done = CM.isSolved(stateAt(total), app.N);
      $('now-move').textContent = done ? '✓' : '!';
      $('now-desc').textContent = done ? '完成です！' : '表示がずれています。「最初へ」で戻してからやり直してください。';
    }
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
    // 手順リストの中だけをスクロールする (scrollIntoView はページ全体も動かしてしまい、スマホでキューブが画面外に出るため)
    if (curEl) scrollListTo(curEl);
    keepCubeVisible();
    $('btn-prev').disabled = i <= 0; $('btn-first').disabled = i <= 0;
    $('btn-next').disabled = i >= total;
  }
  $('btn-play').addEventListener('click', () => { if (player.playing) pause(); else play(); });
  $('btn-next').addEventListener('click', () => { pause(); stepForward(); });
  $('btn-prev').addEventListener('click', () => stepBack());
  $('btn-first').addEventListener('click', () => jumpTo(0));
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
  window.__dbg = { player, stateAt, get solveR() { return solveR; } }; window.__app = app; app.__cur = currentFace; // デバッグ/テスト用
  const hot = window.claude && window.claude.hot;
  if (hot && hot.snapshot) hot.snapshot(() => ({ N: app.N, scans: allScanned() ? app.scans : null, palettes: app.palettes, calibrated: app.calibrated }));
  if (hot && hot.ready) hot.ready(d => boot(d || {})); else boot({});
})();
