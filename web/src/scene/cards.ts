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

export const faceOf = (c: CardLike | null, devil: boolean): FaceName => (c === null ? 'back' : c.mark && devil ? (`${c.kind}_devil` as FaceName) : c.kind);

export class CardFactory {
  private readonly front = faceGeometry(THICK / 2, false);
  private readonly back = faceGeometry(-THICK / 2, true);
  private readonly edge = edgeGeometry();
  private readonly gilt = new THREE.MeshStandardMaterial({ color: 0xd8a25a, metalness: 1, roughness: 0.34 });
  private readonly mats = new Map<FaceName, THREE.MeshPhysicalMaterial>();
  private readonly assets: Assets;
  constructor(assets: Assets) { this.assets = assets; }

  material(name: FaceName): THREE.MeshPhysicalMaterial {
    let m = this.mats.get(name);
    if (!m) {
      const f = this.assets.faces[name] ?? this.assets.faces.back;
      m = new THREE.MeshPhysicalMaterial({
        map: f.map, normalMap: f.normal, normalScale: new THREE.Vector2(0.9, 0.9), roughnessMap: f.orm, metalnessMap: f.orm,
        roughness: 1, metalness: 1, clearcoat: 0.28, clearcoatRoughness: 0.34, envMapIntensity: 1.25,
        // 原画本身很暗，给一点自发光，暗处也看得清画
        emissive: 0xffffff, emissiveMap: f.map, emissiveIntensity: name === 'back' ? 0.10 : name === 'nyx' ? 0.42 : 0.18,
      });
      this.mats.set(name, m);
    }
    return m;
  }

  create(face: FaceName = 'back'): Card {
    return new Card(this, this.front, this.back, this.edge, this.gilt, face);
  }
}

export class Card extends THREE.Group {
  private readonly face: THREE.Mesh;
  private readonly factory: CardFactory;
  constructor(factory: CardFactory, front: THREE.BufferGeometry, back: THREE.BufferGeometry, edge: THREE.BufferGeometry, gilt: THREE.Material, face: FaceName) {
    super();
    this.factory = factory;
    this.face = new THREE.Mesh(front, factory.material(face));
    this.add(this.face, new THREE.Mesh(back, factory.material('back')), new THREE.Mesh(edge, gilt));
    for (const m of this.children as THREE.Mesh[]) { m.castShadow = true; m.receiveShadow = true; }
  }

  setFace(name: FaceName): void {
    this.face.material = this.factory.material(name);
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
    this.removeFromParent();
  }
}
