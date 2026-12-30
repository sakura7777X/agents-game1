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

export const isTall = (aspect: number) => aspect < 0.95;

export function seatAngle(index: number, count: number, tall: boolean): number {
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

export interface Shot { pos: THREE.Vector3; look: THREE.Vector3; fov: number }
const v = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);

/** 竖屏时退得更远、站得更高，保证四个人都在画面里 */
export function shots(aspect: number) {
  const tall = THREE.MathUtils.clamp((1.35 - aspect) / 0.9, 0, 1);
  const mix = (a: number, b: number) => a + (b - a) * tall;
  return {
    wide: { pos: v(0, mix(2.95, 6.3), mix(8.3, 13.2)), look: v(0, mix(0.98, 0.85), mix(-0.25, 0)), fov: mix(41, 49) } as Shot,
    call: { pos: v(0, mix(2.9, 4.4), mix(5.6, 8.6)), look: v(0, mix(0.6, 0.9), 0), fov: mix(38, 48) } as Shot,
    reveal: { pos: v(0, mix(2.35, 2.55), mix(4.7, 6.5)), look: v(0, mix(1.32, 1.34), 0), fov: mix(36, 46) } as Shot,
    /** 站在桌心看着受罚的人：前景是蚀盘，后面是他的脸 */
    face: (angle: number): Shot => ({ pos: polar(angle, mix(-0.75, -1.9), mix(1.55, 1.95)), look: polar(angle, 2.05, mix(0.66, 0.66)), fov: mix(55, 60) }),
    /** 赢家：微微仰视，日食在头顶 */
    winner: (angle: number): Shot => ({ pos: polar(angle, mix(-1.2, -2.4), mix(1.18, 1.35)), look: polar(angle, 3.2, mix(1.42, 1.30)), fov: mix(38, 52) }),
  };
}
export type Shots = ReturnType<typeof shots>;
