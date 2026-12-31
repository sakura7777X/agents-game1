// 实体牌：圆角、有厚度、烫金边。没翻开之前，正面贴的也是牌背，源码里也找不到答案。
import * as THREE from 'three';
import type { Assets, FaceName } from './assets.ts';
import { CARD_H, CARD_W } from './layout.ts';

export interface CardLike { kind: 'sun' | 'star' | 'moon' | 'nyx' | 'hemera'; mark?: true }

const THICK = 0.011;
const CORNER = CARD_W * 0.045;

function outline(): THREE.Shape {
  const [w, h, r] = [CARD_W / 2, CARD_H / 2, CORNER];
  const s = new THREE.Shape();
  s.moveTo(-w + r, -h).lineTo(w - r, -h).absarc(w - r, -h + r, r, -Math.PI / 2, 0, false)
    .lineTo(w, h - r).absarc(w - r, h - r, r, 0, Math.PI / 2, false)
    .lineTo(-w + r, h).absarc(-w + r, h - r, r, Math.PI / 2, Math.PI, false)
    .lineTo(-w, -h + r).absarc(-w + r, -h + r, r, Math.PI, Math.PI * 1.5, false);
  return s;
}

function faceGeometry(z: number, flip: boolean): THREE.BufferGeometry {
  const g = new THREE.ShapeGeometry(outline(), 6);
  const pos = g.getAttribute('position') as THREE.BufferAttribute;
  const uv = g.getAttribute('uv') as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) uv.setXY(i, pos.getX(i) / CARD_W + 0.5, pos.getY(i) / CARD_H + 0.5);
  if (flip) g.rotateY(Math.PI);
  g.translate(0, 0, z);
  return g;
}

function edgeGeometry(): THREE.BufferGeometry {
  const pts = outline().getPoints(6);
  const n = pts.length;
  const position: number[] = [];
  const normal: number[] = [];
  for (let i = 0; i < n; i++) {
    const a = pts[i] as THREE.Vector2;
    const b = pts[(i + 1) % n] as THREE.Vector2;
    const d = b.clone().sub(a);
    if (d.lengthSq() < 1e-10) continue;
    d.normalize();
    const q = [[a, -1], [b, -1], [b, 1], [a, -1], [b, 1], [a, 1]] as const;
    for (const [p, z] of q) {
      position.push(p.x, p.y, (z * THICK) / 2);
      normal.push(d.y, -d.x, 0);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(normal, 3));
  return g;
}

const AURA_SPAN = [CARD_W * 2.2, CARD_H * 1.8] as const;
const AURA = new THREE.PlaneGeometry(...AURA_SPAN);
/** 沿着牌的轮廓往外散的光，边上有火苗一样的起伏 */
const auraMaterial = () => new THREE.ShaderMaterial({
  blending: THREE.AdditiveBlending, transparent: true, depthWrite: false, side: THREE.DoubleSide,
  uniforms: { uColor: { value: new THREE.Color() }, uPower: { value: 0 }, uTime: { value: 0 } },
  vertexShader: 'varying vec2 vP; void main() { vP = position.xy; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
  fragmentShader: /* glsl */`
    uniform vec3 uColor; uniform float uPower, uTime; varying vec2 vP;
    void main() {
      vec2 half2 = vec2(${(CARD_W / 2).toFixed(4)}, ${(CARD_H / 2).toFixed(4)});
      vec2 q = abs(vP) - half2 + 0.02;
      float d = length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - 0.02;
      float a = atan(vP.y, vP.x);
      float lick = 0.5 + 0.5 * sin(a * 9.0 + uTime * 1.7 + sin(a * 5.0 - uTime * 2.3) * 1.6);
      // 牌的范围里不发光，免得盖住牌面
      float soft = (exp(-max(d, 0.0) * (15.0 - 6.0 * lick)) * 0.42 + exp(-max(d, 0.0) * 70.0) * 1.2) * smoothstep(-0.012, 0.004, d);
      // 靠近方片边缘时收干净，不露出方框
      vec2 e = smoothstep(vec2(1.0), vec2(0.72), abs(vP) / vec2(${(AURA_SPAN[0] / 2).toFixed(4)}, ${(AURA_SPAN[1] / 2).toFixed(4)}));
      gl_FragColor = vec4(uColor * soft * uPower * 2.2 * e.x * e.y, 1.0);
    }`,
});

export const faceOf = (c: CardLike | null, devil: boolean, suit: string | null): FaceName => (c === null ? 'back' : c.mark && devil && c.kind === suit ? (`${c.kind}_devil` as FaceName) : c.kind);

export class CardFactory {
  private readonly front = faceGeometry(THICK / 2, false);
  private readonly back = faceGeometry(-THICK / 2, true);
  private readonly edge = edgeGeometry();
  private readonly gilt = new THREE.MeshStandardMaterial({ color: 0xd8a25a, metalness: 1, roughness: 0.34 });
  private readonly mats = new Map<string, THREE.MeshPhysicalMaterial>();
  private readonly assets: Assets;
  constructor(assets: Assets) { this.assets = assets; }

  /** near：浮在自己眼前的手牌，照不到桌上的灯，要亮一些 */
  material(name: FaceName, near = false): THREE.MeshPhysicalMaterial {
    const key = near ? `${name}+` : name;
    let m = this.mats.get(key);
    if (!m) {
      const f = this.assets.faces[name] ?? this.assets.faces.back;
      m = new THREE.MeshPhysicalMaterial({
        // 烫金随角度变色，像真的镭射膜
        iridescence: name === 'back' ? 0.25 : 0.45, iridescenceIOR: 1.32, iridescenceThicknessMinimum: 180, iridescenceThicknessMaximum: 420, iridescenceThicknessMap: f.orm,
        map: f.map, normalMap: f.normal, normalScale: new THREE.Vector2(0.9, 0.9), roughnessMap: f.orm, metalnessMap: f.orm,
        roughness: 1, metalness: 1, clearcoat: 0.28, clearcoatRoughness: 0.34, envMapIntensity: 1.25,
        // 原画本身很暗，给一点自发光，暗处也看得清画
        emissive: 0xffffff, emissiveMap: f.map, emissiveIntensity: name === 'back' ? 0.10 : name === 'nyx' ? 0.42 : 0.18,
      });
      if (near) m.emissiveIntensity = { back: 0.22, nyx: 0.95 }[name as string] ?? 0.55;
      this.mats.set(key, m);
    }
    return m;
  }

  create(face: FaceName = 'back'): Card {
    return new Card(this, this.front, this.back, this.edge, this.gilt, face);
  }
}

/** 一张牌悬在空中时的姿态，每帧慢慢靠过去 */
export interface Float {
  /** 上下漂浮的幅度，0 是放在桌上不动 */
  bob: number;
  /** 朝牌面方向和上方抬起多少 */
  lift: number;
  /** 往镜头方向靠近多少 */
  near: number;
  tiltX: number;
  tiltY: number;
  /** 牌后面的光 */
  aura: number;
  dragX: number;
  dragY: number;
}
const REST: Float = { bob: 0, lift: 0, near: 0, tiltX: 0, tiltY: 0, aura: 0, dragX: 0, dragY: 0 };

export class Card extends THREE.Group {
  /** 外层由补间动画摆位置，里层只管漂浮和倾斜，两边互不打架 */
  private readonly inner = new THREE.Group();
  readonly want: Float = { ...REST };
  private readonly now: Float = { ...REST };
  private readonly phase = Math.random() * 6.28;
  private aura: THREE.Mesh | null = null;
  auraColor = 0xffc070;
  private readonly face: THREE.Mesh;
  private readonly factory: CardFactory;
  constructor(factory: CardFactory, front: THREE.BufferGeometry, back: THREE.BufferGeometry, edge: THREE.BufferGeometry, gilt: THREE.Material, face: FaceName) {
    super();
    this.factory = factory;
    this.face = new THREE.Mesh(front, factory.material(face));
    this.add(this.inner);
    this.inner.add(this.face, new THREE.Mesh(back, factory.material('back')), new THREE.Mesh(edge, gilt));
    for (const m of this.inner.children as THREE.Mesh[]) { m.castShadow = true; m.receiveShadow = true; }
  }

  /** 自己手里的牌：它是哪一张；不知道就是 null */
  is: CardLike | null = null;

  /** 给鼠标和手指判断点中了哪张 */
  get hit(): THREE.Object3D { return this.face; }

  rest(): void { Object.assign(this.want, REST); }

  float(time: number, dt: number): void {
    const { now, want } = this;
    const k = 1 - Math.exp(-dt * 11);
    for (const key of Object.keys(now) as (keyof Float)[]) now[key] += (want[key] - now[key]) * (key === 'dragX' || key === 'dragY' ? Math.min(1, k * 2.6) : k);
    const t = time + this.phase;
    this.inner.position.set(now.dragX + Math.sin(t * 0.7) * 0.10 * now.bob, now.lift + now.dragY + Math.sin(t * 1.25) * now.bob, now.near);
    this.inner.rotation.set(now.tiltX + Math.sin(t * 0.9) * now.bob * 1.1, now.tiltY + Math.cos(t * 0.73) * now.bob * 1.6, Math.sin(t * 0.61) * now.bob * 0.5);
    if (now.aura > 0.01 && !this.aura) {
      this.aura = new THREE.Mesh(AURA, auraMaterial());
      this.aura.position.z = -0.012;
      this.aura.renderOrder = -1;
      this.inner.add(this.aura);
    }
    if (this.aura) {
      // 光总在旁边几张牌的后面，不会糊住它们
      this.aura.position.z = -0.05 - now.near;
      this.aura.visible = now.aura > 0.01;
      const { uniforms } = this.aura.material as THREE.ShaderMaterial;
      uniforms.uColor!.value.set(this.auraColor);
      uniforms.uPower!.value = now.aura * (0.88 + 0.12 * Math.sin(t * 3.1));
      uniforms.uTime!.value = t;
    }
  }

  setFace(name: FaceName, near = false): void {
    if (this.lit) { this.lit.dispose(); this.lit = null; }
    this.face.material = this.factory.material(name, near);
  }

  /** 翻牌时单独调亮这一张 */
  private lit: THREE.MeshPhysicalMaterial | null = null;
  highlight(emissive: number, tint: THREE.ColorRepresentation = 0xffffff): void {
    this.lit ??= (this.face.material as THREE.MeshPhysicalMaterial).clone();
    this.lit.emissiveIntensity = emissive;
    this.lit.emissive.set(tint);
    this.face.material = this.lit;
  }

  release(): void {
    this.lit?.dispose();
    (this.aura?.material as THREE.Material | undefined)?.dispose();
    this.removeFromParent();
  }
}
