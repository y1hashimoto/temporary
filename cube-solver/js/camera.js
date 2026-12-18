/*
 * camera.js - カメラ映像 / 写真からステッカーの色を読み取る
 */
(function (root) {
  'use strict';

  // ---- 色空間 ----
  function srgbToLinear(c) { c /= 255; return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4); }
  function rgbToLab(rgb) {
    const r = srgbToLinear(rgb[0]), g = srgbToLinear(rgb[1]), b = srgbToLinear(rgb[2]);
    let x = (r * 0.4124 + g * 0.3576 + b * 0.1805) / 0.95047;
    let y = (r * 0.2126 + g * 0.7152 + b * 0.0722) / 1.0;
    let z = (r * 0.0193 + g * 0.1192 + b * 0.9505) / 1.08883;
    const f = t => t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116;
    x = f(x); y = f(y); z = f(z);
    return [116 * y - 16, 500 * (x - y), 200 * (y - z)];
  }
  function labDist(a, b) {
    // 明度の差は少し弱める (照明ムラに強くする)
    const dl = (a[0] - b[0]) * 0.6, da = a[1] - b[1], db = a[2] - b[2];
    return Math.sqrt(dl * dl + da * da + db * db);
  }
  function hexToRgb(hex) {
    const c = hex.replace('#', '');
    const n = parseInt(c.length === 3 ? c.split('').map(x => x + x).join('') : c, 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  }
  function rgbToHex(rgb) { return '#' + rgb.map(v => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join(''); }

  // ---- 画像からグリッドをサンプリング ----
  // ctx: 描画済みの canvas context, square: {x,y,size} (canvas 座標), N: 分割数
  function sampleGrid(ctx, square, N) {
    const out = [];
    const cell = square.size / N;
    const r = cell * 0.22; // 中央 44% を平均
    for (let row = 0; row < N; row++) {
      for (let col = 0; col < N; col++) {
        const cxp = square.x + (col + 0.5) * cell, cyp = square.y + (row + 0.5) * cell;
        const x0 = Math.max(0, Math.round(cxp - r)), y0 = Math.max(0, Math.round(cyp - r));
        const w = Math.max(1, Math.round(2 * r)), h = Math.max(1, Math.round(2 * r));
        const data = ctx.getImageData(x0, y0, w, h).data;
        // 中央値に近い色を取る (ハイライトや影の影響を減らす): 各チャンネルの中央値
        const rs = [], gs = [], bs = [];
        for (let i = 0; i < data.length; i += 4) { rs.push(data[i]); gs.push(data[i + 1]); bs.push(data[i + 2]); }
        rs.sort((a, b) => a - b); gs.sort((a, b) => a - b); bs.sort((a, b) => a - b);
        const m = Math.floor(rs.length / 2);
        out.push([rs[m], gs[m], bs[m]]);
      }
    }
    return out;
  }

  // ---- 分類 ----
  // samples: [[r,g,b],...]  (6 面 × N² 枚, 面の順 U R F D L B)
  // palette: 6 色の hex (ラベル 0..5 の見本色)
  // mode: 'centers' (3×3: 各面中央をその面の代表色にする) / 'cluster'
  function classify(samples, N, palette, mode) {
    const labs = samples.map(rgbToLab);
    const K = 6, per = N * N;
    let centers;
    if (mode === 'centers' && N % 2 === 1) {
      centers = [];
      const mid = Math.floor(N / 2) * N + Math.floor(N / 2);
      for (let f = 0; f < 6; f++) centers.push(labs[f * per + mid].slice());
    } else {
      // k-means++ 風の初期化 → k-means
      centers = kmeansInit(labs, K);
    }
    let assign = new Array(labs.length).fill(0);
    for (let iter = 0; iter < 12; iter++) {
      // 割り当て
      for (let i = 0; i < labs.length; i++) {
        let best = 0, bd = Infinity;
        for (let k = 0; k < K; k++) { const d = labDist(labs[i], centers[k]); if (d < bd) { bd = d; best = k; } }
        assign[i] = best;
      }
      if (mode === 'centers') break; // 3×3 は中央色固定
      // 更新
      const sum = Array.from({ length: K }, () => [0, 0, 0, 0]);
      for (let i = 0; i < labs.length; i++) { const s = sum[assign[i]]; s[0] += labs[i][0]; s[1] += labs[i][1]; s[2] += labs[i][2]; s[3]++; }
      let moved = 0;
      for (let k = 0; k < K; k++) if (sum[k][3] > 0) {
        const nc = [sum[k][0] / sum[k][3], sum[k][1] / sum[k][3], sum[k][2] / sum[k][3]];
        if (labDist(nc, centers[k]) > 0.01) moved++;
        centers[k] = nc;
      }
      if (!moved) break;
    }
    // 枚数を N² ずつに均す
    assign = balance(labs, centers, assign, per);
    // クラスタ → パレットのラベル対応 (3×3 の centers モードでは k = 面番号 なのでそのまま)
    let labelOfCluster;
    if (mode === 'centers' && N % 2 === 1) {
      labelOfCluster = [0, 1, 2, 3, 4, 5];
    } else {
      labelOfCluster = matchToPalette(centers, palette);
    }
    const labels = assign.map(k => labelOfCluster[k]);
    // 各ラベルの実測の代表色 (再スキャン時の参照用)
    const measured = new Array(6);
    for (let k = 0; k < K; k++) {
      const l = labelOfCluster[k];
      measured[l] = labToRgbApprox(centers[k]);
    }
    return { labels, measured, confidence: confidences(labs, centers, assign) };
  }

  function kmeansInit(labs, K) {
    // 最初は最も明るく彩度の低いもの (白)、以降は最遠点
    let first = 0, bestScore = -Infinity;
    for (let i = 0; i < labs.length; i++) { const s = labs[i][0] - Math.hypot(labs[i][1], labs[i][2]); if (s > bestScore) { bestScore = s; first = i; } }
    const centers = [labs[first].slice()];
    while (centers.length < K) {
      let far = 0, fd = -1;
      for (let i = 0; i < labs.length; i++) {
        let d = Infinity;
        for (const c of centers) d = Math.min(d, labDist(labs[i], c));
        if (d > fd) { fd = d; far = i; }
      }
      centers.push(labs[far].slice());
    }
    return centers;
  }

  function balance(labs, centers, assign, per) {
    const K = centers.length;
    assign = assign.slice();
    const count = new Array(K).fill(0);
    for (const a of assign) count[a]++;
    for (let guard = 0; guard < 500; guard++) {
      const over = count.findIndex(c => c > per);
      if (over < 0) break;
      // over クラスタの要素のうち、不足クラスタへ移す追加コストが最小のもの
      let bi = -1, bk = -1, bcost = Infinity;
      for (let i = 0; i < labs.length; i++) {
        if (assign[i] !== over) continue;
        const cur = labDist(labs[i], centers[over]);
        for (let k = 0; k < K; k++) {
          if (count[k] >= per) continue;
          const c = labDist(labs[i], centers[k]) - cur;
          if (c < bcost) { bcost = c; bi = i; bk = k; }
        }
      }
      if (bi < 0) break;
      assign[bi] = bk; count[over]--; count[bk]++;
    }
    return assign;
  }

  function matchToPalette(centers, palette) {
    const pl = palette.map(h => rgbToLab(hexToRgb(h)));
    // 6! = 720 通りを総当たり
    const perms = [];
    (function rec(cur, used) {
      if (cur.length === 6) { perms.push(cur.slice()); return; }
      for (let i = 0; i < 6; i++) if (!used[i]) { used[i] = true; cur.push(i); rec(cur, used); cur.pop(); used[i] = false; }
    })([], []);
    let best = null, bd = Infinity;
    for (const p of perms) {
      let d = 0;
      for (let k = 0; k < 6; k++) d += labDist(centers[k], pl[p[k]]);
      if (d < bd) { bd = d; best = p; }
    }
    return best;
  }

  function labToRgbApprox(lab) {
    const [L, a, b] = lab;
    let y = (L + 16) / 116, x = a / 500 + y, z = y - b / 200;
    const finv = t => t > 0.2069 ? t * t * t : (t - 16 / 116) / 7.787;
    x = finv(x) * 0.95047; y = finv(y); z = finv(z) * 1.08883;
    let r = x * 3.2406 + y * -1.5372 + z * -0.4986;
    let g = x * -0.9689 + y * 1.8758 + z * 0.0415;
    let bb = x * 0.0557 + y * -0.2040 + z * 1.0570;
    const gam = c => { c = Math.max(0, Math.min(1, c)); return c <= 0.0031308 ? 12.92 * c : 1.055 * Math.pow(c, 1 / 2.4) - 0.055; };
    return rgbToHex([gam(r) * 255, gam(g) * 255, gam(bb) * 255]);
  }

  function confidences(labs, centers, assign) {
    return labs.map((l, i) => {
      const d0 = labDist(l, centers[assign[i]]);
      let d1 = Infinity;
      for (let k = 0; k < centers.length; k++) if (k !== assign[i]) d1 = Math.min(d1, labDist(l, centers[k]));
      return d1 <= 0 ? 0 : Math.max(0, Math.min(1, (d1 - d0) / d1));
    });
  }

  // 1 面分のライブプレビュー用: パレット(または実測色)に最も近いラベル
  function nearestLabels(samples, refHex) {
    const refs = refHex.map(h => rgbToLab(hexToRgb(h)));
    return samples.map(s => {
      const l = rgbToLab(s);
      let best = 0, bd = Infinity;
      refs.forEach((r, k) => { const d = labDist(l, r); if (d < bd) { bd = d; best = k; } });
      return best;
    });
  }

  // ---- カメラ制御 ----
  function CameraFeed(video) {
    this.video = video; this.stream = null;
  }
  CameraFeed.available = function () { return !!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia); };
  CameraFeed.prototype.start = async function (deviceId) {
    if (this.stream && !deviceId) return true;
    this.stop();
    const video = deviceId ? { deviceId: { exact: deviceId }, width: { ideal: 1280 }, height: { ideal: 720 } }
      : { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } };
    this.stream = await navigator.mediaDevices.getUserMedia({ video, audio: false });
    this.deviceId = deviceId || (this.stream.getVideoTracks()[0].getSettings().deviceId || null);
    this.video.srcObject = this.stream;
    this.video.setAttribute('playsinline', '');
    await this.video.play();
    return true;
  };
  // 利用できるカメラ一覧 (権限取得後に呼ぶとラベルも得られる)
  CameraFeed.listCameras = async function () {
    if (!navigator.mediaDevices || !navigator.mediaDevices.enumerateDevices) return [];
    const devs = await navigator.mediaDevices.enumerateDevices();
    return devs.filter(d => d.kind === 'videoinput');
  };
  CameraFeed.prototype.stop = function () {
    if (this.stream) { for (const t of this.stream.getTracks()) t.stop(); this.stream = null; }
    this.video.srcObject = null;
  };

  root.ColorScan = { rgbToLab, labDist, hexToRgb, rgbToHex, sampleGrid, classify, nearestLabels, CameraFeed };
})(typeof self !== 'undefined' ? self : globalThis);
