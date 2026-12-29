#!/usr/bin/env python3
"""LEGO NXT キット再構成方式 — 構想イメージ動画ジェネレーター

種類別に分類せず、パーツの山から「1セット分のキット」を順に完成させていく方式。
描画部品は make_concept_video.py を再利用する。
  python3 make_kit_video.py out.mp4
  python3 make_kit_video.py --preview <scene> <sec> [out.png]
"""
import math
import os
import random
import subprocess
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from make_concept_video import (  # noqa: E402
    ACCENT, BELT, BG, BLACKP, CAT_COL, DGRAY, FPS, FRAME, GREEN, H, KINDS, LGRAY, NAVY, RED, SUB, TXT,
    W, WHITE, Canvas, Path, belt_h, camera_icon, caption, caption_seq, clamp, darker, draw_part, ease,
    ev3_icon, label, lerp, mix, pc_icon)

TAG = "LEGO NXT ×100 キット再構成方式"


def header(c, step, title):
    c.rect(0, 0, W, 54, fill=NAVY)
    if step:
        c.rect(18, 10, 64, 44, fill=ACCENT, r=6)
        c.text(41, 27, step, 22, WHITE, "mm", bold=True)
        c.text(78, 27, title, 24, WHITE, "lm", bold=True)
    else:
        c.text(24, 27, title, 24, WHITE, "lm", bold=True)
    if c.text_w(title, 24) < 820:
        c.text(W - 20, 27, TAG, 15, (170, 185, 210), "rm")


# ---------------------------------------------------------------- kit data
# 表示名 / 部品番号 / キット箱の区画 / 余剰箱
KIT = {
    "beam": ("梁 5L", "32316", 0, "A"),
    "pin_black": ("黒ピン", "2780", 1, "B"),
    "pin_blue3": ("青ピン3L", "6558", 1, "B"),
    "axlepin": ("軸付ピン", "43093", 1, "B"),
    "axle8": ("軸 8L", "3707", 2, "B"),
    "axle12": ("軸 12L", "3708", 2, "B"),
    "bush": ("ブッシュ", "3713", 3, "B"),
    "gear8": ("ギア 8T", "3647", 3, "B"),
    "gear24": ("ギア 24T", "3648", 3, "B"),
    "conn_perp": ("直交コネクタ", "6536", 4, "B"),
    "wheel": ("ホイール", "56145", 5, "C"),
    "plate": ("プレート", "3023", 6, "E"),
}
COMP_NAMES = ["梁", "ピン", "軸", "ギア類", "コネクタ", "ホイール", "その他", "電子(手)"]
KIT_TOTAL = 431  # 1キットの機械パーツ数（例）
SURPLUS = ["A", "B", "C", "E", "保留", "BOM外"]
SURPLUS_COL = [CAT_COL["A"], CAT_COL["B"], CAT_COL["C"], CAT_COL["E"], (130, 134, 142), (60, 62, 70)]

# ---------------------------------------------------------------- station geometry (top view)
BY = 300                       # 主ベルトの y
HOP = (40, 240, 150, 360)
CAM_X = 560
PUSH_X = 660
END_X = 740
TUR = (660, 160)
TUR_R = 60
KB = (500, 430, 780, 630)      # キット箱
FUNNEL = (END_X, 395)
RAIL_Y = 418
V1, V2, V3 = 25, 50, 100
SHELF = (40, 440, 470, 630)    # 共有余剰棚


def comp_xy(i):
    col, row = i % 4, i // 4
    return KB[0] + 35 + 70 * col, KB[1] + 52 + 100 * row


def tur_xy(i):
    a = -math.pi / 2 + i * math.pi / 3 + math.pi / 6
    return TUR[0] + TUR_R * math.cos(a), TUR[1] + TUR_R * math.sin(a), a


def ps_of(kind):
    return 3.2 if kind.startswith("axle") or kind == "beam" else 5.0


class StationSim:
    """1ステーション分のパーツの流れを前もって計算しておく。"""

    def __init__(self, stream, bom, have0):
        rng = random.Random(17)
        self.bom = dict(bom)
        self.have_ev = {k: [] for k in bom}     # kind -> キットに入った時刻
        self.have0 = dict(have0)
        self.parts, self.log = [], []
        self.tur_ev, self.car_ev, self.push_ev = [], [], []
        self.sur_ev = {s: [] for s in SURPLUS}
        self.comp_ev = {i: [] for i in range(8)}
        reserved = dict(have0)
        for t0, kind, flag in stream:
            oy = rng.uniform(-12, 12)
            a0 = rng.uniform(0, math.pi)
            pts = [(95, 300 + oy), (150, BY + oy), (250, BY + oy), (300, BY + oy * 0.5), (380, BY + oy * 0.2),
                   (450, BY), (CAM_X, BY)]
            sp = [-0.6, 50, 50, V1, V2, V3]
            if flag == "hold":
                dest = ("S", 4)
                msg, colr = "判定保留 → 保留箱（あとで再投入）", (255, 170, 150)
            elif kind not in self.bom:
                dest = ("S", 5)
                msg, colr = f"{KINDS[kind][0]} … このキットの部品表に無い → BOM外", (255, 170, 150)
            elif reserved[kind] < self.bom[kind]:
                reserved[kind] += 1
                dest = ("K", KIT[kind][2])
                msg = f"{KIT[kind][1]} {KIT[kind][0]} → キットへ ({reserved[kind]}/{self.bom[kind]})"
                colr = (120, 230, 150)
            else:
                dest = ("S", SURPLUS.index(KIT[kind][3]))
                msg = f"{KIT[kind][1]} {KIT[kind][0]} 充足済み → 余剰{KIT[kind][3]}"
                colr = (255, 200, 120)
            if dest[0] == "S":
                bx, by, ang = tur_xy(dest[1])
                pts += [(PUSH_X, BY), TUR, (bx, by)]
                sp += [V3, 80, 60]
            else:
                cx, cy = comp_xy(dest[1])
                pts += [(END_X, BY), FUNNEL, (cx, RAIL_Y), (cx, cy)]
                sp += [V3, 110, 160, 110]
            p = Path(t0, pts, sp)
            t_cam = p.times[6]
            self.log.append((t_cam, msg, colr))
            if dest[0] == "S":
                self.push_ev.append(p.times[7])
                self.tur_ev.append((p.times[8], tur_xy(dest[1])[2]))
                self.sur_ev[SURPLUS[dest[1]]].append(p.t1)
            else:
                self.car_ev.append((p.times[9], comp_xy(dest[1])[0]))
                self.comp_ev[dest[1]].append(p.t1)
                self.have_ev[kind].append(p.t1)
            self.parts.append(dict(kind=kind, path=p, a0=a0, dest=dest))
        self.tur_ev.sort()
        self.car_ev.sort()

    def have(self, kind, t):
        return self.have0[kind] + sum(1 for x in self.have_ev[kind] if x <= t)

    def total(self, t):
        missing = sum(self.bom.values()) - sum(self.have(k, t) for k in self.bom)
        return KIT_TOTAL - missing, KIT_TOTAL

    def turret(self, t):
        cur = tur_xy(1)[2]
        for tc, ang in self.tur_ev:
            start = tc - 0.9
            if t < start:
                break
            f = ease((t - start) / 0.45)
            d = (ang - cur + math.pi) % (2 * math.pi) - math.pi
            cur += d * f
            if f < 1:
                break
        return cur

    def carriage(self, t):
        cur = comp_xy(1)[0]
        for tc, x in self.car_ev:
            start = tc - 0.8
            if t < start:
                break
            f = ease((t - start) / 0.4)
            cur = lerp(cur, x, f)
            if f < 1:
                break
        return cur

    def push(self, t):
        best = 0
        for tp in self.push_ev:
            dt = t - tp
            if -0.12 <= dt <= 0.55:
                f = ease((dt + 0.12) / 0.25) if dt < 0.13 else 1 - ease((dt - 0.25) / 0.3)
                best = max(best, f)
        return best


# ---------------------------------------------------------------- drawing the station
def draw_shelf(c, extra=None, hl=None):
    x0, y0, x1, y1 = SHELF
    c.rect(x0, y0, x1, y1, fill=(214, 200, 170), outline=(170, 150, 110), w=2, r=8)
    c.text(x0 + 12, y0 + 18, "共有の余剰棚（全ステーション共通・在庫はPCが記録）", 13, TXT, "lm", bold=True)
    bw = (x1 - x0 - 50) / 4
    for i, s in enumerate(["A", "B", "C", "E"]):
        bx = x0 + 10 + i * (bw + 10)
        col = CAT_COL[s]
        lw = 4 if hl == s else 1.5
        c.rect(bx, y0 + 38, bx + bw, y1 - 12, fill=mix(col, WHITE, 0.75), outline=col, w=lw, r=6)
        c.text(bx + bw / 2, y0 + 62, f"余剰 {s}", 16, col, "mm", bold=True)
        rng = random.Random(40 + i)
        pool = {"A": ["beam"], "B": ["pin_black", "pin_blue3", "axle8", "bush", "gear24", "axlepin"],
                "C": ["wheel"], "E": ["plate"]}[s]
        n = 14 + (extra.get(s, 0) if extra else 0)
        for j in range(n):
            k = rng.choice(pool)
            draw_part(c, k, bx + rng.uniform(14, bw - 14), rng.uniform(y0 + 85, y1 - 22), ps_of(k), rng.uniform(0, 6))


def draw_station(c, st, sim, show_labels=True, hopper_n=10):
    # ホッパー
    x0, y0, x1, y1 = HOP
    c.rect(x0, y0, x1, y1, fill=(200, 206, 216), outline=DGRAY, w=2.5, r=6)
    c.rect(x0 + 10, y0 + 10, x1 - 10, y1 - 10, fill=(184, 190, 202), r=4)
    rng = random.Random(5)
    for i in range(hopper_n):
        k = rng.choice(list(KIT))
        draw_part(c, k, rng.uniform(x0 + 18, x1 - 18), rng.uniform(y0 + 20, y1 - 20), ps_of(k), rng.uniform(0, 6))
    # 昇降・振動・整列ベルト
    c.rect(150, BY - 24, 250, BY + 24, fill=BELT, outline=FRAME, w=1.5)
    off = (st * 50) % 24
    x = 150 + off
    while x < 250:
        c.line([(x, BY - 22), (x, BY + 22)], (40, 44, 52), 3)
        x += 24
    vib = math.sin(st * 70) * 1.2
    c.rect(250, BY - 16 + vib, 300, BY + 16 + vib, fill=(175, 182, 194), outline=DGRAY, w=1.5)
    belt_h(c, 300, 380, BY, 30, V1, st)
    belt_h(c, 380, 450, BY, 26, V2, st)
    belt_h(c, 450, 530, BY, 22, V3, st)
    c.line([(302, BY - 15), (380, BY - 6)], (230, 160, 60), 2)
    c.line([(302, BY + 15), (380, BY + 6)], (230, 160, 60), 2)
    belt_h(c, 530, 590, BY, 22, V3, st, col=(232, 234, 238), stripe=(214, 216, 222))
    belt_h(c, 590, END_X, BY, 22, V3, st)
    # 落下シュート
    c.poly([(END_X - 10, BY + 8), (END_X + 10, BY + 8), (END_X + 10, FUNNEL[1]), (END_X - 10, FUNNEL[1])],
           fill=(200, 206, 216), outline=FRAME)
    # 余剰ターンテーブル
    c.circle(TUR[0], TUR[1], TUR_R + 24, fill=(214, 200, 170), outline=(170, 150, 110), w=1.5)
    for i, s in enumerate(SURPLUS):
        bx, by, _ = tur_xy(i)
        col = SURPLUS_COL[i]
        c.rect(bx - 19, by - 17, bx + 19, by + 17, fill=mix(col, WHITE, 0.8), outline=col, w=2, r=3)
        n = sum(1 for x in sim.sur_ev[s] if x <= st) if sim else 0
        if n:
            h = min(n * 4, 28)
            c.rect(bx - 16, by + 14 - h, bx + 16, by + 14, fill=mix(col, WHITE, 0.4))
        c.text(bx, by - 4, s, 12 if len(s) > 1 else 15, col, "mm", bold=True)
    ang = sim.turret(st) if sim else tur_xy(1)[2]
    c.line([TUR, (TUR[0] + 40 * math.cos(ang), TUR[1] + 40 * math.sin(ang))], ACCENT, 8)
    c.circle(TUR[0], TUR[1], 9, fill=ACCENT)
    # 押し出しアーム
    f = sim.push(st) if sim else 0
    px, py = PUSH_X - 16, BY + 16
    aa = -math.radians(78) * f
    c.line([(px, py), (px + 34 * math.cos(aa), py + 34 * math.sin(aa))], (60, 120, 210), 4.5)
    c.circle(px, py, 4, fill=(40, 90, 170))
    c.circle(PUSH_X - 30, BY - 15, 3.5, fill=(230, 60, 60))
    # キット箱
    c.rect(KB[0] - 8, KB[1] - 8, KB[2] + 8, KB[3] + 8, fill=(250, 214, 90), outline=(190, 150, 30), w=2.5, r=8)
    for i in range(8):
        cx, cy = comp_xy(i)
        c.rect(cx - 33, cy - 48, cx + 33, cy + 46, fill=(252, 252, 252), outline=(190, 150, 30), w=1.5, r=4)
        n = sum(1 for x in sim.comp_ev[i] if x <= st) if sim else 0
        base = 14 if i != 7 else 0
        h = 70 * min((base + n * 2) / 36, 1)
        if i == 7:
            h = 50
        if h:
            c.rect(cx - 29, cy + 42 - h, cx + 29, cy + 42, fill=(222, 226, 232))
        c.text(cx, cy - 34, COMP_NAMES[i], 11 if len(COMP_NAMES[i]) > 4 else 13, TXT, "mm", bold=True)
    # レールとキャリッジ
    c.line([(KB[0], RAIL_Y), (KB[2], RAIL_Y)], DGRAY, 4)
    cx = sim.carriage(st) if sim else comp_xy(1)[0]
    c.line([FUNNEL, (cx, RAIL_Y)], (150, 156, 168), 7)
    c.rect(cx - 16, RAIL_Y - 8, cx + 16, RAIL_Y + 8, fill=ACCENT, r=3)
    c.circle(FUNNEL[0], FUNNEL[1], 9, fill=(200, 206, 216), outline=DGRAY, w=1.5)
    # 部品
    if sim:
        for p in sim.parts:
            path = p["path"]
            if path.t0 <= st <= path.t1:
                (x, y), idx = path.at(st)
                if idx == 0:
                    continue
                ang = p["a0"] * clamp((380 - x) / 80) if x > 300 else p["a0"]
                draw_part(c, p["kind"], x, y, ps_of(p["kind"]), ang)
    # カメラ
    c.rect(530, BY - 26, 590, BY + 26, fill=(255, 250, 220, 90), outline=(200, 170, 60), w=1.5, r=4)
    camera_icon(c, CAM_X, BY, 0.6)
    if sim:
        for tc, msg, colr in sim.log:
            if 0 <= st - tc < 0.12:
                c.circle(CAM_X, BY, 30, fill=(255, 255, 200, 110))
    if show_labels:
        label(c, 95, 228, "① ホッパー", 13, bold=True)
        label(c, 200, 340, "② 段付き昇降", 13, bold=True)
        label(c, 415, 345, "③ 加速整列ベルト", 13, bold=True)
        label(c, CAM_X, 345, "④ カメラ", 13, bold=True)
        label(c, 520, 120, "⑤ 余剰ターンテーブル", 13, bold=True)
        label(c, 640, 395, "⑥ キット箱（区画付き）", 13, bold=True)


def draw_pc(c, sim, st, title, mode_lines=None):
    x0, y0, x1, y1 = 800, 70, 1262, 652
    c.rect(x0, y0, x1, y1, fill=(28, 32, 42), r=10)
    c.text(x0 + 16, y0 + 22, title, 16, WHITE, "lm", bold=True)
    have, need = sim.total(st)
    f = have / need
    c.rect(x0 + 16, y0 + 44, x1 - 16, y0 + 68, fill=(60, 66, 80), r=5)
    c.rect(x0 + 16, y0 + 44, x0 + 16 + (x1 - x0 - 32) * f, y0 + 68,
           fill=(60, 190, 110) if have == need else ACCENT, r=5)
    c.text((x0 + x1) / 2, y0 + 56, f"機械パーツ {have} / {need} 個  （{f * 100:.0f}%）", 14, WHITE, "mm", bold=True)
    c.text(x0 + 16, y0 + 88, "部品表（BOM）との照合（抜粋）※数量は説明用の例", 12, (170, 180, 195), "lm")
    y = y0 + 110
    for k in sim.bom:
        h, n = sim.have(k, st), sim.bom[k]
        ok = h >= n
        col = (120, 230, 150) if ok else (235, 238, 245)
        c.text(x0 + 20, y, KIT[k][1], 13, col, "lm")
        c.text(x0 + 82, y, KIT[k][0], 13, col, "lm")
        bx = x0 + 200
        c.rect(bx, y - 6, bx + 150, y + 6, fill=(60, 66, 80), r=3)
        c.rect(bx, y - 6, bx + 150 * min(h / n, 1), y + 6, fill=(60, 190, 110) if ok else ACCENT, r=3)
        c.text(x1 - 20, y, f"{h}/{n}" + ("  ✓" if ok else f"  不足{n - h}"), 13,
               col if ok else (255, 190, 140), "rm", bold=not ok)
        y += 22
    if mode_lines:
        y += 6
        c.rect(x0 + 12, y, x1 - 12, y1 - 12, fill=(44, 50, 66), r=6)
        yy = y + 20
        for s, size, colr, bold in mode_lines:
            c.text(x0 + 24, yy, s, size, colr, "lm", bold=bold)
            yy += size + 10
        return
    y += 6
    c.text(x0 + 16, y + 8, "判定ログ（新しい順）", 13, (170, 180, 195), "lm", bold=True)
    rows = [(tc, m, col) for tc, m, col in sim.log if tc <= st][-5:][::-1]
    for i, (tc, m, colr) in enumerate(rows):
        c.text(x0 + 20, y + 34 + i * 22, m, 13, colr if i == 0 else mix(colr, (28, 32, 42), 0.35), "lm", bold=i == 0)


# ================================================================ scenes
def scene_title(t):
    c = Canvas(NAVY)
    rng = random.Random(3)
    for i in range(40):
        k = rng.choice(list(KIT))
        x = rng.uniform(0, W)
        y = (rng.uniform(-200, H) + t * rng.uniform(25, 60)) % (H + 100) - 50
        draw_part(c, k, x, y, rng.uniform(6, 10), rng.uniform(0, 6.3) + t * 0.3)
    c.rect(0, 0, W, H, fill=(22, 34, 58, 175))
    a = ease(t / 1.2)
    col = mix(NAVY, WHITE, a)
    c.text(W / 2, 230, "LEGO MINDSTORMS NXT × 100セット", 36, col, "mm", bold=True)
    c.text(W / 2, 305, "キット再構成システム", 64, mix(NAVY, (255, 200, 120), a), "mm", bold=True)
    c.text(W / 2, 375, "種類別に仕分けず、パーツの山から「1セット分」を順に完成させる", 26, col, "mm")
    a2 = ease((t - 1.3) / 1.0)
    c.text(W / 2, 470, "多すぎる部品は余剰箱へ ／ 足りない部品は画面に表示 → 入っていそうな山を足して充足", 22,
           mix(NAVY, (180, 200, 230), a2), "mm")
    c.text(W / 2, 510, "PC ×5 ／ USBカメラ ×5 ／ EV3 ×20 ＝ 小型ステーション ×5台", 22,
           mix(NAVY, (180, 200, 230), a2), "mm")
    return c


def scene_compare(t):
    c = Canvas()
    header(c, "1", "考え方の転換：「種類ごとの箱」ではなく「完成キットの箱」をつくる")
    # 左: 種類別
    a = ease(t / 0.8)
    c.rect(40, 80, 620, 560, fill=mix(BG, (255, 255, 255), a), outline=(200, 206, 216), r=10)
    c.text(330, 110, "前案：種類別に仕分け", 22, mix(BG, TXT, a), "mm", bold=True)
    n = int(clamp(t / 2.5) * 120)
    for i in range(n):
        col, row = i % 15, i // 15
        x, y = 70 + col * 35, 150 + row * 34
        c.rect(x, y, x + 28, y + 26, fill=(250, 250, 250), outline=DGRAY, w=1, r=2)
    c.text(330, 450, "箱 100種類以上・広い床・トレイ交換", 18, mix(BG, SUB, a), "mm", bold=True)
    c.text(330, 480, "最後に1セットずつ数えて詰め直す作業が残る", 18, mix(BG, RED, a), "mm", bold=True)
    # 右: キット再構成
    b = ease((t - 2.5) / 0.8)
    c.rect(660, 80, 1240, 560, fill=mix(BG, (255, 255, 255), b), outline=mix(BG, ACCENT, b), w=2, r=10)
    c.text(950, 110, "新案：キット再構成", 22, mix(BG, ACCENT, b), "mm", bold=True)
    if b > 0:
        c.rect(760, 170, 980, 330, fill=mix(BG, (250, 214, 90), b), outline=(190, 150, 30), w=2.5, r=8)
        for i in range(8):
            x, y = 772 + (i % 4) * 52, 182 + (i // 4) * 72
            c.rect(x, y, x + 46, y + 64, fill=(252, 252, 252), outline=(190, 150, 30), w=1, r=3)
        c.text(870, 350, "キット箱 1つ", 17, TXT, "mm", bold=True)
        for i, s in enumerate(["A", "B", "C", "E"]):
            x = 1020 + (i % 2) * 90
            y = 180 + (i // 2) * 80
            c.rect(x, y, x + 70, y + 60, fill=mix(CAT_COL[s], WHITE, 0.75), outline=CAT_COL[s], w=2, r=6)
            c.text(x + 35, y + 30, f"余剰{s}", 15, CAT_COL[s], "mm", bold=True)
        c.text(1100, 350, "余剰箱 数個", 17, TXT, "mm", bold=True)
        c.text(950, 450, "1ステーション ＝ 机1〜2台分", 18, mix(BG, SUB, b), "mm", bold=True)
        c.text(950, 480, "動かすほど「すぐ使えるキット」が増えていく", 18, mix(BG, GREEN, b), "mm", bold=True)
    caption_seq(c, t, [(0, "種類別に仕分けると、箱も床も大量に必要。しかも最後にキットへ詰め直す手間が残る"),
                       (2.5, "学生の返却キットは「ほぼ1セット分」→ ほとんどはそのまま箱に入れればよい")])
    return c


STREAM3_KINDS = ["pin_black", "axlepin", "beam", "pin_blue3", "bush", "axle12", "gear24", "pin_black", "wheel",
                 "conn_perp", "pin_blue3", "plate", "bush", "axle8", "pin_black", "axlepin", "gear24", "beam",
                 "pin_black", "pin_blue3", "gear8", "pin_black", "wheel", "pin_black", "bush", "pin_black",
                 "beam", "conn_perp", "pin_blue3", "axle8"]
BOM3 = {"pin_black": 40, "pin_blue3": 20, "axlepin": 12, "axle8": 6, "axle12": 4, "bush": 20, "gear8": 2,
        "gear24": 6, "conn_perp": 10, "beam": 10, "wheel": 4}
HAVE3 = {"pin_black": 36, "pin_blue3": 17, "axlepin": 12, "axle8": 5, "axle12": 4, "bush": 18, "gear8": 1,
         "gear24": 4, "conn_perp": 9, "beam": 8, "wheel": 4}
_rng = random.Random(8)
STREAM3 = []
for _i, _k in enumerate(STREAM3_KINDS):
    STREAM3.append((_i * 0.95 + _rng.uniform(0, 0.25), _k, "hold" if _i in (6, 19) else None))
SIM3 = StationSim(STREAM3, BOM3, HAVE3)


def scene_station(t):
    c = Canvas()
    header(c, "2", "ステーション1台の動き（上から見た図）— 返却キットを投入中")
    st = t + 8.5
    draw_station(c, st, SIM3)
    draw_shelf(c)
    # 袋から投入
    if t < 3.2:
        f = ease(t / 0.8) * (1 - ease((t - 2.4) / 0.8))
        bx, by = 95, 130 - 20 * f
        bag = [(bx - 40, by - 30), (bx + 40, by - 30), (bx + 30, by + 40), (bx - 30, by + 40)]
        c.poly(bag, fill=(120, 170, 230, int(200 * f)), outline=(60, 110, 190, int(255 * f)), w=2)
        c.text(bx, by, "学生の袋", 13, (20, 50, 110, int(255 * f)), "mm", bold=True)
        rng = random.Random(2)
        for i in range(12):
            tt = (t * 1.6 + i / 12) % 1
            k = rng.choice(list(KIT))
            if 0.5 < t < 2.6:
                draw_part(c, k, bx + rng.uniform(-20, 20), by + 40 + tt * 60, ps_of(k), i)
    draw_pc(c, SIM3, st, "PC1  ステーション1 ― キット #017 を再構成中")
    caption_seq(c, t, [
        (0, "学生が返却したキットを袋ごと投入（電子部品は数が少ないので手でキット箱へ）"),
        (6, "カメラで判定し、そのキットにまだ必要な部品は そのまま キット箱の区画へ"),
        (12, "すでに数がそろった部品は「余剰」として余剰ターンテーブルの箱へ自動で取り分け"),
        (18, "部品表に無い部品（他セットの混入）や判定できない部品も別の箱へ"),
    ])
    return c


# ---- 不足の充足シーン
BOM5 = dict(BOM3)
HAVE5 = dict(BOM3)
HAVE5.update({"pin_black": 38, "gear24": 5, "axle8": 5})
SCOOP_T = 5.0
STREAM5_KINDS = ["pin_black", "bush", "gear24", "axle8", "pin_black", "pin_blue3", "pin_black", "axlepin",
                 "bush", "pin_blue3", "pin_black", "axle8"]
STREAM5 = [(SCOOP_T + 2.4 + i * 0.65, k, None) for i, k in enumerate(STREAM5_KINDS)]
SIM5 = StationSim(STREAM5, BOM5, HAVE5)
DONE5 = max(max(v) for v in SIM5.have_ev.values() if v)


def scene_shortage(t):
    c = Canvas()
    header(c, "3", "不足の充足：足りない部品を画面に表示 → 入っていそうな山を足す")
    st = t
    hn = 0 if t < SCOOP_T + 1.2 else int(8 * (1 - clamp((t - SCOOP_T - 2.4) / 8)))
    draw_station(c, st, SIM5, show_labels=False, hopper_n=hn)
    hl = "B" if 1.5 < t < SCOOP_T + 2.5 else None
    draw_shelf(c, hl=hl)
    # すくって投入
    if SCOOP_T - 0.6 < t < SCOOP_T + 2.4:
        f = ease((t - SCOOP_T + 0.6) / 1.4)
        g = ease((t - SCOOP_T - 1.0) / 0.8)
        sx = lerp(190, 95, f)
        sy = lerp(560, 200, f) - math.sin(f * math.pi) * 60
        c.rect(sx - 30, sy - 14, sx + 30, sy + 14, fill=(240, 240, 245), outline=DGRAY, w=2, r=6)
        c.line([(sx + 30, sy), (sx + 70, sy - 20)], DGRAY, 5)
        rng = random.Random(6)
        for i in range(8):
            k = rng.choice(["pin_black", "bush", "axle8", "gear24", "pin_blue3"])
            if g <= 0:
                draw_part(c, k, sx + rng.uniform(-20, 20), sy - 6 + rng.uniform(-4, 4), ps_of(k), i)
            else:
                draw_part(c, k, sx + rng.uniform(-20, 20), sy + g * (120 + i * 6), ps_of(k), i)
        label(c, sx, sy - 34, "余剰Bから ひとすくい", 13, CAT_COL["B"], bold=True)
    if t < 1.5:
        lines = [("ホッパーが空になりました", 16, WHITE, True), ("部品表と照合しています…", 14, (190, 200, 215), False)]
    elif st < DONE5:
        short = [(k, BOM5[k] - SIM5.have(k, st)) for k in BOM5 if SIM5.have(k, st) < BOM5[k]]
        lines = [("不足パーツがあります", 16, (255, 190, 140), True)]
        for k, n in short:
            lines.append((f"  {KIT[k][1]} {KIT[k][0]} × {n}", 14, WHITE, False))
        lines += [("おすすめ：余剰B（ピン・軸・ギア類）を", 15, (255, 220, 120), True),
                  ("ひとすくい投入してください", 15, (255, 220, 120), True),
                  ("推定在庫 2780×46  3648×7  3707×5", 12, (190, 200, 215), False)]
    else:
        lines = [("キット #017 完成！", 20, (120, 230, 150), True),
                 ("余った部品は余剰Bへ戻しました", 14, WHITE, False),
                 ("検品シートと箱ラベルを印刷 → 次のキットへ", 14, WHITE, False)]
    draw_pc(c, SIM5, st, "PC1  ステーション1 ― キット #017", lines)
    if st >= DONE5:
        a = ease((st - DONE5) / 0.5)
        c.rect(KB[0] - 8, KB[1] - 40, KB[2] + 8, KB[1] - 12, fill=mix(BG, (40, 160, 90), a), r=6)
        c.text((KB[0] + KB[2]) / 2, KB[1] - 26, "✓ 完成 キット #017", 16, mix(BG, WHITE, a), "mm",
               bold=True)
    caption_seq(c, t, [(0, "投入が終わると、PCが部品表と照合して不足を表示"),
                       (1.5, "在庫の記録から「どの余剰箱に入っていそうか」を提案。人はひとすくい入れるだけ"),
                       (SCOOP_T + 3, "必要な分だけキットへ。余った部品はまた余剰箱へ戻る"),
                       (DONE5 - 0.0, "そろったら完成。余剰にも無い部品は「購入リスト」に自動で追加")])
    return c


def scene_parallel(t):
    c = Canvas()
    header(c, "4", "5台のステーションを並べて同時に稼働")
    xs = [140, 390, 640, 890, 1140]
    rng = random.Random(9)
    for i, x in enumerate(xs):
        y = 220
        c.rect(x - 110, y - 110, x + 110, y + 130, fill=(255, 255, 255), outline=(200, 206, 216), r=10)
        c.text(x, y - 92, f"ステーション{i + 1}", 16, TXT, "mm", bold=True)
        pc_icon(c, x - 60, y - 40, 0.7)
        camera_icon(c, x + 10, y - 45, 0.7)
        for j in range(4):
            c.rect(x + 40 + (j % 2) * 30, y - 70 + (j // 2) * 36, x + 64 + (j % 2) * 30, y - 42 + (j // 2) * 36,
                   fill=(245, 245, 245), outline=DGRAY, r=3)
        belt_h(c, x - 95, x + 95, y + 20, 14, 60, t)
        for j in range(5):
            xx = x - 95 + ((t * 60 + j * 45 + i * 13) % 190)
            k = rng.choice(list(KIT))
            draw_part(c, k, xx, y + 20, 3.5, 0)
        done = int(t * 1.3 + i * 0.7)
        fill = (t * 0.35 + i * 0.21) % 1
        c.rect(x - 60, y + 45, x + 60, y + 110, fill=(250, 214, 90), outline=(190, 150, 30), w=2, r=6)
        c.rect(x - 52, y + 102 - 50 * fill, x + 52, y + 102, fill=(240, 190, 60))
        c.text(x, y + 75, f"{fill * 100:.0f}%", 15, TXT, "mm", bold=True)
        c.text(x, y + 150, f"完成 {done} 箱", 14, GREEN, "mm", bold=True)
    c.rect(140, 430, 1140, 530, fill=(214, 200, 170), outline=(170, 150, 110), w=2, r=10)
    c.text(640, 452, "共有の余剰棚 A / B / C / E ― 在庫はPC1のデータベースで一元管理", 16, TXT, "mm", bold=True)
    for i, s in enumerate(["A", "B", "C", "E"]):
        x = 300 + i * 230
        c.rect(x - 80, 470, x + 80, 520, fill=mix(CAT_COL[s], WHITE, 0.75), outline=CAT_COL[s], w=2, r=6)
        c.text(x, 495, f"余剰 {s}", 16, CAT_COL[s], "mm", bold=True)
    c.rect(140, 550, 1140, 650, fill=(255, 255, 255), outline=(200, 206, 216), r=10)
    c.text(160, 575, "1ステーション ＝ PC 1台 ＋ USBカメラ 1台 ＋ EV3 4台  →  ×5台で PC5・カメラ5・EV3 20 をちょうど使い切る", 15,
           TXT, "lm", bold=True)
    c.text(160, 603, "EV3①供給（昇降コンベア・振動）  ②加速整列ベルト×3  ③撮影ベルト・押し出し・余剰ターンテーブル", 14, SUB, "lm")
    c.text(160, 627, "EV3④キット箱キャリッジ・区画選択・ホッパー残量センサー        通信：Wi-Fi＋MQTT（PC1がとりまとめ）", 14,
           SUB, "lm")
    caption_seq(c, t, [(0, "1台は机1〜2台分の小ささ。5台並べても教室の一角に収まる"),
                       (4.5, "どこかのステーションで余った部品が、別のステーションの不足を埋める")])
    return c


def scene_flow(t):
    c = Canvas()
    header(c, "5", "100セットの進め方（運用イメージ）")
    steps = [("1巡目", "学生の返却キットを1袋ずつ投入", "大半の部品はそのままキット箱へ", (70, 130, 220)),
             ("補充", "不足表示 → 余剰箱をひとすくい", "ほとんどのキットがここで完成", ACCENT),
             ("仕上げ", "それでも足りない部品", "購入リスト（CSV）に集計して一括発注", (210, 60, 70))]
    for i, (h, s1, s2, col) in enumerate(steps):
        a = ease((t - 0.3 - i * 1.0) / 0.6)
        x = 80 + i * 400
        c.rect(x, 110, x + 340, 300, fill=mix(BG, WHITE, a), outline=mix(BG, col, a), w=3, r=12)
        c.rect(x, 110, x + 340, 160, fill=mix(BG, col, a), r=12)
        c.text(x + 170, 135, h, 22, mix(BG, WHITE, a), "mm", bold=True)
        c.text(x + 170, 205, s1, 17, mix(BG, TXT, a), "mm", bold=True)
        c.text(x + 170, 245, s2, 16, mix(BG, SUB, a), "mm")
        if i < 2:
            c.arrow((x + 348, 205), (x + 392, 205), mix(BG, DGRAY, a), 4, 14)
    a = ease((t - 3.5) / 0.6)
    n = int(100 * ease((t - 3.5) / 4.0))
    c.text(640, 360, f"完成キット {n} / 100", 34, mix(BG, GREEN, a), "mm", bold=True)
    for i in range(100):
        col, row = i % 25, i // 25
        x, y = 190 + col * 37, 400 + row * 40
        fill = (250, 214, 90) if i < n else (226, 230, 236)
        c.rect(x, y, x + 30, y + 32, fill=fill, outline=(190, 150, 30) if i < n else (200, 206, 216), w=1.5, r=4)
    caption_seq(c, t, [(0, "学生は袋を返すだけ。分類の手間はほぼゼロ"),
                       (3.5, "動かした時間に比例して、すぐ授業で使えるキットが増えていく")])
    return c


def scene_summary(t):
    c = Canvas()
    header(c, "", "まとめ：キット再構成方式")
    items = [("学生", "返却キットを袋ごと投入するだけ（電子部品は手でキット箱へ）"),
             ("取り出し", "ホッパー＋段付き昇降コンベア＋加速ベルトで1個ずつに（前案と同じ工夫）"),
             ("判定", "カメラ＋PCで種類を判定し、キットの部品表（BOM）と照合"),
             ("キットへ", "まだ必要な部品は、キット箱の該当区画へ（キャリッジで区画を選ぶ）"),
             ("余剰", "そろった部品は余剰箱A/B/C/Eへ。BOM外・判定保留も分けておく"),
             ("不足", "画面に不足を表示し、在庫記録から『入っていそうな余剰箱』を提案"),
             ("規模", "PC1＋カメラ1＋EV3 4台＝1ステーション × 5台。箱は数個で済む")]
    for i, (h, s) in enumerate(items):
        a = ease((t - 0.3 - i * 0.3) / 0.5)
        y = 90 + i * 56
        c.rect(60, y, 180, y + 42, fill=mix(BG, NAVY, a), r=6)
        c.text(120, y + 21, h, 17, mix(BG, WHITE, a), "mm", bold=True)
        c.text(200, y + 21, s, 18, mix(BG, TXT, a), "lm")
    a = ease((t - 2.8) / 0.8)
    c.rect(60, 500, 1220, 640, fill=mix(BG, (255, 244, 225), a), outline=mix(BG, ACCENT, a), w=2, r=10)
    c.text(80, 530, "処理時間の目安（試算）", 18, mix(BG, ACCENT, a), "lm", bold=True)
    c.text(80, 563, "1キット 約430〜620個 ÷ 約1個/秒 ＋ 補充 ≒ 10〜12分 → 1台で毎時5キット前後 × 5台", 18, mix(BG, TXT, a),
           "lm", bold=True)
    c.text(80, 593, "→ 100キットを 約4〜5時間（数回の授業後の時間で完了できる規模）", 18, mix(BG, TXT, a), "lm", bold=True)
    c.text(80, 622, "次のステップ：気に入っていただけたら PC側プログラム（Python）を作成します", 16, mix(BG, SUB, a), "lm")
    return c


SCENES = [(scene_title, 5.5), (scene_compare, 9.0), (scene_station, 25.0), (scene_shortage, 27.0),
          (scene_parallel, 9.0), (scene_flow, 9.0), (scene_summary, 9.0)]
FADE = 0.35


def render_frame(si, t):
    from PIL import Image
    fn, dur = SCENES[si]
    img = fn(t).final()
    a = min(clamp(t / FADE), clamp((dur - t) / FADE))
    if a < 1:
        img = Image.blend(Image.new("RGB", (W, H), (0, 0, 0)), img, a)
    return img


def main():
    if len(sys.argv) >= 2 and sys.argv[1] == "--preview":
        si, t = int(sys.argv[2]), float(sys.argv[3])
        out = sys.argv[4] if len(sys.argv) > 4 else f"kit_preview_{si}_{t}.png"
        render_frame(si, t).save(out)
        print(out)
        return
    out = sys.argv[1] if len(sys.argv) > 1 else "lego_kit_rebuild_concept.mp4"
    total = sum(d for _, d in SCENES)
    print(f"total {total:.1f}s, shortage done at {DONE5:.1f}s", flush=True)
    proc = subprocess.Popen(["ffmpeg", "-y", "-loglevel", "error", "-f", "rawvideo", "-pix_fmt", "rgb24",
                             "-s", f"{W}x{H}", "-r", str(FPS), "-i", "-", "-c:v", "libx264", "-pix_fmt", "yuv420p",
                             "-crf", "21", "-preset", "medium", "-movflags", "+faststart", out], stdin=subprocess.PIPE)
    for si, (fn, dur) in enumerate(SCENES):
        for f in range(int(round(dur * FPS))):
            proc.stdin.write(render_frame(si, f / FPS).tobytes())
    proc.stdin.close()
    proc.wait()
    print("done", out, os.path.getsize(out))


if __name__ == "__main__":
    main()
