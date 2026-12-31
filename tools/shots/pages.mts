// 用真的浏览器给网页拍照：同一段写死的牌局，服务器接口用假数据顶替，时钟由脚本一格一格推。
// 需要先 npm run build:web，并另外装好 playwright 和它的浏览器。
// 用法：npx tsx tools/shots/pages.mts <输出目录> <desktop|phone|self-desktop|self-phone> [镜头…]
// self- 开头的是真人坐在 1 号位时看到的画面
import { readFileSync } from 'node:fs';
import { mkdirSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, join } from 'node:path';
import { KIND_NAME } from '../../src/engine/constants.ts';
import type { PlayerView, PublicView } from '../../src/engine/views.ts';
import type { LiveEvent, RoomLive } from '../../src/room/model.ts';
import { scenario, selfScenario, viewOf, type Beat } from './scenario.ts';

const { chromium } = await import('playwright' as string);
const [outDir = 'shots', size = 'desktop', ...only] = process.argv.slice(2);
mkdirSync(outDir, { recursive: true });
const phone = size.endsWith('phone');
const self = size.startsWith('self-');
const viewport = phone ? { width: 390, height: 844 } : { width: 1440, height: 900 };

// ---------- 静态网页 ----------
const root = join(import.meta.dirname, '../../web/dist');
const TYPES: Record<string, string> = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.webp': 'image/webp', '.svg': 'image/svg+xml' };
const server = createServer((req, res) => {
  const path = new URL(req.url ?? '/', 'http://x').pathname;
  const file = extname(path) ? path : '/index.html';
  try { const body = readFileSync(join(root, file)); res.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream' }).end(body); } catch { res.writeHead(404).end(); }
}).listen(0);
const port = (server.address() as { port: number }).port;

// ---------- 假的服务器数据 ----------
let view: PublicView | PlayerView = viewOf(4);
let delegated = false;
let status: RoomLive['room']['status'] = 'PLAYING';
let events: LiveEvent[] = [];
let wins: Record<number, number> = { 2: 1 };
let revision = 1;
const name = (s: number) => view.seats.find((x) => x.seat === s)?.name ?? '';
const push = (type: string, data: Record<string, unknown>, text: string, ago = 0) => { events.push({ seq: events.length + 1, game: 1, round: view.round, type, data, text, ts: Date.now() - ago }); revision += 1; };
const chat = (seat: number, text: string, ago = 0) => push('chat', { seat, name: name(seat), text }, text, ago);
const live = (cursor: number, god: boolean): RoomLive & { revision: number } => ({
  ok: true, cursor: events.length, now: Date.now(), revision,
  room: { roomCode: 'K7M2QX', status, gameNo: 1, config: { mode: 'devil', playerCount: 4, gamesPerRoom: 3, npcFill: true, autoStart: true, autoDelegate: true, timing: 'normal', seatMode: 'random', lobbyTtlMinutes: 120 }, stageEndsAt: Date.now() + (status === 'PLAYING' ? 63_000 : 21_000), paused: false, remainingMs: null, aborted: false },
  me: self && 'me' in view ? { seat: 1, name: name(1), alive: view.seats[0]!.alive, hand: view.me.hand, delegated, can: view.turn === 1 && status === 'PLAYING' ? { play: true, call: view.last !== null } : null, chatFrom: 0 } : self ? { seat: 1, name: name(1), alive: true, hand: [], delegated, can: null, chatFrom: 0 } : null,
  host: self ? null : { roomId: 'demo', playUrl: 'https://nyx.example/join/t/DEMO', playing: false, inviteUrl: 'https://nyx.example/t/DEMO', inviteMessage: '…', watchUrl: 'https://nyx.example/watch/K7M2QX?k=DEMO', reportUrl: 'https://nyx.example/report/demo?k=DEMO', reportSaved: status === 'FINISHED', isTable: true },
  seats: view.seats.map((s) => ({ seat: s.seat, name: s.name, model: null, isNpc: s.seat === 4, isHuman: self && s.seat <= 2, isHost: false, isMember: true, delegated: false, presence: 'online', consecutiveTimeouts: 0, wins: wins[s.seat] ?? 0 })),
  view: status === 'LOBBY' ? null : god ? { ...view, hands: HANDS, lastCards: [{ kind: 'sun' }, { kind: 'star' }] } as unknown as PublicView : view,
  events: events.slice(cursor),
});
const HANDS = { 1: [{ kind: 'sun' }, { kind: 'nyx' }, { kind: 'star' }], 2: [{ kind: 'moon' }, { kind: 'star', mark: true }, { kind: 'sun', mark: true }, { kind: 'moon' }], 3: [{ kind: 'moon', mark: true }, { kind: 'sun' }, { kind: 'star' }], 4: [{ kind: 'hemera' }, { kind: 'star' }, { kind: 'moon' }] };

// ---------- 浏览器 ----------
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const context = await browser.newContext({ viewport, deviceScaleFactor: phone ? 2 : 1, hasTouch: phone, isMobile: phone, locale: 'zh-CN' });
const page = await context.newPage();
const problems: string[] = [];
page.on('console', (m: any) => { if (m.type() === 'error') problems.push(m.text()); });
page.on('pageerror', (e: Error) => problems.push(String(e.stack ?? e)));
await page.route('**/api/**', async (route: any) => {
  const url = new URL(route.request().url());
  if (url.pathname === '/api/intro') return route.fulfill({ json: { ok: true, room: { roomCode: 'DEMO22', config: live(0, false).room.config, open: true, names: ['守夜人', '小满'] } } });
  if (route.request().method() === 'POST') return route.fulfill({ json: { ok: true } });
  if (!url.pathname.endsWith('/live')) return route.fulfill({ json: { ok: true, rooms: [] } });
  const rev = Number(url.searchParams.get('rev'));
  for (let i = 0; i < 200 && rev === revision; i++) await new Promise((r) => setTimeout(r, 50));
  return route.fulfill({ json: live(Number(url.searchParams.get('cursor')), url.searchParams.get('god') === '1') }).catch(() => undefined);
});
// 动画时钟交给脚本推；不拍照的那些格不真的画，这样没有显卡也很快
await page.addInitScript(() => {
  const w = window as any;
  let list: ((t: number) => void)[] = [];
  let clock = 1000;
  let skip = false;
  performance.now = () => clock;
  w.requestAnimationFrame = (f: (t: number) => void) => { list.push(f); return list.length; };
  w.cancelAnimationFrame = () => { list = []; };
  for (const k of ['drawElements', 'drawArrays', 'drawElementsInstanced', 'drawArraysInstanced', 'clear', 'clearBufferfv', 'blitFramebuffer'] as const) {
    const real = (WebGL2RenderingContext.prototype as any)[k];
    (WebGL2RenderingContext.prototype as any)[k] = function (...a: unknown[]) { if (!skip) real.apply(this, a); };
  }
  w.step = async (seconds: number) => {
    const frames = Math.max(1, Math.round(seconds / 0.025));
    for (let i = 0; i < frames; i++) {
      skip = i < frames - 1;
      clock += 25;
      const now = list;
      list = [];
      for (const f of now) f(clock);
      for (let j = 0; j < 12; j++) await Promise.resolve();
    }
    skip = false;
    // 等显卡（这里是软件模拟的）真的画完，再去拍照
    const gl = document.querySelector('canvas')?.getContext('webgl2');
    gl?.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4));
  };
});
const started = Date.now();
const step = (s: number) => page.evaluate((x: number) => (window as any).step(x), s);
const settle = () => page.waitForTimeout(350);
const snap = async (file: string, wait = 450) => {
  if (only.length > 0 && !only.some((x) => file.startsWith(x))) return;
  // 大字的出场动画是真实时间，停在看得清的那一刻
  await page.waitForTimeout(wait);
  await page.screenshot({ path: join(outDir, `${size}-${file}.png`), timeout: 180_000 });
  console.log(file, `${Math.round((Date.now() - started) / 1000)} 秒`);
};

// 每个镜头顺便加上几句话，好检查气泡
const TALK: Record<string, [number, string][]> = {
  '01-wide': [[1, '你手抖了，我都看见了'], [3, '两张太阳，爱信不信。不信你就开，开了别哭']], '03-play': [[2, '我从来不骗人']], '04-call': [], '11-face4': [], '17-three': [[2, '就剩我们仨了']], '18-two': [[1, '来，看着我的眼睛说']],
};
const NAMED: Record<string, (d: any) => string> = {
  round: (d) => `【荷官】第 ${d.round} 轮，牌型是「${KIND_NAME[d.suit as keyof typeof KIND_NAME]}」。`, play: (d) => `${d.seat} 号「${name(d.seat)}」扣下 ${d.count} 张，手里还剩 ${d.left} 张。`,
  call: (d) => `${d.caller} 号「${name(d.caller)}」质疑 ${d.accused} 号「${name(d.accused)}」：你在说谎！`, reveal: (d) => `【荷官】翻开 ${d.accused} 号的牌：${d.cards.map((c: any) => KIND_NAME[c.kind as keyof typeof KIND_NAME]).join('、')}。`,
  face: (d) => `【荷官】${name(d.seat)}拨动蚀盘，第 ${d.slot} 个月亮……`, fate: (d) => (d.eclipsed ? `【荷官】月全食。${name(d.seat)}被黑夜带走，出局。` : `【荷官】月光还在。${name(d.seat)}活了下来。`), game_over: (d) => `【荷官】${name(d.winner)}活到了天亮，获胜！`,
};

async function open(): Promise<void> {
  if (self) await page.addInitScript(() => localStorage.setItem('nyx.seat.K7M2QX', JSON.stringify({ token: 'demo', back: '/join/t/DEMO' })));
  await page.goto(`http://localhost:${port}/${self ? 'table' : 'rooms'}/K7M2QX`);
  await page.waitForFunction(() => /等|秒/.test(document.body.innerText) && !document.body.innerText.includes('正在'), undefined, { timeout: 90_000, polling: 200 });
  await settle();
  await step(0.5);
}
/** 把手牌点成想要的样子。画布上的牌另有一份看不见的按钮，给读屏软件用，这里也借它来点 */
async function pickCards(want: number[]): Promise<void> {
  const buttons = page.getByRole('button', { name: /^第 \d 张/ });
  for (let i = 0; i < (await buttons.count()); i++) {
    if (((await buttons.nth(i).getAttribute('aria-pressed')) === 'true') !== want.includes(i)) await buttons.nth(i).evaluate((b: HTMLElement) => b.click());
  }
}
async function run(): Promise<void> {
  const beats: Beat[] = self ? selfScenario : scenario;
  if (self) { await page.goto(`http://localhost:${port}/join/DEMO22?k=x`); await page.getByRole('button', { name: '坐下' }).waitFor(); await snap('00-join'); }
  status = 'LOBBY';
  view = { ...viewOf(4), seats: viewOf(4).seats.slice(0, 3) };
  push('room', {}, '【荷官】「小满」入座，当前 3/4 人。');
  await open(); await step(1.5); await page.waitForTimeout(1_000); await snap('00-lobby');
  status = 'PLAYING';
  let opened = false;
  for (const beat of beats) {
    if ('sync' in beat) { view = beat.sync; events = events.slice(0, 1); chat(2, '上一把谁被月亮带走的来着？', 60_000); chat(1, '反正不是我', 50_000); revision += 1; await open(); opened = true; }
    if (!opened) continue;
    if ('view' in beat) { view = beat.view; revision += 1; await settle(); }
    if ('pick' in beat) { await pickCards(beat.pick); if (beat.commit) { view = { ...view, turn: 1 }; revision += 1; await settle(); await page.getByRole('button', { name: /^扣下/ }).click(); } await settle(); }
    if ('event' in beat) {
      const { type, data } = beat.event;
      const d = data as any;
      if (type === 'round') view = { ...view, round: d.round, suit: d.suit, phase: 'DEAL', turn: null };
      if (type === 'game_over') { wins = { ...wins, [d.winner]: 1 }; status = 'INTERMISSION'; view = { ...view, winner: d.winner }; }
      if (type === 'fate') view = { ...view, seats: view.seats.map((s) => (s.seat === d.seat ? { ...s, used: d.slot, alive: !d.eclipsed } : s)) };
      if (type === 'play') view = { ...view, last: { seat: d.seat, count: d.count }, pile: view.pile + d.count };
      view = { ...view, turn: null };
      push(type, d, NAMED[type]?.(d) ?? type);
      await settle();
    }
    if ('run' in beat) {
      const shout = events.at(-1)?.type === 'call' && beat.run > 2;
      if (shout) { await step(0.7); await snap(`04-shout-${view.round}`, 0); }
      await step(beat.run - (shout ? 0.7 : 0));
    }
    if ('snap' in beat) {
      for (const [seat, text] of TALK[beat.snap] ?? []) chat(seat, text);
      if (beat.snap === '01-wide') view = { ...view, turn: 2 };
      if (TALK[beat.snap]) { await settle(); await step(0.3); }
      if (self && ['a4-dealt', 'a7-after'].includes(beat.snap)) { view = { ...view, turn: beat.snap === 'a4-dealt' ? 1 : 2 }; if (beat.snap === 'a4-dealt') chat(3, '新来的，敢坐这儿？'); else chat(1, '两张月亮，爱信不信'); await settle(); await step(0.3); }
      await snap(beat.snap);
      if (beat.snap === 'a4-dealt' && phone) { await page.getByRole('button', { name: '说话' }).click(); await settle(); await step(0.1); await snap('a4-chat'); await page.getByRole('button', { name: '收起聊天' }).click(); await settle(); }
      if (beat.snap === '01-wide') {
        await page.getByText('看所有手牌').click(); await settle(); await step(0.3); await settle(); await step(0.1); await snap('01-god');
        await page.getByText('手牌已亮出').click(); await settle();
        await page.getByLabel('收起侧栏').click(); await settle(); await step(0.2); await snap('01-theatre');
        await page.getByLabel('打开侧栏').click(); await settle();
      }
      if (beat.snap === '16-winner') { status = 'FINISHED'; push('room', {}, '【荷官】全部 3 局结束，牌桌打烊。'); await settle(); await step(0.1); await snap('16-finished'); status = 'PLAYING'; }
    }
  }
}
await run();
console.log(problems.length > 0 ? `网页报错：\n${[...new Set(problems)].join('\n')}` : '网页没有报错');
await browser.close();
server.close();
process.exit(0);
