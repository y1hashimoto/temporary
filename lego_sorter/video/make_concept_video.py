#!/usr/bin/env python3
"""LEGO MINDSTORMS NXT x100 パーツ自動仕分けシステム — 構想イメージ動画ジェネレーター

PIL で 1 コマずつ描画し、ffmpeg に流して MP4 を作る。
  python3 make_concept_video.py out.mp4            # 動画を書き出す
  python3 make_concept_video.py --preview 3 12.5   # 指定秒のコマを PNG で確認
"""
import bisect
import math
import os
import random
import subprocess
import sys

from PIL import Image, ImageDraw, ImageFont

W, H, FPS, SS = 1280, 720, 30, 2
FONT_PATH = "/usr/share/fonts/opentype/ipafont-gothic/ipag.ttf"

# ---------------------------------------------------------------- colours
BG = (236, 240, 245)
NAVY = (22, 34, 58)
TXT = (30, 36, 48)
SUB = (90, 98, 112)
WHITE = (255, 255, 255)
BELT = (70, 76, 86)
BELT2 = (98, 104, 116)
FRAME = (150, 156, 168)
ACCENT = (232, 120, 20)
GREEN = (40, 160, 90)
RED = (210, 50, 50)
BLACKP = (38, 38, 42)
BLUEP = (30, 95, 205)
LGRAY = (165, 170, 178)
LGRAY2 = (196, 200, 206)
DGRAY = (105, 110, 118)
TAN = (214, 188, 132)
REDP = (200, 40, 40)
YELLOW = (240, 190, 30)
WHITEP = (240, 240, 240)
CAT_COL = {"A": (70, 130, 220), "B": (232, 120, 20), "C": (40, 160, 90),
           "D": (150, 80, 190), "E": (210, 60, 70)}

_fonts = {}


def font(px):
    if px not in _fonts:
        _fonts[px] = ImageFont.truetype(FONT_PATH, px)
    return _fonts[px]


def clamp(x, a=0.0, b=1.0):
    return a if x < a else b if x > b else x


def ease(x):
    x = clamp(x)
    return x * x * (3 - 2 * x)


def lerp(a, b, f):
    return a + (b - a) * f


def mix(c1, c2, f):
    return tuple(int(lerp(a, b, f)) for a, b in zip(c1, c2))


def darker(c, f=0.6):
    return tuple(int(v * f) for v in c[:3])


# ---------------------------------------------------------------- canvas
class Canvas:
    """論理座標 1280x720 で描き、内部では SS 倍で描画してアンチエイリアスする。"""

    def __init__(self, bg=BG):
        self.im = Image.new("RGB", (W * SS, H * SS), bg)
        self.d = ImageDraw.Draw(self.im, "RGBA")

    @staticmethod
    def _w(w):
        return max(1, int(round(w * SS)))

    def rect(self, x0, y0, x1, y1, fill=None, outline=None, w=1, r=0):
        x0, x1 = sorted((x0, x1))
        y0, y1 = sorted((y0, y1))
        box = [x0 * SS, y0 * SS, x1 * SS, y1 * SS]
        if r:
            self.d.rounded_rectangle(box, r * SS, fill=fill, outline=outline, width=self._w(w))
        else:
            self.d.rectangle(box, fill=fill, outline=outline, width=self._w(w))

    def circle(self, cx, cy, r, fill=None, outline=None, w=1):
        self.d.ellipse([(cx - r) * SS, (cy - r) * SS, (cx + r) * SS, (cy + r) * SS],
                       fill=fill, outline=outline, width=self._w(w))

    def line(self, pts, fill, w=1):
        self.d.line([(x * SS, y * SS) for x, y in pts], fill=fill, width=self._w(w), joint="curve")

    def poly(self, pts, fill=None, outline=None, w=1):
        self.d.polygon([(x * SS, y * SS) for x, y in pts], fill=fill, outline=outline,
                       width=self._w(w))

    def arc(self, cx, cy, r, a0, a1, fill, w=1):
        self.d.arc([(cx - r) * SS, (cy - r) * SS, (cx + r) * SS, (cy + r) * SS], a0, a1,
                   fill=fill, width=self._w(w))

    def text(self, x, y, s, size=18, fill=TXT, anchor="la", bold=False):
        sw = max(1, int(size * SS * 0.035)) if bold else 0
        self.d.text((x * SS, y * SS), s, font=font(int(size * SS)), fill=fill, anchor=anchor,
                    stroke_width=sw, stroke_fill=fill)

    def text_w(self, s, size):
        return self.d.textlength(s, font=font(int(size * SS))) / SS

    def dashed(self, p0, p1, fill, w=1, dash=8, gap=6):
        L = math.dist(p0, p1)
        if L == 0:
            return
        ux, uy = (p1[0] - p0[0]) / L, (p1[1] - p0[1]) / L
        s = 0
        while s < L:
            e = min(L, s + dash)
            self.line([(p0[0] + ux * s, p0[1] + uy * s), (p0[0] + ux * e, p0[1] + uy * e)], fill, w)
            s += dash + gap

    def arrow(self, p0, p1, fill, w=3, head=12):
        self.line([p0, p1], fill, w)
        a = math.atan2(p1[1] - p0[1], p1[0] - p0[0])
        pa = (p1[0] - head * math.cos(a - 0.45), p1[1] - head * math.sin(a - 0.45))
        pb = (p1[0] - head * math.cos(a + 0.45), p1[1] - head * math.sin(a + 0.45))
        self.poly([p1, pa, pb], fill=fill)

    def final(self):
        return self.im.resize((W, H), Image.LANCZOS)


def rot_pts(pts, ang, cx, cy):
    ca, sa = math.cos(ang), math.sin(ang)
    return [(cx + x * ca - y * sa, cy + x * sa + y * ca) for x, y in pts]


def rect_rot(c, cx, cy, l, w, ang, fill, outline=None, ow=1):
    pts = rot_pts([(-l / 2, -w / 2), (l / 2, -w / 2), (l / 2, w / 2), (-l / 2, w / 2)], ang, cx, cy)
    c.poly(pts, fill=fill, outline=outline, w=ow)


# ---------------------------------------------------------------- parts
KINDS = {
    # key: (表示名, 部品番号, ライン, 色)
    "pin_black": ("摩擦付ピン 黒", "2780", "S", BLACKP),
    "pin_blue3": ("摩擦付ピン3L 青", "6558", "S", BLUEP),
    "axlepin": ("軸付ピン 青", "43093", "S", BLUEP),
    "pin_gray": ("ピン 灰", "3673", "S", LGRAY),
    "bush": ("ブッシュ", "3713", "S", LGRAY),
    "halfbush": ("ハーフブッシュ", "32123", "S", LGRAY2),
    "gear8": ("ギア 8T", "3647", "S", DGRAY),
    "axle8": ("軸 8L", "3707", "L", BLACKP),
    "axle10": ("軸 10L", "3737", "L", BLACKP),
    "axle12": ("軸 12L", "3708", "L", BLACKP),
    "gear24": ("ギア 24T", "3648", "L", LGRAY),
    "conn_angle": ("アングルコネクタ", "32013", "L", BLACKP),
    "conn_perp": ("直交コネクタ", "6536", "L", LGRAY),
    # 以下は人の大分類シーン用
    "beam": ("リフトアーム", "", "", WHITEP),
    "brick": ("ブロック", "", "", REDP),
    "wheel": ("ホイール", "", "", BLACKP),
    "cable": ("ケーブル", "", "", BLACKP),
    "sensor": ("センサー", "", "", LGRAY),
    "plate": ("プレート", "", "", YELLOW),
}
SMALL = [k for k, v in KINDS.items() if v[2] == "S"]
LARGE = [k for k, v in KINDS.items() if v[2] == "L"]


def gear_pts(n, r_out, r_in):
    pts = []
    for i in range(n * 2):
        a = math.pi * i / n
        r = r_out if i % 2 == 0 else r_in
        pts.append((r * math.cos(a), r * math.sin(a)))
    return pts


def draw_part(c, kind, x, y, ps, ang=0.0):
    col = KINDS[kind][3]
    ol = darker(col, 0.55) if col != BLACKP else (10, 10, 12)
    if kind in ("pin_black", "pin_blue3", "pin_gray", "axlepin"):
        L = 3 if kind == "pin_blue3" else 2
        rect_rot(c, x, y, L * ps, 0.62 * ps, ang, col, ol)
        if kind == "axlepin":  # 片側が軸
            ox, oy = math.cos(ang) * ps * 0.5, math.sin(ang) * ps * 0.5
            rect_rot(c, x + ox, y + oy, ps, 0.4 * ps, ang, mix(col, WHITE, 0.25), ol)
        # つば
        rect_rot(c, x, y, 0.18 * ps, 0.8 * ps, ang, mix(col, WHITE, 0.2), ol)
    elif kind.startswith("axle"):
        L = int(kind[4:])
        rect_rot(c, x, y, L * ps, 0.42 * ps, ang, col, ol)
    elif kind in ("bush", "halfbush"):
        r = (0.5 if kind == "bush" else 0.42) * ps
        c.circle(x, y, max(r, 1.6), fill=col, outline=ol, w=max(0.6, ps * 0.06))
        c.circle(x, y, max(r * 0.35, 0.6), fill=darker(col, 0.5))
    elif kind.startswith("gear"):
        n = int(kind[4:])
        r = (0.55 if n == 8 else 1.5) * ps
        pts = rot_pts(gear_pts(n, r, r * (0.78 if n == 8 else 0.88)), ang, x, y)
        c.poly(pts, fill=col, outline=ol, w=max(0.6, ps * 0.05))
        c.circle(x, y, r * 0.25, fill=darker(col, 0.5))
    elif kind == "conn_angle":
        rect_rot(c, x, y, 1.6 * ps, 1.0 * ps, ang, col, ol)
        c.circle(x, y, 0.28 * ps, fill=(90, 90, 96))
    elif kind == "conn_perp":
        rect_rot(c, x, y, 1.3 * ps, 1.0 * ps, ang, col, ol)
        c.circle(x, y, 0.3 * ps, fill=darker(col, 0.5))
    elif kind == "beam":
        L = 5
        rect_rot(c, x, y, L * ps, 0.9 * ps, ang, col, (120, 120, 130), max(1, ps * 0.08))
        for i in range(L):
            off = (i - (L - 1) / 2) * ps
            c.circle(x + math.cos(ang) * off, y + math.sin(ang) * off, 0.25 * ps, fill=(150, 150, 160))
    elif kind in ("brick", "plate"):
        h = 1.0 if kind == "brick" else 0.6
        rect_rot(c, x, y, 2 * ps, h * ps, ang, col, darker(col, 0.6))
        for i in (-0.5, 0.5):
            px, py = x + math.cos(ang) * i * ps, y + math.sin(ang) * i * ps
            px -= math.sin(ang) * -(h * ps / 2 + 0.12 * ps)
            py += math.cos(ang) * -(h * ps / 2 + 0.12 * ps)
            rect_rot(c, px, py, 0.55 * ps, 0.25 * ps, ang, col, darker(col, 0.6))
    elif kind == "wheel":
        c.circle(x, y, 1.3 * ps, fill=BLACKP)
        c.circle(x, y, 0.7 * ps, fill=LGRAY2)
        c.circle(x, y, 0.2 * ps, fill=DGRAY)
    elif kind == "cable":
        pts = []
        for i in range(13):
            u = i / 12
            pts.append((-2.2 * ps + 4.4 * ps * u, math.sin(u * 2 * math.pi) * 0.7 * ps))
        c.line(rot_pts(pts, ang, x, y), BLACKP, max(1.2, 0.22 * ps))
        for ex in (pts[0], pts[-1]):
            px, py = rot_pts([ex], ang, x, y)[0]
            c.circle(px, py, 0.28 * ps, fill=(230, 230, 230), outline=DGRAY)
    elif kind == "sensor":
        rect_rot(c, x, y, 1.8 * ps, 1.2 * ps, ang, LGRAY, DGRAY)
        c.circle(x + math.cos(ang) * 0.5 * ps, y + math.sin(ang) * 0.5 * ps, 0.3 * ps, fill=RED)


# ---------------------------------------------------------------- movers
class Path:
    """折れ線経路。speeds は区間ごとの速度 px/s（負値は所要時間 秒として扱う）。"""

    def __init__(self, t0, pts, speeds):
        self.pts = pts
        self.times = [t0]
        for (a, b), v in zip(zip(pts, pts[1:]), speeds):
            dt = -v if v < 0 else math.dist(a, b) / v
            self.times.append(self.times[-1] + dt)
        self.t0, self.t1 = self.times[0], self.times[-1]

    def at(self, t):
        if t <= self.t0:
            return self.pts[0], 0
        if t >= self.t1:
            return self.pts[-1], len(self.pts) - 1
        i = bisect.bisect_right(self.times, t) - 1
        a, b = self.pts[i], self.pts[i + 1]
        ta, tb = self.times[i], self.times[i + 1]
        f = (t - ta) / (tb - ta) if tb > ta else 1.0
        return (lerp(a[0], b[0], f), lerp(a[1], b[1], f)), i


# ---------------------------------------------------------------- common UI
def header(c, step, title):
    c.rect(0, 0, W, 54, fill=NAVY)
    if step:
        c.rect(18, 10, 18 + 46, 44, fill=ACCENT, r=6)
        c.text(41, 27, step, 22, WHITE, "mm", bold=True)
        c.text(78, 27, title, 24, WHITE, "lm", bold=True)
    else:
        c.text(24, 27, title, 24, WHITE, "lm", bold=True)
    if c.text_w(title, 24) < 820:
        c.text(W - 20, 27, "LEGO NXT ×100 自動仕分けシステム 構想", 15, (170, 185, 210), "rm")


def caption(c, s):
    if not s:
        return
    c.rect(0, 664, W, H, fill=(15, 22, 38, 235))
    c.text(W / 2, 692, s, 23, WHITE, "mm", bold=True)


def caption_seq(c, t, seq):
    cur = None
    for t0, s in seq:
        if t >= t0:
            cur = s
    caption(c, cur)


def label(c, x, y, s, size=14, fill=TXT, bg=(255, 255, 255, 225), anchor="mm", bold=False):
    tw = c.text_w(s, size)
    if anchor == "mm":
        bx = x - tw / 2
    elif anchor == "lm":
        bx = x
    else:
        bx = x - tw
    c.rect(bx - 5, y - size * 0.75, bx + tw + 5, y + size * 0.75, fill=bg, outline=(190, 196, 206), r=4)
    c.text(bx, y, s, size, fill, "lm", bold=bold)


def ev3_icon(c, x, y, s=1.0, tag=None):
    c.rect(x - 22 * s, y - 28 * s, x + 22 * s, y + 28 * s, fill=(245, 245, 245), outline=DGRAY, w=1.5, r=6 * s)
    c.rect(x - 16 * s, y - 22 * s, x + 16 * s, y - 4 * s, fill=(170, 190, 160), outline=DGRAY, w=1)
    c.rect(x - 7 * s, y + 4 * s, x + 7 * s, y + 18 * s, fill=(60, 60, 64), r=2 * s)
    c.rect(x - 3 * s, y + 8 * s, x + 3 * s, y + 14 * s, fill=(120, 200, 90), r=1)
    if tag:
        c.text(x, y + 36 * s, tag, 12 * s, TXT, "mm", bold=True)


def camera_icon(c, x, y, s=1.0, col=(50, 56, 66)):
    c.rect(x - 16 * s, y - 10 * s, x + 16 * s, y + 10 * s, fill=col, r=4 * s)
    c.circle(x, y, 7 * s, fill=(30, 30, 36), outline=(160, 200, 255), w=1.5)
    c.circle(x - 2 * s, y - 2 * s, 2 * s, fill=(200, 220, 255))


def pc_icon(c, x, y, s=1.0):
    c.rect(x - 34 * s, y - 26 * s, x + 34 * s, y + 18 * s, fill=(40, 46, 58), r=4 * s)
    c.rect(x - 30 * s, y - 22 * s, x + 30 * s, y + 14 * s, fill=(70, 130, 200))
    c.rect(x - 8 * s, y + 18 * s, x + 8 * s, y + 26 * s, fill=(90, 96, 108))
    c.rect(x - 22 * s, y + 26 * s, x + 22 * s, y + 30 * s, fill=(90, 96, 108), r=2)


def belt_h(c, x0, x1, y, w, speed, t, col=BELT, stripe=BELT2, edge=FRAME):
    """水平ベルト（上から見た図）。模様が速度 speed で流れる。"""
    c.rect(x0, y - w / 2, x1, y + w / 2, fill=col, outline=edge, w=1.5)
    pitch = 14
    off = (t * speed) % pitch
    x = x0 + off
    while x < x1:
        c.line([(x, y - w / 2 + 2), (x, y + w / 2 - 2)], stripe, 1.2)
        x += pitch


def belt_v(c, x, y0, y1, w, speed, t, col=BELT, stripe=BELT2):
    c.rect(x - w / 2, y0, x + w / 2, y1, fill=col, outline=FRAME, w=1.5)
    pitch = 14
    off = (t * speed) % pitch
    y = y0 + off
    while y < y1:
        c.line([(x - w / 2 + 2, y), (x + w / 2 - 2, y)], stripe, 1.2)
        y += pitch


# ================================================================ SCENE 1
def scene_title(t):
    c = Canvas(NAVY)
    rng = random.Random(3)
    kinds = SMALL + LARGE + ["beam", "brick", "wheel", "plate"]
    for i in range(46):
        k = rng.choice(kinds)
        x = rng.uniform(0, W)
        y = (rng.uniform(-200, H) + t * rng.uniform(25, 60)) % (H + 100) - 50
        draw_part(c, k, x, y, rng.uniform(6, 11), rng.uniform(0, 6.28) + t * rng.uniform(-0.6, 0.6))
    c.rect(0, 0, W, H, fill=(22, 34, 58, 170))
    a = ease(t / 1.2)
    col = mix(NAVY, WHITE, a)
    c.text(W / 2, 250, "LEGO MINDSTORMS NXT × 100セット", 38, col, "mm", bold=True)
    c.text(W / 2, 320, "パーツ自動仕分けシステム", 64, mix(NAVY, (255, 200, 120), a), "mm", bold=True)
    c.text(W / 2, 392, "全体像と動作イメージ（構想案）", 30, col, "mm")
    a2 = ease((t - 1.2) / 1.0)
    c.text(W / 2, 480, "PC ×5   /   USBカメラ ×5   /   LEGO EV3 ×20   /   Wi-Fi 接続", 24,
           mix(NAVY, (180, 200, 230), a2), "mm")
    c.text(W / 2, 520, "人は「ざっくり5種類」に分けて放り込むだけ — あとは機械が1種類ずつ箱へ", 22,
           mix(NAVY, (180, 200, 230), a2), "mm")
    return c


# ================================================================ SCENE 2
TUBS = [("A", "梁・リフトアーム", "フレーム類"), ("B", "ピン・軸・ブッシュ", "ギア・コネクタ"),
        ("C", "ホイール・タイヤ", "パネル・大物"), ("D", "電子部品", "ケーブル（手作業）"),
        ("E", "ブロック・プレート", "その他")]
KIND_TUB = {"beam": 0, "pin_black": 1, "pin_blue3": 1, "axle8": 1, "gear24": 1, "bush": 1,
            "conn_angle": 1, "wheel": 2, "cable": 3, "sensor": 3, "brick": 4, "plate": 4}


def draw_robot(c, x, y, t):
    # 分解途中の NXT ロボット（簡略）
    c.rect(x - 150, y + 70, x + 150, y + 84, fill=(150, 110, 70))  # 机
    c.circle(x - 70, y + 40, 30, fill=BLACKP)
    c.circle(x - 70, y + 40, 15, fill=LGRAY2)
    c.rect(x - 60, y - 60, x + 50, y + 25, fill=(245, 245, 245), outline=DGRAY, w=2, r=10)
    c.rect(x - 44, y - 48, x + 34, y - 16, fill=(170, 190, 160), outline=DGRAY)
    c.rect(x - 14, y - 6, x + 4, y + 10, fill=ACCENT, r=3)
    draw_part(c, "beam", x + 10, y + 40, 12, 0.15)
    draw_part(c, "beam", x + 70, y - 10, 12, 1.2 + 0.05 * math.sin(t * 3))


def draw_person(c, x, y, t):
    c.circle(x, y - 95, 26, fill=(250, 214, 180), outline=(180, 140, 110), w=2)
    c.rect(x - 34, y - 64, x + 34, y + 40, fill=(70, 110, 170), r=16)
    sw = math.sin(t * 6) * 10
    c.line([(x + 25, y - 45), (x + 85, y - 30 + sw)], (70, 110, 170), 14)
    c.circle(x + 88, y - 30 + sw, 8, fill=(250, 214, 180))


def scene_presort(t):
    c = Canvas()
    header(c, "1", "人の作業：分解しながら「ざっくり5種類」に分けるだけ")
    draw_person(c, 130, 360, t)
    draw_robot(c, 330, 330, t)
    tub_w, gap, x0, ty = 132, 16, 520, 470
    centers = []
    counts = [0] * 5
    rng = random.Random(11)
    seq = list(KIND_TUB.keys())
    flights = []
    for i in range(34):
        k = rng.choice(seq)
        t0 = 0.4 + i * 0.24
        flights.append((k, t0, rng.uniform(-30, 30), rng.uniform(0, 6)))
    for i in range(5):
        cx = x0 + i * (tub_w + gap) + tub_w / 2
        centers.append(cx)
    for k, t0, jx, a0 in flights:
        if t >= t0 + 0.9:
            counts[KIND_TUB[k]] += 1
    for i, (letter, l1, l2) in enumerate(TUBS):
        cx = centers[i]
        col = CAT_COL[letter]
        fill = min(counts[i], 12) / 12
        c.poly([(cx - tub_w / 2, ty), (cx + tub_w / 2, ty), (cx + tub_w / 2 - 12, ty + 120),
                (cx - tub_w / 2 + 12, ty + 120)], fill=mix(col, WHITE, 0.75), outline=col, w=3)
        if fill > 0:
            fy = ty + 120 - 100 * fill
            c.rect(cx - tub_w / 2 + 16, fy, cx + tub_w / 2 - 16, ty + 116, fill=mix(col, WHITE, 0.45))
        c.circle(cx, ty - 112, 26, fill=col)
        c.text(cx, ty - 112, letter, 30, WHITE, "mm", bold=True)
        c.text(cx, ty - 70, l1, 15, TXT, "mm", bold=True)
        c.text(cx, ty - 50, l2, 15, TXT, "mm", bold=True)
        c.text(cx, ty + 140, f"{counts[i]} 個", 16, SUB, "mm")
    for k, t0, jx, a0 in flights:
        f = (t - t0) / 0.9
        if 0 <= f <= 1:
            sx, sy = 360, 300
            ex, ey = centers[KIND_TUB[k]] + jx, ty + 40
            x = lerp(sx, ex, f)
            y = lerp(sy, ey, f) - math.sin(f * math.pi) * 150
            draw_part(c, k, x, y, 7, a0 + f * 5)
    # 注記
    a = ease((t - 5.0) / 0.8)
    if a > 0:
        dx = centers[3]
        c.rect(dx - 70, 640 - 26, dx + 70, 640 + 2, fill=mix(BG, CAT_COL["D"], a * 0.25), r=6)
        c.text(dx, 627, "機械に通さない", 15, mix(BG, CAT_COL["D"], a), "mm", bold=True)
        c.text(160, 560, "1セット 約430〜620個", 20, mix(BG, TXT, a), "lm", bold=True)
        c.text(160, 590, "× 100セット ＝ 約4〜6万個", 20, mix(BG, TXT, a), "lm", bold=True)
    caption_seq(c, t, [(0, "人は分解しながら、5つの大きなケースに“考えずに”放り込むだけ"),
                       (4.5, "電子部品・ケーブル(D)は1セット十数点だけなので手で整理。A・B・C・Eを機械へ")])
    return c


# ================================================================ SCENE 3 (overall top view)
S_Y, L_Y = 215, 505
S_TUR, L_TUR = 140, 580
MOD_X = [860, 960, 1060, 1160]
BELT_END = 1225
RET_X, RET_Y = 1250, 642
V = {"S": (22, 44, 88), "L": (25, 50, 100)}
TOP_PS = {"S": 5.0, "L": 3.2}
BOX_MAP = {"pin_black": (0, 0), "pin_blue3": (0, 3), "axlepin": (1, 1), "bush": (1, 5),
           "halfbush": (2, 2), "gear8": (2, 6), "pin_gray": (3, 4),
           "axle8": (0, 2), "axle10": (0, 6), "axle12": (1, 0), "gear24": (1, 4),
           "conn_angle": (2, 3), "conn_perp": (3, 5)}
RING_R = 34


def ring_pos(line, m, b):
    cy = S_TUR if line == "S" else L_TUR
    a = -math.pi / 2 + b * math.pi / 4
    return MOD_X[m] + RING_R * math.cos(a), cy + RING_R * math.sin(a), a


class TopSim:
    def __init__(self):
        rng = random.Random(7)
        self.parts = []
        self.box_events = {}   # (line,m,b) -> list of arrival times
        self.turret_ev = {}    # (line,m) -> list of (t_center, angle)
        self.arm_ev = {}       # (line,m) -> list of t_push
        self.cam_ev = {"S": [], "L": []}
        self.init_counts = {}
        for line in "SL":
            for m in range(4):
                for b in range(8):
                    self.init_counts[(line, m, b)] = 0
        for k, (m, b) in BOX_MAP.items():
            self.init_counts[(KINDS[k][2], m, b)] = rng.randint(8, 30)
        t = 0.0
        while t < 120:
            n = rng.choice([1, 1, 2, 2, 3])
            for j in range(n):
                small = rng.random() < 0.6
                kind = rng.choice(SMALL if small else LARGE)
                self._add(rng, kind, t + j * 0.42)
            t += 1.45

    def _add(self, rng, kind, t0):
        line = KINDS[kind][2]
        oy = rng.uniform(-13, 13)
        a0 = rng.uniform(0, math.pi)
        ly = S_Y if line == "S" else L_Y
        v1, v2, v3 = V[line]
        pts = [(150, 360 + oy), (270, 360 + oy), (335, 360 + oy * 0.5)]
        sp = [30, 40]
        if line == "S":
            pts += [(405, 360 + oy * 0.4), (470, ly + oy * 0.3)]
        else:
            pts += [(460, 360 + oy * 0.4), (470, ly + oy * 0.3)]
        sp += [25, 70]
        pts += [(482, ly + oy * 0.3), (560, ly + oy * 0.1), (630, ly)]
        sp += [60, v1, v2]
        conf = rng.uniform(0.86, 0.995)
        reject = rng.random() < 0.1
        if reject:
            conf = rng.uniform(0.45, 0.75)
        cam_idx = len(pts)
        pts.append((730, ly))
        sp.append(v3)
        if reject:
            pts += [(BELT_END, ly), (RET_X, ly), (RET_X, RET_Y), (95, RET_Y), (95, 430)]
            sp += [v3, v3, 120, 160, 120]
            target = None
        else:
            m, b = BOX_MAP[kind]
            mx = MOD_X[m]
            ty = S_TUR if line == "S" else L_TUR
            bx, by, ang = ring_pos(line, m, b)
            pts += [(mx, ly), (mx, ty), (bx, by)]
            sp += [v3, 70, 60]
            target = (line, m, b)
        p = Path(t0, pts, sp)
        self.cam_ev[line].append((p.times[cam_idx], kind, conf, reject))
        if target:
            line_, m, b = target
            self.box_events.setdefault(target, []).append(p.t1)
            self.turret_ev.setdefault((line, m), []).append((p.times[-2], ring_pos(line, m, b)[2]))
            self.arm_ev.setdefault((line, m), []).append(p.times[-3])
        self.parts.append(dict(kind=kind, line=line, path=p, a0=a0, target=target, reject=reject))
        for v in self.turret_ev.values():
            v.sort()

    def count(self, key, t):
        return self.init_counts[key] + bisect.bisect_right(sorted(self.box_events.get(key, [])), t)

    def turret_angle(self, line, m, t):
        cur = -math.pi / 2
        for tc, ang in self.turret_ev.get((line, m), []):
            start = tc - 1.0
            if t < start:
                break
            f = ease((t - start) / 0.5)
            d = (ang - cur + math.pi) % (2 * math.pi) - math.pi
            cur = cur + d * f
            if f < 1:
                break
        return cur

    def arm_angle(self, line, m, t):
        best = 0.0
        for tp in self.arm_ev.get((line, m), []):
            dt = t - tp
            if -0.15 <= dt <= 0.6:
                f = ease((dt + 0.15) / 0.3) if dt < 0.15 else 1 - ease((dt - 0.3) / 0.3)
                best = max(best, f)
        return best


TOPSIM = None


def draw_top_layout(c, t, reveal=99, sim=None, st=0.0):
    """全体レイアウト（上から）。reveal: 何番目の要素まで描くか。"""
    # 8 再投入コンベア（下を通す）
    if reveal >= 8:
        belt_v(c, RET_X, S_Y, RET_Y, 12, 120, st)
        belt_h(c, 95, RET_X + 6, RET_Y, 12, -160, st)
        belt_v(c, 95, 430, RET_Y, 12, -120, st)
    # 1 ホッパー
    if reveal >= 1:
        c.rect(40, 290, 150, 430, fill=(200, 206, 216), outline=DGRAY, w=2.5, r=6)
        c.rect(52, 302, 138, 418, fill=(184, 190, 202), r=4)
        rng = random.Random(5)
        for i in range(26):
            k = rng.choice(SMALL + LARGE)
            draw_part(c, k, rng.uniform(58, 132), rng.uniform(310, 410), TOP_PS[KINDS[k][2]] * 0.9,
                      rng.uniform(0, 6.3))
    # 2 昇降コンベア
    if reveal >= 2:
        c.rect(150, 336, 270, 384, fill=BELT, outline=FRAME, w=1.5)
        off = (st * 30) % 24
        x = 150 + off
        while x < 270:
            c.line([(x, 338), (x, 382)], (200, 200, 205), 2.5)
            x += 24
    # 3 振動シュート
    if reveal >= 3:
        vib = math.sin(st * 70) * 1.2
        c.rect(270, 344 + vib, 336, 376 + vib, fill=(175, 182, 194), outline=DGRAY, w=1.5)
    # 4 回転ふるい（トロンメル）
    if reveal >= 4:
        c.rect(336, 330, 462, 390, fill=(150, 160, 176), outline=DGRAY, w=2, r=10)
        ph = (st * 18) % 12
        for gx in range(342, 458, 12):
            for gy in range(334, 388, 12):
                yy = gy + ph
                if yy < 388:
                    c.rect(gx, yy, gx + 5, min(yy + 5, 388), fill=(110, 118, 132))
        # 分岐シュート
        c.poly([(395, 330), (415, 330), (482, S_Y + 12), (470, S_Y - 12)], fill=(200, 206, 216, 200),
               outline=FRAME)
        c.poly([(452, 390), (468, 390), (482, L_Y + 12), (470, L_Y - 12)], fill=(200, 206, 216, 200),
               outline=FRAME)
    # 5 加速整列ベルト ×3（各ライン）
    if reveal >= 5:
        for line, ly in (("S", S_Y), ("L", L_Y)):
            v1, v2, v3 = V[line]
            belt_h(c, 482, 560, ly, 30, v1, st)
            belt_h(c, 560, 630, ly, 26, v2, st)
            belt_h(c, 630, 700, ly, 22, v3, st)
            c.line([(484, ly - 15), (560, ly - 6)], (230, 160, 60), 2)
            c.line([(484, ly + 15), (560, ly + 6)], (230, 160, 60), 2)
    # 6 撮影ベルト
    if reveal >= 6:
        for line, ly in (("S", S_Y), ("L", L_Y)):
            belt_h(c, 700, 760, ly, 22, V[line][2], st, col=(232, 234, 238), stripe=(214, 216, 222))
    # 7 振り分けベルト＋モジュール
    if reveal >= 7:
        for line, ly, ty in (("S", S_Y, S_TUR), ("L", L_Y, L_TUR)):
            belt_h(c, 760, BELT_END, ly, 22, V[line][2], st)
            for m, mx in enumerate(MOD_X):
                c.circle(mx, ty, RING_R + 13, fill=(214, 200, 170), outline=(170, 150, 110), w=1.5)
                for b in range(8):
                    bx, by, a = ring_pos(line, m, b)
                    key = (line, m, b)
                    c.rect(bx - 7, by - 7, bx + 7, by + 7, fill=(250, 250, 250), outline=DGRAY, w=1)
                    if sim:
                        n = sim.count(key, st)
                        if n:
                            kind = [k for k, v in BOX_MAP.items() if v == (m, b) and KINDS[k][2] == line]
                            colr = KINDS[kind[0]][3] if kind else LGRAY
                            h = 12 * min(n / 60, 1)
                            c.rect(bx - 6, by + 6 - h, bx + 6, by + 6, fill=colr)
                ang = sim.turret_angle(line, m, st) if sim else -math.pi / 2
                c.line([(mx, ty), (mx + 24 * math.cos(ang), ty + 24 * math.sin(ang))], ACCENT, 5)
                c.circle(mx, ty, 6, fill=ACCENT)
                # 押し出しアーム
                side = 1 if line == "S" else -1
                px, py = mx - 14, ly + side * 14
                f = sim.arm_angle(line, m, st) if sim else 0
                aa = -side * math.radians(75) * f
                c.line([(px, py), (px + 26 * math.cos(aa), py + 26 * math.sin(aa))], (60, 120, 210), 3.5)
                c.circle(px, py, 3, fill=(60, 120, 210))
                # 到着センサー
                c.circle(mx - 24, ly - side * 15, 3.2, fill=(230, 60, 60))
            c.rect(BELT_END - 4, ly - 13, BELT_END + 2, ly + 13, fill=DGRAY)


def draw_top_overlays(c, reveal, st, sim):
    if reveal >= 6:
        for line, ly in (("S", S_Y), ("L", L_Y)):
            c.rect(700, ly - 26, 760, ly + 26, fill=(255, 250, 220, 90), outline=(200, 170, 60), w=1.5, r=4)
            camera_icon(c, 730, ly, 0.6)
            if sim:
                for tc, kind, conf, rej in sim.cam_ev[line]:
                    dt = st - tc
                    if 0 <= dt < 0.12:
                        c.circle(730, ly, 30, fill=(255, 255, 200, 110))
                    if 0 <= dt < 1.1:
                        name = KINDS[kind][0]
                        s = f"{name} {conf * 100:.0f}%" if not rej else f"判定保留 {conf * 100:.0f}% → 再投入"
                        ty = ly - 46 if line == "S" else ly + 46
                        label(c, 730, ty, s, 13, RED if rej else GREEN, bold=True)


LABELS3 = [
    (1, 95, 276, "① ホッパー"),
    (2, 210, 400, "② 段付き昇降コンベア"),
    (3, 303, 322, "③ 振動シュート"),
    (4, 400, 410, "④ 回転ふるい"),
    (5, 591, 252, "⑤ 加速整列ベルト×3"),
    (5, 591, 468, "⑤ 加速整列ベルト×3"),
    (6, 640, 160, "⑥ 撮影（カメラ）"),
    (6, 640, 560, "⑥ 撮影（カメラ）"),
    (7, 1010, 84, "⑦ 振り分けモジュール（各EV3 1台・8箱／実機は小物6台・大物5台）"),
    (7, 1010, 534, "⑦ 振り分けモジュール"),
    (8, 680, 626, "⑧ 再投入コンベア（判定保留はホッパーへ戻る）"),
]


def scene_overall(t):
    global TOPSIM
    if TOPSIM is None:
        TOPSIM = TopSim()
    c = Canvas()
    header(c, "2", "システム全体レイアウト（上から見た図）— カテゴリBを処理中の例")
    build = 6.0
    reveal = int(1 + t / build * 8) if t < build else 99
    live = t >= build
    st = 30 + (t - build) if live else 0
    sim = TOPSIM if live else None
    draw_top_layout(c, t, reveal, sim, st)
    if live:
        for p in TOPSIM.parts:
            path = p["path"]
            if path.t0 <= st <= path.t1:
                (x, y), idx = path.at(st)
                if p["reject"] and x >= RET_X - 1 and y >= RET_Y - 1 and x <= 100 and y <= 430.5:
                    continue
                ang = p["a0"] * clamp((630 - x) / 150) if 470 < x < 1240 else p["a0"]
                if p["target"] and idx >= len(path.pts) - 3 and x == path.pts[-3][0]:
                    ang = 0
                draw_part(c, p["kind"], x, y, TOP_PS[p["line"]], ang)
    draw_top_overlays(c, reveal, st, sim)
    c.text(482, S_Y - 30, "小物ライン", 15, (40, 90, 170), "lm", bold=True)
    c.text(482, L_Y + 32, "大物ライン", 15, (40, 90, 170), "lm", bold=True)
    for r, x, y, s in LABELS3:
        if reveal >= r:
            label(c, x, y, s, 13, TXT, bold=True)
    caption_seq(c, t, [
        (0, "全体の流れ：ホッパー → 取り出し → 大小2ラインに分岐 → 整列 → 撮影 → 振り分け"),
        (build, "ケースごとガラガラ投入 → 段付きコンベアが少しずつ持ち上げ、振動シュートでほぐす"),
        (build + 5, "回転ふるいで小物と大物を自動分岐 → 速度の違うベルトで間隔を広げて1個ずつに"),
        (build + 10, "カメラで種類を判定 → 担当モジュールが押し出し、回転シュートが該当の箱へ"),
        (build + 15, "自信度の低い部品は再投入コンベアでホッパーへ戻り、もう一度流れる"),
    ])
    return c


# ================================================================ SCENE 4 (feeder side view)
EB = (300, 590)
ET = (640, 250)
E_LEN = math.dist(EB, ET)
E_DIR = ((ET[0] - EB[0]) / E_LEN, (ET[1] - EB[1]) / E_LEN)
E_NRM = (E_DIR[1], -E_DIR[0])  # 左上向き
CLEAT_SP, E_V = 60.0, 45.0
CH0, CH1 = (652, 262), (780, 292)
TR0, TR1 = (790, 300), (1080, 330)
TR_R = 42


def tr_axis_y(x):
    return lerp(TR0[1], TR1[1], (x - TR0[0]) / (TR1[0] - TR0[0]))


def cleat_parts(k):
    rng = random.Random(1000 + k)
    n = rng.choice([1, 2, 2, 3, 0, 2])
    out = []
    for j in range(n):
        small = rng.random() < 0.6
        out.append((rng.choice(SMALL if small else LARGE), rng.uniform(0, 6.3)))
    back = n == 3
    return out, back, rng


def feeder_ps(kind):
    return 10.0 if KINDS[kind][2] == "S" else 6.0


def scene_feeder(t):
    c = Canvas()
    header(c, "3", "取り出し機構：ホッパー → 段付き昇降コンベア → 振動シュート → 回転ふるい")
    st = t + 20
    dump = clamp((t - 0.3) / 1.6)
    # ケースを傾けて投入
    tub_ang = -ease(dump) * 1.9 if t < 3.5 else -1.9 * (1 - ease((t - 3.5) / 1.0))
    tub = rot_pts([(-70, -40), (70, -40), (58, 40), (-58, 40)], tub_ang, 140, 190)
    c.poly(tub, fill=mix(CAT_COL["B"], WHITE, 0.6), outline=CAT_COL["B"], w=3)
    cx, cy = rot_pts([(0, 0)], tub_ang, 140, 190)[0]
    c.text(cx, cy, "B", 26, CAT_COL["B"], "mm", bold=True)
    rng = random.Random(21)
    for i in range(40):
        t0 = 0.6 + i * 0.03
        f = (t - t0) / 0.7
        if 0 <= f <= 1:
            k = rng.choice(SMALL + LARGE)
            x = lerp(90, 170 + rng.uniform(-20, 40), f)
            y = 190 + 380 * f * f + rng.uniform(-10, 10)
            draw_part(c, k, x, y, feeder_ps(k), rng.uniform(0, 6) + f * 4)
        else:
            rng.choice(SMALL + LARGE)
            rng.uniform(-20, 40)
            rng.uniform(-10, 10)
            rng.uniform(0, 6)
    if 0.8 < t < 2.4:
        c.text(280, 210, "ガラガラ…", 30, ACCENT, "mm", bold=True)
    # ホッパー壁
    c.poly([(70, 290), (90, 290), (EB[0] - 4, EB[1] + 18), (EB[0] - 30, EB[1] + 18)],
           fill=(170, 176, 188), outline=DGRAY, w=2)
    c.text(110, 470, "① ホッパー", 18, TXT, "mm", bold=True)
    c.text(110, 494, "（大容量・斜め壁）", 14, SUB, "mm")
    # 山
    rng = random.Random(9)
    npile = 22 + int(14 * dump)
    for i in range(npile):
        y = rng.uniform(480, 590)
        xl = 90 + (y - 290) * (EB[0] - 30 - 90) / (EB[1] + 18 - 290)
        xr = EB[0] - (y - EB[1]) * (-E_DIR[0] / E_DIR[1]) - 10
        k = rng.choice(SMALL + LARGE)
        if xr > xl + 4:
            draw_part(c, k, rng.uniform(xl + 6, xr - 2), y, feeder_ps(k), rng.uniform(0, 6.3))
    # 昇降ベルト
    nx, ny = E_NRM
    c.poly([(EB[0] + nx * 2, EB[1] + ny * 2), (ET[0] + nx * 2, ET[1] + ny * 2),
            (ET[0] - nx * 16, ET[1] - ny * 16), (EB[0] - nx * 16, EB[1] - ny * 16)], fill=BELT, outline=FRAME)
    c.circle(EB[0] - nx * 7, EB[1] - ny * 7, 11, fill=DGRAY)
    c.circle(ET[0] - nx * 7, ET[1] - ny * 7, 11, fill=DGRAY)
    off = (st * E_V) % CLEAT_SP
    s = off
    while s < E_LEN:
        bx, by = EB[0] + E_DIR[0] * s, EB[1] + E_DIR[1] * s
        c.line([(bx, by), (bx + nx * 16, by + ny * 16)], (40, 44, 52), 5)
        s += CLEAT_SP
    # クリート上の部品
    kmax = int((st * E_V) // CLEAT_SP) + 2
    for k in range(kmax - 30, kmax):
        s = st * E_V - k * CLEAT_SP
        parts, back, r2 = cleat_parts(k)
        t_top = (k * CLEAT_SP + E_LEN) / E_V
        for j, (kind, a0) in enumerate(parts):
            if 0 <= s <= E_LEN:
                if back and j == 2:
                    s_fall = E_LEN * 0.45
                    if s > s_fall:
                        tf = (s - s_fall) / E_V
                        ss = s_fall - 140 * tf
                        if ss < 0:
                            continue
                        px = EB[0] + E_DIR[0] * ss + nx * 18
                        py = EB[1] + E_DIR[1] * ss + ny * 18
                        draw_part(c, kind, px, py, feeder_ps(kind), a0 + tf * 8)
                        if tf < 0.8:
                            label(c, px + 60, py - 10, "滑り落ちて戻る", 12, RED)
                        continue
                ss = s + 7 + j * 2
                h = 9 + j * 9
                px = EB[0] + E_DIR[0] * ss + nx * h
                py = EB[1] + E_DIR[1] * ss + ny * h
                draw_part(c, kind, px, py, feeder_ps(kind), a0)
            elif s > E_LEN:
                if back and j == 2:
                    continue
                td = st - t_top - j * 0.32
                if td < 0:
                    continue
                draw_feed_after_top(c, st, kind, a0, td, j)
    # 振動シュート
    vib = math.sin(st * 75) * 1.6
    c.poly([(CH0[0], CH0[1] + 8 + vib), (CH1[0], CH1[1] + 8 + vib), (CH1[0], CH1[1] + 16 + vib),
            (CH0[0], CH0[1] + 16 + vib)], fill=(175, 182, 194), outline=DGRAY, w=1.5)
    c.text(715, 330, "③ 振動シュート", 16, TXT, "mm", bold=True)
    c.text(715, 350, "(偏心おもり付モーター)", 13, SUB, "mm")
    # トロンメル
    ax0, ax1 = TR0, TR1
    poly = [(ax0[0], ax0[1] - TR_R), (ax1[0], ax1[1] - TR_R), (ax1[0], ax1[1] + TR_R), (ax0[0], ax0[1] + TR_R)]
    c.poly(poly, fill=(160, 170, 186, 140), outline=DGRAY, w=2.5)
    ph = (st * 22) % 16
    for gx in range(ax0[0] + 8, ax1[0] - 6, 16):
        ay = tr_axis_y(gx)
        for gyo in range(-TR_R, TR_R, 16):
            yy = ay + gyo + ph
            if ay - TR_R + 2 < yy < ay + TR_R - 8:
                c.rect(gx, yy, gx + 7, yy + 7, outline=(90, 98, 112), w=1)
    c.text(935, 232, "④ 回転ふるい（トロンメル）", 17, TXT, "mm", bold=True)
    c.text(935, 252, "穴より小さい部品だけ落ちる", 13, SUB, "mm")
    # 下のシュートとベルト
    c.poly([(830, 372), (1040, 380), (985, 540), (935, 540)], fill=(200, 206, 216, 170), outline=FRAME)
    belt_h(c, 880, 1280, 600, 18, 80, st)
    c.text(1180, 630, "小物ライン →", 17, (40, 90, 170), "mm", bold=True)
    belt_h(c, 1090, 1280, 420, 18, 80, st)
    c.text(1190, 450, "大物ライン →", 17, (40, 90, 170), "mm", bold=True)
    c.text(470, 270, "② 段付き昇降コンベア", 18, TXT, "mm", bold=True)
    c.text(470, 292, "1段に乗るのは2〜3個まで", 14, SUB, "mm")
    # EV3
    ev3_icon(c, 560, 470, 0.8, "EV3-01")
    c.dashed((560, 445), (ET[0] - 10, ET[1] + 10), (120, 130, 150), 1.5)
    ev3_icon(c, 1120, 210, 0.8, "EV3-02")
    c.dashed((1100, 210), (1070, 300), (120, 130, 150), 1.5)
    caption_seq(c, t, [(0, "ケースごと一気に投入OK。ホッパーの斜め壁が勢いを受け止める"),
                       (3.5, "段付きコンベア：段の高さで1回に運ぶ量が決まる。乗り切らない分は自然に戻る"),
                       (8, "回転ふるい：小物は穴から落ちて小物ラインへ、大物は出口から大物ラインへ")])
    return c


def draw_feed_after_top(c, st, kind, a0, td, j):
    """昇降コンベアの頂上から先（シュート→トロンメル→各ライン）の位置。"""
    ps = feeder_ps(kind)
    small = KINDS[kind][2] == "S"
    vib = math.sin(st * 75) * 1.6
    t_ch = math.dist(CH0, CH1) / 50
    if td < 0.25:
        f = td / 0.25
        draw_part(c, kind, lerp(ET[0], CH0[0], f), lerp(ET[1] - 10, CH0[1], f), ps, a0)
        return
    td -= 0.25
    if td < t_ch:
        f = td / t_ch
        draw_part(c, kind, lerp(CH0[0], CH1[0], f), lerp(CH0[1], CH1[1], f) + vib, ps, a0 + f)
        return
    td -= t_ch
    x_fall = 860 + (hash((kind, round(a0, 3))) % 140)
    vx = 32
    if td < 0.25:
        f = td / 0.25
        draw_part(c, kind, lerp(CH1[0], TR0[0] + 12, f), lerp(CH1[1], tr_axis_y(TR0[0]) + 20, f), ps, a0)
        return
    td -= 0.25
    x = TR0[0] + 12 + vx * td
    x_end = TR1[0] - 6
    if small and x >= x_fall:
        t_in = (x_fall - TR0[0] - 12) / vx
        tf = td - t_in
        y0 = tr_axis_y(x_fall) + TR_R
        if tf < 0.45:
            f = tf / 0.45
            draw_part(c, kind, lerp(x_fall, 960, f), lerp(y0, 560, f * f), ps, a0 + tf * 6)
        elif tf < 0.65:
            f = (tf - 0.45) / 0.2
            draw_part(c, kind, 960, lerp(560, 594, f), ps, a0)
        else:
            x2 = 960 + (tf - 0.65) * 80
            if x2 < 1290:
                draw_part(c, kind, x2, 594, ps, a0)
        return
    if x < x_end:
        ay = tr_axis_y(x)
        y = ay + TR_R - 10 - abs(math.sin(td * 3.1 + a0)) * 40
        draw_part(c, kind, x, y, ps, a0 + td * 3)
        return
    t_out = (x_end - TR0[0] - 12) / vx
    tf = td - t_out
    if tf < 0.35:
        f = tf / 0.35
        draw_part(c, kind, lerp(x_end, 1110, f), lerp(tr_axis_y(x_end) + 20, 413, f * f), ps, a0 + tf * 5)
    else:
        x2 = 1110 + (tf - 0.35) * 80
        if x2 < 1290:
            draw_part(c, kind, x2, 413, ps, a0 * 0.3)


# ================================================================ SCENE 5 (singulation)
SG = [(90, 420, 50, "ベルト1（遅い ×1）", "EV3 モーターA"),
      (420, 780, 100, "ベルト2（×2）", "モーターB"),
      (780, 1240, 200, "ベルト3（速い ×4）", "モーターC")]
SG_Y = 330


def sg_path(t0, oy, a0):
    pts = [(90, SG_Y + oy), (300, SG_Y + oy * 0.2), (420, SG_Y), (780, SG_Y), (1300, SG_Y)]
    return Path(t0, pts, [50, 50, 100, 200])


def scene_singulate(t):
    c = Canvas()
    header(c, "4", "整列：速度の違うベルトを直列に → 間隔が自動で広がる")
    st = t + 14
    for x0, x1, v, n1, n2 in SG:
        w = 120 if x0 == 90 else 70
        belt_h(c, x0, x1, SG_Y, w, v, st)
        c.text((x0 + x1) / 2, SG_Y - 95, n1, 20, TXT, "mm", bold=True)
        c.text((x0 + x1) / 2, SG_Y - 70, n2, 15, SUB, "mm")
        c.circle(x1, SG_Y, 6, fill=DGRAY)
    # V字ガイド
    c.line([(90, SG_Y - 70), (300, SG_Y - 32), (420, SG_Y - 32)], ACCENT, 5)
    c.line([(90, SG_Y + 70), (300, SG_Y + 32), (420, SG_Y + 32)], ACCENT, 5)
    c.text(200, SG_Y + 105, "V字ガイドで1列に", 16, ACCENT, "mm", bold=True)
    # ならしフラップ
    c.rect(330, SG_Y - 44, 340, SG_Y + 44, fill=(60, 120, 210, 170), outline=(40, 90, 170))
    c.text(335, SG_Y + 105, "ならしフラップ", 16, (40, 90, 170), "lm", bold=True)
    c.text(335, SG_Y + 126, "（重なりを崩す）", 14, (40, 90, 170), "lm")
    rng = random.Random(4)
    movers = []
    tt = 0.0
    while tt < 60:
        n = rng.choice([3, 4, 4, 5])
        for j in range(n):
            kind = rng.choice(SMALL)
            movers.append((kind, sg_path(tt + j * 0.32, rng.uniform(-40, 40), 0), rng.uniform(0, 3.1)))
        tt += 2.6
    pos = []
    for kind, p, a0 in movers:
        if p.t0 <= st <= p.t1:
            (x, y), idx = p.at(st)
            ang = a0 * clamp((420 - x) / 330)
            if x > 1250:
                continue
            draw_part(c, kind, x, y, 13, ang)
            pos.append(x)
    # 間隔表示
    pos.sort()
    for (x0, x1, v, *_r) in SG:
        inside = [x for x in pos if x0 + 15 < x < x1 - 15]
        if len(inside) >= 2:
            gaps = [(b - a, a, b) for a, b in zip(inside, inside[1:])]
            g, a, b = min(gaps)
            y = SG_Y + 55
            c.line([(a, y), (b, y)], GREEN, 2)
            c.line([(a, y - 6), (a, y + 6)], GREEN, 2)
            c.line([(b, y - 6), (b, y + 6)], GREEN, 2)
            c.text((a + b) / 2, y + 16, f"間隔 {g / 13 * 8:.0f}mm", 14, GREEN, "mm", bold=True)
    # 説明
    c.rect(90, 500, 1240, 640, fill=(255, 255, 255), outline=(200, 206, 216), r=10)
    c.text(110, 530, "原理：部品どうしの「時間間隔」は変わらないので、ベルト速度が2倍になると距離の間隔も2倍になる", 18, TXT,
           "lm", bold=True)
    c.text(110, 565, "・小物ライン：ベルト1にV字ガイド → 1列に。ならしフラップで上に乗った部品を落とす", 16, SUB, "lm")
    c.text(110, 593, "・PCはカメラ映像から「近すぎる2個」を検出したら、そのペアは判定保留にして再投入へ回す", 16, SUB, "lm")
    c.text(110, 621, "・3本のベルトは1台のEV3（モーターA/B/C）で駆動。速度比はソフトで調整できる", 16, SUB, "lm")
    caption_seq(c, t, [(0, "かたまって来た部品も、ベルトを乗り移るたびに間隔が倍に広がる"),
                       (5, "重なったまま撮影しないことが、認識精度を上げるいちばんの近道")])
    return c


# ================================================================ SCENE 6 (vision)
VIS_SEQ = ["pin_black", "bush", "pin_blue3", "gear8", "axlepin", "halfbush", "pin_gray", "pin_black",
           "bush", "pin_blue3"]


def scene_vision(t):
    c = Canvas()
    header(c, "5", "撮影・識別：白ベルト＋ライトボックス＋ミラー → PCで画像認識")
    st = t
    # 側面図
    by = 520
    belt_h(c, 40, 700, by, 26, 120, st, col=(236, 238, 242), stripe=(214, 216, 222))
    c.poly([(200, 300), (560, 300), (620, by - 14), (140, by - 14)], fill=(255, 248, 210, 80),
           outline=(200, 170, 60), w=2)
    c.line([(160, 430), (210, 310)], (250, 200, 60), 5)
    c.line([(600, 430), (550, 310)], (250, 200, 60), 5)
    c.text(380, 286, "LEDライトボックス（拡散光で影を消す）", 15, (150, 120, 30), "mm", bold=True)
    c.poly([(380, 330), (230, by - 14), (530, by - 14)], fill=(120, 170, 255, 50))
    camera_icon(c, 380, 320, 1.3)
    c.text(410, 320, "USBカメラ（真上）", 15, TXT, "lm", bold=True)
    # ミラー
    c.line([(600, by - 20), (660, by - 80)], (120, 170, 230), 6)
    c.text(660, by - 100, "45°ミラー", 14, (40, 90, 170), "mm", bold=True)
    c.text(660, by - 82, "側面も同時に写す", 12, (40, 90, 170), "mm")
    period = 1.3
    cur = None
    for i in range(40):
        t0 = i * period - 3
        x = 40 + (st - t0) * 120
        if 40 <= x <= 700:
            kind = VIS_SEQ[i % len(VIS_SEQ)]
            draw_part(c, kind, x, by - 16, 12, 0)
        if x >= 380 and (cur is None or x < cur[1]):
            cur = (i, x)
    if cur and cur[1] - 380 < 14:
        c.poly([(380, 330), (230, by - 14), (530, by - 14)], fill=(255, 255, 255, 90))
    c.text(370, 590, "背景が白で一定 → 背景差分で部品だけ切り出せる", 16, TXT, "mm", bold=True)
    c.text(370, 615, "ベルトのエンコーダ値で、撮影した部品の位置を追跡", 15, SUB, "mm")
    # PC画面
    px0, py0, px1, py1 = 730, 80, 1250, 650
    c.rect(px0, py0, px1, py1, fill=(28, 32, 42), r=10)
    c.text(px0 + 16, py0 + 22, "PC2  小物ライン認識", 17, WHITE, "lm", bold=True)
    c.text(px1 - 16, py0 + 22, "カテゴリ B", 15, (255, 190, 120), "rm", bold=True)
    c.rect(px0 + 14, py0 + 44, px1 - 14, py0 + 250, fill=(246, 246, 246))
    c.line([(px0 + 360, py0 + 44), (px0 + 360, py0 + 250)], (180, 180, 180), 2)
    c.text(px0 + 24, py0 + 60, "上面", 12, SUB, "lm")
    c.text(px0 + 370, py0 + 60, "側面(ミラー)", 12, SUB, "lm")
    results = []
    if cur is not None:
        idx = cur[0] - 1
        for j in range(idx, idx - 6, -1):
            if j >= 0:
                results.append(VIS_SEQ[j % len(VIS_SEQ)])
    if results:
        k = results[0]
        draw_part(c, k, px0 + 190, py0 + 150, 34, 0.35)
        c.rect(px0 + 80, py0 + 95, px0 + 300, py0 + 205, outline=(40, 200, 90), w=2.5)
        if k.startswith("gear") or "bush" in k:
            rect_rot(c, px0 + 435, py0 + 150, 1.0 * 34 if k.startswith("gear") else 0.5 * 34, 1.1 * 34,
                     0, KINDS[k][3], darker(KINDS[k][3]))
        else:
            draw_part(c, k, px0 + 435, py0 + 150, 26, 0)
        c.rect(px0 + 375, py0 + 110, px0 + 495, py0 + 190, outline=(40, 200, 90), w=2.5)
    # 結果
    c.text(px0 + 16, py0 + 275, "判定結果（新しい順）", 14, (190, 200, 215), "lm", bold=True)
    rngc = random.Random(int(st / period))
    for j, k in enumerate(results[:6]):
        y = py0 + 305 + j * 30
        conf = 0.93 + 0.06 * random.Random(hash(k) + j + int(st / period)).random()
        m, b = BOX_MAP[k]
        colr = (120, 230, 150) if j == 0 else (170, 180, 195)
        c.text(px0 + 16, y, f"{KINDS[k][1]:>6}", 15, colr, "lm", bold=j == 0)
        c.text(px0 + 90, y, KINDS[k][0], 15, colr, "lm", bold=j == 0)
        c.text(px0 + 300, y, f"{conf * 100:.1f}%", 15, colr, "lm")
        c.text(px0 + 380, y, f"→ S-{m + 1}-{b + 1}", 15, colr, "lm", bold=j == 0)
    _ = rngc
    c.rect(px0 + 14, py1 - 100, px1 - 14, py1 - 14, fill=(40, 46, 60), r=6)
    steps = ["切り出し", "CNN分類", "寸法・色チェック", "行き先決定"]
    for i, s in enumerate(steps):
        x = px0 + 30 + i * 122
        active = int(st * 3) % 4 == i
        c.rect(x, py1 - 88, x + 108, py1 - 58, fill=ACCENT if active else (70, 78, 96), r=5)
        c.text(x + 54, py1 - 73, s, 13, WHITE, "mm", bold=True)
        if i < 3:
            c.arrow((x + 110, py1 - 73), (x + 120, py1 - 73), (180, 190, 210), 2, 6)
    c.text(px0 + 30, py1 - 34, "自信度が低い／2個重なり → 判定保留（再投入）", 14, (255, 170, 150), "lm")
    caption_seq(c, t, [(0, "影の出ない白い撮影台を、真上のカメラと45°ミラーで上面・側面を同時に撮る"),
                       (5, "教示モード：1種類だけ流すと学習画像を自動収集。100セット分あるので素材は豊富")])
    return c


# ================================================================ SCENE 7 (distribution module)
DM_Y = 250
DM_X = [380, 860]
DM_TY = 470
DM_R = 118
DM_V = 150
DM_LABELS = [["2780", "6558", "43093", "3673", "3713", "32123", "3647", "予備"],
             ["2780", "2780", "6558", "43093", "3713", "3713", "32123", "予備"]]
DM_SEQ = [(0, 0), (1, 4), (None, None), (0, 2), (1, 1), (0, 5), (0, 1), (1, 6), (0, 0), (1, 3),
          (None, None), (0, 6), (1, 0), (0, 3), (1, 5), (0, 4)]
DM_KIND = {"2780": "pin_black", "6558": "pin_blue3", "43093": "axlepin", "3673": "pin_gray",
           "3713": "bush", "32123": "halfbush", "3647": "gear8", "予備": "pin_black"}


def dm_ring(m, b):
    a = -math.pi / 2 + b * math.pi / 4
    return DM_X[m] + DM_R * math.cos(a), DM_TY + DM_R * math.sin(a), a


def dm_parts():
    out = []
    for i in range(80):
        m, b = DM_SEQ[i % len(DM_SEQ)]
        t0 = i * 1.05 - 6
        kind = DM_KIND[DM_LABELS[m][b]] if m is not None else "pin_gray"
        if m is None:
            p = Path(t0, [(-20, DM_Y), (1300, DM_Y)], [DM_V])
            out.append((kind, p, None, None, None))
            continue
        mx = DM_X[m]
        bx, by, a = dm_ring(m, b)
        p = Path(t0, [(-20, DM_Y), (mx, DM_Y), (mx, DM_Y + 30), (mx, DM_TY), (bx, by)],
                 [DM_V, -0.3, 230, 260])
        out.append((kind, p, m, b, a))
    return out


DMP = dm_parts()


def scene_module(t):
    c = Canvas()
    header(c, "6", "振り分けモジュール：EV3 1台で8箱（押し出しアーム＋回転シュート）")
    st = t + 10
    belt_h(c, 0, W, DM_Y, 60, DM_V, st)
    counts = {}
    turret = {0: -math.pi / 2, 1: -math.pi / 2}
    arm = {0: 0.0, 1: 0.0}
    sensor = {0: False, 1: False}
    for kind, p, m, b, a in DMP:
        if m is None:
            continue
        t_arr = p.times[1]
        t_c = p.times[3]
        if p.t1 <= st:
            counts[(m, b)] = counts.get((m, b), 0) + 1
        start = t_c - 1.0
        if st >= start:
            f = ease((st - start) / 0.5)
            cur = turret[m]
            d = (a - cur + math.pi) % (2 * math.pi) - math.pi
            turret[m] = cur + d * f
        dt = st - t_arr
        if -0.1 <= dt <= 0.75:
            f = ease((dt + 0.1) / 0.3) if dt < 0.2 else 1 - ease((dt - 0.35) / 0.35)
            arm[m] = max(arm[m], f)
        if -0.55 <= dt <= -0.35:
            sensor[m] = True
    for m, mx in enumerate(DM_X):
        # スロープ
        c.poly([(mx - 26, DM_Y + 30), (mx + 26, DM_Y + 30), (mx + 18, DM_TY - 20), (mx - 18, DM_TY - 20)],
               fill=(200, 206, 216), outline=FRAME, w=1.5)
        c.circle(mx, DM_TY, DM_R + 40, fill=(222, 208, 176), outline=(170, 150, 110), w=2)
        for b in range(8):
            bx, by, _ = dm_ring(m, b)
            c.rect(bx - 27, by - 27, bx + 27, by + 27, fill=(252, 252, 252), outline=DGRAY, w=1.5, r=3)
            lab = DM_LABELS[m][b]
            n = counts.get((m, b), 0) + (10 if lab != "予備" else 0)
            if lab != "予備":
                h = 40 * min(n / 30, 1)
                c.rect(bx - 22, by + 22 - h, bx + 22, by + 22, fill=mix(KINDS[DM_KIND[lab]][3], WHITE, 0.3))
            c.text(bx, by - 15, lab, 12, TXT, "mm", bold=True)
            if m == 1 and lab == "2780":
                c.text(bx, by + 2, "あふれ用", 10, RED, "mm")
        ang = turret[m]
        c.line([(mx, DM_TY), (mx + 78 * math.cos(ang), DM_TY + 78 * math.sin(ang))], ACCENT, 16)
        c.circle(mx, DM_TY, 20, fill=ACCENT, outline=darker(ACCENT), w=2)
        # センサー
        sx = mx - 70
        c.rect(sx - 10, DM_Y - 48, sx + 10, DM_Y - 30, fill=(240, 240, 240), outline=DGRAY)
        c.circle(sx, DM_Y - 34, 4, fill=(255, 60, 60) if sensor[m] else (120, 40, 40))
        if sensor[m]:
            c.poly([(sx - 4, DM_Y - 30), (sx + 4, DM_Y - 30), (sx + 12, DM_Y + 20), (sx - 12, DM_Y + 20)],
                   fill=(255, 60, 60, 70))
        # アーム
        px, py = mx - 50, DM_Y - 38
        a2 = math.radians(80) * arm[m]
        c.line([(px, py), (px + 95 * math.cos(a2), py + 95 * math.sin(a2))], (60, 120, 210), 9)
        c.circle(px, py, 9, fill=(40, 90, 170))
    for kind, p, m, b, a in DMP:
        if p.t0 <= st <= p.t1:
            (x, y), idx = p.at(st)
            if -20 <= x <= 1300:
                draw_part(c, kind, x, y, 13, 0)
    # 部品がスロープを滑る→落ちる
    # EV3 と配線
    ex, ey = 620, 420
    ev3_icon(c, ex, ey, 1.5, "EV3（モジュール1）")
    mx = DM_X[0]
    for (tx, ty), lab in [((mx - 50, DM_Y - 38), "A"), ((mx + 30, DM_TY - 10), "B"),
                          ((mx - 70, DM_Y - 48), "1")]:
        c.dashed((ex - 20, ey - 30), (tx, ty), (90, 100, 120), 1.5)
    c.rect(1030, 110, 1265, 300, fill=(255, 255, 255), outline=(200, 206, 216), r=8)
    c.text(1045, 132, "モジュール = EV3 1台", 16, TXT, "lm", bold=True)
    for i, s in enumerate(["A: Mモーター 押し出しアーム", "B: Lモーター 回転シュート", "1: カラーセンサー 到着検知",
                           "2: タッチセンサー 原点合わせ", "C/D: 空き（ベルト駆動に流用可）"]):
        c.text(1045, 162 + i * 26, s, 13, SUB, "lm")
    c.text(DM_X[0], 640, "モジュール1", 15, TXT, "mm", bold=True)
    c.text(DM_X[1], 640, "モジュール2", 15, TXT, "mm", bold=True)
    caption_seq(c, t, [(0, "PCは「次に来る部品の行き先」を先に予約。シュートは部品が来る前に回っておく"),
                       (5, "到着はカラーセンサーでEV3自身が検知 → Wi-Fiの遅れがあっても押し出しは正確"),
                       (9, "数の多い部品（黒ピンなど）は箱が満杯になる前に「あふれ用」の箱へ自動で切替")])
    return c


# ================================================================ SCENE 8 (network)
def scene_network(t):
    c = Canvas()
    header(c, "7", "ネットワーク構成：PC×5・カメラ×5・EV3×20 を Wi-Fi（MQTT）で接続")
    rx, ry = 640, 330
    pcs = [(160, 150, "PC2", "小物ライン認識", ["CAM1 上面+ミラー", "CAM4 斜め"]),
           (420, 150, "PC3", "大物ライン認識", ["CAM2 上面+ミラー", "CAM3 側面"]),
           (640, 140, "PC1", "統括・MQTTブローカー", ["操作画面・設定切替"]),
           (860, 150, "PC4", "全体監視", ["CAM5 ホッパー/詰まり"]),
           (1120, 150, "PC5", "学習・データ管理", ["予備機を兼ねる"])]
    roles = [("供給・トロンメル", 2, (70, 130, 220)), ("整列ベルト", 2, (40, 160, 90)),
             ("撮影/主ベルト", 2, (150, 80, 190)), ("振り分け 小物", 6, ACCENT),
             ("振り分け 大物", 5, (210, 60, 70)), ("再投入", 1, (120, 120, 130)), ("予備", 2, (190, 190, 196))]
    ev3pos = []
    for i in range(20):
        col, row = i % 10, i // 10
        ev3pos.append((150 + col * 110, 470 + row * 82))
    # 線
    for x, y, *_ in pcs:
        c.line([(x, y + 30), (rx, ry)], (150, 160, 180), 2)
    for x, y in ev3pos:
        c.dashed((x, y - 30), (rx, ry + 20), (170, 180, 200), 1.2, 5, 5)
    # パケット
    rng = random.Random(2)
    for i in range(40):
        tgt = rng.randrange(20)
        t0 = rng.uniform(0, 9)
        src = rng.randrange(5)
        f = (t - t0) / 0.8
        if 0 <= f <= 1:
            sx, sy = pcs[src][0], pcs[src][1] + 30
            ex, ey = ev3pos[tgt][0], ev3pos[tgt][1] - 30
            if f < 0.5:
                x, y = lerp(sx, rx, f * 2), lerp(sy, ry, f * 2)
            else:
                x, y = lerp(rx, ex, f * 2 - 1), lerp(ry, ey, f * 2 - 1)
            c.circle(x, y, 5, fill=ACCENT)
    c.circle(rx, ry, 34, fill=(255, 255, 255), outline=NAVY, w=3)
    for r in (10, 18, 26):
        c.arc(rx, ry + 8, r, 220, 320, NAVY, 2.5)
    c.text(rx, ry + 52, "Wi-Fiルーター", 15, TXT, "mm", bold=True)
    for x, y, name, role, cams in pcs:
        pc_icon(c, x, y, 1.1)
        c.text(x, y - 46, f"{name}  {role}", 15, TXT, "mm", bold=True)
        for j, cam in enumerate(cams):
            c.text(x, y + 52 + j * 18, cam, 12, SUB, "mm")
    i = 0
    for name, n, colr in roles:
        for _ in range(n):
            x, y = ev3pos[i]
            c.rect(x - 22, y - 26, x + 22, y + 26, fill=mix(colr, WHITE, 0.55), outline=colr, w=2, r=5)
            c.rect(x - 15, y - 19, x + 15, y - 4, fill=(170, 190, 160))
            c.text(x, y + 12, f"{i + 1:02d}", 13, TXT, "mm", bold=True)
            i += 1
    lx = 70
    for name, n, colr in roles:
        c.rect(lx, 640, lx + 14, 654, fill=colr, r=3)
        s = f"{name}×{n}"
        c.text(lx + 20, 647, s, 13, TXT, "lm")
        lx += c.text_w(s, 13) + 48
    caption_seq(c, t, [(0, "EV3は ev3dev＋Python。PC1のMQTTブローカー経由で指示と状態をやり取り"),
                       (4.5, "カメラはUSBで認識用PCへ直結。PC間・EV3とはWi-Fi（遅延はキュー方式で吸収）")])
    return c


# ================================================================ SCENE 9 (category switch)
CAT_TYPES = {
    "B": ["2780 摩擦付ピン黒", "6558 ピン3L青", "43093 軸付ピン", "3673 ピン灰", "3713 ブッシュ",
          "32123 ハーフブッシュ", "3647 ギア8T", "予備"],
    "C": ["タイヤ 大", "ホイール 大", "タイヤ 小", "ホイール 小", "パネル 左", "パネル 右",
          "キャタピラ", "予備"],
}


def tray(c, cx, cy, cat, labels, alpha=1.0):
    col = CAT_COL[cat]
    c.rect(cx - 170, cy - 170, cx + 170, cy + 170, fill=mix(BG, mix(col, WHITE, 0.7), alpha),
           outline=mix(BG, col, alpha), w=3, r=18)
    for b in range(8):
        a = -math.pi / 2 + b * math.pi / 4
        bx, by = cx + 115 * math.cos(a), cy + 115 * math.sin(a)
        c.rect(bx - 34, by - 30, bx + 34, by + 30, fill=mix(BG, WHITE, alpha), outline=mix(BG, DGRAY, alpha),
               w=1.5, r=4)
        parts = labels[b].split(" ")
        c.text(bx, by - 8, parts[0], 12, mix(BG, TXT, alpha), "mm", bold=True)
        if len(parts) > 1:
            c.text(bx, by + 10, parts[1][:6], 11, mix(BG, SUB, alpha), "mm")
    c.rect(cx - 52, cy - 22, cx + 52, cy + 22, fill=mix(BG, col, alpha), r=6)
    c.text(cx, cy, f"{cat}-M1", 22, mix(BG, WHITE, alpha), "mm", bold=True)


def scene_switch(t):
    c = Canvas()
    header(c, "8", "カテゴリ切替：箱は「トレイ」ごと交換、PCは設定を読み替えるだけ")
    sw = 3.0
    cat = "B" if t < sw else "C"
    # PC画面
    x0, y0 = 50, 90
    c.rect(x0, y0, x0 + 560, y0 + 530, fill=(28, 32, 42), r=10)
    c.text(x0 + 20, y0 + 28, "PC1  仕分け制御 ― カテゴリ選択", 17, WHITE, "lm", bold=True)
    for i, k in enumerate("ABCDE"):
        bx = x0 + 24 + i * 104
        on = k == cat
        dis = k == "D"
        fill = CAT_COL[k] if on else (60, 66, 80)
        c.rect(bx, y0 + 56, bx + 92, y0 + 106, fill=fill, r=8, outline=WHITE if on else None, w=2)
        c.text(bx + 46, y0 + 81, k + ("(手)" if dis else ""), 20, WHITE if not dis else (150, 150, 160), "mm",
               bold=True)
    if sw - 0.6 < t < sw + 0.3:
        bx = x0 + 24 + 2 * 104 + 46
        c.circle(bx + 20, y0 + 100, 10, fill=(255, 255, 255, 180))
    c.text(x0 + 20, y0 + 140, f"設定ファイル: category_{cat}.json を読込", 15, (180, 200, 230), "lm")
    c.text(x0 + 20, y0 + 172, "箱の割り当て（モジュール1）", 14, (180, 190, 205), "lm", bold=True)
    for i, s in enumerate(CAT_TYPES[cat]):
        c.text(x0 + 30, y0 + 204 + i * 26, f"箱{i + 1}: {s}", 15, (230, 235, 245), "lm")
    status = "トレイ交換待ち…" if sw <= t < 6.5 else ("稼働中" if t >= 6.5 else "稼働中")
    sc = (255, 200, 120) if sw <= t < 6.5 else (120, 230, 150)
    c.text(x0 + 20, y0 + 430, f"状態: {status}", 17, sc, "lm", bold=True)
    c.text(x0 + 20, y0 + 462, "トレイのQR/ラベルをカメラで読んで取り違え防止", 14, (180, 190, 205), "lm")
    c.text(x0 + 20, y0 + 490, "箱ラベルはPCから一括印刷", 14, (180, 190, 205), "lm")
    # トレイ交換
    cx, cy = 930, 370
    c.rect(cx - 210, cy - 210, cx + 210, cy + 210, fill=(210, 214, 222), r=20)
    c.text(cx, cy - 228, "振り分けモジュール（上から）", 15, SUB, "mm")
    f_out = ease((t - sw - 0.2) / 1.2)
    f_in = ease((t - sw - 1.8) / 1.3)
    if t < sw + 0.2:
        tray(c, cx, cy, "B", CAT_TYPES["B"])
    else:
        if f_out < 1:
            tray(c, cx + 420 * f_out, cy, "B", CAT_TYPES["B"], 1 - f_out * 0.7)
        if f_in > 0:
            tray(c, cx - 420 * (1 - f_in), cy, "C", CAT_TYPES["C"], 0.3 + 0.7 * f_in)
    caption_seq(c, t, [(0, "例：カテゴリBが終わったら、PCでCを選ぶ"),
                       (sw, "8箱を固定した「トレイ」ごと差し替え（1モジュール約10秒）"),
                       (6.5, "人はA→B→C→Eと分解・投入を並行して進められる")])
    return c


# ================================================================ SCENE 10 (summary)
def scene_summary(t):
    c = Canvas()
    header(c, "", "まとめ")
    items = [
        ("人の作業", "分解しながら5種類にざっくり分けて投入するだけ（電子部品Dのみ手作業）"),
        ("取り出し", "ホッパー＋段付き昇降コンベア＋振動シュートで、ガラガラ投入でも少しずつ供給"),
        ("大小分岐", "回転ふるい（トロンメル）で小物ラインと大物ラインに自動で分ける"),
        ("整列", "×1→×2→×4 の加速ベルト＋V字ガイド＋ならしフラップで重なりを解消"),
        ("識別", "白ベルト＋ライトボックス＋45°ミラー、教示モードで学習データを自動収集"),
        ("振り分け", "EV3 1台＝8箱のモジュール×11（最大88箱/カテゴリ）、予約キュー＋到着センサー"),
        ("切替", "トレイ交換＋設定ファイル切替。判定保留の部品は再投入ループで再挑戦"),
    ]
    for i, (h, s) in enumerate(items):
        a = ease((t - 0.3 - i * 0.35) / 0.5)
        y = 100 + i * 58
        c.rect(60, y, 60 + 120, y + 42, fill=mix(BG, NAVY, a), r=6)
        c.text(120, y + 21, h, 17, mix(BG, WHITE, a), "mm", bold=True)
        c.text(200, y + 21, s, 18, mix(BG, TXT, a), "lm")
    a = ease((t - 3.2) / 0.8)
    c.rect(60, 520, 1220, 640, fill=mix(BG, (255, 244, 225), a), outline=mix(BG, ACCENT, a), w=2, r=10)
    c.text(80, 552, "処理能力の目安", 18, mix(BG, ACCENT, a), "lm", bold=True)
    c.text(80, 585, "2ライン合計 1〜2個/秒 → 毎時 約4,000〜7,000個 → NXT 100セット（約4〜6万個）を延べ7〜15時間",
           18, mix(BG, TXT, a), "lm", bold=True)
    c.text(80, 615, "次のステップ：気に入っていただけたら PC側プログラム（Python）を作成します", 17, mix(BG, SUB, a), "lm")
    return c


# ================================================================ timeline
SCENES = [
    (scene_title, 5.0),
    (scene_presort, 9.5),
    (scene_overall, 27.0),
    (scene_feeder, 13.0),
    (scene_singulate, 10.0),
    (scene_vision, 10.0),
    (scene_module, 13.0),
    (scene_network, 9.0),
    (scene_switch, 9.5),
    (scene_summary, 9.0),
]
FADE = 0.35


def render_frame(si, t):
    fn, dur = SCENES[si]
    img = fn(t).final()
    a = min(clamp(t / FADE), clamp((dur - t) / FADE))
    if a < 1:
        img = Image.blend(Image.new("RGB", (W, H), (0, 0, 0)), img, a)
    return img


def main():
    if len(sys.argv) >= 2 and sys.argv[1] == "--preview":
        si, t = int(sys.argv[2]), float(sys.argv[3])
        out = sys.argv[4] if len(sys.argv) > 4 else f"preview_{si}_{t}.png"
        render_frame(si, t).save(out)
        print(out)
        return
    out = sys.argv[1] if len(sys.argv) > 1 else "lego_sorter_concept.mp4"
    total = sum(d for _, d in SCENES)
    print(f"total {total:.1f}s, {int(total * FPS)} frames", flush=True)
    proc = subprocess.Popen(["ffmpeg", "-y", "-loglevel", "error", "-f", "rawvideo", "-pix_fmt", "rgb24",
                             "-s", f"{W}x{H}", "-r", str(FPS), "-i", "-", "-c:v", "libx264",
                             "-pix_fmt", "yuv420p", "-crf", "21", "-preset", "medium",
                             "-movflags", "+faststart", out], stdin=subprocess.PIPE)
    n = 0
    for si, (fn, dur) in enumerate(SCENES):
        for f in range(int(round(dur * FPS))):
            proc.stdin.write(render_frame(si, f / FPS).tobytes())
            n += 1
            if n % 300 == 0:
                print(f"{n} frames", flush=True)
    proc.stdin.close()
    proc.wait()
    print("done", out, os.path.getsize(out))


if __name__ == "__main__":
    main()
