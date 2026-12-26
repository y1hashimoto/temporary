/*
 * render3d.js - Canvas 2D だけで描く N×N キューブの 3D 表示とアニメーション
 *   依存ライブラリなし。ペインターズアルゴリズム (奥から順に四角形を描く)。
 */
(function (root) {
  'use strict';
  const CM = root.CubeModel;

  const DEFAULT_PALETTE = ['#f4f4f0', '#d8232a', '#1aa34a', '#f2c200', '#ef7a1a', '#1f5fd6']; // U R F D L B (白 赤 緑 黄 橙 青)

  function mat3Mul(a, b) {
    const r = new Array(9);
    for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) {
      r[i * 3 + j] = a[i * 3] * b[j] + a[i * 3 + 1] * b[3 + j] + a[i * 3 + 2] * b[6 + j];
    }
    return r;
  }
  function mat3Apply(m, v) {
    return [m[0] * v[0] + m[1] * v[1] + m[2] * v[2], m[3] * v[0] + m[4] * v[1] + m[5] * v[2], m[6] * v[0] + m[7] * v[1] + m[8] * v[2]];
  }
  function rotX(a) { const c = Math.cos(a), s = Math.sin(a); return [1, 0, 0, 0, c, -s, 0, s, c]; }
  function rotY(a) { const c = Math.cos(a), s = Math.sin(a); return [c, 0, s, 0, 1, 0, -s, 0, c]; }
  function rotAxis(axis, a) { // axis: 単位ベクトル
    const c = Math.cos(a), s = Math.sin(a), t = 1 - c, [x, y, z] = axis;
    return [t * x * x + c, t * x * y - s * z, t * x * z + s * y,
      t * x * y + s * z, t * y * y + c, t * y * z - s * x,
      t * x * z - s * y, t * y * z + s * x, t * z * z + c];
  }
  const IDENT = [1, 0, 0, 0, 1, 0, 0, 0, 1];

  function Renderer(canvas, N, opts) {
    opts = opts || {};
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.N = N;
    this.g = CM.geometry(N);
    this.palette = (opts.palette || DEFAULT_PALETTE).slice();
    this.state = CM.solvedState(N);
    this.labelsAreColors = false; // true のとき state の値は palette のインデックス (面番号ではなく色ラベル)
    this.unknownColor = '#8b8f98';
    this.baseRot = opts.baseRot || mat3Mul(rotX(0.42), rotY(-0.6)); // 少し上から右斜め
    this.userRot = IDENT;
    this.anim = null;      // {move, angle(目標), t0, dur, cb}
    this.faceLabels = opts.faceLabels || false;
    this.dimExcept = -1;   // この面以外を暗くする (-1 で無効)
    this.highlight = null; // Set<facelet>: これ以外のステッカーを暗くする (null で無効)
    this.highlightLayer = null;
    this.showUnknownAsGray = true;
    this._raf = null;
    this.interactive = opts.interactive !== false;
    if (this.interactive) this._bindPointer();
    this.render();
  }

  Renderer.prototype.setState = function (state) { this.state = state; this.render(); };
  Renderer.prototype.setPalette = function (p) { this.palette = p.slice(); this.render(); };
  Renderer.prototype.setBaseRot = function (m) { this.baseRot = m; this.userRot = IDENT; this.render(); };
  Renderer.prototype.resetView = function () { this.userRot = IDENT; this.render(); };

  // 面 f が正面, 面 up が上に見える向き
  Renderer.frontView = function (f, up, tilt) {
    const nz = CM.NORMALS[f], ny = CM.NORMALS[up];
    const nx = CM.cross(ny, nz);
    let m = [nx[0], nx[1], nx[2], ny[0], ny[1], ny[2], nz[0], nz[1], nz[2]];
    if (tilt) m = mat3Mul(mat3Mul(rotX(0.3), rotY(-0.38)), m);
    return m;
  };
  Renderer.rotX = rotX; Renderer.rotY = rotY; Renderer.mat3Mul = mat3Mul; Renderer.DEFAULT_PALETTE = DEFAULT_PALETTE;

  Renderer.prototype._bindPointer = function () {
    const c = this.canvas;
    let drag = null;
    const self = this;
    c.style.touchAction = 'none';
    c.addEventListener('pointerdown', e => { drag = { x: e.clientX, y: e.clientY }; c.setPointerCapture(e.pointerId); });
    c.addEventListener('pointermove', e => {
      if (!drag) return;
      const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
      drag = { x: e.clientX, y: e.clientY };
      self.userRot = mat3Mul(mat3Mul(rotY(dx * 0.01), rotX(dy * 0.01)), self.userRot);
      self.render();
    });
    const end = () => { drag = null; };
    c.addEventListener('pointerup', end); c.addEventListener('pointercancel', end);
    c.addEventListener('dblclick', () => self.resetView());
  };

  // 手のアニメーション開始。完了後に state を更新して cb()
  Renderer.prototype.animateMove = function (move, durationMs, cb) {
    if (this.anim) this.finishAnim();
    const amount = move.amount === 3 ? -1 : move.amount; // 時計回り回数 (負なら反時計)
    this.anim = { move, amount, t0: performance.now(), dur: Math.max(16, durationMs), cb };
    this._tick();
  };
  Renderer.prototype.finishAnim = function () {
    const a = this.anim; if (!a) return;
    this.anim = null;
    this.state = CM.applyPerm(this.state, CM.movePerm(this.N, a.move));
    if (this._raf) { cancelAnimationFrame(this._raf); this._raf = null; }
    this.render();
    if (a.cb) a.cb();
  };
  Renderer.prototype._tick = function () {
    const self = this;
    this._raf = requestAnimationFrame(function () {
      self._raf = null;
      if (!self.anim) return;
      const a = self.anim;
      const t = Math.min(1, (performance.now() - a.t0) / a.dur);
      a.progress = t;
      self.render();
      if (t >= 1) self.finishAnim(); else self._tick();
    });
  };

  function ease(t) { return t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2; }

  Renderer.prototype.colorOf = function (v) {
    if (v === undefined || v === null || v < 0 || v > 5) return this.unknownColor;
    return this.palette[v];
  };

  Renderer.prototype.render = function () {
    const ctx = this.ctx, cv = this.canvas;
    const dpr = root.devicePixelRatio || 1;
    const cssW = cv.clientWidth || cv.width, cssH = cv.clientHeight || cv.height;
    if (cv.width !== Math.round(cssW * dpr) || cv.height !== Math.round(cssH * dpr)) {
      cv.width = Math.round(cssW * dpr); cv.height = Math.round(cssH * dpr);
    }
    const W = cv.width, H = cv.height;
    ctx.clearRect(0, 0, W, H);
    const N = this.N, g = this.g;
    const rot = mat3Mul(this.userRot, this.baseRot);
    // アニメーション中の層
    let animAxis = null, animAngle = 0, movingCoord = null;
    if (this.anim) {
      const mv = this.anim.move;
      const n = CM.NORMALS[mv.face];
      animAxis = n;
      // 面の法線方向から見て時計回り = 法線まわりに負の回転
      animAngle = -ease(this.anim.progress || 0) * (Math.PI / 2) * this.anim.amount;
      const axisIdx = n[0] !== 0 ? 0 : (n[1] !== 0 ? 1 : 2);
      const sign = n[axisIdx];
      movingCoord = { axisIdx, coords: new Set(mv.layers.map(d => sign * ((N - 1) - 2 * d))) };
    }
    const animRot = animAxis ? rotAxis(animAxis, animAngle) : null;
    const scale = Math.min(W, H) / (N * 2 + 2.6) ;
    const camDist = N * 2 * 3.2;
    const cx = W / 2, cy = H / 2;

    const quads = [];
    const M = N - 1;
    // 各キュービーの 6 面 (黒) + 外側ステッカー
    const cubies = new Map();
    for (let i = 0; i < g.count; i++) {
      const k = g.pos[i].join(',');
      if (!cubies.has(k)) cubies.set(k, { pos: g.pos[i], facelets: [] });
      cubies.get(k).facelets.push(i);
    }
    const project = (v) => {
      const z = camDist - v[2];
      const f = camDist / z;
      return [cx + v[0] * scale * f, cy - v[1] * scale * f, v[2]];
    };
    const transform = (v, moving) => {
      let p = v;
      if (moving && animRot) p = mat3Apply(animRot, p);
      return mat3Apply(rot, p);
    };
    for (const cb of cubies.values()) {
      const p = cb.pos;
      const moving = movingCoord && movingCoord.coords.has(p[movingCoord.axisIdx]);
      // 6 面
      for (let f = 0; f < 6; f++) {
        const n = CM.NORMALS[f];
        // 外側ステッカーがあるか
        const fl = cb.facelets.find(i => g.face[i] === f);
        // 法線に垂直な 2 軸
        const u = [n[1], n[2], n[0]], v = CM.cross(n, u);
        const center = [p[0] + n[0], p[1] + n[1], p[2] + n[2]];
        const corners = [];
        for (const [su, sv] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
          corners.push(transform([center[0] + su * u[0] + sv * v[0], center[1] + su * u[1] + sv * v[1], center[2] + su * u[2] + sv * v[2]], moving));
        }
        const tn = transform(n, moving);
        // 視線方向 (おおまかに +z が手前)
        const cen = transform(center, moving);
        const viewDir = [cen[0], cen[1], cen[2] - camDist];
        if (CM.dot(tn, viewDir) >= 0) continue; // 裏向き
        const depth = cen[2];
        let color = null;
        if (fl !== undefined) {
          const val = this.state[fl];
          color = this.colorOf(val);
          if (this.dimExcept >= 0 && g.face[fl] !== this.dimExcept) color = dim(color);
          if (this.highlight && !this.highlight.has(fl)) color = dim(color, 0.55);
        }
        quads.push({ depth, corners: corners.map(project), color, stickerInset: 0.84, fl, isInner: fl === undefined });
      }
    }
    quads.sort((a, b) => a.depth - b.depth);
    for (const q of quads) {
      // 黒い本体
      ctx.beginPath();
      ctx.moveTo(q.corners[0][0], q.corners[0][1]);
      for (let i = 1; i < 4; i++) ctx.lineTo(q.corners[i][0], q.corners[i][1]);
      ctx.closePath();
      ctx.fillStyle = q.isInner ? '#2a2a2e' : '#111114';
      ctx.fill();
      if (q.color) {
        // 内側に少し小さいステッカー
        const c = q.corners;
        const mx = (c[0][0] + c[1][0] + c[2][0] + c[3][0]) / 4, my = (c[0][1] + c[1][1] + c[2][1] + c[3][1]) / 4;
        ctx.beginPath();
        for (let i = 0; i < 4; i++) {
          const x = mx + (c[i][0] - mx) * q.stickerInset, y = my + (c[i][1] - my) * q.stickerInset;
          if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
        }
        ctx.closePath();
        ctx.fillStyle = q.color;
        ctx.fill();
        if (this.faceLabels && q.fl !== undefined) {
          // 中央付近のステッカーに面の文字
          const f = g.face[q.fl];
          const r = g.row[q.fl], cc = g.col[q.fl];
          const mid = (N - 1) / 2;
          if (Math.abs(r - mid) <= 0.5 && Math.abs(cc - mid) <= 0.5 && (N % 2 === 1 || (r === Math.floor(mid) && cc === Math.floor(mid)))) {
            ctx.fillStyle = 'rgba(0,0,0,0.55)';
            ctx.font = 'bold ' + Math.round(scale * 0.9) + 'px system-ui, sans-serif';
            ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
            ctx.fillText(CM.FACES[f], mx, my);
          }
        }
      }
    }
  };

  function dim(hex, k) {
    k = k || 0.35;
    if (hex.indexOf('rgb') === 0) return hex;
    const c = hex.replace('#', '');
    const n = parseInt(c.length === 3 ? c.split('').map(x => x + x).join('') : c, 16);
    const r = (n >> 16) & 255, g = (n >> 8) & 255, b = n & 255;
    return `rgb(${Math.round(r * k)},${Math.round(g * k)},${Math.round(b * k)})`;
  }

  root.Renderer = Renderer;
})(typeof self !== 'undefined' ? self : globalThis);
