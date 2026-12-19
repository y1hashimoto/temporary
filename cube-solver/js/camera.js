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
  // opts.partial: true なら「各色 per 枚以下」(読み取り途中の面だけを分類するとき)。false なら「ちょうど per 枚」
  function partition(labs, per, palette, opts) {
    opts = opts || {};
    const fixed = opts.fixed || {};
    const partial = !!opts.partial;
    const n = labs.length;
    const labels = new Array(n).fill(-1);
    const feats = labs.map(l => ({ h: hueOf(l), L: l[0], C: chromaOf(l) }));
    const COLORS = [1, 2, 3, 4, 5];
    // 1) 白: 彩度/明度 比が低い順に per 枚 (固定分は優先)。途中読み取りでは閾値未満のものだけ
    const sat = labs.map(l => chromaOf(l) / Math.max(l[0], 20));
    const bySat = labs.map((_, i) => i).filter(i => !(i in fixed)).sort((a, b) => sat[a] - sat[b]);
    let whiteNeed = per;
    for (const i in fixed) { labels[i] = fixed[i]; if (fixed[i] === 0) whiteNeed--; }
    if (partial) {
      let whiteThr = 0.35;
      if (opts.seeds && opts.seeds[0]) whiteThr = Math.max(whiteThr, 1.6 * chromaOf(opts.seeds[0]) / Math.max(opts.seeds[0][0], 20));
      whiteNeed = Math.min(whiteNeed, bySat.filter(i => sat[i] < whiteThr).length);
    }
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
    const seedFeats = opts.seeds ? opts.seeds.map(l => l ? { h: hueOf(l), L: l[0], C: chromaOf(l) } : null) : null;
    const centerOf = l => {
      const idx = allColored.filter(i => labels[i] === l);
      const seed = seedFeats && seedFeats[l];
      if (!idx.length) return seed || { h: 0, L: 50, C: 30 };
      const m = { h: circMean(idx.map(i => feats[i].h)), L: idx.reduce((t, i) => t + feats[i].L, 0) / idx.length, C: idx.reduce((t, i) => t + feats[i].C, 0) / idx.length };
      if (!partial || !seed) return m;
      // 途中読み取りでは枚数が少ないので、初期中心 (見本色) と実測の平均を枚数に応じて混ぜる
      const w = 2 / (2 + idx.length);
      return { h: circMean([seed.h, seed.h, m.h, m.h].slice(0, 2).concat(new Array(Math.round(idx.length)).fill(m.h))), L: seed.L * w + m.L * (1 - w), C: seed.C * w + m.C * (1 - w) };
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
    // 各マスの候補順 (近い順)。自動修正の候補に使う
    const ranked = labs.map((l, i) => {
      const order = COLORS.slice().sort((a, b) => featDist(feats[i], centers[a]) - featDist(feats[i], centers[b]));
      return labels[i] === 0 ? [0].concat(order) : (sat[i] < Math.max(0.5, minColoredSat * 1.3) ? order.slice(0, 1).concat([0], order.slice(1)) : order.concat([0]));
    });
    return { labels, confidence, cost, ranked };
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
    // labs (k 個, k<=6) に互いに異なるラベル 0..5 を付け、総距離を最小にする
    const k = labs.length;
    let best = null, bestCost = Infinity;
    const used = new Array(6).fill(false), cur = new Array(k);
    const rec = (i, cost) => {
      if (cost >= bestCost) return;
      if (i === k) { bestCost = cost; best = cur.slice(); return; }
      for (let l = 0; l < 6; l++) {
        if (used[l]) continue;
        used[l] = true; cur[i] = l;
        rec(i + 1, cost + labDist(labs[i], refLabs[l]));
        used[l] = false;
      }
    };
    rec(0, 0);
    return best; // best[i] = labs[i] に付けるラベル
  }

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
    return { labels: r2.labels, measured, confidence: r2.confidence, ranked: r2.ranked, gain };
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

  // 読み取り途中の分類 (ライブ表示用)。faces: {face: [rgb×N²]} (読み取り済み + 今映っている面)
  // 戻り値 {labels: {face: [...]}, gain}
  function classifyPartial(faces, N, palette, opts) {
    opts = opts || {};
    const per = N * N;
    const keys = Object.keys(faces).map(Number);
    const all = [], owner = [];
    for (const f of keys) for (const s of faces[f]) { all.push(s); owner.push(f); }
    if (!all.length) return { labels: {}, gain: [1, 1, 1] };
    // 枚数が少ないうちはグレーワールド補正を弱める
    const strength = 0.5 * Math.min(1, all.length / (6 * per));
    const gain = gainFromAll(all, palette);
    const labs = applyGain(all, gain, strength).map(rgbToLab);
    const palLab = palette.map(h => rgbToLab(hexToRgb(h)));
    const seeds = palLab.slice();
    const fixed = {};
    if (N === 3) {
      // 読み取り済みの面のセンターは互いに違う色: 見本色に 1 対 1 で対応付けて初期中心にする
      const cIdx = [];
      keys.forEach((f, k) => cIdx.push(k * 9 + 4));
      const perm = bestPermutation(cIdx.map(i => labs[i]), palLab);
      cIdx.forEach((i, k) => { fixed[i] = perm[k]; seeds[perm[k]] = labs[i]; });
    }
    const r = partition(labs, per, palette, { partial: true, seeds, fixed });
    const out = {};
    keys.forEach((f, k) => { out[f] = r.labels.slice(k * per, (k + 1) * per); });
    return { labels: out, gain, confidence: r.confidence };
  }

  // ---- 枠の自動調整 ----
  // ctx: 縮小済みフレーム, square: 現在の枠 (同じ座標系), N: 分割数
  // 枠を少しずつずらし・拡縮して、各マスの中央が均一 (分散小) で、マス同士の境目に色の変化がある位置を探す
  function cellStats(data, W, H, x0, y0, w, h) {
    let n = 0, sr = 0, sg = 0, sb = 0, sq = 0;
    const xa = Math.max(0, Math.round(x0)), ya = Math.max(0, Math.round(y0)), xb = Math.min(W, Math.round(x0 + w)), yb = Math.min(H, Math.round(y0 + h));
    for (let y = ya; y < yb; y++) {
      let p = (y * W + xa) * 4;
      for (let x = xa; x < xb; x++, p += 4) { const r = data[p], g = data[p + 1], b = data[p + 2]; sr += r; sg += g; sb += b; sq += r * r + g * g + b * b; n++; }
    }
    if (!n) return null;
    const mr = sr / n, mg = sg / n, mb = sb / n;
    return { mean: [mr, mg, mb], varSum: Math.max(0, sq / n - (mr * mr + mg * mg + mb * mb)), n };
  }
  function fitScore(data, W, H, sq, N) {
    const cell = sq.size / N, inner = cell * 0.5;
    let varTotal = 0, means = [];
    for (let r = 0; r < N; r++) for (let c = 0; c < N; c++) {
      const st = cellStats(data, W, H, sq.x + c * cell + (cell - inner) / 2, sq.y + r * cell + (cell - inner) / 2, inner, inner);
      if (!st) return -Infinity;
      varTotal += Math.sqrt(st.varSum); means.push(st.mean);
    }
    // 枠のすぐ外側 (背景) は中のマスと違う色であってほしい
    const m = Math.max(2, cell * 0.25);
    let edge = 0;
    const outs = [cellStats(data, W, H, sq.x - m, sq.y, m, sq.size), cellStats(data, W, H, sq.x + sq.size, sq.y, m, sq.size), cellStats(data, W, H, sq.x, sq.y - m, sq.size, m), cellStats(data, W, H, sq.x, sq.y + sq.size, sq.size, m)];
    const borderCells = [];
    for (let i = 0; i < N; i++) { borderCells.push(means[i * N], means[i * N + N - 1], means[i], means[(N - 1) * N + i]); }
    let bm = [0, 0, 0]; for (const c of borderCells) { bm[0] += c[0]; bm[1] += c[1]; bm[2] += c[2]; } bm = bm.map(v => v / borderCells.length);
    for (const o of outs) if (o) edge += Math.hypot(o.mean[0] - bm[0], o.mean[1] - bm[1], o.mean[2] - bm[2]);
    return { score: edge * 0.5 - varTotal / (N * N) * 2, edge, noise: varTotal / (N * N) };
  }
  function autoFit(ctx, W, H, square, N) {
    const data = ctx.getImageData(0, 0, W, H).data;
    let best = { x: square.x, y: square.y, size: square.size }, bestFit = fitScore(data, W, H, best, N), bestScore = bestFit.score;
    const base = { ...best };
    const step = Math.max(1, square.size * 0.04);
    for (const ds of [-0.12, -0.06, 0, 0.06, 0.12]) {
      const size = base.size * (1 + ds);
      for (let dx = -3; dx <= 3; dx++) for (let dy = -3; dy <= 3; dy++) {
        const cand = { x: base.x + (base.size - size) / 2 + dx * step, y: base.y + (base.size - size) / 2 + dy * step, size };
        if (cand.x < 0 || cand.y < 0 || cand.x + size > W || cand.y + size > H) continue;
        const fs = fitScore(data, W, H, cand, N);
        if (fs.score > bestScore + 1e-6) { bestScore = fs.score; best = cand; bestFit = fs; }
      }
    }
    // present: 枠の中 (ステッカー) と枠のすぐ外 (背景) の色がはっきり違う = キューブが枠に入っていそう
    return { square: best, score: bestScore, edge: bestFit.edge, noise: bestFit.noise, present: bestFit.edge >= 60 };
  }

  // 露出の目安: 白飛び / 黒つぶれのマスの割合
  function exposureCheck(samples) {
    let bright = 0, dark = 0;
    for (const s of samples) { const mx = Math.max(s[0], s[1], s[2]), mn = Math.min(s[0], s[1], s[2]); if (mx >= 250 && mn >= 200) bright++; if (mx < 45) dark++; }
    return { bright: bright / samples.length, dark: dark / samples.length };
  }

  // ---- 読み取り前の「6 色チェック」 ----
  // キューブを動かして見せてもらいながらステッカー色を集め、6 つのまとまりに分ける。
  // 6 つがはっきり分かれて、それぞれ十分な枚数が集まったら complete。
  function rndSeeded(n) { const x = Math.sin(n + 1) * 43758.5453; return x - Math.floor(x); }
  function ColorDiscovery(palette) {
    this.palette = palette;
    this.pool = []; this.max = 720;
    this.centers = null; this.stableRuns = 0; this.result = { found: [], complete: false, clusters: [] };
  }
  ColorDiscovery.prototype.add = function (samples) {
    for (const s of samples) {
      // 白飛びした色付きステッカーは色相が変わってしまうので使わない (白っぽいものは残す)
      this.pool.push(s);
    }
    if (this.pool.length > this.max) this.pool.splice(0, this.pool.length - this.max);
    return this.update();
  };
  // 色付きのまとまり同士の距離 (色相を主、明度・彩度を従)
  function clusterCenter(items, feats) {
    let x = 0, y = 0, L = 0, C = 0;
    for (const i of items) { const f = feats[i]; x += Math.cos(f.h * Math.PI / 180); y += Math.sin(f.h * Math.PI / 180); L += f.L; C += f.C; }
    let h = Math.atan2(y, x) * 180 / Math.PI; if (h < 0) h += 360;
    return { h, L: L / items.length, C: C / items.length };
  }
  // まとまり (最大 8 個) に、互いに異なる色ラベル (1..5) を総距離最小で付ける。余るまとまりには -1 (名前なし)
  function assignColorNames(labs, palLab, counts) {
    const k = labs.length; let best = null, bestCost = Infinity;
    const used = new Array(6).fill(false), cur = new Array(k);
    const maxC = Math.max(1, ...counts);
    const rec = (i, cost) => {
      if (cost >= bestCost) return;
      if (i === k) { bestCost = cost; best = cur.slice(); return; }
      for (let l = 1; l <= 5; l++) { if (used[l]) continue; used[l] = true; cur[i] = l; rec(i + 1, cost + labDist(labs[i], palLab[l])); used[l] = false; }
      // 名前を付けない (枚数が多いまとまりほど付けないコストが高い)
      cur[i] = -1; rec(i + 1, cost + 30 + 40 * counts[i] / maxC);
    };
    rec(0, 0); return best || [];
  }
  ColorDiscovery.prototype.update = function () {
    const pool = this.pool;
    const empty = { found: new Array(6).fill(null), clusters: [], complete: false, progress: 0 };
    if (pool.length < 24) return this.result = empty;
    const need = Math.max(8, Math.round(pool.length * 0.015));
    // 1) 白: 彩度/明度 比が低いもの。しきい値は分布のいちばん大きな切れ目 (0.4 以下) に合わせる
    const splitWhite = labs => {
      const sat = labs.map(l => chromaOf(l) / Math.max(l[0], 20));
      const sorted = sat.slice().sort((a, b) => a - b);
      let thr = 0.3, gap = 0;
      for (let i = 1; i < sorted.length; i++) { const a = sorted[i - 1], b = sorted[i]; if (a >= 0.08 && b <= 0.6 && b - a > gap) { gap = b - a; thr = (a + b) / 2; } }
      thr = Math.min(0.4, Math.max(0.2, gap > 0.06 ? thr : 0.3));
      const whiteIdx = [], colorIdx = [];
      labs.forEach((l, i) => (sat[i] < thr ? whiteIdx : colorIdx).push(i));
      return { whiteIdx, colorIdx };
    };
    let labs = pool.map(rgbToLab);
    let { whiteIdx, colorIdx } = splitWhite(labs);
    // 白が見つかっていれば、白が無彩色になるように全体の色かぶりを補正してから色を分ける
    let gain = [1, 1, 1];
    if (whiteIdx.length >= need) {
      const m = [0, 0, 0]; for (const i of whiteIdx) { m[0] += pool[i][0]; m[1] += pool[i][1]; m[2] += pool[i][2]; }
      const w = m.map(v => v / whiteIdx.length), avg = (w[0] + w[1] + w[2]) / 3;
      gain = w.map(v => Math.max(0.6, Math.min(1.7, avg / Math.max(1, v))));
      labs = pool.map(s => rgbToLab([Math.min(255, s[0] * gain[0]), Math.min(255, s[1] * gain[1]), Math.min(255, s[2] * gain[2])]));
      ({ whiteIdx, colorIdx } = splitWhite(labs));
    }
    // 2) 色付き: 近いものをまとめる (しきい値クラスタリング) → 近いまとまり同士を併合
    const feats = labs.map(l => ({ h: hueOf(l), L: l[0], C: chromaOf(l) }));
    // 色付き: 色相を主にした距離で近いものをまとめ、近いまとまり同士を併合する。
    // 明るさ・鮮やかさの違い (面の向きや影) は軽く扱い、色相の違い (赤と橙、黄と緑) で分ける
    const dDisc = (a, b) => { const dh = hueDiff(a.h, b.h); return Math.sqrt(dh * dh + Math.pow((a.L - b.L) * 0.5, 2) + Math.pow((a.C - b.C) * 0.3, 2)); };
    const T1 = 7, T2 = 11;
    let clusters = [];
    for (const i of colorIdx) {
      let best = -1, bd = Infinity;
      for (let k = 0; k < clusters.length; k++) { const d = dDisc(feats[i], clusters[k].c); if (d < bd) { bd = d; best = k; } }
      if (best >= 0 && bd < T1) { clusters[best].items.push(i); if (clusters[best].items.length % 4 === 0) clusters[best].c = clusterCenter(clusters[best].items, feats); }
      else clusters.push({ items: [i], c: { ...feats[i] } });
    }
    for (const cl of clusters) cl.c = clusterCenter(cl.items, feats);
    for (let guard = 0; guard < 200; guard++) {
      let bi = -1, bj = -1, bd = Infinity;
      for (let i = 0; i < clusters.length; i++) for (let j = i + 1; j < clusters.length; j++) { const d = dDisc(clusters[i].c, clusters[j].c); if (d < bd) { bd = d; bi = i; bj = j; } }
      if (bi < 0 || bd >= T2) break;
      clusters[bi].items = clusters[bi].items.concat(clusters[bj].items); clusters[bi].c = clusterCenter(clusters[bi].items, feats); clusters.splice(bj, 1);
    }
    for (const cl of clusters) cl.sep = Math.min(...clusters.map(o => o === cl ? Infinity : dDisc(cl.c, o.c)));
    clusters.sort((a, b) => b.items.length - a.items.length);
    const major = clusters.filter(cl => cl.items.length >= need).slice(0, 8);
    const meanLab = items => { const m = [0, 0, 0]; for (const i of items) { m[0] += labs[i][0]; m[1] += labs[i][1]; m[2] += labs[i][2]; } return m.map(v => v / items.length); };
    // 3) 名前付け: 白があれば白を基準に色かぶりを補正してから、見本色に 1 対 1 対応
    const palLab = this.palette.map(h => rgbToLab(hexToRgb(h)));
    const whiteOk = whiteIdx.length >= need;
    const majorLab = major.map(cl => meanLab(cl.items)); // 補正後の色 (名前付け用)
    const corrected = majorLab;
    // 表示・見本用には補正前 (カメラに映ったままの) 色を使う
    const rawMean = items => { const m = [0, 0, 0]; for (const i of items) { m[0] += pool[i][0]; m[1] += pool[i][1]; m[2] += pool[i][2]; } return rgbToHex(m.map(v => v / items.length)); };
    const names = assignColorNames(corrected, palLab, major.map(cl => cl.items.length));
    const found = new Array(6).fill(null);
    const out = [];
    if (whiteOk) { found[0] = { lab: meanLab(whiteIdx), hex: rawMean(whiteIdx), count: whiteIdx.length, label: 0 }; out.push(found[0]); }
    major.forEach((cl, k) => {
      // 名前が付かなかった / 付けた名前の見本色から遠すぎるまとまり (影や背景など) は数えない
      const o = { lab: majorLab[k], hex: rawMean(cl.items), count: cl.items.length, label: names[k], dist: names[k] >= 0 ? labDist(corrected[k], palLab[names[k]]) : -1 };
      out.push(o);
      if (names[k] < 0 || o.dist > 55) return;
      found[names[k]] = o;
    });
    const nFound = found.filter(Boolean).length;
    this.stableRuns = (nFound === 6 && this.lastFound === 6) ? this.stableRuns + 1 : 0;
    this.lastFound = nFound;
    const complete = nFound === 6 && pool.length >= 150 && this.stableRuns >= 2;
    return this.result = { found, clusters: out, complete, progress: Math.min(1, (nFound / 6) * 0.8 + Math.min(1, pool.length / 150) * 0.2), gain, extra: clusters.length - major.length };
  };
  // 確認済みの 6 色から見本色 (hex 6 つ、ラベル順) を作る
  ColorDiscovery.prototype.palette6 = function () {
    const r = this.result; if (!r || !r.found || r.found.some(x => !x)) return null;
    return r.found.map(cl => cl.hex);
  };

  // ---- 斜めから 3 面まとめて読む (2 枚モード) ----
  // 六角形のテンプレート: 中心 (cx, cy)、横幅の半分 w、上面の潰れ具合 k (1 = 等角投影)
  function isoHexagon(cx, cy, w, k) {
    const s = w / 0.866; // 辺の長さ (投影前の目安)
    const v = s * (1.5 - k / 2); // 側面の縦の辺の長さ
    return {
      T: [cx, cy - k * s], Lu: [cx - w, cy - k * s / 2], Ru: [cx + w, cy - k * s / 2], C: [cx, cy],
      Bt: [cx, cy + v], Ld: [cx - w, cy + v - k * s / 2], Rd: [cx + w, cy + v - k * s / 2],
    };
  }
  // 各写真で見える 3 面: face, 原点 (行 0 列 0 の角), 列方向の終点, 行方向の終点 (六角形の頂点名)
  const ISO_VIEWS = {
    1: { name: '上から', faces: [{ face: 0, o: 'T', c: 'Ru', r: 'Lu' }, { face: 2, o: 'Lu', c: 'C', r: 'Ld' }, { face: 1, o: 'C', c: 'Ru', r: 'Bt' }] },
    2: { name: '裏返して', faces: [{ face: 3, o: 'Lu', c: 'T', r: 'C' }, { face: 4, o: 'Bt', c: 'Ld', r: 'C' }, { face: 5, o: 'Rd', c: 'Bt', r: 'Ru' }] },
  };
  // 面ごとの N×N マスの中心座標と、マスの大きさの目安
  function isoCells(hex, spec, N) {
    const o = hex[spec.o], c = hex[spec.c], r = hex[spec.r];
    const ac = [(c[0] - o[0]) / N, (c[1] - o[1]) / N], ar = [(r[0] - o[0]) / N, (r[1] - o[1]) / N];
    const pts = [];
    for (let i = 0; i < N; i++) for (let j = 0; j < N; j++) pts.push([o[0] + ac[0] * (j + 0.5) + ar[0] * (i + 0.5), o[1] + ac[1] * (j + 0.5) + ar[1] * (i + 0.5)]);
    return { points: pts, ac, ar, size: Math.min(Math.hypot(ac[0], ac[1]), Math.hypot(ar[0], ar[1])) };
  }
  // 点の周りの小さな領域の中央値色
  function samplePoints(ctx, points, radius) {
    const out = [];
    for (const [px, py] of points) {
      const x0 = Math.max(0, Math.round(px - radius)), y0 = Math.max(0, Math.round(py - radius));
      const w = Math.max(1, Math.round(2 * radius)), h = Math.max(1, Math.round(2 * radius));
      const data = ctx.getImageData(x0, y0, w, h).data;
      const rs = [], gs = [], bs = [];
      for (let i = 0; i < data.length; i += 4) { rs.push(data[i]); gs.push(data[i + 1]); bs.push(data[i + 2]); }
      rs.sort((a, b) => a - b); gs.sort((a, b) => a - b); bs.sort((a, b) => a - b);
      const m = Math.floor(rs.length / 2);
      out.push([rs[m], gs[m], bs[m]]);
    }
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

  root.ColorScan = { rgbToLab, labDist, hexToRgb, rgbToHex, sampleGrid, classify, classifyPartial, calibrate, autoFit, exposureCheck, nearestLabels, CameraFeed, ColorDiscovery, isoHexagon, ISO_VIEWS, isoCells, samplePoints };
})(typeof self !== 'undefined' ? self : globalThis);
