#!/usr/bin/env python3
"""把五张原画做成有质感的实体牌：原画一笔不改，只加“材料”。

每张牌输出三张贴图：
  *.webp        颜色
  *_n.webp      法线：烫金线条微微凸起，纸面有细布纹，边缘有压痕
  *_m.webp      材质：G=粗糙度，B=金属度（glTF 通用排法）
另外画出原创牌背，和三张恶魔牌（在原画上压一枚暗红色蚀印）。

用法：python3 build_cards.py <原画目录> <输出目录> [只做哪几张]      需要 opencv-python-headless、numpy、pillow
"""
import math
import sys
from pathlib import Path

import cv2
import numpy as np
from PIL import Image, ImageDraw, ImageFilter

W, H = 1024, 1600            # 成品牌面（含留边）
PAD = 24                     # 金框外的黑色留边
RADIUS = 46                  # 圆角
SS = 3                       # 画线时的超采样倍数
RNG = np.random.default_rng(20)


# ---------- 小工具 ----------

def smooth(x, a, b):
    t = np.clip((x - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


def blur(x, s):
    return cv2.GaussianBlur(x, (0, 0), s)


def rounded(w, h, r, inset=0.0):
    """圆角矩形的有向距离：里面为负"""
    y, x = np.mgrid[0:h, 0:w].astype(np.float32) + 0.5
    qx = np.abs(x - w / 2) - (w / 2 - inset - r)
    qy = np.abs(y - h / 2) - (h / 2 - inset - r)
    return np.hypot(np.maximum(qx, 0), np.maximum(qy, 0)) + np.minimum(np.maximum(qx, qy), 0) - r


def normals(height, strength):
    gx = cv2.Sobel(height, cv2.CV_32F, 1, 0, ksize=3) / 8
    gy = cv2.Sobel(height, cv2.CV_32F, 0, 1, ksize=3) / 8
    n = np.dstack([-gx * strength, gy * strength, np.ones_like(height)])
    return n / np.linalg.norm(n, axis=2, keepdims=True)


def fbm(w, h, base, octaves=5):
    out = np.zeros((h, w), np.float32)
    amp, total = 1.0, 0.0
    for i in range(octaves):
        n = base * 2 ** i
        layer = RNG.random((max(2, int(n * h / w)) + 1, n + 1)).astype(np.float32)
        out += amp * cv2.resize(layer, (w, h), interpolation=cv2.INTER_CUBIC)
        total += amp
        amp *= 0.5
    return out / total


def linen(w, h):
    """高级扑克牌的细布纹"""
    y, x = np.mgrid[0:h, 0:w].astype(np.float32)
    warp, weft = np.sin(x * 2 * math.pi / 5.0), np.sin(y * 2 * math.pi / 5.0)
    check = np.sin(x * math.pi / 5.0) * np.sin(y * math.pi / 5.0)
    return 0.5 + 0.25 * (warp * (check > 0) + weft * (check <= 0)) + 0.18 * (fbm(w, h, 160, 3) - 0.5)


# ---------- 原画 → 材质 ----------

def find_frame(bgr):
    """最外圈金线的位置"""
    lab = cv2.cvtColor(bgr, cv2.COLOR_BGR2LAB).astype(np.float32)
    gold = (lab[..., 0] > 105) & (lab[..., 2] > 136)
    cols, rows = gold.mean(axis=0), gold.mean(axis=1)
    pick = lambda v: int(np.argmax(v > 0.45))
    return pick(cols), pick(rows), len(cols) - pick(cols[::-1]), len(rows) - pick(rows[::-1])


def fit(bgr):
    x0, y0, x1, y1 = find_frame(bgr)
    print('   金框', x0, y0, x1, y1)
    art = bgr[y0:y1, x0:x1]
    inner = cv2.resize(art, (W - 2 * PAD, H - 2 * PAD), interpolation=cv2.INTER_LANCZOS4)
    # 留边用画里自己的底色，带一点颗粒
    dark = np.median(art[6:40, 60:200].reshape(-1, 3), axis=0) * 0.55
    canvas = np.empty((H, W, 3), np.float32)
    canvas[:] = np.clip(dark, 6, 26)
    canvas += (fbm(W, H, 90, 4)[..., None] - 0.5) * 10
    # 原画四角本来就是小圆角，角外的一点点底色和留边融在一起
    mask = np.zeros((H, W), np.float32)
    mask[PAD:H - PAD, PAD:W - PAD] = (rounded(W - 2 * PAD, H - 2 * PAD, 12) < 0).astype(np.float32)
    mask = blur(mask, 0.8)[..., None]
    placed = canvas.copy()
    placed[PAD:H - PAD, PAD:W - PAD] = inner
    return canvas * (1 - mask) + placed * mask


def foil_mask(bgr, warm_art):
    """哪里是烫金：边框里的金线整条都是；画里只取最亮最细的线条"""
    f = np.clip(bgr, 0, 255).astype(np.uint8)
    lab = cv2.cvtColor(f, cv2.COLOR_BGR2LAB).astype(np.float32)
    light, a, b = lab[..., 0], lab[..., 1] - 128, lab[..., 2] - 128
    goldish = smooth(b, 5, 20) * smooth(b - a * 0.7, 2, 12)
    line = light - blur(light, 9)
    frame = frame_zone()
    in_frame = smooth(light, 70, 125) * goldish
    fine = smooth(line, 14 if not warm_art else 26, 46 if not warm_art else 62) * smooth(light, 120, 175) * goldish
    return np.clip(in_frame * frame + fine * (1 - frame) * 0.85, 0, 1)


_zone = None


def frame_zone():
    """画框区域：椭圆拱形以外的部分（五张画的框是同一个形状）"""
    global _zone
    if _zone is None:
        s = 2
        im = Image.new('L', (W * s, H * s), 255)
        d = ImageDraw.Draw(im)
        k = lambda *p: [v * s for v in p]
        d.rounded_rectangle(k(54, 76, W - 54, H - 72), radius=395 * s, fill=0)
        d.rectangle(k(54, 395, W - 54, H - 395), fill=0)
        _zone = blur(np.asarray(im.resize((W, H), Image.LANCZOS), np.float32) / 255, 1.2)
    return _zone


def finish(color, foil, height_extra=None, foil_tint=(94, 168, 232), tint=0.30, rough_art=0.50):
    """合成最终三张贴图。foil_tint 是 BGR。"""
    edge = -rounded(W, H, RADIUS)
    foil = foil * smooth(edge, 2, 5)
    # 颜色：金属的反光靠材质实时算，所以把画里“画出来的高光”稍微收一点，换成真正的金色底
    lum = color.mean(axis=2, keepdims=True) / 255
    gold = np.array(foil_tint, np.float32) * (0.62 + 0.62 * lum)
    k = (foil * tint)[..., None]
    out = color * (1 - k) + np.clip(gold, 0, 255) * k
    # 边缘一圈极细的磨白，像真的裁切边
    wear = smooth(-edge, -3.2, -0.5) * (0.35 + 0.65 * fbm(W, H, 60, 3))
    out = out * (1 - 0.35 * wear[..., None]) + np.array([150, 172, 190], np.float32) * 0.35 * wear[..., None]

    cloth = linen(W, H)
    height = blur(foil, 1.1) * 2.6 + blur(foil, 3.0) * 0.8 + cloth * 0.34 * (1 - 0.85 * foil)
    height += smooth(edge, 0, 9) * 2.0
    if height_extra is not None:
        height += height_extra
    scratches = np.clip(fbm(W, H, 220, 2) - 0.5, -1, 1)
    rough = rough_art + (cloth - 0.5) * 0.16 + (fbm(W, H, 12, 4) - 0.5) * 0.14
    rough = rough * (1 - foil) + (0.23 + 0.14 * scratches + 0.10 * (fbm(W, H, 7, 3) - 0.5)) * foil
    metal = foil * 0.96
    return np.clip(out, 0, 255), normals(height, 1.55), np.clip(rough, 0.08, 1), np.clip(metal, 0, 1)


def save(folder, name, color, normal, rough, metal):
    alpha = np.clip(0.5 - rounded(W, H, RADIUS), 0, 1)
    rgba = np.dstack([color[..., ::-1], alpha * 255]).round().astype(np.uint8)
    Image.fromarray(rgba, 'RGBA').resize((768, 1200), Image.LANCZOS).save(folder / f'{name}.webp', quality=88, method=6)
    n = cv2.resize(normal.astype(np.float32), (768, 1200), interpolation=cv2.INTER_AREA)
    Image.fromarray(((n * 0.5 + 0.5) * 255).round().clip(0, 255).astype(np.uint8)).save(folder / f'{name}_n.webp', quality=84, method=6)
    m = np.dstack([np.full_like(rough, 1.0), rough, metal]).astype(np.float32)
    m = cv2.resize(m, (512, 800), interpolation=cv2.INTER_AREA)
    Image.fromarray((m * 255).round().astype(np.uint8)).save(folder / f'{name}_m.webp', quality=80, method=6)


# ---------- 恶魔印 ----------

def seal(size):
    """压在牌面下方的恶魔印：全食的细环和针状日冕，环里一弯朝上的月牙当角，角下一只竖瞳"""
    s = size * SS
    im = Image.new('L', (s, s), 0)
    d = ImageDraw.Draw(im)
    c, r = s / 2, s * 0.5
    disc = lambda x, y, rad, fill: d.ellipse([c + (x - rad) * r, c + (y - rad) * r, c + (x + rad) * r, c + (y + rad) * r], fill=fill)
    for i in range(48):
        a = 2 * math.pi * i / 48
        far = 0.99 if i % 12 == 0 else 0.88 if i % 4 == 0 else 0.80 if i % 2 == 0 else 0.755
        half = 0.030 if i % 4 == 0 else 0.017
        p = lambda rad, off: (c + r * (rad * math.sin(a) + off * math.cos(a)), c - r * (rad * math.cos(a) - off * math.sin(a)))
        d.polygon([p(0.70, -half), p(far, 0), p(0.70, half)], fill=255)
    disc(0, 0, 0.712, 255)
    disc(0, 0, 0.668, 0)
    disc(0, 0, 0.640, 255)
    disc(0, 0, 0.628, 0)
    # 角
    disc(0, -0.005, 0.47, 255)
    disc(0, -0.190, 0.445, 0)
    # 竖瞳：两段圆弧围成的杏仁形
    almond = [(x, 0.115 - 0.165 * (1 - (x / 0.30) ** 2)) for x in np.linspace(-0.30, 0.30, 40)]
    almond += [(x, 0.115 + 0.150 * (1 - (x / 0.30) ** 2)) for x in np.linspace(0.30, -0.30, 40)]
    grow = lambda k: [(c + r * x * k, c + r * (0.115 + (y - 0.115) * k * (1.12 if k > 1 else 1))) for x, y in almond]
    d.polygon(grow(1.32), fill=0)
    d.polygon(grow(1.0), fill=255)
    d.ellipse([c - 0.105 * r, c + (0.110 - 0.125) * r, c + 0.105 * r, c + (0.110 + 0.125) * r], fill=0)
    d.polygon([(c, c - 0.005 * r), (c + 0.030 * r, c + 0.110 * r), (c, c + 0.225 * r), (c - 0.030 * r, c + 0.110 * r)], fill=255)
    return np.asarray(im.resize((size, size), Image.LANCZOS), np.float32) / 255


def brand(color, foil):
    """把画框的金属染成暗红铜色，再压上蚀印"""
    zone = frame_zone()[..., None]
    lum = color.mean(axis=2, keepdims=True)
    red = np.dstack([lum * 0.30, lum * 0.34, lum * 1.30])
    f = foil[..., None] * zone
    color = color * (1 - 0.88 * f) + red * 0.88 * f
    size = 330
    mark = seal(size)
    x, y = (W - size) // 2, 1168
    layer = np.zeros((H, W), np.float32)
    layer[y:y + size, x:x + size] = mark
    yy, xx = np.mgrid[0:H, 0:W].astype(np.float32)
    dist = np.hypot(xx - W / 2, yy - (y + size / 2))
    # 印章底下压暗一圈，保证任何底图上都看得清
    shade = (1 - smooth(dist, size * 0.36, size * 0.62))[..., None] * 0.86
    color = color * (1 - shade) + np.array([12, 8, 22], np.float32) * shade
    glow = np.exp(-((dist - size * 0.345) / 22) ** 2)[..., None]
    color = color + glow * np.array([10, 8, 70], np.float32)
    k = layer[..., None]
    color = color * (1 - k) + np.array([46, 58, 226], np.float32) * k
    foil = np.clip(np.maximum(foil * (1 - shade[..., 0]), layer), 0, 1)
    return color, foil, blur(layer, 1.0) * 2.4


# ---------- 牌背 ----------

class Gold:
    """在高倍画布上画金线，最后缩小"""

    def __init__(self):
        self.im = Image.new('L', (W * SS, H * SS), 0)
        self.d = ImageDraw.Draw(self.im)

    def pt(self, x, y):
        return x * SS, y * SS

    def line(self, pts, w, v=255):
        self.d.line([self.pt(*p) for p in pts], fill=v, width=max(1, round(w * SS)), joint='curve')

    def circle(self, x, y, r, w=None, v=255):
        box = [*self.pt(x - r, y - r), *self.pt(x + r, y + r)]
        if w is None:
            self.d.ellipse(box, fill=v)
        else:
            self.d.ellipse(box, outline=v, width=max(1, round(w * SS)))

    def poly(self, pts, v=255):
        self.d.polygon([self.pt(*p) for p in pts], fill=v)

    def star(self, x, y, r, points, inner, rot=0.0, v=255):
        self.poly([(x + (r if i % 2 == 0 else r * inner) * math.sin(math.pi * i / points + rot),
                    y - (r if i % 2 == 0 else r * inner) * math.cos(math.pi * i / points + rot)) for i in range(points * 2)], v)

    def rect(self, inset, r, w, v=255):
        self.d.rounded_rectangle([*self.pt(inset, inset), *self.pt(W - inset, H - inset)], radius=r * SS, outline=v, width=max(1, round(w * SS)))

    def done(self):
        return np.asarray(self.im.resize((W, H), Image.LANCZOS), np.float32) / 255


def meander(g, inset, band):
    """希腊回纹边"""
    def run(x0, y0, x1, y1, inward):
        length = math.hypot(x1 - x0, y1 - y0)
        n = round(length / (band * 1.12))
        ux, uy = (x1 - x0) / length, (y1 - y0) / length
        step = length / n
        key = [(0, 0), (0, 1), (0.8, 1), (0.8, 0.36), (0.42, 0.36), (0.42, 0.66)]
        for i in range(n):
            pts = [(x0 + ux * (i + a * 0.94) * step + inward[0] * b * band, y0 + uy * (i + a * 0.94) * step + inward[1] * b * band) for a, b in key]
            g.line(pts, 2.5)
        g.line([(x0, y0), (x1, y1)], 2.5)
    c = 118
    run(inset + c, inset, W - inset - c, inset, (0, 1))
    run(W - inset - c, H - inset, inset + c, H - inset, (0, -1))
    run(W - inset, inset + c, W - inset, H - inset - c, (-1, 0))
    run(inset, H - inset - c, inset, inset + c, (1, 0))


def crescent(g, x, y, r, phase, rot=0.0):
    """phase：-1..1，0 是满月，越靠边越细"""
    if abs(phase) < 0.02:
        return g.circle(x, y, r)
    pts = []
    side = 1 if phase > 0 else -1
    inner = 1 - 2 * abs(phase)
    for i in range(33):
        a = -math.pi / 2 + math.pi * i / 32
        pts.append((side * math.cos(a), math.sin(a)))
    for i in range(32, -1, -1):
        a = -math.pi / 2 + math.pi * i / 32
        pts.append((-side * inner * math.cos(a), math.sin(a)))
    ca, sa = math.cos(rot), math.sin(rot)
    g.poly([(x + r * (px * ca - py * sa), y + r * (px * sa + py * ca)) for px, py in pts])


def card_back():
    g = Gold()
    cx, cy = W / 2, H / 2
    g.rect(PAD, 14, 5)
    g.rect(PAD + 14, 10, 2)
    meander(g, PAD + 26, 19)
    g.rect(PAD + 58, 8, 2)
    g.rect(PAD + 66, 6, 4)

    # 上下对称，倒过来看完全一样
    for flip in (1, -1):
        P = lambda x, y: (cx + flip * x, cy + flip * y)
        # 拱门
        for off, w in ((0, 4), (13, 1.8)):
            pts = [P((330 - off) * math.cos(a), -330 - (330 - off) * math.sin(a)) for a in np.linspace(0, math.pi, 90)]
            g.line(pts, w)
        # 从中心散向拱顶的光
        for i in range(61):
            a = math.radians(-75 + 150 * i / 60)
            r0, r1 = 262, (590 if i % 5 == 0 else 520 if i % 5 in (2, 3) else 450)
            x, y = math.sin(a), -math.cos(a)
            limit = 1.0
            while limit > 0.3 and not inside_arch(x * r1 * limit, y * r1 * limit):
                limit -= 0.01
            if r1 * limit > r0 + 14:
                g.line([P(x * r0, y * r0), P(x * r1 * limit, y * r1 * limit)], 2.6 if i % 5 == 0 else 1.2)
        # 拱顶的星与月
        x, y = P(0, -520)
        g.circle(x, y, 74, v=0)
        g.circle(x, y, 74, 2)
        g.circle(x, y, 66, 1.2)
        g.star(x, y, 60, 8, 0.36)
        g.star(x, y, 40, 8, 0.4, math.pi / 8, 0)
        g.star(x, y, 34, 8, 0.42, math.pi / 8)
        g.circle(x, y, 10, v=0)
        g.circle(x, y, 6)
        # 四角：同心弧、星、卷须
        for side in (-1, 1):
            x, y = P(side * 344, -630)
            for r, w in ((46, 3), (38, 1.3)):
                g.circle(x, y, r, w)
            g.star(x, y, 34, 8, 0.34, 0 if side > 0 else math.pi / 8)
            g.circle(x, y, 7, v=0)
            for j, (r, w) in enumerate(((98, 1.4), (122, 2.4), (146, 1.2))):
                a0, a1 = 0.12, math.pi / 2 - 0.12
                g.line([(x - flip * side * r * math.cos(a), y + flip * r * math.sin(a)) for a in np.linspace(a0, a1, 40)], w)
            for j in range(7):
                a = 0.2 + (math.pi / 2 - 0.4) * j / 6
                g.circle(x - flip * side * 171 * math.cos(a), y + flip * 171 * math.sin(a), 3.6 if j % 2 else 5.4)
        # 腰线上的柱子
        for side in (-1, 1):
            for k, (off, w) in enumerate(((0, 4), (12, 1.6), (22, 1.6), (34, 4))):
                g.line([P(side * (358 + off), -300), P(side * (358 + off), 0)], w)
            g.line([P(side * 346, -308), P(side * 404, -308)], 6)
            g.line([P(side * 350, -320), P(side * 400, -320)], 2.4)

    # 中央：一圈月相，围着一轮日全食
    for r, w in ((318, 4), (306, 1.4), (214, 1.6), (206, 3.4)):
        g.circle(cx, cy, r, w)
    n = 16
    for i in range(n):
        a = 2 * math.pi * i / n
        x, y = cx + 260 * math.sin(a), cy - 260 * math.cos(a)
        k = (i % 8) / 8                              # 0 满月 → 新月 → 满月
        r = 27
        g.circle(x, y, r + 6, 1.3)
        if k == 0.5:
            g.circle(x, y, r, 2.4)
            g.star(x, y, 13, 4, 0.3)
        else:
            phase = k * 2 if k < 0.5 else -(1 - k) * 2
            crescent(g, x, y, r, phase * 0.98, a)
        b = a + math.pi / n
        g.star(cx + 260 * math.sin(b), cy - 260 * math.cos(b), 9, 4, 0.3)
    for i in range(96):
        a = 2 * math.pi * i / 96
        lo, hi = 150, (198 if i % 8 == 0 else 184 if i % 4 == 0 else 172 if i % 2 == 0 else 163)
        s = 2.4 if i % 8 == 0 else 1.4
        g.line([(cx + lo * math.sin(a), cy - lo * math.cos(a)), (cx + hi * math.sin(a), cy - hi * math.cos(a))], s)
    g.circle(cx, cy, 142, 6)
    gold = g.done()

    yy, xx = np.mgrid[0:H, 0:W].astype(np.float32) + 0.5
    d = np.hypot(xx - cx, yy - cy)
    # 底色：夜空珐琅，中心有一圈日冕的微光
    cloud = fbm(W, H, 5, 6)
    cloud = (cloud + cloud[::-1, ::-1]) / 2
    base = np.array([44, 24, 20], np.float32) * (0.55 + 0.9 * smooth(cloud, 0.36, 0.68))[..., None]
    base += np.array([52, 22, 30], np.float32) * (smooth(cloud, 0.52, 0.72) * smooth(d, 180, 700))[..., None]
    base += np.array([60, 104, 150], np.float32) * np.exp(-np.maximum(d - 142, 0) / 46)[..., None] * (d > 142)[..., None] * 0.75
    base *= np.where(d < 138, 0.18, 1.0)[..., None]
    base *= (1 - 0.35 * smooth(d, 520, 940))[..., None]
    stars = np.zeros((H, W), np.float32)
    for _ in range(520):
        x, y, b = RNG.integers(80, W - 80), RNG.integers(90, H // 2), RNG.random() ** 3
        for px, py in ((x, y), (W - 1 - x, H - 1 - y)):
            if math.hypot(px - cx, py - cy) > 150:
                stars[py, px] = max(stars[py, px], 0.35 + 0.65 * b)
    stars = np.clip(stars + blur(stars, 1.0) * 2.4, 0, 1) * (1 - gold)
    base += stars[..., None] * np.array([190, 214, 232], np.float32)
    tone = 0.86 + 0.28 * (fbm(W, H, 4, 4) - 0.5)[..., None]
    k = gold[..., None]
    color = base * (1 - k) + np.array([98, 164, 222], np.float32) * tone * k
    return finish(color, gold, tint=0.0, rough_art=0.42)


def inside_arch(x, y):
    if abs(x) > 306:
        return False
    return y > -330 or math.hypot(x, y + 330) < 306


# ---------- 主流程 ----------

def main():
    src, out = Path(sys.argv[1]), Path(sys.argv[2])
    out.mkdir(parents=True, exist_ok=True)
    only = sys.argv[3:]
    for name in ('sun', 'star', 'moon', 'nyx', 'hemera'):
        if only and name not in only:
            continue
        print(name)
        art = fit(cv2.imread(str(src / f'{name}.png'), cv2.IMREAD_COLOR))
        foil = foil_mask(art, name == 'sun')
        save(out, name, *finish(art, foil))
        if name in ('sun', 'star', 'moon'):
            color, red, bump = brand(art, foil)
            save(out, f'{name}_devil', *finish(color, red, bump, foil_tint=(52, 62, 214), tint=0.45))
    if not only or 'back' in only:
        print('back')
        save(out, 'back', *card_back())


if __name__ == '__main__':
    main()
