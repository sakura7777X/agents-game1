// 四位蒙面人：整件斗篷和面具都用公式捏出来。出局时斗篷化成余烬，只剩面具落在桌上。
import * as THREE from 'three';
import type { Assets } from './assets.ts';
import { FLOOR_Y } from './layout.ts';

export interface Style { cloak: number; trim: number; mask: number; glow: number; rough: number }
export const STYLES: readonly Style[] = [
  { cloak: 0x4a0f17, trim: 0xe0a04e, mask: 0xf0b45c, glow: 0xffb14a, rough: 0.24 },
  { cloak: 0x141c4a, trim: 0xb9c4de, mask: 0xd5dcee, glow: 0x9db8ff, rough: 0.18 },
  { cloak: 0x0b3a38, trim: 0xc7a25c, mask: 0x4f9c8c, glow: 0x6ff0d0, rough: 0.34 },
  { cloak: 0x331240, trim: 0xd99a7a, mask: 0xd88f74, glow: 0xff8fa8, rough: 0.26 },
];

const smooth = (x: number, a: number, b: number) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const mix = (a: number, b: number, k: number) => a + (b - a) * k;
const TOP = 1.36;

/** 由 (角度, 高度) 生成一张布面 */
function sheet(nu: number, nv: number, closed: boolean, f: (u: number, v: number, out: THREE.Vector3) => void): THREE.BufferGeometry {
  const pos = new Float32Array((nu + 1) * (nv + 1) * 3);
  const uv = new Float32Array((nu + 1) * (nv + 1) * 2);
  const index: number[] = [];
  const p = new THREE.Vector3();
  for (let j = 0; j <= nv; j++) {
    for (let i = 0; i <= nu; i++) {
      const k = j * (nu + 1) + i;
      f(closed && i === nu ? 0 : i / nu, j / nv, p);
      p.toArray(pos, k * 3);
      uv.set([i / nu, j / nv], k * 2);
      if (i < nu && j < nv) index.push(k, k + 1, k + nu + 2, k, k + nu + 2, k + nu + 1);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  g.setIndex(index);
  g.computeVertexNormals();
  if (closed) { // 接缝处法线取平均
    const n = g.getAttribute('normal') as THREE.BufferAttribute;
    for (let j = 0; j <= nv; j++) {
      const [a, b] = [j * (nu + 1), j * (nu + 1) + nu];
      const m = new THREE.Vector3().fromBufferAttribute(n, a).add(new THREE.Vector3().fromBufferAttribute(n, b)).normalize();
      n.setXYZ(a, m.x, m.y, m.z);
      n.setXYZ(b, m.x, m.y, m.z);
    }
  }
  return g;
}

/** 正面朝 +z。u=0 在背后。 */
const around = (u: number) => u * Math.PI * 2 + Math.PI;

function robe(seed: number): THREE.BufferGeometry {
  return sheet(150, 60, true, (u, v, out) => {
    const a = around(u);
    const y = mix(FLOOR_Y, TOP - 0.10, v);
    const body = mix(0.98, 0.50, smooth(v, 0, 0.62)) * mix(1, 0.92, smooth(v, 0.62, 0.9));
    const neck = mix(1, 0.42, smooth(v, 0.86, 1));
    const ridge = (x: number) => 1 - Math.abs(Math.sin(x)) ** 0.8 * 1.6;
    const fold = ridge(a * 7 + seed + Math.sin(v * 3 + seed) * 0.5) * 0.7 + ridge(a * 4 + seed * 2.1 + v) * 0.5 + Math.sin(a * 23 - seed) * 0.16;
    const amp = 0.085 * (1 - 0.72 * smooth(v, 0.2, 0.95));
    const r = body * neck + fold * amp;
    out.set(Math.sin(a) * r * 1.10, y, Math.cos(a) * r * 0.86);
  });
}

/** 披肩：盖住肩膀，前面开襟 */
function mantle(seed: number): THREE.BufferGeometry {
  return sheet(140, 34, true, (u, v, out) => {
    const a = around(u);
    const front = Math.exp(-((Math.abs(((a % (Math.PI * 2)) + Math.PI * 3) % (Math.PI * 2) - Math.PI) / 0.42) ** 2));
    const back = 1 - Math.abs(Math.cos(a / 2));
    const hem = mix(-0.02 - 0.16 * back, 0.42, front);
    const y = mix(hem, TOP + 0.02, v);
    const drop = 1 - v;
    const shoulder = Math.sin(Math.min(1, drop * 1.9) * Math.PI / 2);
    const fold = (1 - Math.abs(Math.sin(a * 6 + seed * 1.7 + drop * 0.6)) ** 0.8 * 1.6) * 0.75 + Math.sin(a * 17 + seed) * 0.22;
    const r = 0.225 + 0.37 * shoulder + 0.095 * drop + fold * 0.052 * drop ** 1.4;
    out.set(Math.sin(a) * r * 1.20, y - 0.10 * shoulder * Math.abs(Math.sin(a)), Math.cos(a) * r * 0.90);
  });
}

/** 兜帽：尖拱形的开口，往后收成一个微微下垂的尖，后颈一直盖到肩上 */
function hood(): THREE.BufferGeometry {
  return sheet(96, 56, false, (u, v, out) => {
    // u 绕着开口走一圈（从下巴开始），v 从开口边缘走到脑后
    const a = u * Math.PI * 2 - Math.PI / 2;
    const cos = Math.cos(a);
    const sin = Math.sin(a);
    const up = Math.max(0, sin);
    const down = Math.max(0, -sin);
    const point = Math.max(0, 1 - Math.abs(cos)) ** 2.2;
    // 开口的轮廓
    const ox = 0.262 * Math.sign(cos) * Math.abs(cos) ** (0.92 - 0.24 * down) * (1 - 0.10 * down);
    const oy = up > 0 ? 0.330 * up + 0.115 * point : -0.340 * down;
    // 往后走：先鼓出来一点，再收拢
    const swell = 1 + 0.30 * Math.sin(Math.min(1, v * 1.55) * Math.PI * 0.5) * (1 - v) + 0.14 * Math.sin(v * Math.PI);
    const close = Math.sqrt(Math.max(0, 1 - v ** 2.6));
    const x = ox * swell * close * 1.05;
    const y = oy * (1 + 0.10 * Math.sin(v * Math.PI)) * close + 0.10 * v * v - down * 0.17 * Math.sin(v * Math.PI * 0.9) + up * 0.055 * Math.exp(-(((v - 0.16) / 0.14) ** 2));
    const z = 0.300 + 0.045 * down * (1 - v) - 0.055 * point * up * (1 - v) - 0.68 * (1 - (1 - v) ** 1.35);
    const crease = Math.sin(a * 6 + 0.6) * 0.012 * Math.sin(v * Math.PI) + Math.sin(a * 13 + v * 5) * 0.005 * Math.sin(v * Math.PI);
    out.set(x * (1 + crease * 2), y + crease, z);
  });
}

/** 面具：椭球面上捏出眉骨、鼻梁、眼窝、嘴唇 */
function maskGeometry(): THREE.BufferGeometry {
  const bump = (x: number, y: number, cx: number, cy: number, sx: number, sy: number) => Math.exp(-(((x - cx) / sx) ** 2) - ((y - cy) / sy) ** 2);
  return sheet(80, 96, false, (u, v, out) => {
    const s = u * 2 - 1;
    const t = v * 2 - 1;
    const width = t > 0 ? Math.sqrt(Math.max(0, 1 - t ** 2.7)) : (1 - (-t) ** 2.3 * 0.60);
    const x = s * width;
    const X = Math.abs(x);
    let z = 0.215 * Math.sqrt(Math.max(0, 1 - (x * 0.98) ** 2 - (t * 0.66) ** 2));
    z += 0.050 * bump(x, t, 0, -0.10, 0.100, 0.26) * smooth(t, -0.36, -0.20) + 0.030 * bump(x, t, 0, -0.245, 0.115, 0.075);
    z += 0.020 * bump(X, t, 0.34, 0.285, 0.26, 0.070) + 0.012 * bump(x, t, 0, 0.42, 0.55, 0.24);
    z -= 0.040 * bump(X, t, 0.375, 0.125, 0.185, 0.095);
    z += 0.014 * bump(X, t, 0.45, -0.18, 0.19, 0.17);
    z += 0.018 * bump(x, t, 0, -0.475, 0.165, 0.040) + 0.021 * bump(x, t, 0, -0.565, 0.135, 0.040) - 0.013 * bump(x, t, 0, -0.520, 0.21, 0.014);
    z -= 0.012 * bump(x, t, 0, -0.67, 0.18, 0.05);
    z += 0.018 * bump(x, t, 0, -0.84, 0.19, 0.12);
    out.set(x * 0.205, t * 0.285, z);
  });
}

/** 细长的杏仁眼，沿着面具的弧度 */
function eyeGeometry(side: number): THREE.BufferGeometry {
  const s = new THREE.Shape();
  s.moveTo(-0.052, -0.004).quadraticCurveTo(-0.004, 0.028, 0.054, 0.014).quadraticCurveTo(0.004, -0.020, -0.052, -0.004);
  const g = new THREE.ShapeGeometry(s, 10);
  if (side < 0) g.scale(-1, 1, 1);
  return g;
}

const DISSOLVE_PARS = /* glsl */`uniform float uDissolve; uniform sampler2D uNoise; varying vec3 vObj;\n`;
interface Embroidery { map: THREE.Texture; color: THREE.Color }
function dissolvable<T extends THREE.Material>(m: T, noise: THREE.Texture, amount: { value: number }, emb?: Embroidery): T {
  if (emb) m.customProgramCacheKey = () => 'embroidered';
  m.onBeforeCompile = (shader) => {
    if (emb) {
      shader.uniforms.uEmb = { value: emb.map };
      shader.uniforms.uEmbColor = { value: emb.color };
      shader.fragmentShader = shader.fragmentShader.replace('#include <common>', '#include <common>\nuniform sampler2D uEmb; uniform vec3 uEmbColor;')
        .replace('#include <color_fragment>', '#include <color_fragment>\nfloat emb = texture2D(uEmb, vNormalMapUv / vec2(14.0)).r; diffuseColor.rgb = mix(diffuseColor.rgb, uEmbColor, emb);')
        .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = mix(roughnessFactor, 0.34, emb);')
        .replace('#include <metalnessmap_fragment>', '#include <metalnessmap_fragment>\nmetalnessFactor = mix(metalnessFactor, 0.95, emb);');
    }
    shader.uniforms.uDissolve = amount;
    shader.uniforms.uNoise = { value: noise };
    shader.vertexShader = shader.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vObj;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvObj = position;');
    shader.fragmentShader = shader.fragmentShader.replace('#include <common>', `#include <common>\n${DISSOLVE_PARS}`)
      .replace('#include <clipping_planes_fragment>', `#include <clipping_planes_fragment>
        float burn = 1.0;
        if (uDissolve > 0.0) {
          float n = texture2D(uNoise, vec2(atan(vObj.x, vObj.z) * 0.318, vObj.y * 0.42)).b * 0.62 + texture2D(uNoise, vObj.xy * 1.9).r * 0.28;
          // 从下往上烧，头最后消失
          float level = n + (vObj.y + 2.0) * 0.17;
          burn = level - uDissolve * 1.75;
          if (burn < 0.0) discard;
        }`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
        if (uDissolve > 0.0) totalEmissiveRadiance += vec3(3.2, 0.95, 0.20) * exp(-burn * 26.0) + vec3(0.7, 0.10, 0.02) * exp(-burn * 8.0);`);
  };
  return m;
}

export class Figure extends THREE.Group {
  readonly style: Style;
  private readonly body = new THREE.Group();
  private readonly head = new THREE.Group();
  private readonly mask = new THREE.Group();
  private readonly eyes: THREE.MeshBasicMaterial;
  private readonly halo: THREE.Sprite;
  private readonly dissolve = { value: 0 };
  private readonly phase: number;
  /** 0–1：轮到他、正在说话时更亮 */
  attention = 0;
  private shown = 0;
  private alive = true;
  /** 头转向哪里（弧度，相对正前方） */
  lookTarget = 0;

  constructor(assets: Assets, index: number) {
    super();
    const style = STYLES[index % STYLES.length] as Style;
    this.style = style;
    this.phase = index * 1.9;
    const noise = assets.scene.noise;
    const weave = assets.scene.cloth_n.clone();
    weave.repeat.set(14, 14);
    weave.needsUpdate = true;
    const cloth = (color: number, emb?: Embroidery) => dissolvable(new THREE.MeshPhysicalMaterial({
      color, roughness: 0.86, metalness: 0, side: THREE.DoubleSide, normalMap: weave, normalScale: new THREE.Vector2(0.35, 0.35),
      sheen: 1, sheenRoughness: 0.42, sheenColor: new THREE.Color(color).lerp(new THREE.Color(0xffffff), 0.30), envMapIntensity: 0.7,
    }), noise, this.dissolve, emb);
    const trim = dissolvable(new THREE.MeshStandardMaterial({ color: style.trim, metalness: 1, roughness: 0.30, side: THREE.DoubleSide }), noise, this.dissolve);
    const dark = new THREE.Color(style.cloak).multiplyScalar(0.55).getHex();

    const robeMesh = new THREE.Mesh(robe(index * 2.3 + 1), cloth(dark));
    const mantleGeo = mantle(index * 1.3 + 2);
    const mantleMesh = new THREE.Mesh(mantleGeo, cloth(style.cloak, { map: assets.scene[`robe_${(index % 4) as 0 | 1 | 2 | 3}`], color: new THREE.Color(style.trim) }));
    const hoodGeo = hood();
    const hoodMesh = new THREE.Mesh(hoodGeo, cloth(style.cloak));
    const lining = dissolvable(new THREE.MeshBasicMaterial({ color: 0x020203, side: THREE.BackSide }), noise, this.dissolve);
    const inner = new THREE.Mesh(hoodGeo, lining as THREE.MeshBasicMaterial);
    inner.scale.setScalar(0.985);
    this.body.add(robeMesh, mantleMesh);
    this.body.add(new THREE.Mesh(edgeTube(mantleGeo, 141, 0, 0.011, true), trim));
    this.head.add(hoodMesh, inner, new THREE.Mesh(edgeTube(hoodGeo, 73, 0, 0.0115, true), trim));
    const brooch = new THREE.Mesh(new THREE.CylinderGeometry(0.058, 0.066, 0.026, 28).rotateX(Math.PI / 2), trim);
    brooch.position.set(0, 1.18, 0.425);
    const gem = new THREE.Mesh(new THREE.SphereGeometry(0.030, 20, 14), dissolvable(new THREE.MeshStandardMaterial({ color: style.glow, emissive: style.glow, emissiveIntensity: 0.7, roughness: 0.1 }), noise, this.dissolve));
    gem.position.set(0, 1.18, 0.440);
    this.body.add(brooch, gem);
    for (const m of [robeMesh, mantleMesh, hoodMesh]) { m.castShadow = true; m.receiveShadow = true; }

    const face = new THREE.Mesh(maskGeometry(), new THREE.MeshPhysicalMaterial({
      color: style.mask, metalness: 0.92, roughness: style.rough, clearcoat: 0.5, clearcoatRoughness: 0.2, side: THREE.DoubleSide, envMapIntensity: 1.35,
    }));
    face.castShadow = true;
    this.eyes = new THREE.MeshBasicMaterial({ color: style.glow, toneMapped: false });
    for (const side of [-1, 1]) {
      const eye = new THREE.Mesh(eyeGeometry(side), this.eyes);
      eye.position.set(side * 0.077, 0.036, 0.182);
      eye.rotation.y = side * 0.34;
      this.mask.add(eye);
    }
    this.halo = new THREE.Sprite(new THREE.SpriteMaterial({ map: assets.scene.glow, color: style.glow, blending: THREE.AdditiveBlending, transparent: true, depthWrite: false, opacity: 0.2 }));
    this.halo.scale.set(0.62, 0.34, 1);
    this.halo.position.set(0, 0.04, 0.24);
    this.mask.add(face, this.halo);
    this.mask.position.set(0, -0.005, 0.075);
    this.mask.rotation.x = 0.10;
    this.head.add(this.mask);
    this.head.position.set(0, 1.66, 0.06);
    this.head.scale.setScalar(1.12);
    this.add(this.body, this.head);
  }

  /** 赢家脑后的日冕 */
  private crown: THREE.Sprite | null = null;
  crownWith(map: THREE.Texture, k: number): void {
    if (!this.crown) {
      this.crown = new THREE.Sprite(new THREE.SpriteMaterial({ map, blending: THREE.AdditiveBlending, transparent: true, depthWrite: false, toneMapped: false }));
      this.crown.position.set(0, 1.74, -0.62);
      this.add(this.crown);
    }
    this.crown.scale.setScalar(3.1 * (0.75 + 0.25 * k));
    this.crown.material.color.setScalar(1.7 * k);
    this.crown.visible = k > 0;
  }

  /** 头顶上方，挂名字和气泡用 */
  anchor(out: THREE.Vector3): THREE.Vector3 {
    return this.localToWorld(out.set(0, 2.36, 0));
  }

  get gone(): boolean { return !this.alive; }

  setAlive(alive: boolean): void {
    this.alive = alive;
    this.dissolve.value = alive ? 0 : 1;
    this.body.visible = this.head.visible = alive;
    if (this.mask.parent !== this.head) this.head.add(this.mask);
    this.mask.position.set(0, -0.005, 0.075);
    this.mask.rotation.set(0.10, 0, 0);
    this.mask.scale.setScalar(1);
    this.mask.visible = true;
    if (this.crown) this.crown.visible = false;
    if (!alive) {
      this.add(this.mask);
      this.dropMask(1);
    }
  }

  /** 出局动画开始：面具脱离斗篷 */
  beginFall(): void {
    this.alive = false;
    this.attach(this.mask);
  }

  burn(k: number): void {
    this.dissolve.value = k;
    if (k >= 1) this.body.visible = this.head.visible = false;
  }

  /** 面具从脸的位置掉到桌沿上，仰面躺着 */
  dropMask(k: number): void {
    const fall = Math.min(1, k * 1.25);
    const y = 1.66 + (0.10 - 1.66) * fall * fall + (k > 0.8 ? Math.sin((k - 0.8) * 5 * Math.PI) * 0.05 : 0);
    this.mask.position.set(0.05 * k, Math.max(0.075, y), 0.15 + 0.86 * k);
    this.mask.rotation.set(0.10 - 1.42 * smooth(k, 0.1, 0.85), 0.25 * k, 0.42 * k);
    this.mask.scale.setScalar(1.12 * (1 - 0.12 * k));
  }

  update(time: number, dt: number): void {
    const target = this.alive ? 0.32 + this.attention * 0.95 : 0;
    this.shown += (target - this.shown) * Math.min(1, dt * 5);
    const flicker = 0.93 + 0.07 * Math.sin(time * 3.1 + this.phase * 5);
    this.eyes.color.set(this.style.glow).multiplyScalar(this.alive ? (0.55 + this.shown * 2.3) * flicker : 0.02);
    (this.halo.material as THREE.SpriteMaterial).opacity = this.shown * 0.34 * flicker;
    if (!this.alive) return;
    const breath = Math.sin(time * 0.9 + this.phase);
    this.head.position.y = 1.66 + breath * 0.008;
    this.head.rotation.x = 0.06 + Math.sin(time * 0.43 + this.phase) * 0.018;
    this.head.rotation.y += (this.lookTarget + Math.sin(time * 0.31 + this.phase * 2) * 0.05 - this.head.rotation.y) * Math.min(1, dt * 2.6);
    this.head.rotation.z = Math.sin(time * 0.37 + this.phase * 3) * 0.02;
    this.body.scale.x = 1 + breath * 0.004;
  }
}

/** 沿着布面的一条边做一圈细金边 */
function edgeTube(g: THREE.BufferGeometry, row: number, j: number, radius: number, closed: boolean): THREE.BufferGeometry {
  const pos = g.getAttribute('position') as THREE.BufferAttribute;
  const pts = Array.from({ length: closed ? row - 1 : row }, (_, i) => new THREE.Vector3().fromBufferAttribute(pos, j * row + i));
  return new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts, closed), row * 2, radius, 7, closed);
}
