// 场景要用的贴图清单。怎么加载由外面决定：网页里走浏览器，离线出图时走 Node。
import * as THREE from 'three';

export type LoadTexture = (path: string) => Promise<THREE.Texture>;

const CARD_FACES = ['back', 'sun', 'star', 'moon', 'nyx', 'hemera'] as const;
const DEVIL_FACES = ['sun_devil', 'star_devil', 'moon_devil'] as const;
export type FaceName = (typeof CARD_FACES)[number] | (typeof DEVIL_FACES)[number];

const SCENE = [
  'table', 'table_n', 'table_m', 'dial', 'dial_n', 'dial_m', 'moon', 'moon_n', 'corona', 'glow', 'mist', 'noise', 'stone', 'stone_n', 'cloth_n', 'robe_0', 'robe_1', 'robe_2', 'robe_3',
] as const;
type SceneName = (typeof SCENE)[number];
/** 这些是颜色，其余是数据 */
const COLOR = new Set<string>(['table', 'dial', 'moon', 'corona', 'glow', 'mist', 'stone']);
const TILED = new Set<string>(['noise', 'stone', 'stone_n', 'cloth_n']);

export interface Face { map: THREE.Texture; normal: THREE.Texture; orm: THREE.Texture }
export interface Assets { scene: Record<SceneName, THREE.Texture>; faces: Record<FaceName, Face> }

export async function loadAssets(load: LoadTexture, devil: boolean, onProgress: (done: number, total: number) => void = () => {}): Promise<Assets> {
  const faces: FaceName[] = [...CARD_FACES, ...(devil ? DEVIL_FACES : [])];
  const total = SCENE.length + faces.length * 3;
  let done = 0;
  const get = async (path: string, color: boolean) => {
    const t = await load(path);
    t.colorSpace = color ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    t.anisotropy = 8;
    onProgress(++done, total);
    return t;
  };
  const scene = Object.fromEntries(await Promise.all(SCENE.map(async (name) => {
    const t = await get(`/scene/${name}.webp`, COLOR.has(name));
    if (TILED.has(name)) t.wrapS = t.wrapT = THREE.RepeatWrapping;
    return [name, t] as const;
  }))) as Assets['scene'];
  const list = await Promise.all(faces.map(async (name) => {
    const [map, normal, orm] = await Promise.all([get(`/cards/${name}.webp`, true), get(`/cards/${name}_n.webp`, false), get(`/cards/${name}_m.webp`, false)]);
    return [name, { map, normal, orm }] as const;
  }));
  return { scene, faces: Object.fromEntries(list) as Assets['faces'] };
}
