// 端到端：先在另一个窗口 npm run dev，再运行 npm run e2e
// 同时开六间房，用真实的命令行进程、MCP 客户端、网址直连和电脑玩家混着打完：
//   固定牌桌 + 恶魔模式：命令行、MCP（地址带身份）、网址直连、电脑补位
//   临时房 + 普通模式：命令行、MCP（令牌，新旧两种协议）、电脑补位
//   临时房 + 恶魔模式：四个命令行，其中一个中途失联，验证代打与恢复
//   临时房 + 两人局
//   只有真人：房主加三个朋友；真人和 agent 混着坐：房主、朋友、命令行、电脑补位
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import type { RoomLive } from '../src/room/model.ts';
import { BotRunner } from './lib/bots.ts';
import { HostClient, type CreatedRoom } from './lib/host-client.ts';
import { joinHuman, playHuman } from './lib/human-player.ts';
import { playMcp } from './lib/mcp-player.ts';
import { playPlain } from './lib/plain-player.ts';

const { values } = parseArgs({ options: { base: { type: 'string', default: 'http://localhost:8787' }, key: { type: 'string', default: 'local-test' }, games: { type: 'string', default: '2' } } });
const { base } = values;
const games = Number(values.games);
const runner = new BotRunner();
const host = new HostClient(base);
await host.login(values.key);
await runner.download(base);
let nextBot = 1;
const bot = (invite: string, extra: string[] = [], name?: string) => runner.start(nextBot++, invite, extra, name);
const number = () => String(1000 + Math.floor(Math.random() * 9000));

async function finish(name: string, room: CreatedRoom, seats: number, players: Promise<unknown>[], onLive: (live: RoomLive) => void = () => {}) {
  const started = Date.now();
  if (seats < 4) {
    while ((await host.live(room.roomCode)).seats.length < seats) await new Promise((r) => setTimeout(r, 100));
    await host.control(room.roomCode, 'start');
  }
  const watcher = watch(room);
  const [report] = await Promise.all([host.waitForReport(room, onLive), ...players]);
  const seen = await watcher;
  if (report.games.length !== games || report.games.some((g) => g.winner === null)) throw new Error(`${name}：没有打满局数`);
  const chats = Object.values(report.stats).reduce((n, s) => n + s.chats, 0);
  const winners = report.games.map((g) => report.players.find((p) => p.seat === g.winner)?.name).join('、');
  console.log(`通过 ${name}：${report.games.map((g) => g.rounds.length).join('+')} 轮，${Math.round((Date.now() - started) / 1000)} 秒，赢家 ${winners}，闲聊 ${chats} 句，观众收到 ${seen} 条消息`);
}

/** 像观众一样只拿观战链接看完全程，顺便检查没有漏出任何暗牌 */
async function watch(room: CreatedRoom): Promise<number> {
  const link = new URL(room.watchUrl);
  let cursor = 0;
  let rev = 0;
  for (;;) {
    const res = await fetch(`${base}/api${link.pathname}?k=${link.searchParams.get('k')}&cursor=${cursor}&rev=${rev}&timeout=5`);
    const live = await res.json() as RoomLive & { revision: number };
    if (!res.ok || live.room.status === 'FINISHED' || live.room.status === 'CLOSED') return cursor;
    if (live.view && ('hands' in live.view || 'lastCards' in live.view)) throw new Error('观众看到了手牌');
    if (live.events.some((e) => ['hand', 'play_detail'].includes(e.type) || (e.type === 'play' && 'cards' in e.data))) throw new Error('观众看到了暗牌');
    cursor = live.cursor;
    rev = live.revision;
  }
}

async function tableRoom(): Promise<void> {
  const table = await host.table();
  const mine = `${base}/mcp/${table.key}/${number()}`;
  const plain = `${base}/play/${table.key}/${number()}`;
  // 先登记、后开房，和真实用法一样
  const room = await host.createRoom({ mode: 'devil', playerCount: 4, gamesPerRoom: games, useTable: true });
  await finish('固定牌桌，恶魔模式，命令行 + MCP + 网址直连 + 电脑', room, 3, [
    // 牌桌会一直记得登记过的名字，所以每次用新名字
    bot(table.url, [], `桌B${number()}`), playMcp({ url: mine, name: `桌M${number()}`, protocol: 'auto' }), playPlain(plain, `直连${number()}`),
  ]);
}

async function mixedRoom(): Promise<void> {
  const room = await host.createRoom({ mode: 'classic', playerCount: 4, gamesPerRoom: games });
  await finish('临时房，普通模式，命令行 + 两种 MCP + 电脑', room, 3, [
    bot(room.inviteUrl),
    playMcp({ url: `${base}/mcp`, name: 'MCP新', protocol: 'auto', invite: room.inviteUrl }),
    playMcp({ url: `${base}/mcp`, name: 'MCP旧', protocol: 'legacy', invite: room.inviteUrl }),
  ]);
}

async function vanishRoom(): Promise<void> {
  const room = await host.createRoom({ mode: 'devil', playerCount: 4, gamesPerRoom: games });
  const comeBack = join(runner.dir, 'come-back');
  let [delegated, recovered] = [false, false];
  const name = `Bot-${nextBot}`;
  const lost = bot(room.inviteUrl, ['--vanish-until', comeBack]);
  await finish('临时房，恶魔模式，四个命令行，一个中途失联', room, 4, [lost, bot(room.inviteUrl), bot(room.inviteUrl), bot(room.inviteUrl)], (live) => {
    const seat = live.seats.find((x) => x.name === name);
    if (seat?.delegated && !delegated) { delegated = true; writeFileSync(comeBack, ''); }
    if (delegated && seat && !seat.delegated) recovered = true;
  });
  if (!delegated || !recovered) throw new Error('没有发生代打或恢复');
  console.log('     失联后由电脑代打，回来后恢复自己打');
}

async function duel(): Promise<void> {
  const room = await host.createRoom({ mode: 'classic', playerCount: 2, gamesPerRoom: games });
  await finish('两人局', room, 4, [bot(room.inviteUrl), bot(room.inviteUrl)]);
}

async function humansOnly(): Promise<void> {
  const room = await host.createRoom({ mode: 'devil', playerCount: 4, gamesPerRoom: games });
  const seats = [await host.sit(room.roomCode, '房主')];
  for (const name of ['小明', '小红', '阿杰']) seats.push(await joinHuman(base, room, name));
  await finish('只有真人，恶魔模式，房主 + 三个朋友', room, 4, seats.map((s, i) => playHuman(`真人${i + 1}`, s)));
}

async function together(): Promise<void> {
  const room = await host.createRoom({ mode: 'devil', playerCount: 4, gamesPerRoom: games });
  const seats = [await host.sit(room.roomCode, '房主'), await joinHuman(base, room, '小明')];
  await finish('混着坐，恶魔模式，房主 + 朋友 + 命令行 + 电脑', room, 3, [...seats.map((s, i) => playHuman(`真人${i + 1}`, s)), bot(room.inviteUrl)]);
}

const results = await Promise.allSettled([tableRoom(), mixedRoom(), vanishRoom(), duel(), humansOnly(), together()]);
const failed = results.filter((r) => r.status === 'rejected');
for (const f of failed) console.error('失败', f.reason);
process.exit(failed.length > 0 ? 1 : 0);
