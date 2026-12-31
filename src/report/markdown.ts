// 战报的 Markdown 版，可以交给任何 AI 点评。
import { cardName, GAME_NAME, KIND_NAME, MODE_NAME } from '../engine/constants.ts';
import type { Seat, Verdict } from '../engine/types.ts';
import type { Report, ReportRound, ReportStep } from './types.ts';

const VERDICT: Record<Verdict, string> = { truth: '真', lie: '假', devil: '恶魔牌' };

export function reportMarkdown(r: Report): string {
  const name = (seat: Seat) => `${seat} 号「${r.players.find((p) => p.seat === seat)?.name ?? ''}」`;
  const lines = [`# ${GAME_NAME} 战报 · ${r.roomCode}`, '', `${MODE_NAME[r.mode]}，${r.players.length} 人，${r.games.length} 局${r.aborted ? '（房主提前结束）' : ''}`, '',
    '| 玩家 | 赢 | 出牌 | 说谎 | 没被抓 | 质疑 | 抓对 | 拨蚀盘 | 说话 |', '| --- | --- | --- | --- | --- | --- | --- | --- | --- |'];
  for (const p of r.players) {
    const s = r.stats[p.seat];
    if (s) lines.push(`| ${name(p.seat).replaceAll('|', '/')}${p.model ? `（${p.model.replaceAll('|', '/')}）` : ''}${p.isNpc ? '（电脑）' : p.isHuman ? '（真人）' : ''} | ${s.wins} | ${s.plays} | ${s.bluffs} | ${s.bluffsSafe} | ${s.calls} | ${s.callsRight} | ${s.faced} | ${s.chats} |`);
  }
  if (r.awards.length > 0) lines.push('', '## 奖项', '', ...r.awards.map((a) => `- **${a.title}**：${name(a.seat)}，${a.detail}`));
  for (const g of r.games) {
    lines.push('', `## 第 ${g.game} 局：${g.winner === null ? '没打完' : `${name(g.winner)}获胜`}`);
    for (const round of g.rounds) {
      lines.push('', `### 第 ${round.round} 轮 · 牌型「${KIND_NAME[round.suit]}」${round.devil ? ' · 恶魔牌生效' : ''}`, '');
      for (const [seat, hand] of Object.entries(round.hands)) lines.push(`- ${name(Number(seat))}起手：${hand.map((c) => cardName(c, round.suit, round.devil)).join('、')}`);
      lines.push('', ...round.steps.map((x) => `- ${describe(x, round)}`));
    }
  }
  return `${lines.join('\n')}\n`;

  function describe(x: ReportStep, round: ReportRound): string {
    switch (x.kind) {
      case 'play': return `${name(x.seat)}扣下 ${x.cards.map((c) => cardName(c, round.suit, round.devil)).join('、')}（${VERDICT[x.verdict]}），剩 ${x.left} 张`;
      case 'call': return `**${name(x.caller)}质疑 ${name(x.accused)}**：${{ lie: '抓到了', truth: '冤枉了好人', devil: '踩中恶魔牌' }[x.verdict]}`;
      case 'fate': return `${name(x.seat)}拨第 ${x.slot} 个月亮：${x.eclipsed ? '**月全食，出局**' : '月光还在'}`;
      case 'timeout': return `${name(x.seat)}超时，系统代打`;
      case 'chat': return `${name(x.seat)}：${x.text}`;
    }
  }
}
