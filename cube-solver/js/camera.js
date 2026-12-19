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
  // palette: 6 色の hex (ラベル 0..5 の見本色: 白 赤 緑 黄 橙 青)
  // 方針: 「各色ちょうど N² 枚」という制約を強く使う。
  //   1) 彩度/明度 比が低い順に N² 枚を白とする
  //   2) 残りを色相の円環順に並べ、N² 枚ずつ 5 ブロックに切る (切る位置はブロック内のばらつきが最小になる所)
  //   3) 見本色の色相の並び順 (赤→橙→黄→緑→青) に合わせてブロックに名前を付ける
  //   4) 色相・明度・彩度の距離で枚数を保ったまま数回の再割り当てを行い境界を整える
  function hueOf(lab) { let h = Math.atan2(lab[2], lab[1]) * 180 / Math.PI; if (h < 0) h += 360; return h; }
  function chromaOf(lab) { return Math.hypot(lab[1], lab[2]); }
  function hueDiff(a, b) { let d = Math.abs(a - b) % 360; return d > 180 ? 360 - d : d; }
  function circMean(hues) {
    let x = 0, y = 0;
    for (const h of hues) { x += Math.cos(h * Math.PI / 180); y += Math.sin(h * Math.PI / 180); }
    let m = Math.atan2(y, x) * 180 / Math.PI; if (m < 0) m += 360; return m;
  }
  // 色付きステッカー同士の距離 (色相を主、明度と彩度を従)
  function featDist(f, c) { // f, c: {h, L, C}
    const dh = hueDiff(f.h, c.h);
    return Math.sqrt(dh * dh + Math.pow((f.L - c.L) * 0.8, 2) + Math.pow((f.C - c.C) * 0.6, 2));
  }

  // 色かぶり補正 (チャンネルごとの倍率)。strength 0..1 で効きを調整
  function applyGain(samples, gain, strength) {
    const avg = (gain[0] + gain[1] + gain[2]) / 3;
    const g = gain.map(v => Math.pow(v / avg, strength));
    return samples.map(s => [Math.min(255, s[0] * g[0]), Math.min(255, s[1] * g[1]), Math.min(255, s[2] * g[2])]);
  }
  // 6 色が N² 枚ずつあるので、全サンプルの平均色は本来「見本 6 色の平均」に近いはず (グレーワールド法の応用)
  function gainFromAll(samples, palette) {
    const mean = [0, 0, 0], target = [0, 0, 0];
    for (const s of samples) { mean[0] += s[0]; mean[1] += s[1]; mean[2] += s[2]; }
    for (const h of palette) { const c = hexToRgb(h); target[0] += c[0]; target[1] += c[1]; target[2] += c[2]; }
    return [0, 1, 2].map(k => Math.max(0.6, Math.min(1.7, (target[k] / palette.length) / Math.max(1, mean[k] / samples.length))));
  }
  // 白と判定したステッカーが無彩色になるような倍率
  function gainFromWhite(samples, whiteIdx) {
    const mean = [0, 0, 0];
    for (const i of whiteIdx) { mean[0] += samples[i][0]; mean[1] += samples[i][1]; mean[2] += samples[i][2]; }
    const m = mean.map(v => v / whiteIdx.length);
    const avg = (m[0] + m[1] + m[2]) / 3;
    return m.map(v => Math.max(0.6, Math.min(1.7, avg / Math.max(1, v))));
  }

  // 「各色ちょうど per 枚」の制約付きで 6 色に分ける本体。labels (0..5) を返す
  // opts.fixed: {index: label} あらかじめラベルが決まっている枚 (3×3 のセンターなど)
  // opts.seeds: [lab×6] 各ラベルの初期中心 (キャリブレーション済みの見本色やセンター色)。無ければ色相順の分割から始める
  function partition(labs, per, palette, opts) {
    opts = opts || {};
    const fixed = opts.fixed || {};
    const n = labs.length;
    const labels = new Array(n).fill(-1);
    const feats = labs.map(l => ({ h: hueOf(l), L: l[0], C: chromaOf(l) }));
    const COLORS = [1, 2, 3, 4, 5];
    // 1) 白: 彩度/明度 比が低い順に per 枚 (固定分は優先)
    const sat = labs.map(l => chromaOf(l) / Math.max(l[0], 20));
    const bySat = labs.map((_, i) => i).filter(i => !(i in fixed)).sort((a, b) => sat[a] - sat[b]);
    let whiteNeed = per;
    for (const i in fixed) { labels[i] = fixed[i]; if (fixed[i] === 0) whiteNeed--; }
    for (const i of bySat.slice(0, whiteNeed)) labels[i] = 0;
    const colored = bySat.slice(whiteNeed); // 再割り当ての対象 (固定分は含まない)
    const fixedColored = Object.keys(fixed).map(Number).filter(i => fixed[i] !== 0);
    const allColored = colored.concat(fixedColored);
    if (opts.seeds) {
      // 初期中心から枚数制約付きで割り当て
      const seedFeat = opts.seeds.map(l => ({ h: hueOf(l), L: l[0], C: chromaOf(l) }));
      const count = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 };
      for (const i of fixedColored) count[fixed[i]]++;
      // 近い順 (最良と次善の差が大きい枚を先に確定)
      const order = colored.slice().sort((a, b) => {
        const da = COLORS.map(l => featDist(feats[a], seedFeat[l])).sort((x, y) => x - y);
        const db = COLORS.map(l => featDist(feats[b], seedFeat[l])).sort((x, y) => x - y);
        return (db[1] - db[0]) - (da[1] - da[0]);
      });
      for (const i of order) {
        let best = -1, bd = Infinity;
        for (const l of COLORS) { if (count[l] >= per) continue; const d = featDist(feats[i], seedFeat[l]); if (d < bd) { bd = d; best = l; } }
        labels[i] = best; count[best]++;
      }
    } else {
      partitionByHue(colored, feats, per, palette, labels);
    }
    // 4) 色相・明度・彩度で、枚数を保ったまま再割り当てを繰り返す (balanced k-means)
    const centerOf = l => {
      const idx = allColored.filter(i => labels[i] === l);
      if (!idx.length) return { h: 0, L: 50, C: 30 };
      return { h: circMean(idx.map(i => feats[i].h)), L: idx.reduce((t, i) => t + feats[i].L, 0) / idx.length, C: idx.reduce((t, i) => t + feats[i].C, 0) / idx.length };
    };
    for (let iter = 0; iter < 12; iter++) {
      const centers = {};
      for (const l of COLORS) centers[l] = centerOf(l);
      const assign = {}, count = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 };
      for (const i of fixedColored) count[fixed[i]]++;
      for (const i of colored) {
        let best = 1, bd = Infinity;
        for (const l of COLORS) { const d = featDist(feats[i], centers[l]); if (d < bd) { bd = d; best = l; } }
        assign[i] = best; count[best]++;
      }
      for (let guard = 0; guard < 600; guard++) {
        const over = COLORS.find(l => count[l] > per);
        if (!over) break;
        let bi = -1, bl = -1, bc = Infinity;
        for (const i of colored) {
          if (assign[i] !== over) continue;
          const cur = featDist(feats[i], centers[over]);
          for (const l of COLORS) {
            if (count[l] >= per) continue;
            const c = featDist(feats[i], centers[l]) - cur;
            if (c < bc) { bc = c; bi = i; bl = l; }
          }
        }
        if (bi < 0) break;
        count[over]--; count[bl]++; assign[bi] = bl;
      }
      let changed = 0;
      for (const i of colored) if (labels[i] !== assign[i]) { labels[i] = assign[i]; changed++; }
      if (!changed) break;
    }
    // 確信度: 2 番目に近い中心との差
    const centers = {};
    for (const l of COLORS) centers[l] = centerOf(l);
    let cost = 0;
    for (const i of allColored) cost += featDist(feats[i], centers[labels[i]]);
    const minColoredSat = Math.min(...allColored.map(j => sat[j]));
    const confidence = labs.map((l, i) => {
      if (i in fixed) return 1;
      if (labels[i] === 0) return Math.max(0, Math.min(1, (minColoredSat - sat[i]) / Math.max(1e-6, minColoredSat)));
      const d0 = featDist(feats[i], centers[labels[i]]);
      let d1 = Infinity;
      for (const k of COLORS) if (k !== labels[i]) d1 = Math.min(d1, featDist(feats[i], centers[k]));
      return d1 <= 0 ? 0 : Math.max(0, Math.min(1, (d1 - d0) / d1));
    });
    return { labels, confidence, cost };
  }

  // 色相の円環順に並べて per 枚ずつ 5 ブロックに切り、見本色の色相順で名前を付ける (初期分割)
  function partitionByHue(colored, feats, per, palette, labels) {
    const COLORS = [1, 2, 3, 4, 5];
    colored.sort((a, b) => feats[a].h - feats[b].h);
    const M = colored.length;
    let bestOff = 0, bestCost = Infinity;
    for (let off = 0; off < per; off++) {
      let cost = 0;
      for (let b = 0; b < 5; b++) {
        const hs = [];
        for (let k = 0; k < per; k++) hs.push(feats[colored[(off + b * per + k) % M]].h);
        const m = circMean(hs);
        for (const h of hs) { const d = hueDiff(h, m); cost += d * d; }
      }
      if (cost < bestCost) { bestCost = cost; bestOff = off; }
    }
    const blocks = [];
    for (let b = 0; b < 5; b++) {
      const idx = [];
      for (let k = 0; k < per; k++) idx.push(colored[(bestOff + b * per + k) % M]);
      blocks.push(idx);
    }
    const palLab = palette.map(h => rgbToLab(hexToRgb(h)));
    const colorLabels = COLORS.slice().sort((a, b) => hueOf(palLab[a]) - hueOf(palLab[b]));
    let bestRot = 0, bestNameCost = Infinity;
    for (let rot = 0; rot < 5; rot++) {
      let cost = 0;
      for (let b = 0; b < 5; b++) {
        const m = circMean(blocks[b].map(i => feats[i].h));
        cost += hueDiff(m, hueOf(palLab[colorLabels[(b + rot) % 5]]));
      }
      if (cost < bestNameCost) { bestNameCost = cost; bestRot = rot; }
    }
    for (let b = 0; b < 5; b++) for (const i of blocks[b]) labels[i] = colorLabels[(b + bestRot) % 5];
  }

  // 6 色を 6 ラベルに 1 対 1 で割り当てる (全 720 通りから総距離最小)
  function bestPermutation(labs, refLabs) {
    let best = null, bestCost = Infinity;
    const perm = [0, 1, 2, 3, 4, 5];
    const rec = (k, cost) => {
      if (cost >= bestCost) return;
      if (k === 6) { bestCost = cost; best = perm.slice(); return; }
      for (let j = k; j < 6; j++) {
        [perm[k], perm[j]] = [perm[j], perm[k]];
        rec(k + 1, cost + labDist(labs[k], refLabs[perm[k]]));
        [perm[k], perm[j]] = [perm[j], perm[k]];
      }
    };
    rec(0, 0);
    return best; // best[k] = labs[k] に付けるラベル
  }

  // samples: [[r,g,b],...]  (6 面 × N² 枚, 面の順 U R F D L B)
  // palette: 6 色の hex (ラベル 0..5 の見本色: 白 赤 緑 黄 橙 青)
  // 2 パス: 1) 全体平均で軽く色かぶりを補正して分類 → 2) 白と判定した枚の色で補正し直して再分類
  // 初期中心ありの分割と色相順の分割の両方を試し、まとまりの良い方を採る
  function bestPartition(labs, per, palette, seedOpts) {
    const a = partition(labs, per, palette, {});
    if (!seedOpts || !seedOpts.seeds) return a;
    if (seedOpts.fixed) {
      // 3×3: 色相順の分割でセンター 6 枚が全部違う色になっていればそれを採る。そうでなければセンターを基準にやり直す
      const seen = new Set();
      for (const i in seedOpts.fixed) seen.add(a.labels[i]);
      if (seen.size === 6) return a;
    }
    const b = partition(labs, per, palette, seedOpts);
    return seedOpts.fixed ? b : (b.cost <= a.cost ? b : a);
  }

  // opts.calibrated: palette がこのカメラで登録した見本色なら true (見本色を初期中心に使う)
  function classify(samples, N, palette, opts) {
    opts = (opts && typeof opts === 'object') ? opts : {};
    const per = N * N;
    const palLab = palette.map(h => rgbToLab(hexToRgb(h)));
    const seedsFor = labs => {
      if (N === 3) {
        // センターは面ごとに 1 枚ずつ異なる色なので、見本色と 1 対 1 に対応付けて初期中心と固定ラベルにする
        const cIdx = [0, 1, 2, 3, 4, 5].map(f => f * 9 + 4);
        const perm = bestPermutation(cIdx.map(i => labs[i]), palLab);
        const fixed = {}, seeds = new Array(6);
        cIdx.forEach((i, k) => { fixed[i] = perm[k]; seeds[perm[k]] = labs[i]; });
        return opts.fixCenters ? { fixed, seeds } : { seeds };
      }
      if (opts.calibrated) return { seeds: palLab };
      return {};
    };
    const s1 = applyGain(samples, gainFromAll(samples, palette), 0.5);
    const labs1 = s1.map(rgbToLab);
    const r1 = bestPartition(labs1, per, palette, seedsFor(labs1));
    const whiteIdx = r1.labels.map((l, i) => l === 0 ? i : -1).filter(i => i >= 0);
    const gain = gainFromWhite(samples, whiteIdx);
    const s2 = applyGain(samples, gain, 1.0);
    const labs2 = s2.map(rgbToLab);
    const r2 = bestPartition(labs2, per, palette, seedsFor(labs2));
    const measured = new Array(6);
    for (let l = 0; l < 6; l++) {
      const idx = r2.labels.map((v, i) => v === l ? i : -1).filter(i => i >= 0);
      const m = [0, 0, 0];
      for (const i of idx) { m[0] += labs2[i][0]; m[1] += labs2[i][1]; m[2] += labs2[i][2]; }
      measured[l] = labToRgbApprox(m.map(v => v / Math.max(1, idx.length)));
    }
    return { labels: r2.labels, measured, confidence: r2.confidence, gain };
  }

  // キャリブレーション: 揃ったキューブの各面 (N² 枚ずつ) の色から見本 6 色を作る。
  // faceSamples: [[rgb×N²]×6]。戻り値は見本色 hex 6 つ (ラベル順 白赤緑黄橙青 に名前を合わせる)
  function calibrate(faceSamples, namePalette) {
    const med = faceSamples.map(ss => [0, 1, 2].map(k => { const v = ss.map(s => s[k]).sort((a, b) => a - b); return v[Math.floor(v.length / 2)]; }));
    const perm = bestPermutation(med.map(rgbToLab), namePalette.map(h => rgbToLab(hexToRgb(h))));
    const out = new Array(6);
    med.forEach((c, k) => { out[perm[k]] = rgbToHex(c); });
    return out;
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

  root.ColorScan = { rgbToLab, labDist, hexToRgb, rgbToHex, sampleGrid, classify, calibrate, nearestLabels, CameraFeed };
})(typeof self !== 'undefined' ? self : globalThis);
