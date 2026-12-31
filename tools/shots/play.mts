// 真人试玩：真的浏览器、真的服务器。电脑上的房主开房并坐下，手机上的朋友点邀请链接加入，
// 两人都用网页上的牌和按钮打，直到分出几轮胜负。需要先 npm run dev。用法：npx tsx tools/shots/play.mts <输出目录> [秒] [host|guest]
// 最后一个参数是谁用三维画面：没有显卡时两边一起画会慢到打不了，另一边就用没有三维的朴素版，顺便也检查了它
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';

const { chromium } = await import('playwright' as string);
const [outDir = 'shots', seconds = '240', fancy = 'host'] = process.argv.slice(2);
const base = 'http://localhost:8787';
mkdirSync(outDir, { recursive: true });
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const problems = new Set<string>();
const count: Record<string, number> = {};
const did = (what: string) => { count[what] = (count[what] ?? 0) + 1; };
async function open(who: string, phone: boolean) {
  const context = await browser.newContext({ viewport: phone ? { width: 360, height: 640 } : { width: 760, height: 520 }, isMobile: phone, hasTouch: phone, locale: 'zh-CN', reducedMotion: 'reduce' });
  await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: base });
  if (who !== fancy) await context.addInitScript(() => { const real = HTMLCanvasElement.prototype.getContext; HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, kind: string, ...a: any[]) { return kind.startsWith('webgl') ? null : (real as any).call(this, kind, ...a); } as any; });
  const page = await context.newPage();
  page.setDefaultTimeout(60_000);
  page.on('console', (m: any) => { if (m.type() === 'error' && !/status of 4(09|29)|WebGL/.test(m.text())) problems.add(`${who}：${m.text()}`); });
  page.on('pageerror', (e: Error) => problems.add(`${who}：${String(e.stack ?? e)}`));
  let n = 0;
  const shot = async (name: string) => { if (n++ < 14) await page.screenshot({ path: join(outDir, `play-${who}-${String(n)}-${name}.png`), timeout: 180_000 }).catch(() => undefined); };
  return { page, shot };
}
const host = await open('host', false);
await host.page.goto(base);
await host.page.getByLabel('管理密码').fill('local-test');
await host.page.getByRole('button', { name: '登录' }).click();
await host.page.getByText('固定牌桌').first().waitFor();
await host.page.goto(`${base}/rooms/new`);
await host.page.getByRole('radio', { name: /恶魔模式/ }).click();
await host.page.getByLabel(/开在固定牌桌上/).click();
await host.page.getByLabel(/我也坐下来打/).click();
await host.page.getByLabel('牌桌上叫什么').fill('房主阿夜');
await host.page.getByLabel('每一手最多想多久').selectOption('slow');
await host.shot('new-room');
await host.page.getByRole('button', { name: '开房', exact: true }).click();
await host.page.waitForURL(/\/rooms\/[A-Z0-9]{6}$/);
await host.page.getByText('邀请真人朋友').waitFor();
await host.page.waitForTimeout(4_000);
await host.shot('lobby');
await host.page.getByText('邀请真人朋友').click();
const link = await host.page.evaluate(() => navigator.clipboard.readText());
if (!/\/join\/[A-Z0-9]{6}\?k=/.test(link)) throw new Error(`邀请链接不对：${link}`);

const guest = await open('guest', true);
// agent 用的邀请链接，真人点开也找得到入口
await guest.page.goto(link.replace('/join/', '/r/'));
await guest.page.getByText('我是真人').click();
await guest.page.getByLabel('牌桌上叫什么').fill('手机小满');
await guest.shot('join');
await guest.page.getByRole('button', { name: '坐下' }).click();
await guest.page.waitForURL(/\/table\//);
await guest.page.waitForTimeout(3_000);
await guest.shot('waiting');
await host.page.getByRole('button', { name: /立即开局/ }).first().click();

const until = Date.now() + Number(seconds) * 1000;
/** 看到轮到自己就打：点画面里的牌，再按按钮 */
async function play({ page, shot }: Awaited<ReturnType<typeof open>>, who: string): Promise<void> {
  const box = page.viewportSize() as { width: number; height: number };
  let turns = 0;
  while (Date.now() < until) {
    if (await page.getByText('等下一间').or(page.getByText('看战报')).count()) return;
    const [playButton, callButton] = [page.getByRole('button', { name: /^(选牌|扣下 \d 张)$/ }), page.getByRole('button', { name: '质疑', exact: true })];
    if (!(await playButton.count()) && !(await callButton.count())) { await page.waitForTimeout(400); continue; }
    turns += 1;
    if (turns <= 6) await shot(`turn${turns}`);
    if ((await callButton.count()) && (turns % 3 === 0 || !(await playButton.count()))) { await callButton.click().then(() => did(`${who} 质疑`), () => undefined); }
    else {
      // 点画布上自己那排牌的中间，先等牌发到手里
      if (who === fancy) await page.waitForTimeout(6_000);
      const y = who === 'guest' ? 0.76 : 0.80;
      if (who !== fancy) { await page.getByRole('button', { name: /^第 1 张/ }).click().then(() => did(`${who} 朴素版点牌`), () => undefined); }
      else if (who === 'guest') await page.touchscreen.tap(box.width / 2, box.height * y); else await page.mouse.click((box.width - 0) * 0.5 * (await page.locator('aside').count() ? 0.61 : 1), box.height * y);
      // 没有显卡时一帧要画一两秒，多等一会儿再看有没有选中
      await page.locator('[aria-pressed=true][aria-label^="第"]').first().waitFor({ state: 'attached', timeout: who === fancy ? 6_000 : 1_000 }).catch(() => undefined);
      const chosen = await page.locator('[aria-pressed=true][aria-label^="第"]').count();
      if (chosen > 0) { if (who === fancy) did(`${who} 点画面选中牌`); }
      else { did(`${who} 点画面没选中`); await page.getByRole('button', { name: /^第 1 张/ }).evaluate((b: HTMLElement) => b.click()).catch(() => undefined); }
      if (turns === 1) await shot('picked');
      await page.getByRole('button', { name: /^扣下/ }).click({ timeout: 8_000 }).then(() => did(`${who} 出牌`), () => did(`${who} 没按到`));
      await page.waitForTimeout(500);
      if (turns === 1) await shot('played');
    }
    if (turns === 2) {
      if (!(await page.locator('aside').count())) await page.getByRole('button', { name: '说话' }).click();
      await page.getByLabel('要说的话').fill('手机上也能嘴硬');
      await page.getByRole('button', { name: '发送' }).click();
      did(`${who} 说话`);
      await page.waitForTimeout(600);
      await shot('chat');
      await page.getByRole('button', { name: '收起聊天' }).click();
    }
    await page.waitForTimeout(700);
  }
}
await Promise.all([play(host, 'host'), play(guest, 'guest')].map((p) => p.catch((e) => { problems.add(String(e.stack ?? e)); })));
await host.shot('end');
await guest.shot('end');
console.log(JSON.stringify(count, null, 1));
console.log(problems.size > 0 ? `网页报错：\n${[...problems].join('\n')}` : '网页没有报错');
await browser.close();
process.exit(0);
