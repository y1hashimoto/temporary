/*
 * 4×4 センター最終段階 (U,D,F,B 完成後の R/L センター 70 配置 × パリティ 2) の
 * 最短手順を双方向 BFS で求め, js/data_b2.js に書き出す。
 *   手の集合: F,B,R,L の外側 1 層 + Uw, Dw (U/D センターを崩さない 18 手)
 */
const CM = require('../js/cubemodel.js'); global.CubeModel = CM;
const S4 = require('../js/search4.js');
const g = CM.geometry(4);
const slots = S4.centerSlots.slice(0, 16); // F,R,B,L の 16 スロット
const colorOf = f => ({ 2: 0, 1: 1, 5: 2, 4: 3 })[f]; // F=0,R=1,B=2,L=3
const moves = S4.KEEP_UD.map(i => S4.MOVES[i]);
// 各手の 16 スロット置換
const sp = moves.map(mv => {
  const perm = CM.movePerm(4, mv);
  const s = new Array(16);
  const slotOf = new Map(slots.map((fi, i) => [fi, i]));
  slots.forEach((fi, i) => { s[i] = slotOf.get(perm[fi]); });
  return s;
});
function encode(colors, parity) { let v = 0; for (let i = 0; i < 16; i++) v = v * 4 + colors[i]; return v * 2 + parity; }
function decode(code) {
  const parity = code % 2; let v = (code - parity) / 2; const c = new Array(16);
  for (let i = 15; i >= 0; i--) { c[i] = v % 4; v = (v - c[i]) / 4; }
  return { colors: c, parity };
}
function step(code, mi) {
  const { colors, parity } = decode(code);
  const nc = new Array(16);
  for (let i = 0; i < 16; i++) nc[sp[mi][i]] = colors[i];
  return encode(nc, parity ^ moves[mi].parityFlip);
}
const inverseOf = moves.map((mv, i) => moves.findIndex(m => m.face === mv.face && m.wide === mv.wide && (m.amount + mv.amount) % 4 === 0));
const goalColors = slots.map(fi => colorOf(g.face[fi]));
const goal = encode(goalColors, 0);

function bidir(start) {
  if (start === goal) return [];
  const fw = new Map([[start, -1]]), bw = new Map([[goal, -1]]);
  let fwFront = [start], bwFront = [goal];
  const fwDepth = new Map([[start, 0]]), bwDepth = new Map([[goal, 0]]);
  // parent: Map code → [prevCode, moveIdx]
  const fwPar = new Map(), bwPar = new Map();
  for (let depth = 0; depth < 20; depth++) {
    // 小さい方を伸ばす
    const expandFw = fwFront.length <= bwFront.length;
    const front = expandFw ? fwFront : bwFront;
    const seen = expandFw ? fw : bw;
    const other = expandFw ? bw : fw;
    const par = expandFw ? fwPar : bwPar;
    const next = [];
    let meet = null;
    for (const code of front) {
      for (let mi = 0; mi < moves.length; mi++) {
        const nc = step(code, mi);
        if (seen.has(nc)) continue;
        seen.set(nc, 1); par.set(nc, [code, mi]); next.push(nc);
        if (other.has(nc)) { meet = nc; break; }
      }
      if (meet !== null) break;
    }
    if (meet !== null) {
      // 前向き経路
      const pathF = [];
      let c = meet; while (fwPar.has(c)) { const [p, mi] = fwPar.get(c); pathF.push(mi); c = p; }
      pathF.reverse();
      const pathB = [];
      c = meet; while (bwPar.has(c)) { const [p, mi] = bwPar.get(c); pathB.push(inverseOf[mi]); c = p; }
      return pathF.concat(pathB);
    }
    if (expandFw) fwFront = next; else bwFront = next;
  }
  throw new Error('not found');
}

// 70 配置: R/L 面の 8 スロットのうち R 色が入る 4 つ
const rlSlots = []; slots.forEach((fi, i) => { if (g.face[fi] === 1 || g.face[fi] === 4) rlSlots.push(i); });
const out = {};
let maxLen = 0;
const t0 = Date.now();
for (let mask = 0; mask < 256; mask++) {
  let bits = 0; for (let b = 0; b < 8; b++) if (mask & (1 << b)) bits++;
  if (bits !== 4) continue;
  const colors = goalColors.slice();
  for (let b = 0; b < 8; b++) colors[rlSlots[b]] = (mask & (1 << b)) ? 1 : 3;
  for (const parity of [0, 1]) {
    const start = encode(colors, parity);
    const path = bidir(start);
    // 検証
    let c = start; for (const mi of path) c = step(c, mi);
    if (c !== goal) throw new Error('verify failed');
    const alg = path.map(mi => moves[mi].name).join(' ');
    out[mask + ':' + parity] = alg;
    maxLen = Math.max(maxLen, path.length);
    console.error(mask.toString(2).padStart(8, '0'), parity, path.length, alg);
  }
}
console.error('max length', maxLen, 'ms', Date.now() - t0);
const js = `/* 自動生成: tools/precompute_b2.js  4×4 の R/L センター最終段階の最短手順表 (キー: R色スロットのビットマスク:パリティ) */\n(function(root){ const DATA_B2 = ${JSON.stringify(out, null, 1)};\n if (typeof module !== 'undefined' && module.exports) module.exports = DATA_B2; else root.DATA_B2 = DATA_B2; })(typeof self !== 'undefined' ? self : globalThis);\n`;
require('fs').writeFileSync(__dirname + '/../js/data_b2.js', js);
console.error('written js/data_b2.js');
