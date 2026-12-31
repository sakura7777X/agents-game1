// 用真的浏览器、真的服务器走一遍：登录、开房、看牌、读战报，全程记录网页报错。
// 需要先 npm run dev（DEV_TIME_SCALE 设小一点会更快）。用法：npx tsx tools/shots/real.mts <输出目录> [看多少秒]
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { HostClient } from '../../scripts/lib/host-client.ts';

const { chromium } = await import('playwright' as string);
const [outDir = 'shots', seconds = '40'] = process.argv.slice(2);
const base = 'http://localhost:8787';
mkdirSync(outDir, { recursive: true });
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const problems = new Set<string>();
async function open(phone: boolean) {
  const page = await (await browser.newContext({ viewport: phone ? { width: 390, height: 844 } : { width: 1280, height: 800 }, isMobile: phone, hasTouch: phone, locale: 'zh-CN', reducedMotion: 'reduce' })).newPage();
  page.setDefaultTimeout(150_000);
  page.setDefaultNavigationTimeout(150_000);
  page.on('console', (m: any) => { if (m.type() === 'error') problems.add(m.text()); });
  page.on('pageerror', (e: Error) => problems.add(String(e.stack ?? e)));
  const shot = (name: string, fullPage = true) => page.screenshot({ path: join(outDir, `real-${phone ? 'phone' : 'desktop'}-${name}.png`), fullPage, timeout: 180_000 });
  return { page, shot };
}
const host = new HostClient(base);
await host.login('local-test');
const done = await host.createRoom({ mode: 'devil', playerCount: 4, gamesPerRoom: 2 });
await host.control(done.roomCode, 'start');

for (const phone of [false, true]) {
  const { page, shot } = await open(phone);
  await page.goto(base);
  await shot('login');
  await page.getByLabel('管理密码').fill('local-test');
  await page.getByRole('button', { name: '登录' }).click();
  await page.getByText('固定牌桌').first().waitFor();
  await page.waitForTimeout(500);
  await shot('rooms');
  await page.goto(`${base}/rooms/new`);
  await page.getByRole('radio', { name: /恶魔模式/ }).click();
  await shot('new');
  if (!phone) {
    await page.getByLabel(/开在固定牌桌上/).click();
    await page.getByRole('button', { name: '开房', exact: true }).click();
    await page.getByText('房间开好了').waitFor();
    await shot('created');
    await page.getByText('去牌桌', { exact: true }).click();
    await page.getByRole('button', { name: /立即开局/ }).first().click();
    for (let i = 0; i < 4; i++) { await page.waitForTimeout((Number(seconds) * 1000) / 4); await shot(`watching-${i}`, false); }
    await page.getByText('房主操作').click();
    await page.waitForTimeout(300);
    await shot('host-panel', false);
  }
  await page.goto(`${base}/rules/devil.md`);
  await shot('rules');
  await host.waitForReport(done);
  await page.goto(`${base}/report/${done.roomId}?k=${done.reportKey}`);
  await page.getByText('逐局回放').waitFor();
  await page.waitForTimeout(500);
  await shot('report');
}
console.log(problems.size > 0 ? `网页报错：\n${[...problems].join('\n')}` : '网页没有报错');
await browser.close();
process.exit(0);
