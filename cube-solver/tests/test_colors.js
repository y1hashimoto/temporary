require('../js/camera.js'); const CS = globalThis.ColorScan;
const VIVID = ['#f4f4f0', '#d8232a', '#1aa34a', '#f2c200', '#ef7a1a', '#1f5fd6'];
// 写真の 3×3 (パステル調: オリーブ緑, 淡い黄, 淡い橙)
const PASTEL = ['#f0efe8', '#d8403a', '#8fa23a', '#e6dc78', '#f0a560', '#4b78c8'];
// 実機でありがちな色: 赤が明るく橙寄り, 黄がやや緑寄り
const CAMERA = ['#e8e8e8', '#e03a2a', '#2a9a50', '#d8d020', '#f08030', '#2860c8'];
function hexToRgb(h) { return CS.hexToRgb(h); }
let seed = 12345; function rnd() { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; }
function distort(rgb, cond) {
  // 色かぶり (白バランス), 露出, ステッカーごとの明るさムラ, ノイズ
  let [r, g, b] = rgb;
  const shade = cond.expo * (0.75 + 0.5 * rnd());
  r = r * cond.wb[0] * shade; g = g * cond.wb[1] * shade; b = b * cond.wb[2] * shade;
  r += (rnd() - 0.5) * cond.noise; g += (rnd() - 0.5) * cond.noise; b += (rnd() - 0.5) * cond.noise;
  return [r, g, b].map(v => Math.max(0, Math.min(255, v)));
}
const CONDS = [
  { name: '標準', wb: [1, 1, 1], expo: 1, noise: 10 },
  { name: '電球色(暖色かぶり)', wb: [1.15, 1.0, 0.75], expo: 1, noise: 12 },
  { name: '蛍光灯(緑かぶり)', wb: [0.95, 1.1, 0.9], expo: 1, noise: 12 },
  { name: '暗い', wb: [1, 1, 1], expo: 0.55, noise: 18 },
  { name: '明るすぎ(白飛び気味)', wb: [1.05, 1.05, 1.0], expo: 1.45, noise: 10 },
  { name: '青かぶり(日陰)', wb: [0.9, 0.95, 1.15], expo: 0.8, noise: 12 },
];
let totalOk = 0, totalN = 0;
for (const [pname, pal] of [['鮮やか', VIVID], ['パステル', PASTEL], ['カメラ風', CAMERA]]) {
  for (const N of [2, 3, 4]) {
    for (const cond of CONDS) {
      let ok = 0, n = 0;
      for (let trial = 0; trial < 20; trial++) {
        // ランダムな状態 (各色 N² 枚)
        const truth = []; for (let l = 0; l < 6; l++) for (let i = 0; i < N * N; i++) truth.push(l);
        for (let i = truth.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [truth[i], truth[j]] = [truth[j], truth[i]]; }
        if (N === 3) for (let f = 0; f < 6; f++) { // センターは各色 1 つずつに
          const k = truth.indexOf(f, 0); const c = f * 9 + 4; const t = truth[c]; truth[c] = f; truth[truth.indexOf(f) === c ? k : k] = t; }
        const samples = truth.map(l => distort(hexToRgb(pal[l]), cond));
        const res = CS.classify(samples, N, VIVID);
        for (let i = 0; i < truth.length; i++) { n++; if (res.labels[i] === truth[i]) ok++; }
      }
      totalOk += ok; totalN += n;
      const acc = ok / n;
      if (acc < 0.995) console.log(`${pname} ${N}x${N} ${cond.name}: ${(acc * 100).toFixed(1)}%`);
    }
  }
}
console.log('全体正解率', (totalOk / totalN * 100).toFixed(2) + '%');
