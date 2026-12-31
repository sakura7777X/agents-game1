// 背景：日食、星空、静水、断柱、烛火和雾。
import * as THREE from 'three';
import type { Assets } from './assets.ts';
import { FLOOR_Y, TABLE_R } from './layout.ts';

/** 日食挂在正后方 */
export const SUN_DIR = new THREE.Vector3(0, 0.105, -1).normalize();
export const WATER_Y = FLOOR_Y - 0.42;

/** 天空颜色：天幕和水面倒影共用同一段 */
const SKY = /* glsl */`
uniform sampler2D uNoise; uniform float uTime; uniform float uDim;
const vec3 SUN = vec3(${SUN_DIR.toArray().map((x) => x.toFixed(5)).join(',')});
float hash(vec3 p) { p = fract(p * vec3(443.897, 441.423, 437.195)); p += dot(p, p.yzx + 19.19); return fract((p.x + p.y) * p.z); }
vec3 sky(vec3 d) {
  float h = max(d.y, 0.0);
  float s = max(dot(d, SUN), 0.0);
  vec3 c = mix(vec3(0.020, 0.018, 0.040), vec3(0.003, 0.004, 0.012), smoothstep(0.0, 0.50, h));
  c += vec3(0.34, 0.165, 0.060) * pow(s, 60.0) * 0.50 + vec3(0.110, 0.050, 0.044) * pow(s, 11.0) * 0.42;
  float cloud = texture2D(uNoise, vec2(d.x * 0.42 + uTime * 0.0016, d.y * 1.05)).r * 0.6 + texture2D(uNoise, vec2(d.x * 1.1 - uTime * 0.0025, d.y * 2.6)).g * 0.4;
  float band = smoothstep(0.42, 0.72, cloud) * smoothstep(0.62, 0.02, h);
  c = mix(c, c * 0.45 + (vec3(0.30, 0.165, 0.085) * pow(s, 9.0) + vec3(0.020, 0.020, 0.036)), band * 0.75);
  // 一条斜斜的银河：几层噪声叠出来的星云，中间夹着暗尘
  vec2 g = vec2(dot(d.xy, vec2(0.78, 0.62)), dot(d.xy, vec2(-0.62, 0.78)));
  float river = exp(-pow((g.y - 0.44 + 0.06 * sin(g.x * 5.0)) * 4.2, 2.0));
  float n1 = texture2D(uNoise, g * vec2(0.9, 1.7) + vec2(uTime * 0.0008, 0.3)).b;
  float n2 = texture2D(uNoise, g * vec2(2.6, 4.3) - vec2(0.0, uTime * 0.0011)).r;
  float n3 = texture2D(uNoise, g * vec2(6.5, 9.0) + 0.37).g;
  float gas = smoothstep(0.28, 0.85, n1 * 0.55 + n2 * 0.32 + n3 * 0.16);
  float dust = smoothstep(0.44, 0.74, texture2D(uNoise, g * vec2(1.7, 5.2) + 0.61).r * 0.7 + n3 * 0.3);
  float above = smoothstep(0.05, 0.30, h);
  c += (mix(vec3(0.030, 0.034, 0.105), vec3(0.135, 0.062, 0.110), smoothstep(0.35, 0.75, n2)) * river * gas * 1.15 + vec3(0.030, 0.052, 0.090) * river * river * 0.5) * (1.0 - dust * 0.72) * above * (1.0 - pow(s, 14.0));
  c += vec3(0.012, 0.030, 0.042) * smoothstep(0.50, 0.85, n1) * (1.0 - river) * above;
  return c * uDim;
}
vec3 stars(vec3 d) {
  vec3 p = d * 190.0; vec3 id = floor(p); vec3 f = fract(p) - 0.5;
  float r = hash(id);
  float big = step(0.9985, r);
  float on = step(0.984, r) * smoothstep(0.32, 0.0, length(f)) + big * (0.012 / (0.02 + dot(f, f) * 9.0)) * smoothstep(0.5, 0.2, length(f));
  float tw = 0.65 + 0.35 * sin(uTime * (0.8 + r * 3.0) + r * 60.0);
  return mix(vec3(0.75, 0.82, 1.0), vec3(1.0, 0.86, 0.66), fract(r * 91.0)) * on * tw * smoothstep(0.03, 0.22, d.y) * (0.25 + 1.9 * pow(fract(r * 733.0), 3.0));
}`;

/** 倒影贴图，画面每帧更新；on 为 0 时不用 */
export interface Reflect { table: { value: THREE.Texture | null }; tableMatrix: { value: THREE.Matrix4 }; water: { value: THREE.Texture | null }; waterMatrix: { value: THREE.Matrix4 }; on: { value: number } }

export class Sanctum extends THREE.Group {
  private readonly shared: { uNoise: { value: THREE.Texture }; uTime: { value: number }; uDim: { value: number } };
  private readonly corona: THREE.Mesh;
  private readonly flames: { mesh: THREE.Sprite; halo: THREE.Sprite; seed: number; size: number }[] = [];
  private readonly candleLights: THREE.PointLight[] = [];
  private readonly mist: { mesh: THREE.Sprite; speed: number; x: number }[] = [];
  private readonly dust: THREE.Points;

  readonly water: THREE.Mesh;
  /** 雾和浮尘：倒影里不用再画一遍 */
  readonly sprites: THREE.Object3D[] = [];

  constructor(assets: Assets, high: boolean, reflect: Reflect | null) {
    super();
    const s = assets.scene;
    this.shared = { uNoise: { value: s.noise }, uTime: { value: 0 }, uDim: { value: 1 } };

    const dome = new THREE.Mesh(new THREE.SphereGeometry(90, 48, 32), new THREE.ShaderMaterial({
      side: THREE.BackSide, depthWrite: false, uniforms: this.shared,
      vertexShader: 'varying vec3 vD; void main() { vD = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
      fragmentShader: `${SKY}\nvarying vec3 vD; void main() { vec3 d = normalize(vD); float s = dot(d, SUN); gl_FragColor = vec4(sky(d) + stars(d) * (1.0 - smoothstep(0.965, 0.992, s)), 1.0); }`,
    }));
    dome.renderOrder = -10;
    this.add(dome);

    // 日食：黑盘加丝状日冕
    const far = SUN_DIR.clone().multiplyScalar(70);
    this.corona = new THREE.Mesh(new THREE.PlaneGeometry(23, 23), new THREE.ShaderMaterial({
      blending: THREE.AdditiveBlending, transparent: true, depthWrite: false,
      uniforms: { ...this.shared, uMap: { value: s.corona }, uPower: { value: 1.9 } },
      vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
      fragmentShader: /* glsl */`
        uniform sampler2D uMap, uNoise; uniform float uTime, uPower; varying vec2 vUv;
        void main() {
          vec2 q = (vUv - 0.5) * 2.0;
          float r = length(q); float a = atan(q.y, q.x) / 6.28318;
          vec3 c = texture2D(uMap, vUv).rgb;
          // 日冕像火一样往外舔：沿半径流动的噪声，角度上拉成丝
          float x = max(r - 0.397, 0.0);
          float flow = texture2D(uNoise, vec2(a * 3.0, r * 0.55 - uTime * 0.016)).r * 0.6 + texture2D(uNoise, vec2(a * 9.0 + 0.2, r * 1.3 - uTime * 0.034)).g * 0.4;
          float reach = 0.10 + 0.30 * smoothstep(0.30, 0.75, texture2D(uNoise, vec2(a * 2.0 + 0.5, uTime * 0.004)).b);
          float silk = pow(smoothstep(0.32, 0.86, flow), 1.6) * exp(-x / reach) * step(0.392, r);
          c = c * 0.80 + mix(vec3(1.0, 0.80, 0.56), vec3(0.95, 0.42, 0.16), smoothstep(0.0, 0.34, x)) * silk * 0.62;
          // 几处喷出来的日珥和一颗“钻石”
          float flare = pow(max(0.0, sin(a * 6.28318 * 2.0 + 1.1) * sin(a * 6.28318 * 3.0 - 0.4)), 7.0);
          c += vec3(1.0, 0.36, 0.20) * flare * exp(-x * 34.0) * step(0.394, r) * 0.8;
          float gem = length(q - 0.402 * vec2(0.78, 0.626));
          c += vec3(1.0, 0.92, 0.80) * (0.0022 / (gem * gem + 0.0012)) * (0.75 + 0.25 * sin(uTime * 0.9)) * 0.62;
          gl_FragColor = vec4(c * uPower * smoothstep(1.0, 0.72, r), 1.0);
        }`,
    }));
    this.corona.position.copy(far);
    this.corona.lookAt(0, 0, 0);
    const disc = new THREE.Mesh(new THREE.CircleGeometry(23 * 0.1985, 96), new THREE.MeshBasicMaterial({ color: 0x010103, transparent: true, depthWrite: false }));
    disc.position.copy(far).multiplyScalar(0.998);
    disc.lookAt(0, 0, 0);
    this.corona.renderOrder = -9;
    disc.renderOrder = -8;
    this.add(disc, this.corona);

    // 静水：倒映天空，日冕拉出一条光路
    const water = this.water = new THREE.Mesh(new THREE.PlaneGeometry(170, 170).rotateX(-Math.PI / 2), new THREE.ShaderMaterial({
      uniforms: { ...this.shared, ...(reflect ? { uMirror: reflect.water, uMirrorMatrix: reflect.waterMatrix, uMirrorOn: reflect.on } : {}) },
      defines: reflect ? { MIRROR: 1 } : {},
      vertexShader: 'varying vec3 vW; void main() { vec4 w = modelMatrix * vec4(position, 1.0); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }',
      fragmentShader: `${SKY}
        varying vec3 vW;
        #ifdef MIRROR
        uniform sampler2D uMirror; uniform mat4 uMirrorMatrix; uniform float uMirrorOn;
        #endif
        void main() {
          vec3 v = normalize(vW - cameraPosition);
          float dist = length(vW.xz - cameraPosition.xz);
          vec2 n = (texture2D(uNoise, vW.xz * 0.085 + vec2(uTime * 0.010, uTime * 0.006)).rg - 0.5) + (texture2D(uNoise, vW.xz * vec2(0.31, 0.62) - vec2(uTime * 0.018, 0.0)).gr - 0.5) * 0.65;
          n *= 0.22 / (1.0 + dist * 0.022);
          vec3 r = normalize(reflect(v, normalize(vec3(n.x * 0.45, 1.0, n.y))));
          float fres = 0.10 + 0.90 * pow(1.0 - max(-v.y, 0.0), 4.0);
          vec3 c = sky(r) * (0.55 + fres * 0.75);
          // 光路：左右窄，上下长
          vec2 off = vec2((r.x - SUN.x) * 5.2, (r.y - SUN.y) * 1.5);
          float path = exp(-dot(off, off) * 7.0);
          c += vec3(1.0, 0.62, 0.30) * path * 0.62 * uDim;
          #ifdef MIRROR
          // 柱子和人的真倒影，被水波推得一晃一晃
          vec4 mp = uMirrorMatrix * vec4(vW, 1.0);
          vec2 muv = mp.xy / mp.w + n * vec2(0.10, 0.34);
          vec3 seen = (texture2D(uMirror, muv).rgb * 2.0 + texture2D(uMirror, muv + vec2(0.0, 0.006)).rgb + texture2D(uMirror, muv - vec2(0.0, 0.006)).rgb) * 0.25;
          float inside = smoothstep(0.0, 0.04, muv.x) * smoothstep(1.0, 0.96, muv.x) * smoothstep(0.0, 0.04, muv.y) * smoothstep(1.0, 0.96, muv.y);
          c = mix(c, seen * (0.42 + fres * 0.62) + vec3(1.0, 0.62, 0.30) * path * 0.30 * uDim, inside * uMirrorOn * 0.88);
          #endif
          c = mix(c, sky(normalize(vec3(v.x, 0.004, v.z))) * 0.9, smoothstep(30.0, 78.0, dist));
          gl_FragColor = vec4(c, 1.0);
        }`,
    }));
    water.position.y = WATER_Y;
    this.add(water);

    this.buildStone(assets);
    this.buildDebris(assets, high ? 34 : 16);
    this.buildLanterns(assets);
    this.meteor = this.buildMeteor();
    this.buildCandles(assets, high);

    for (let i = 0; i < 9; i++) {
      const m = new THREE.Sprite(new THREE.SpriteMaterial({ map: s.mist, color: i % 3 === 0 ? 0x5a3b28 : 0x2a3052, blending: THREE.AdditiveBlending, transparent: true, depthWrite: false, opacity: 0.09 }));
      const x = -16 + i * 4;
      m.position.set(x, WATER_Y + 0.9 + (i % 3) * 0.45, -9 - (i % 4) * 3.2);
      m.scale.set(13 + (i % 3) * 4, 4.4, 1);
      this.add(m);
      this.sprites.push(m);
      this.mist.push({ mesh: m, speed: 0.10 + (i % 4) * 0.035, x });
    }

    // 空气里的金色浮尘
    const n = high ? 260 : 130;
    const pts = new Float32Array(n * 3);
    const rand = seeded(11);
    for (let i = 0; i < n; i++) pts.set([(rand() - 0.5) * 11, rand() * 5.4 - 1.4, (rand() - 0.5) * 9 - 0.6], i * 3);
    const dustGeo = new THREE.BufferGeometry();
    dustGeo.setAttribute('position', new THREE.BufferAttribute(pts, 3));
    this.dust = new THREE.Points(dustGeo, new THREE.PointsMaterial({ map: s.glow, color: 0xffcf8f, size: 0.050, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, opacity: 0.55 }));
    this.add(this.dust);
    this.sprites.push(this.dust);
  }

  private buildStone(assets: Assets): void {
    const s = assets.scene;
    const stone = (repeat: number, color: number) => {
      const map = s.stone.clone();
      const normalMap = s.stone_n.clone();
      map.repeat.set(repeat, repeat);
      normalMap.repeat.set(repeat, repeat);
      map.needsUpdate = normalMap.needsUpdate = true;
      return new THREE.MeshStandardMaterial({ map, normalMap, color, roughness: 0.78, metalness: 0.04, envMapIntensity: 0.8 });
    };
    // 三级圆台
    const platform = stone(5, 0x77717c);
    const steps = [[4.55, 0.16], [4.95, 0.15], [5.4, 0.15]] as const;
    let y = FLOOR_Y;
    for (const [r, h] of steps) {
      const g = new THREE.CylinderGeometry(r, r, h, 110);
      planarUV(g, 0.12);
      const m = new THREE.Mesh(g, platform);
      m.position.y = y - h / 2;
      m.receiveShadow = true;
      this.add(m);
      y -= h;
    }
    const inlay = new THREE.MeshStandardMaterial({ color: 0xb98549, metalness: 1, roughness: 0.38 });
    for (const [r, t] of [[4.40, 0.018], [4.28, 0.007]] as const) {
      const ring = new THREE.Mesh(new THREE.TorusGeometry(r, t, 6, 160).rotateX(Math.PI / 2), inlay);
      ring.scale.y = 0.4;
      ring.position.y = FLOOR_Y + 0.001;
      this.add(ring);
    }

    // 环形柱列：完整的、断的、倒的
    const mat = stone(2, 0x8d8591);
    const gold = new THREE.MeshStandardMaterial({ color: 0xb07c40, metalness: 1, roughness: 0.42 });
    const list: [angle: number, radius: number, height: number][] = [
      [-24, 12.5, 7.4], [24, 12.5, 7.4], [-46, 11, 3.6], [46, 11, 7.4], [-66, 9.6, 7.4], [67, 9.4, 4.7], [-88, 8.6, 5.6], [90, 8.8, 7.4], [-34, 19, 7.4], [33, 20, 5.0], [-14.5, 24, 7.4], [15, 25, 7.4],
    ];
    list.forEach(([deg, r, h], i) => {
      const a = (deg * Math.PI) / 180;
      const col = column(h, h > 7, i * 5 + 3, mat, gold);
      col.position.set(Math.sin(a) * r, WATER_Y - 0.1, -Math.cos(a) * r);
      col.rotation.y = i * 1.3;
      this.add(col);
    });
    // 两段倒下的柱身
    for (const [x, z, rot, len] of [[-6.6, -4.2, 0.5, 2.6], [7.2, -5.2, -0.8, 2.0]] as const) {
      const c = column(len, false, len * 7, mat, gold);
      c.rotation.set(Math.PI / 2, 0, rot);
      c.position.set(x, WATER_Y + 0.30, z);
      this.add(c);
    }
  }

  /** 悬在半空的碎石：绕着日食慢慢转，像被什么托着 */
  private debris: THREE.InstancedMesh | null = null;
  private readonly rocks: { a: number; r: number; y: number; size: number; spin: number; z: number }[] = [];
  private buildDebris(assets: Assets, n: number): void {
    const g = new THREE.IcosahedronGeometry(1, 2);
    const p = g.getAttribute('position') as THREE.BufferAttribute;
    const v = new THREE.Vector3();
    for (let i = 0; i < p.count; i++) {
      v.fromBufferAttribute(p, i);
      // 几刀平面切下去，看起来像崩碎的石头
      const cut = Math.min(1, 0.62 / Math.max(0.01, Math.abs(v.x * 0.8 + v.y * 0.6)), 0.70 / Math.max(0.01, Math.abs(v.z * 0.9 - v.y * 0.44)), 0.66 / Math.max(0.01, Math.abs(v.x * 0.5 - v.z * 0.7 + v.y * 0.5)));
      v.multiplyScalar(cut * (0.94 + 0.10 * Math.sin(v.x * 9 + v.y * 7) * Math.cos(v.z * 8)));
      p.setXYZ(i, v.x, v.y, v.z);
    }
    g.computeVertexNormals();
    this.debris = new THREE.InstancedMesh(g, new THREE.MeshStandardMaterial({ map: assets.scene.stone, normalMap: assets.scene.stone_n, color: 0x8f8796, roughness: 0.82, envMapIntensity: 0.9 }), n);
    this.debris.frustumCulled = false;
    const rand = seeded(23);
    for (let i = 0; i < n; i++) {
      const near = i % 4 === 0;
      this.rocks.push({ a: rand() * Math.PI * 2, r: 4.2 + rand() * 7.5, y: (near ? 3.6 : 4.6) + (rand() - 0.5) * 2.6, z: near ? -11 - rand() * 4 : -17 - rand() * 12, size: 0.10 + rand() ** 2.4 * (near ? 0.34 : 0.62), spin: 0.05 + rand() * 0.16 });
    }
    this.add(this.debris);
  }

  /** 挂在柱子之间的铜灯：给两侧添一点暖光 */
  private buildLanterns(assets: Assets): void {
    const s = assets.scene;
    const brass = new THREE.MeshStandardMaterial({ color: 0xb98146, metalness: 1, roughness: 0.32, side: THREE.DoubleSide });
    const turned = (pts: [number, number][]) => new THREE.LatheGeometry(pts.map(([x, y]) => new THREE.Vector2(x, y)).reverse(), 12);
    const caps = [turned([[0.02, 0.36], [0.03, 0.31], [0.09, 0.27], [0.15, 0.215], [0.13, 0.20], [0.02, 0.20]]), turned([[0.02, -0.10], [0.13, -0.10], [0.16, -0.12], [0.12, -0.17], [0.05, -0.21], [0.035, -0.26], [0.01, -0.30]])];
    const bar = new THREE.CylinderGeometry(0.008, 0.008, 0.32, 5);
    const chain = new THREE.CylinderGeometry(0.006, 0.006, 5, 4);
    for (const [x, y, z, k] of [[-5.3, 2.35, -6.4, 1.25], [5.5, 2.75, -6.9, 1.2], [-7.4, 1.6, -3.0, 1.1], [7.3, 1.75, -3.3, 1.1], [-2.6, 3.5, -10.5, 1.3], [2.9, 3.2, -10.8, 1.3]] as const) {
      const g = new THREE.Group();
      const rope = new THREE.Mesh(chain, brass);
      rope.position.y = 2.8;
      g.add(...caps.map((c) => new THREE.Mesh(c, brass)), rope);
      for (let i = 0; i < 6; i++) {
        const b = new THREE.Mesh(bar, brass);
        b.position.set(Math.sin((i / 6) * 6.283) * 0.128, 0.05, Math.cos((i / 6) * 6.283) * 0.128);
        g.add(b);
      }
      const flame = new THREE.Sprite(new THREE.SpriteMaterial({ map: s.glow, color: 0xffb45c, blending: THREE.AdditiveBlending, transparent: true, depthWrite: false }));
      flame.position.y = 0.03;
      const halo = new THREE.Sprite(new THREE.SpriteMaterial({ map: s.glow, color: 0xff7a28, blending: THREE.AdditiveBlending, transparent: true, depthWrite: false, opacity: 0.2 }));
      halo.position.y = 0.03;
      g.add(flame, halo);
      g.scale.setScalar(k);
      g.position.set(x, y, z);
      this.add(g);
      this.lanterns.push(g);
      this.flames.push({ mesh: flame, halo, seed: x * 7, size: 1.9 });
    }
  }
  private readonly lanterns: THREE.Group[] = [];

  /** 偶尔划过的流星 */
  private readonly meteor: THREE.Mesh;
  private buildMeteor(): THREE.Mesh {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(9, 0.16), new THREE.ShaderMaterial({
      blending: THREE.AdditiveBlending, transparent: true, depthWrite: false, side: THREE.DoubleSide, uniforms: { uK: { value: 0 } },
      vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
      fragmentShader: 'uniform float uK; varying vec2 vUv; void main() { float w = 1.0 - abs(vUv.y - 0.5) * 2.0; gl_FragColor = vec4(vec3(0.85, 0.92, 1.0) * pow(vUv.x, 3.0) * w * w * 2.4 * uK, 1.0); }',
    }));
    m.visible = false;
    this.add(m);
    return m;
  }

  private buildCandles(assets: Assets, high: boolean): void {
    const s = assets.scene;
    const wax = new THREE.MeshStandardMaterial({ color: 0xd9c7a4, roughness: 0.62, emissive: 0xff9a45, emissiveIntensity: 0.10 });
    const rand = seeded(5);
    const group = (cx: number, cz: number, count: number, y: number, spread: number) => {
      for (let i = 0; i < count; i++) {
        const a = i * 2.4 + rand();
        const r = spread * Math.sqrt((i + 0.3) / count);
        const h = 0.14 + rand() * 0.42;
        const w = 0.040 + rand() * 0.028;
        const x = cx + Math.cos(a) * r;
        const z = cz + Math.sin(a) * r;
        const stick = new THREE.Mesh(new THREE.CylinderGeometry(w * 0.94, w * 1.08, h, 14), wax);
        stick.position.set(x, y + h / 2, z);
        stick.castShadow = high;
        const flame = new THREE.Sprite(new THREE.SpriteMaterial({ map: s.glow, color: 0xffc06a, blending: THREE.AdditiveBlending, transparent: true, depthWrite: false }));
        flame.position.set(x, y + h + 0.062, z);
        const halo = new THREE.Sprite(new THREE.SpriteMaterial({ map: s.glow, color: 0xff7f2a, blending: THREE.AdditiveBlending, transparent: true, depthWrite: false, opacity: 0.20 }));
        halo.position.copy(flame.position);
        this.add(stick, flame, halo);
        this.flames.push({ mesh: flame, halo, seed: rand() * 100, size: 0.8 + rand() * 0.5 });
      }
      const light = new THREE.PointLight(0xff9a4a, 2.2, 7, 1.9);
      light.position.set(cx, y + 0.75, cz);
      this.add(light);
      this.candleLights.push(light);
    };
    group(-0.85, -4.0, 6, FLOOR_Y, 0.36);
    group(0.95, -3.95, 6, FLOOR_Y, 0.36);
    group(-4.0, -0.75, 6, FLOOR_Y, 0.34);
    group(4.0, -0.75, 6, FLOOR_Y, 0.34);
    group(-2.5, 3.35, 5, FLOOR_Y, 0.28);
    group(2.5, 3.35, 5, FLOOR_Y, 0.28);
  }

  /** 1 = 平常，越小越暗。受罚时整个世界暗下来 */
  set dim(k: number) { this.shared.uDim.value = k; (this.corona.material as THREE.ShaderMaterial).uniforms.uPower!.value = (0.35 + 0.65 * k) * 1.9; }
  get dim(): number { return this.shared.uDim.value; }

  update(time: number): void {
    this.shared.uTime.value = time;
    this.corona.rotation.z = Math.sin(time * 0.05) * 0.03;
    this.corona.scale.setScalar(1 + Math.sin(time * 0.6) * 0.006);
    const k = 0.45 + 0.55 * this.dim;
    for (const f of this.flames) {
      const w = Math.sin(time * 9 + f.seed) * 0.5 + Math.sin(time * 14.3 + f.seed * 2) * 0.3 + Math.sin(time * 3.1 + f.seed) * 0.4;
      f.mesh.scale.set(0.115 * f.size, (0.225 + 0.020 * w) * f.size, 1);
      f.halo.scale.setScalar((0.85 + 0.05 * w) * f.size);
      (f.halo.material as THREE.SpriteMaterial).opacity = 0.17 * k;
    }
    this.candleLights.forEach((l, i) => { l.intensity = (1.15 + Math.sin(time * 8 + i * 3) * 0.08 + Math.sin(time * 13 + i) * 0.06) * k; });
    for (const m of this.mist) m.mesh.position.x = m.x + Math.sin(time * m.speed * 0.4 + m.x) * 2.2;
    if (this.debris) {
      this.rocks.forEach((q, i) => {
        const a = q.a + time * 0.012 * (6 / q.r);
        tmpE.set(time * q.spin + i, time * q.spin * 0.7 + i * 2, 0);
        tmpM.compose(tmpP.set(Math.cos(a) * q.r, q.y + Math.sin(a) * q.r * 0.42 + Math.sin(time * 0.4 + i) * 0.12, q.z), tmpQ.setFromEuler(tmpE), tmpS.set(q.size, q.size * 0.78, q.size * 1.12));
        this.debris!.setMatrixAt(i, tmpM);
      });
      this.debris.instanceMatrix.needsUpdate = true;
    }
    this.lanterns.forEach((g, i) => { g.rotation.z = Math.sin(time * 0.5 + i * 1.7) * 0.035; g.rotation.x = Math.cos(time * 0.43 + i) * 0.03; });
    // 每 19 秒一颗，位置每次不同
    const n = Math.floor(time / 19);
    const at = (time % 19) / 0.9;
    this.meteor.visible = at < 1;
    if (at < 1) {
      const side = n % 2 === 0 ? 1 : -1;
      const x0 = ((n * 37) % 23) - 11;
      this.meteor.position.set(x0 * 1.6 + side * at * 20, 26 + (n % 5) * 2.4 - at * 9, -62);
      this.meteor.rotation.z = side > 0 ? -0.42 : Math.PI + 0.42;
      (this.meteor.material as THREE.ShaderMaterial).uniforms.uK!.value = Math.sin(at * Math.PI) * this.dim;
    }
    this.dust.position.y = (time * 0.028) % 0.9;
    this.dust.rotation.y = Math.sin(time * 0.05) * 0.12;
  }
}

const tmpM = new THREE.Matrix4();
const tmpP = new THREE.Vector3();
const tmpQ = new THREE.Quaternion();
const tmpS = new THREE.Vector3();
const tmpE = new THREE.Euler();

function planarUV(g: THREE.BufferGeometry, k: number): void {
  const p = g.getAttribute('position') as THREE.BufferAttribute;
  const n = g.getAttribute('normal') as THREE.BufferAttribute;
  const uv = g.getAttribute('uv') as THREE.BufferAttribute;
  for (let i = 0; i < p.count; i++) {
    if (Math.abs(n.getY(i)) > 0.5) uv.setXY(i, p.getX(i) * k, p.getZ(i) * k);
    else uv.setXY(i, Math.atan2(p.getX(i), p.getZ(i)) * 5 * k, p.getY(i) * k);
  }
}

/** 带凹槽的希腊柱。断柱的顶端参差不齐。 */
function column(height: number, whole: boolean, seed: number, mat: THREE.Material, gold: THREE.Material): THREE.Group {
  const out = new THREE.Group();
  const flutes = 18;
  const nu = flutes * 6;
  const nv = 14;
  const pos: number[] = [];
  const uv: number[] = [];
  const index: number[] = [];
  const top = (a: number) => (whole ? height : height + Math.sin(a * 2 + seed) * 0.34 + Math.sin(a * 5 + seed * 3) * 0.16 + Math.sin(a * 11 + seed) * 0.07);
  for (let j = 0; j <= nv + 2; j++) {
    const v = Math.min(1, j / nv);
    for (let i = 0; i <= nu; i++) {
      const a = (i / nu) * Math.PI * 2;
      const groove = Math.abs(Math.sin((a * flutes) / 2)) ** 0.7;
      let r = (0.62 - 0.12 * v) * (0.925 + 0.075 * groove);
      if (j > nv) r *= j === nv + 1 ? 0.6 : 0;
      const y = v * top(a) - (j > nv ? 0.12 * Math.sin(a * 3 + seed) + 0.05 : 0);
      pos.push(Math.sin(a) * r, y, Math.cos(a) * r);
      uv.push((i / nu) * 2, y * 0.35);
      if (i < nu && j < nv + 2) { const k = j * (nu + 1) + i; index.push(k, k + 1, k + nu + 2, k, k + nu + 2, k + nu + 1); }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(index);
  g.computeVertexNormals();
  out.add(new THREE.Mesh(g, mat));
  const add = (geo: THREE.BufferGeometry, y: number, m = mat) => { const x = new THREE.Mesh(geo, m); x.position.y = y; out.add(x); };
  add(new THREE.CylinderGeometry(0.70, 0.76, 0.18, 40), 0.09);
  if (whole) {
    add(new THREE.TorusGeometry(0.50, 0.035, 8, 48).rotateX(Math.PI / 2), height - 0.10, gold);
    add(new THREE.CylinderGeometry(0.80, 0.50, 0.24, 40), height + 0.12);
    add(new THREE.BoxGeometry(1.72, 0.24, 1.72), height + 0.36);
  }
  return out;
}

/** 牌桌：黑曜石桌面嵌金，下面一根粗短的石柱 */
export function buildTable(assets: Assets, reflect: Reflect | null): THREE.Group {
  const s = assets.scene;
  const g = new THREE.Group();
  const topMat = new THREE.MeshPhysicalMaterial({
    map: s.table, normalMap: s.table_n, normalScale: new THREE.Vector2(0.8, 0.8), roughnessMap: s.table_m, metalnessMap: s.table_m, roughness: 1, metalness: 1,
    clearcoat: 0.25, clearcoatRoughness: 0.12, envMapIntensity: 1.0,
  });
  if (reflect) {
    topMat.onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, { uMirror: reflect.table, uMirrorMatrix: reflect.tableMatrix, uMirrorOn: reflect.on });
      shader.vertexShader = shader.vertexShader.replace('#include <common>', '#include <common>\nuniform mat4 uMirrorMatrix; varying vec4 vMirror;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvMirror = uMirrorMatrix * modelMatrix * vec4(position, 1.0);');
      shader.fragmentShader = shader.fragmentShader.replace('#include <common>', '#include <common>\nuniform sampler2D uMirror; uniform float uMirrorOn; varying vec4 vMirror;')
        .replace('#include <opaque_fragment>', `
          vec2 muv = vMirror.xy / vMirror.w + (normal.xy - geometryNormal.xy) * 0.03;
          // 黑曜石越光滑的地方倒影越清楚；离得越斜越亮
          vec3 seen = vec3(0.0);
          float blurry = 0.0015 + roughnessFactor * 0.010;
          for (int i = 0; i < 6; i++) { float a = float(i) * 1.047; seen += texture2D(uMirror, muv + vec2(cos(a), sin(a) * 1.4) * blurry).rgb; }
          float facing = saturate(dot(normalize(vViewPosition), normal));
          float mirrorFres = 0.05 + 0.55 * pow(1.0 - facing, 3.0);
          outgoingLight += min(seen / 6.0, vec3(1.6)) * mirrorFres * (1.0 - roughnessFactor * 0.75) * uMirrorOn;
          #include <opaque_fragment>`);
    };
  }
  const top = new THREE.Mesh(new THREE.CircleGeometry(TABLE_R, 128).rotateX(-Math.PI / 2), topMat);
  top.receiveShadow = true;
  const gold = new THREE.MeshStandardMaterial({ color: 0xc58d4c, metalness: 1, roughness: 0.27, envMapIntensity: 1.2 });
  const dark = new THREE.MeshStandardMaterial({ color: 0x15131d, roughness: 0.32, metalness: 0.25 });
  // 桌沿的剖面：上下两道金线夹一条暗槽
  const profile = [[TABLE_R - 0.01, 0], [TABLE_R + 0.035, 0.004], [TABLE_R + 0.055, -0.022], [TABLE_R + 0.045, -0.050], [TABLE_R + 0.015, -0.062]] as const;
  const lower = [[TABLE_R + 0.012, -0.165], [TABLE_R + 0.040, -0.180], [TABLE_R + 0.030, -0.212], [TABLE_R - 0.04, -0.225], [TABLE_R - 0.35, -0.29], [0.9, -0.40]] as const;
  const lathe = (pts: readonly (readonly [number, number])[], m: THREE.Material) => {
    const x = new THREE.Mesh(new THREE.LatheGeometry(pts.map(([a, b]) => new THREE.Vector2(a, b)).reverse(), 128), m);
    x.castShadow = true;
    x.receiveShadow = true;
    g.add(x);
  };
  lathe(profile, gold);
  lathe([[TABLE_R + 0.015, -0.060], [TABLE_R - 0.004, -0.075], [TABLE_R - 0.004, -0.155], [TABLE_R + 0.012, -0.167]], dark);
  lathe(lower, gold);
  const studs = new THREE.InstancedMesh(new THREE.SphereGeometry(0.022, 10, 8), gold, 96);
  const m4 = new THREE.Matrix4();
  for (let i = 0; i < 96; i++) {
    const a = (i / 96) * Math.PI * 2;
    studs.setMatrixAt(i, m4.makeTranslation(Math.sin(a) * (TABLE_R + 0.002), -0.115, Math.cos(a) * (TABLE_R + 0.002)));
  }
  g.add(studs);
  const stem = column(1.62, true, 2, new THREE.MeshStandardMaterial({ map: s.stone, normalMap: s.stone_n, color: 0x59535f, roughness: 0.7 }), gold);
  stem.scale.set(1.35, 0.87, 1.35);
  stem.position.y = FLOOR_Y;
  g.add(stem, top);
  return g;
}

/** 反射用的环境：几块发光的板子，让金属有东西可以反射 */
export function buildEnvironment(renderer: THREE.WebGLRenderer): THREE.Texture {
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x06060c);
  const panel = (color: number, power: number, w: number, h: number, pos: [number, number, number]) => {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ color: new THREE.Color(color).multiplyScalar(power), side: THREE.DoubleSide }));
    m.position.set(...pos);
    m.lookAt(0, 0, 0);
    scene.add(m);
  };
  panel(0xffc480, 2.6, 2.6, 2.6, [0, 5.5, -11]);
  panel(0x8fa4ff, 1.7, 9, 3, [-9, 6, 4]);
  panel(0x7f93e8, 1.2, 9, 3, [9, 6, 5]);
  panel(0xffe2bd, 3.4, 3.2, 3.2, [0, 10, 1.5]);
  panel(0xff9a4a, 2.6, 1.6, 1.2, [-7, -1, -5]);
  panel(0xff9a4a, 2.6, 1.6, 1.2, [7, -1, -5]);
  panel(0xb9c6ff, 0.8, 10, 1.4, [0, 3, 11]);
  const pmrem = new THREE.PMREMGenerator(renderer);
  const rt = pmrem.fromScene(scene, 0.03, 0.1, 50);
  pmrem.dispose();
  return rt.texture;
}

export function seeded(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
