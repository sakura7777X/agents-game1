// 背景：日食、星空、静水、断柱、烛火和雾。
import * as THREE from 'three';
import type { Assets } from './assets.ts';
import { FLOOR_Y, TABLE_R } from './layout.ts';

/** 日食挂在正后方 */
const SUN_DIR = new THREE.Vector3(0, 0.105, -1).normalize();
const WATER_Y = FLOOR_Y - 0.42;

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
  float veil = smoothstep(0.46, 0.80, texture2D(uNoise, d.xy * 0.55 + 0.3).b) * smoothstep(0.10, 0.45, h);
  c += vec3(0.020, 0.018, 0.048) * veil;
  return c * uDim;
}
vec3 stars(vec3 d) {
  vec3 p = d * 190.0; vec3 id = floor(p); vec3 f = fract(p) - 0.5;
  float r = hash(id);
  float on = step(0.984, r) * smoothstep(0.32, 0.0, length(f));
  float tw = 0.65 + 0.35 * sin(uTime * (0.8 + r * 3.0) + r * 60.0);
  return mix(vec3(0.75, 0.82, 1.0), vec3(1.0, 0.86, 0.66), fract(r * 91.0)) * on * tw * smoothstep(0.03, 0.22, d.y) * (0.25 + 1.9 * pow(fract(r * 733.0), 3.0));
}`;

export class Sanctum extends THREE.Group {
  private readonly shared: { uNoise: { value: THREE.Texture }; uTime: { value: number }; uDim: { value: number } };
  private readonly corona: THREE.Mesh;
  private readonly flames: { mesh: THREE.Sprite; halo: THREE.Sprite; seed: number; size: number }[] = [];
  private readonly candleLights: THREE.PointLight[] = [];
  private readonly mist: { mesh: THREE.Sprite; speed: number; x: number }[] = [];
  private readonly dust: THREE.Points;

  constructor(assets: Assets, high: boolean) {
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
    this.corona = new THREE.Mesh(new THREE.PlaneGeometry(23, 23), new THREE.MeshBasicMaterial({ map: s.corona, blending: THREE.AdditiveBlending, transparent: true, depthWrite: false, toneMapped: false }));
    this.corona.position.copy(far);
    this.corona.lookAt(0, 0, 0);
    const disc = new THREE.Mesh(new THREE.CircleGeometry(23 * 0.1985, 96), new THREE.MeshBasicMaterial({ color: 0x010103, transparent: true, depthWrite: false }));
    disc.position.copy(far).multiplyScalar(0.998);
    disc.lookAt(0, 0, 0);
    this.corona.renderOrder = -9;
    disc.renderOrder = -8;
    this.add(disc, this.corona);

    // 静水：倒映天空，日冕拉出一条光路
    const water = new THREE.Mesh(new THREE.PlaneGeometry(170, 170).rotateX(-Math.PI / 2), new THREE.ShaderMaterial({
      uniforms: this.shared,
      vertexShader: 'varying vec3 vW; void main() { vec4 w = modelMatrix * vec4(position, 1.0); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }',
      fragmentShader: `${SKY}
        varying vec3 vW;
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
          c = mix(c, sky(normalize(vec3(v.x, 0.004, v.z))) * 0.9, smoothstep(30.0, 78.0, dist));
          gl_FragColor = vec4(c, 1.0);
        }`,
    }));
    water.position.y = WATER_Y;
    this.add(water);

    this.buildStone(assets);
    this.buildCandles(assets, high);

    for (let i = 0; i < 9; i++) {
      const m = new THREE.Sprite(new THREE.SpriteMaterial({ map: s.mist, color: i % 3 === 0 ? 0x5a3b28 : 0x2a3052, blending: THREE.AdditiveBlending, transparent: true, depthWrite: false, opacity: 0.09 }));
      const x = -16 + i * 4;
      m.position.set(x, WATER_Y + 0.9 + (i % 3) * 0.45, -9 - (i % 4) * 3.2);
      m.scale.set(13 + (i % 3) * 4, 4.4, 1);
      this.add(m);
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
  set dim(k: number) { this.shared.uDim.value = k; (this.corona.material as THREE.MeshBasicMaterial).color.setScalar((0.35 + 0.65 * k) * 1.9); }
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
    this.dust.position.y = (time * 0.028) % 0.9;
    this.dust.rotation.y = Math.sin(time * 0.05) * 0.12;
  }
}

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
export function buildTable(assets: Assets): THREE.Group {
  const s = assets.scene;
  const g = new THREE.Group();
  const topMat = new THREE.MeshPhysicalMaterial({
    map: s.table, normalMap: s.table_n, normalScale: new THREE.Vector2(0.8, 0.8), roughnessMap: s.table_m, metalnessMap: s.table_m, roughness: 1, metalness: 1,
    clearcoat: 0.25, clearcoatRoughness: 0.12, envMapIntensity: 1.0,
  });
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
