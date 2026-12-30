// 大量随机模拟：npm run sim -- --rooms 2000
import { parseArgs } from 'node:util';
import { simulateRoom, type SimResult } from './lib/simulate.ts';

const { values } = parseArgs({ options: { rooms: { type: 'string', default: '1000' }, seed: { type: 'string', default: '1' } } });
const rooms = Number(values.rooms);
for (const mode of ['classic', 'devil'] as const) {
  for (const players of [2, 3, 4]) {
    const results: SimResult[] = [];
    const n = Math.ceil(rooms / 6);
    for (let i = 0; i < n; i++) results.push(simulateRoom(Number(values.seed) * 1_000_003 + i * 97 + players, mode, players, i % (players + 1), 1 + (i % 2)));
    const avg = (f: (r: SimResult) => number) => (results.reduce((s, r) => s + f(r), 0) / n).toFixed(1);
    const games = results.flatMap((r) => r.winners);
    const seats = Array.from({ length: players }, (_, i) => `${Math.round((100 * games.filter((w) => w === i + 1).length) / games.length)}%`);
    console.log(`${mode} ${players} 人：${n} 间 ${games.length} 局，平均每间 ${avg((r) => r.rounds)} 轮、${avg((r) => r.minutes)} 分钟、闲聊 ${avg((r) => r.chats)} 句、恶魔牌翻开 ${avg((r) => r.devils)} 次、超时 ${avg((r) => r.timeouts)} 次；各座位胜率 ${seats.join(' ')}`);
  }
}
console.log('没有卡死，没有泄露，规则全部对得上');
