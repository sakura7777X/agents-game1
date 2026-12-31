// 座位、牌、蚀盘和镜头的位置。桌面在 y = 0，观众在 +z 一侧。
import * as THREE from 'three';

export const TABLE_R = 2.6;
export const FLOOR_Y = -2.0;
export const CARD_W = 0.56;
export const CARD_H = 0.875;
/** 座位方向：0 是正后方（日食那边），正数向右。正后方立着展示牌，所以那里不坐人 */
const ANGLES: Record<number, number[]> = { 1: [0], 2: [-76, 76], 3: [-116, -36, 84], 4: [-116, -40, 40, 116] };
/** 竖屏窄，座位改成前后两排 */
const TALL_ANGLES: Record<number, number[]> = { 1: [0], 2: [-40, 40], 3: [-144, -36, 40], 4: [-144, -36, 36, 144] };

/** 自己坐在桌边时：自己在最前面（180 度），对手绕着桌子排开 */
const SELF_ANGLES: Record<number, number[]> = { 1: [180], 2: [180, 0], 3: [180, -56, 56], 4: [180, -82, 0, 82] };
const SELF_TALL_ANGLES: Record<number, number[]> = { 1: [180], 2: [180, 0], 3: [180, -40, 40], 4: [180, -44, 0, 44] };

export const isTall = (aspect: number) => aspect < 0.95;

/** self 是自己排在第几个；没坐在桌上则为 -1 */
export function seatAngle(index: number, count: number, tall: boolean, self = -1): number {
  if (self >= 0) return ((tall ? SELF_TALL_ANGLES : SELF_ANGLES)[count]?.[(index - self + count) % count] ?? (360 / count) * index) * (Math.PI / 180);
  return (((tall ? TALL_ANGLES : ANGLES)[count] ?? [])[index] ?? (360 / count) * index) * (Math.PI / 180);
}

export const polar = (angle: number, r: number, y = 0) => new THREE.Vector3(Math.sin(angle) * r, y, -Math.cos(angle) * r);

/** 手里第 i 张牌（共 n 张）：悬在桌沿上方，牌面朝着玩家自己 */
export function handSlot(angle: number, i: number, n: number): { pos: THREE.Vector3; quat: THREE.Quaternion } {
  const k = i - (n - 1) / 2;
  const spread = 0.135;
  const pos = polar(angle, 2.42, 0.60 - Math.abs(k) ** 1.7 * 0.020);
  const right = new THREE.Vector3(Math.cos(angle), 0, Math.sin(angle));
  // 从玩家的角度看从左到右
  pos.addScaledVector(right, -k * 0.225).addScaledVector(polar(angle, 1), k * 0.012);
  const quat = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI - angle)
    .multiply(new THREE.Quaternion().setFromEuler(new THREE.Euler(-0.30, 0, -k * spread, 'YXZ')));
  return { pos, quat };
}

/** 蚀盘：玩家和桌心之间 */
export const dialPos = (angle: number) => polar(angle, 1.62, 0.03);

/** 牌堆里的一张：背面朝上，随手一扔的角度 */
export function pileSlot(n: number, rand: () => number): { pos: THREE.Vector3; quat: THREE.Quaternion } {
  const a = rand() * Math.PI * 2;
  const r = 0.05 + 0.17 * rand();
  return { pos: new THREE.Vector3(Math.cos(a) * r, 0.012 + n * 0.0105, 0.12 + Math.sin(a) * r), quat: flat((rand() - 0.5) * 2.2) };
}

/** 平放，背面朝上 */
export const flat = (yaw: number) => new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), yaw)
  .multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), Math.PI / 2));

export const DECK_POS = new THREE.Vector3(0, 0.05, 0.12);
/** 本轮牌型：立在桌子后侧的展示牌 */
export const SUIT_POS = new THREE.Vector3(0, 0.80, -1.02);

/** 自己坐在桌边时，正后方有人，展示牌让到一旁 */
export const suitPos = (count: number, self: boolean, tall: boolean): THREE.Vector3 =>
  !self ? SUIT_POS : tall ? new THREE.Vector3(0, 3.86, -3.2) : count === 3 ? SUIT_POS : new THREE.Vector3(-1.32, 0.86, -1.42);

/** 自己的蚀盘：放在右手边，不和手牌挤在一起 */
export const selfDialPos = (tall: boolean) => (tall ? new THREE.Vector3(1.02, 0.03, 1.42) : new THREE.Vector3(1.50, 0.03, 1.22));

/** 自己的手牌：扇形浮在镜头前面。lift 是整排再往上挪多少（屏幕高度的比例） */
export function selfHandSlot(shot: Shot, aspect: number, i: number, n: number): { pos: THREE.Vector3; quat: THREE.Quaternion; scale: number } {
  const far = 2.3;
  const half = Math.tan((shot.fov * Math.PI) / 360) * far;
  const wide = half * Math.min(aspect, 1.9);
  // 窄屏按宽度定大小，宽屏按高度定大小
  const scale = Math.min((half * 0.52) / CARD_H, (wide * 0.60) / CARD_W);
  const gap = Math.min(CARD_W * scale * 0.80, (wide * 1.72 - CARD_W * scale) / Math.max(4, n - 1));
  const k = i - (n - 1) / 2;
  const f = shot.look.clone().sub(shot.pos).normalize();
  const right = new THREE.Vector3().crossVectors(f, new THREE.Vector3(0, 1, 0)).normalize();
  const up = new THREE.Vector3().crossVectors(right, f);
  const low = half * (aspect < 0.95 ? 0.50 : 0.72);
  const pos = shot.pos.clone().addScaledVector(f, far - k * 0.024).addScaledVector(right, k * gap).addScaledVector(up, -low - Math.abs(k) ** 1.8 * 0.018 * scale * 2);
  const m = new THREE.Matrix4().makeBasis(right, up, f.clone().negate());
  const quat = new THREE.Quaternion().setFromRotationMatrix(m).multiply(new THREE.Quaternion().setFromEuler(new THREE.Euler(-0.10, 0, -k * 0.055)));
  return { pos, quat, scale };
}

export interface Shot { pos: THREE.Vector3; look: THREE.Vector3; fov: number }
const v = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);

/** 竖屏时退得更远、站得更高，保证四个人都在画面里 */
export function shots(aspect: number, self = false) {
  const tall = THREE.MathUtils.clamp((1.35 - aspect) / 0.9, 0, 1);
  const mix = (a: number, b: number) => a + (b - a) * tall;
  const wide: Shot | null = self ? { pos: v(0, mix(2.75, 4.9), mix(5.5, 8.4)), look: v(0, mix(0.98, 0.78), mix(-0.85, -0.55)), fov: mix(49, 57) + (tall < 0.5 ? THREE.MathUtils.clamp((1.6 - aspect) * 18, 0, 7) : 0) } : null;
  return {
    wide: wide ?? { pos: v(0, mix(2.95, 6.3), mix(8.3, 13.2)), look: v(0, mix(0.98, 0.85), mix(-0.25, 0)), fov: mix(41, 49) } as Shot,
    call: { pos: v(0, mix(2.9, 4.4), mix(5.6, 8.6)), look: v(0, mix(0.6, 0.9), 0), fov: mix(38, 48) } as Shot,
    reveal: { pos: v(0, mix(2.35, 2.55), mix(4.7, 6.5)), look: v(0, mix(1.32, 1.34), 0), fov: mix(36, 46) } as Shot,
    /** 站在桌心看着受罚的人：前景是蚀盘，后面是他的脸 */
    face: (angle: number): Shot => ({ pos: polar(angle, mix(-0.75, -1.9), mix(1.55, 1.95)), look: polar(angle, 2.05, mix(0.66, 0.66)), fov: mix(55, 60) }),
    /** 轮到自己受罚：低头看着自己的蚀盘 */
    own: (dial: THREE.Vector3): Shot => ({ pos: dial.clone().add(v(mix(-0.25, 0), mix(1.45, 2.0), mix(1.95, 2.4))), look: dial.clone().add(v(0, mix(0.20, 0.10), mix(-0.12, -0.05))), fov: mix(37, 42) }),
    /** 赢家：微微仰视，日食在头顶 */
    winner: (angle: number): Shot => ({ pos: polar(angle, mix(-1.2, -2.4), mix(1.18, 1.35)), look: polar(angle, 3.2, mix(1.42, 1.30)), fov: mix(38, 52) }),
  };
}
export type Shots = ReturnType<typeof shots>;
