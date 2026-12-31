// 离线出图：不开浏览器，用 headless-gl 跑同一份场景代码，把关键时刻存成图片。
// 只画三维场景，不含网页文字。用法：npx tsx --tsconfig web/tsconfig.json tools/shots/render.mts <输出目录> [宽] [高] [镜头…]
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import createGL from 'gl';
import sharp from 'sharp';
import * as THREE from 'three';
import { loadAssets } from '../../web/src/scene/assets.ts';
import { Stage } from '../../web/src/scene/stage.ts';
import { scenario as table, selfScenario, type Beat } from './scenario.ts';

const [outDir = 'shots', w = '1280', h = '720', ...only] = process.argv.slice(2);
// 镜头名以 a、b、c 开头的，是真人坐在桌边看到的画面
const scenario = only.length > 0 && only.every((x) => /^[abc]/.test(x)) ? selfScenario : table;
const [W, H] = [Number(w), Number(h)];
mkdirSync(outDir, { recursive: true });

const gl = createGL(W, H, { preserveDrawingBuffer: true, antialias: false }, { contextType: 'webgl2' });
const canvas = { width: W, height: H, style: {}, addEventListener() {}, removeEventListener() {}, getContext: () => gl };
const renderer = new THREE.WebGLRenderer({ canvas: canvas as unknown as HTMLCanvasElement, context: gl as unknown as WebGL2RenderingContext, antialias: false });
renderer.debug.onShaderError = (g, _p, vs, fs) => { console.error(g.getShaderInfoLog(vs), g.getShaderInfoLog(fs)); process.exit(1); };

const assets = await loadAssets(async (path) => {
  const { data, info } = await sharp(join(import.meta.dirname, '../../web/public', path)).ensureAlpha().flip().raw().toBuffer({ resolveWithObject: true });
  const t = new THREE.DataTexture(new Uint8Array(data), info.width, info.height, THREE.RGBAFormat);
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.magFilter = THREE.LinearFilter;
  t.generateMipmaps = true;
  t.needsUpdate = true;
  return t;
}, true);

const stage = new Stage({ renderer, assets, width: W, height: H, ratio: 1, high: true });
stage.live = false;
const DT = 1 / 30;
async function run(seconds: number): Promise<void> {
  for (let i = 0; i < Math.round(seconds / DT); i++) {
    stage.update(DT);
    for (let j = 0; j < 6; j++) await Promise.resolve();
  }
}
async function snap(name: string): Promise<void> {
  if (only.length > 0 && !only.some((x) => name.startsWith(x))) return;
  const t = Date.now();
  stage.render(DT);
  const px = new Uint8Array(W * H * 4);
  (gl as unknown as WebGL2RenderingContext).readPixels(0, 0, W, H, gl.RGBA, gl.UNSIGNED_BYTE, px);
  await sharp(px, { raw: { width: W, height: H, channels: 4 } }).flip().removeAlpha().png().toFile(join(outDir, `${name}.png`));
  // 名牌该放哪儿也一并记下，方便和网页叠起来看
  const spots = Object.fromEntries([1, 2, 3, 4].map((seat) => { const q = stage.project(seat, { x: 0, y: 0, behind: false }); return [seat, q.behind ? null : [Math.round(q.x * W), Math.round(q.y * H)]]; }));
  writeFileSync(join(outDir, `${name}.json`), JSON.stringify({ close: stage.focus === 'close', spots }));
  console.log(name, `${Date.now() - t} ms`);
}
const stopAt = only.length > 0 ? (scenario as Beat[]).findLastIndex((b) => 'snap' in b && only.some((x) => b.snap.startsWith(x))) : Infinity;
for (const [n, beat] of (scenario as Beat[]).entries()) {
  if (n > stopAt) break;
  if ('sync' in beat) { stage.setSeats(beat.sync.seats.map((s) => s.seat), 'me' in beat.sync ? beat.sync.me.seat : null); stage.sync(beat.sync); }
  if ('view' in beat) stage.setView(beat.view);
  if ('pick' in beat) { stage.setPicked(beat.pick); stage.setHover(beat.hover ?? null); if (beat.commit) stage.commit(beat.pick); }
  if ('event' in beat) stage.enqueue([beat.event], null);
  if ('turn' in beat) stage.setTurn(beat.turn);
  if ('cam' in beat) stage.look(...beat.cam);
  if ('run' in beat) await run(beat.run);
  if ('snap' in beat) await snap(beat.snap);
}
process.exit(0);
