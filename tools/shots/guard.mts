// 真浏览器里走一遍容易出岔子的地方：开房时没坐成、浏览器不让存东西、按后退换房间、密码输错被拉黑。
// 需要先 npm run dev。用法：npx tsx tools/shots/guard.mts <输出目录>。会把本机拉黑，放在最后做。
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';

const { chromium } = await import('playwright' as string);
const outDir = process.argv[2] ?? 'shots';
const base = 'http://localhost:8787';
mkdirSync(outDir, { recursive: true });
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
let bad = 0;
const check = (what: string, ok: boolean, detail = '') => { if (!ok) bad += 1; console.log(`${ok ? '通过' : '不对'} ${what}${ok ? '' : `：${detail}`}`); };
async function open(o: { phone?: boolean; noStorage?: boolean } = {}) {
  const context = await browser.newContext({ viewport: o.phone ? { width: 390, height: 844 } : { width: 1100, height: 760 }, locale: 'zh-CN', reducedMotion: 'reduce' });
  // 这里只看流程，不画三维
  await context.addInitScript(() => { const real = HTMLCanvasElement.prototype.getContext; HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, kind: string, ...a: any[]) { return kind.startsWith('webgl') ? null : (real as any).call(this, kind, ...a); } as any; });
  if (o.noStorage) await context.addInitScript(() => Object.defineProperty(window, 'localStorage', { get() { throw new DOMException('denied', 'SecurityError'); } }));
  const page = await context.newPage();
  page.setDefaultTimeout(20_000);
  page.on('pageerror', (e: Error) => check('网页没有报错', false, String(e)));
  return page;
}
const shot = (page: any, name: string) => page.screenshot({ path: join(outDir, `guard-${name}.png`) });
const words = (page: any) => page.locator('body').innerText() as Promise<string>;

const host = await open();
await host.goto(base);
await host.getByLabel('管理密码').fill('local-test');
await host.getByRole('button', { name: '登录' }).click();
await host.getByText('固定牌桌').first().waitFor();
const rooms = () => host.evaluate(async () => (await (await fetch('/api/host/rooms')).json()).rooms.length) as Promise<number>;

// 一、名字只有空格：当场提醒，不开房
await host.goto(`${base}/rooms/new`);
await host.getByLabel(/我也坐下来打/).click();
await host.getByLabel('牌桌上叫什么').fill('   ');
const before = await rooms();
await host.getByRole('button', { name: '开房', exact: true }).click();
await host.getByText('先给自己起个名字').waitFor();
check('名字只有空格时不会先开出一间房', (await rooms()) === before);

// 二、开好了却没坐成：直接到房间里，说明原因，换个名字就能坐
await host.route('**/api/host/rooms/*/seat', (r: any) => r.fulfill({ status: 409, json: { ok: false, code: 'NAME_TAKEN', message: '名字“阿夜”已有人用了，请换一个名字再入座' } }));
await host.getByLabel('牌桌上叫什么').fill('阿夜');
await host.getByRole('button', { name: '开房', exact: true }).click();
await host.waitForURL(/\/rooms\/[A-Z0-9]{6}$/);
await host.getByText('已有人用了').waitFor();
await shot(host, '1-seat-problem');
await host.unroute('**/api/host/rooms/*/seat');
await host.getByLabel('牌桌上叫什么').fill('阿夜二号');
await host.getByRole('button', { name: '坐下', exact: true }).click();
await host.getByText('我不打了，离座').waitFor();
check('没坐成时到了房间里，换个名字就坐下', (await rooms()) === before + 1);

// 三、浏览器不让存东西的朋友也坐得住
const tableLink = await host.evaluate(async () => { const t = (await (await fetch('/api/host/table')).json()).table; return `/join/t/${t.key}`; }) as string;
const guest = await open({ phone: true, noStorage: true });
await guest.goto(base + tableLink);
await guest.getByLabel('牌桌上叫什么').fill('没有存储');
await guest.getByRole('button', { name: '坐下' }).click();
await guest.waitForURL(/\/table\//);
await guest.waitForTimeout(1_500);
check('浏览器不让存东西也坐得住', /你坐好了/.test(await words(guest)), await words(guest));
await shot(guest, '2-no-storage');

// 四、坐过两间房，按后退回到的是上一间
const first = /[A-Z0-9]{6}$/.exec(host.url())?.[0] as string;
const friend = await open();
const sitDown = async (name: string) => { await friend.getByLabel('牌桌上叫什么').fill(name); await friend.getByRole('button', { name: '坐下' }).click(); await friend.getByText('你坐好了').waitFor(); };
await friend.goto(base + tableLink);
await sitDown('小明');
await host.evaluate((code: string) => fetch(`/api/host/rooms/${code}/control`, { method: 'POST', body: JSON.stringify({ op: 'abort' }) }), first);
await friend.getByRole('button', { name: '等下一间' }).click();
await host.evaluate(() => fetch('/api/host/rooms', { method: 'POST', body: JSON.stringify({ mode: 'classic', playerCount: 4, useTable: true }) }));
await sitDown('小明');
const second = /[A-Z0-9]{6}$/.exec(friend.url())?.[0] as string;
check('两次坐的是不同的房间', first !== second);
await friend.goBack();
await friend.waitForTimeout(2_000);
const text = await words(friend);
check('按后退不会把新房间套在旧网址上', !(friend.url().endsWith(first) && text.includes(`房间 ${second}`)), text);

// 五、密码输错两次
const stranger = await open({ phone: true });
await stranger.goto(base);
for (const key of ['猜一个', '再猜一个']) {
  await stranger.getByLabel('管理密码').fill(key);
  await stranger.getByRole('button', { name: '登录' }).click();
  await stranger.getByText(key === '猜一个' ? '再错一次' : '已经被拉黑').waitFor();
  await shot(stranger, key === '猜一个' ? '3-wrong-once' : '4-banned');
}
await stranger.getByLabel('管理密码').fill('local-test');
await stranger.getByRole('button', { name: '登录' }).click();
await stranger.waitForTimeout(1_500);
check('拉黑后密码对了也进不去', !stranger.url().includes('/rooms') && /已经被拉黑/.test(await words(stranger)));
check('已经登录的房主不受影响', (await rooms()) > 0);
const wide = await open();
await wide.goto(base);
await wide.getByLabel('管理密码').fill('local-test');
await wide.getByRole('button', { name: '登录' }).click();
await wide.getByText('解除码').first().waitFor();
await shot(wide, '5-banned-desktop');

await browser.close();
console.log(bad === 0 ? '全部通过' : `${bad} 处不对`);
process.exit(bad === 0 ? 0 : 1);
