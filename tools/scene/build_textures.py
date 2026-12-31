#!/usr/bin/env python3
"""观战场景的贴图，全部由程序画出，不用任何外来素材。

用法：python3 build_textures.py <输出目录>      需要 opencv-python-headless、numpy、pillow
"""
import math
import sys
from pathlib import Path

import cv2
import numpy as np
from PIL import Image, ImageDraw

RNG = np.random.default_rng(77)


def smooth(x, a, b):
    t = np.clip((x - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


def blur(x, s, wrap=False):
    if not wrap:
        return cv2.GaussianBlur(x, (0, 0), s)
    p = int(s * 4) + 1
    return cv2.GaussianBlur(np.pad(x, p, mode='wrap'), (0, 0), s)[p:-p, p:-p]


def tile_noise(size, base, octaves, ridged=False):
    """首尾相接的分形噪声"""
    out, amp, total = np.zeros((size, size), np.float32), 1.0, 0.0
    for i in range(octaves):
        n = base * 2 ** i
        if n > size // 2:
            break
        g = RNG.random((n, n)).astype(np.float32)
        g = np.pad(g, 2, mode='wrap')
        s = size // n
        layer = cv2.resize(g, ((n + 4) * s, (n + 4) * s), interpolation=cv2.INTER_CUBIC)[2 * s:2 * s + n * s, 2 * s:2 * s + n * s]
        layer = cv2.resize(layer, (size, size)) if layer.shape[0] != size else layer
        out += amp * (1 - np.abs(layer * 2 - 1) if ridged else layer)
        total += amp
        amp *= 0.5
    return out / total


def normals(h, k, wrap=False):
    if wrap:
        gx, gy = (np.roll(h, -1, 1) - np.roll(h, 1, 1)) / 2, (np.roll(h, -1, 0) - np.roll(h, 1, 0)) / 2
    else:
        gx, gy = cv2.Sobel(h, cv2.CV_32F, 1, 0, ksize=3) / 8, cv2.Sobel(h, cv2.CV_32F, 0, 1, ksize=3) / 8
    n = np.dstack([-gx * k, gy * k, np.ones_like(h)])
    return n / np.linalg.norm(n, axis=2, keepdims=True)


def to8(x):
    return np.clip(np.round(x), 0, 255).astype(np.uint8)


def save(path, rgb, quality=86, size=None):
    im = Image.fromarray(to8(rgb))
    if size:
        im = im.resize(size, Image.LANCZOS)
    im.save(path, quality=quality, method=6)
    print(path.name, path.stat().st_size // 1024, 'KB')


class Ring:
    """圆形图案的画笔：单位圆，中心为原点"""

    def __init__(self, size, ss=3):
        self.n, self.k = size, ss
        self.im = Image.new('L', (size * ss, size * ss), 0)
        self.d = ImageDraw.Draw(self.im)

    def p(self, x, y):
        s = self.n * self.k / 2
        return s + x * s, s + y * s

    def w(self, w):
        return max(1, round(w * self.n * self.k / 2))

    def circle(self, r, w, x=0, y=0, v=255):
        self.d.ellipse([*self.p(x - r, y - r), *self.p(x + r, y + r)], outline=v, width=self.w(w))

    def disc(self, r, x=0, y=0, v=255):
        self.d.ellipse([*self.p(x - r, y - r), *self.p(x + r, y + r)], fill=v)

    def line(self, pts, w, v=255):
        self.d.line([self.p(*q) for q in pts], fill=v, width=self.w(w), joint='curve')

    def poly(self, pts, v=255):
        self.d.polygon([self.p(*q) for q in pts], fill=v)

    def polar(self, a, r):
        return r * math.sin(a), -r * math.cos(a)

    def ray(self, a, r0, r1, w):
        self.line([self.polar(a, r0), self.polar(a, r1)], w)

    def star(self, x, y, r, n, inner, rot=0.0, v=255):
        self.poly([(x + (r if i % 2 == 0 else r * inner) * math.sin(math.pi * i / n + rot), y - (r if i % 2 == 0 else r * inner) * math.cos(math.pi * i / n + rot)) for i in range(2 * n)], v)

    def moon(self, x, y, r, phase, rot):
        if abs(phase) < 0.02:
            return self.disc(r, x, y)
        side, inner, pts = (1 if phase > 0 else -1), 1 - 2 * abs(phase), []
        span = np.linspace(-math.pi / 2, math.pi / 2, 33)
        pts += [(side * math.cos(a), math.sin(a)) for a in span]
        pts += [(-side * inner * math.cos(a), math.sin(a)) for a in span[::-1]]
        c, s = math.cos(rot), math.sin(rot)
        self.poly([(x + r * (px * c - py * s), y + r * (px * s + py * c)) for px, py in pts])

    def meander(self, r0, r1, n, w):
        """环形回纹"""
        key = [(0, 0), (0, 1), (0.8, 1), (0.8, 0.36), (0.42, 0.36), (0.42, 0.66)]
        step = 2 * math.pi / n
        for i in range(n):
            self.line([self.polar((i + a * 0.94) * step, r0 + (r1 - r0) * b) for a, b in key], w)
        self.circle(r0, w)

    def done(self):
        return np.asarray(self.im.resize((self.n, self.n), Image.LANCZOS), np.float32) / 255


def polar_grid(size):
    y, x = (np.mgrid[0:size, 0:size].astype(np.float32) + 0.5) / size * 2 - 1
    return x, y, np.hypot(x, y), np.arctan2(x, -y)


# ---------- 桌面 ----------

def table(out):
    n = 2048
    g = Ring(n, 2)
    g.circle(0.985, 0.012)
    g.circle(0.955, 0.0028)
    g.meander(0.912, 0.942, 116, 0.0032)
    g.circle(0.895, 0.0028)
    g.circle(0.882, 0.0060)
    # 24 格月相，像一圈走完两次的月亮
    for i in range(24):
        a = 2 * math.pi * i / 24
        k = (i % 12) / 12
        x, y = g.polar(a, 0.812)
        g.circle(0.044, 0.0020, x, y)
        if k == 0.5:
            g.circle(0.034, 0.0030, x, y)
            g.star(x, y, 0.017, 4, 0.3)
        else:
            g.moon(x, y, 0.035, (k * 2 if k < 0.5 else -(1 - k) * 2) * 0.98, a)
        x, y = g.polar(a + math.pi / 24, 0.812)
        g.star(x, y, 0.013, 4, 0.28, a)
    g.circle(0.744, 0.0060)
    g.circle(0.730, 0.0024)
    # 星芒
    for i in range(144):
        a = 2 * math.pi * i / 144
        if i % 12 == 0:
            continue
        g.ray(a, 0.395 if i % 6 == 0 else 0.44 if i % 3 == 0 else 0.52, 0.728 if i % 6 == 0 else 0.700, 0.0024 if i % 6 == 0 else 0.0012)
    for i in range(12):
        a = 2 * math.pi * i / 12
        tip, base, half = 0.722, 0.385, 0.030 if i % 3 == 0 else 0.019
        l, r, t = g.polar(a - half / base, base), g.polar(a + half / base, base), g.polar(a, tip)
        g.poly([l, t, r], 0)
        g.line([l, t, r], 0.0028)
        g.poly([g.polar(a, base), t, r])
        g.disc(0.007, *g.polar(a, 0.733))
    g.disc(0.385, v=0)
    g.circle(0.385, 0.0060)
    g.circle(0.370, 0.0018)
    for i in range(72):
        g.ray(2 * math.pi * i / 72, 0.348 if i % 6 else 0.338, 0.368, 0.0030 if i % 6 == 0 else 0.0014)
    g.circle(0.335, 0.0024)
    # 中心的八角星盘：牌堆就扣在上面
    for rot in (0, math.pi / 8):
        pts = [g.polar(rot + math.pi / 4 * i, 0.325) for i in range(8)]
        for i in range(8):
            g.line([pts[i], pts[(i + 3) % 8]], 0.0014)
    g.circle(0.128, 0.0030)
    gold = g.done()

    x, y, r, a = polar_grid(n)
    # 黑曜石：近黑，带一点流动的烟色纹
    flow = tile_noise(n, 3, 6)
    vein = np.exp(-np.abs(tile_noise(n, 4, 6) - 0.5) * 46) * smooth(flow, 0.45, 0.7)
    base = np.array([13, 12, 19], np.float32) + (flow - 0.5)[..., None] * np.array([13, 12, 22], np.float32)
    base += vein[..., None] * np.array([46, 42, 62], np.float32)
    worn = 0.80 + 0.36 * (tile_noise(n, 8, 5) - 0.5)
    k = np.clip(gold * (0.93 + 0.2 * (tile_noise(n, 32, 3) - 0.5)), 0, 1)[..., None]
    color = base * (1 - k) + np.array([214, 160, 92], np.float32) * worn[..., None] * k
    save(out / 'table.webp', color, 84)
    height = -blur(gold, 1.3) * 2.0 + blur(tile_noise(n, 64, 3), 0.8) * 0.10
    save(out / 'table_n.webp', normals(height, 1.5) * 127.5 + 127.5, 78, (1024, 1024))
    smear = smooth(tile_noise(n, 5, 5, True), 0.55, 0.9)
    rough = (0.13 + 0.13 * smear) * (1 - gold) + (0.27 + 0.16 * (tile_noise(n, 24, 4) - 0.5)) * gold
    save(out / 'table_m.webp', np.dstack([np.ones_like(rough), rough, gold]) * 255, 78, (1024, 1024))


# ---------- 蚀盘 ----------

def dial(out):
    n = 768
    g = Ring(n, 3)
    x, y, r, a = polar_grid(n)
    g.circle(0.985, 0.030)
    g.circle(0.925, 0.010)
    for i in range(120):
        g.ray(2 * math.pi * i / 120, 0.865 if i % 10 == 0 else 0.888, 0.918, 0.010 if i % 10 == 0 else 0.005)
    g.circle(0.850, 0.007)
    for i in range(6):
        t = 2 * math.pi * i / 6
        px, py = g.polar(t, 0.60)
        g.circle(0.232, 0.018, px, py)
        g.circle(0.205, 0.006, px, py)
        for s in (-1, 1):
            g.star(*g.polar(t + math.pi / 6, 0.735), 0.050, 4, 0.28)
        g.star(*g.polar(t + math.pi / 6, 0.42), 0.030, 4, 0.3)
        g.ray(t + math.pi / 6, 0.47, 0.66, 0.005)
    g.circle(0.330, 0.010)
    g.circle(0.300, 0.005)
    for i in range(24):
        t = 2 * math.pi * i / 24
        l, rr, tip = g.polar(t - 0.055, 0.15), g.polar(t + 0.055, 0.15), g.polar(t, 0.285 if i % 2 == 0 else 0.235)
        g.poly([l, tip, rr])
    g.circle(0.150, 0.012)
    line = g.done()
    pits = np.zeros((n, n), np.float32)
    for i in range(6):
        px, py = g.polar(2 * math.pi * i / 6, 0.60)
        pits = np.maximum(pits, 1 - smooth(np.hypot(x - px, y - py), 0.185, 0.205))
    aged = tile_noise(768, 6, 5) - 0.5
    brushed = np.sin(r * 520 + aged * 6) * 0.5
    plate = np.array([70, 50, 31], np.float32) * (0.86 + 0.50 * aged + 0.05 * brushed)[..., None]
    k = line[..., None]
    color = plate * (1 - k) + np.array([226, 172, 102], np.float32) * (0.9 + 0.3 * aged)[..., None] * k
    color = color * (1 - pits[..., None]) + np.array([9, 8, 13], np.float32) * pits[..., None]
    save(out / 'dial.webp', color, 86, (512, 512))
    height = blur(line, 1.2) * 3.0 - blur(pits, 3) * 4.0 + brushed * 0.10
    save(out / 'dial_n.webp', normals(height, 1.4) * 127.5 + 127.5, 82, (512, 512))
    rough = 0.44 + 0.25 * aged + 0.04 * brushed
    rough = rough * (1 - line) + (0.25 + 0.2 * aged) * line
    rough = np.where(pits > 0.5, 0.75, rough)
    save(out / 'dial_m.webp', np.dstack([np.ones_like(rough), np.clip(rough, 0, 1), (1 - pits) * 0.95]) * 255, 82, (256, 256))


# ---------- 月亮 ----------

def moon(out):
    w, h = 1024, 512
    lat = (np.arange(h) + 0.5) / h * math.pi
    lon = (np.arange(w) + 0.5) / w * 2 * math.pi
    st, ct = np.sin(lat)[:, None], np.cos(lat)[:, None]
    px, py, pz = st * np.cos(lon)[None], np.repeat(ct, w, 1), st * np.sin(lon)[None]
    p = np.dstack([px, py, pz]).astype(np.float32)

    def noise3(scale, seed):
        """球面上连续的噪声：很多随机方向的余弦波相加"""
        rng = np.random.default_rng(seed)
        out3 = np.zeros((h, w), np.float32)
        for _ in range(26):
            d = rng.normal(size=3)
            d = d / np.linalg.norm(d) * scale * rng.uniform(0.6, 1.5)
            out3 += np.cos(p @ d.astype(np.float32) + rng.uniform(0, 7))
        return out3 / 26 ** 0.5
    sea = smooth(noise3(3.0, 5) + 0.35 * noise3(9, 6), 0.15, 1.15)
    fine = sum(noise3(s, i + 10) / (i + 1.5) for i, s in enumerate((14, 30, 60, 110)))
    height, bright = fine * 0.05 - sea * 0.10, np.zeros((h, w), np.float32)
    for i in range(230):
        d = RNG.normal(size=3)
        d /= np.linalg.norm(d)
        size = 0.016 + 0.13 * RNG.random() ** 5
        ang = np.arccos(np.clip(p @ d.astype(np.float32), -1, 1)) / size
        bowl = np.where(ang < 1, (ang ** 2 - 1) * 0.9, 0) + np.exp(-((ang - 1.05) / 0.16) ** 2) * 0.55
        height += bowl * size * 3.0
        if size > 0.05:
            bright += np.exp(-ang * 0.55) * 0.35 * (ang > 0.8) * (0.6 + 0.4 * np.cos(np.arctan2(p[..., 0] - d[0], p[..., 1] - d[1]) * 9))
        bright += np.exp(-((ang - 1.0) / 0.25) ** 2) * 0.12
    tone = np.clip(0.74 - 0.36 * sea + 0.07 * fine + 0.35 * bright, 0.1, 1.1)
    save(out / 'moon.webp', np.dstack([tone * 246, tone * 238, tone * 224]), 84, (512, 256))
    save(out / 'moon_n.webp', normals(height * 14, 1.0) * 127.5 + 127.5, 82, (512, 256))


# ---------- 日冕、光斑、雾 ----------

def sprites(out):
    n = 1024
    x, y, r, a = polar_grid(n)
    # 日冕：半径 0.40 处是月亮边缘，外面是按方向变化的丝状光
    rng = np.random.default_rng(3)
    angle = np.zeros((n, n), np.float32)
    for k in range(1, 90):
        angle += np.cos(a * k + rng.uniform(0, 7)) * rng.normal() / k ** 0.75
    angle = angle / np.abs(angle).max()
    wisps = np.zeros((n, n), np.float32)
    for k in range(20, 320, 5):
        wisps += np.cos(a * k + rng.uniform(0, 7) + 2.0 * np.sin(r * 9 + rng.uniform(0, 7))) / 60
    edge = 0.40
    d = np.maximum(r - edge, 0)
    reach = 0.115 + 0.075 * angle
    corona = np.exp(-d / np.clip(reach, 0.03, 1)) * (0.80 + 0.5 * wisps) * (r > edge - 0.004)
    ring = np.exp(-(d / 0.010) ** 2) * (r > edge - 0.006)
    fade = 1 - smooth(r, 0.78, 0.995)
    glow = np.clip(corona * 0.62 + ring * 0.9, 0, 1.4) * fade
    rgb = np.dstack([glow * 255, glow ** 1.18 * 226, glow ** 1.5 * 178])
    save(out / 'corona.webp', rgb, 88)
    # 圆形柔光
    m = 128
    _, _, rr, _ = polar_grid(m)
    soft = np.clip(1 - rr, 0, 1) ** 2.2
    save(out / 'glow.webp', np.dstack([soft * 255] * 3), 90)
    # 雾
    m = 512
    _, _, rr, _ = polar_grid(m)
    f = smooth(tile_noise(m, 3, 6), 0.34, 0.78) * (1 - smooth(rr, 0.35, 0.98))
    save(out / 'mist.webp', np.dstack([f * 255] * 3), 82)
    # 细噪声：R、G 是法线用的两层起伏，B 用来做溶解
    m = 256
    save(out / 'noise.webp', np.dstack([tile_noise(m, 4, 6) * 255, tile_noise(m, 8, 5) * 255, tile_noise(m, 6, 5) * 255]), 92)


# ---------- 石头与布 ----------

def materials(out):
    n = 1024
    f, c = tile_noise(n, 4, 8), tile_noise(n, 3, 8, True)
    # 风化的石灰岩：大裂缝、细纹路、砂眼，凹处积着深色的垢
    crack, vein = smooth(c, 0.80, 0.93), smooth(tile_noise(n, 8, 6, True), 0.76, 0.90)
    pits = smooth(tile_noise(n, 64, 3), 0.66, 0.80) * smooth(tile_noise(n, 5, 4), 0.42, 0.66)
    stain = smooth(tile_noise(n, 3, 5), 0.45, 0.75)
    tone = 0.54 + 0.62 * (f - 0.5) - 0.30 * crack - 0.12 * vein - 0.24 * pits
    save(out / 'stone.webp', np.dstack([tone * (200 - 16 * stain), tone * (190 - 8 * stain), tone * (182 + 10 * stain)]), 82)
    save(out / 'stone_n.webp', normals(blur(f, 0.9, True) * 16 - crack * 4.0 - vein * 1.3 - blur(pits, 1.2, True) * 3.4, 1.0, True) * 127.5 + 127.5, 82)
    # 丝绒：细密斜纹
    y, x = np.mgrid[0:256, 0:256].astype(np.float32)
    weave = np.sin((x + y) * 2 * math.pi / 8) * 0.5 + np.sin((x - y) * 2 * math.pi / 16) * 0.35
    h = weave * 0.55 + (tile_noise(256, 16, 4) - 0.5) * 3
    save(out / 'cloth_n.webp', normals(h, 0.75, True) * 127.5 + 127.5, 80)


# ---------- 披肩上的金线刺绣 ----------

def robes(out):
    """横向绕肩膀一圈，左右边缘是背后正中；下边是衣摆。四个人四种纹章：日、月、星、蚀"""
    w, h, k = 1024, 512, 3
    for i in range(4):
        im = Image.new('L', (w * k, h * k), 0)
        d = ImageDraw.Draw(im)
        L = lambda pts, t, v=255: d.line([(x * k, y * k) for x, y in pts], fill=v, width=max(1, round(t * k)), joint='curve')
        # 衣摆：双线夹回纹
        for y, t in ((h - 14, 5), (h - 60, 3), (h - 68, 1.6)):
            L([(0, y), (w, y)], t)
        n, band = 40, 34
        step = w / n
        key = [(0, 0), (0, 1), (0.8, 1), (0.8, 0.36), (0.42, 0.36), (0.42, 0.66)]
        for j in range(n):
            L([((j + a * 0.94) * step, h - 21 - b * band) for a, b in key], 3)
        # 肩上的细密星点
        for j in range(56):
            x, y = (j * 0.618 % 1) * w, 40 + (j * 0.377 % 1) * (h - 150)
            r = 2.2 + (j % 3) * 1.1
            d.polygon([((x + (r * 2.2 if m % 2 == 0 else r * 0.5) * math.sin(math.pi * m / 4)) * k, (y - (r * 3.2 if m % 2 == 0 else r * 0.7) * math.cos(math.pi * m / 4)) * k) for m in range(8)], fill=170)
        # 纹章：背后正中一枚大的，两侧肩后各一枚，镜头从哪边看都能看到。横向要压扁，因为绕一圈比高度长
        for cx, R in ((w / 2, 112), (w / 2 - 0.27 * w, 96), (w / 2 + 0.27 * w, 96)):
            sx, cy = 0.60, 262
            P = lambda a, r: ((cx + r * math.sin(a) * sx) * k, (cy - r * math.cos(a)) * k)
            E = lambda r, fill=None, t=0, ox=0.0, oy=0.0: d.ellipse([(cx + (ox - r) * sx) * k, (cy + oy - r) * k, (cx + (ox + r) * sx) * k, (cy + oy + r) * k], fill=fill, outline=None if t == 0 else 255, width=max(1, round(t * k)))
            E(R + 26, 0)
            E(R + 20, None, 5)
            E(R + 10, None, 2)
            poly = lambda n_, r0, r1, rot=0.0: d.polygon([P(math.pi * m / n_ + rot, r0 if m % 2 == 0 else r1) for m in range(2 * n_)], fill=255)
            if i == 0:
                poly(16, R * 0.98, R * 0.56)
                E(R * 0.52, 0); E(R * 0.46, 255); E(R * 0.34, 0); E(R * 0.28, 255)
            elif i == 1:
                E(R * 0.86, 255); E(R * 0.78, 0, 0, R * 0.34, -R * 0.10)
                for m in range(5):
                    a = 0.55 + m * 0.42
                    q = P(a, R * 0.52)
                    d.ellipse([q[0] - 5 * k * sx, q[1] - 5 * k, q[0] + 5 * k * sx, q[1] + 5 * k], fill=255)
            elif i == 2:
                poly(8, R * 0.60, R * 0.20, math.pi / 8); poly(4, R * 0.98, R * 0.17); E(R * 0.13, 0); E(R * 0.07, 255)
            else:
                poly(24, R * 0.98, R * 0.70); E(R * 0.67, 0); E(R * 0.62, 255); E(R * 0.55, 0); poly(4, R * 0.40, R * 0.09); poly(4, R * 0.24, R * 0.09, math.pi / 4)
        m = np.asarray(im.resize((w, h), Image.LANCZOS), np.float32)
        m = np.roll(m, w // 2, axis=1)
        save(out / f'robe_{i}.webp', np.dstack([m] * 3), 82)


if __name__ == '__main__':
    folder = Path(sys.argv[1])
    folder.mkdir(parents=True, exist_ok=True)
    jobs = {'table': table, 'dial': dial, 'moon': moon, 'sprites': sprites, 'materials': materials, 'robes': robes}
    for name in sys.argv[2:] or jobs:
        jobs[name](folder)
