// 轮到谁、能做什么、该怎么写。
import { KIND_NAME, MAX_PLAY } from './constants.ts';
import { handText, mustCall } from './machine.ts';
import type { GameState, Pending, Seat } from './types.ts';

export function secondsLeft(s: GameState, now: number): number {
  return Math.max(0, Math.round((s.pausedRemainingMs ?? s.phaseEndsAt - now) / 1000));
}

export function pendingFor(s: GameState, seat: Seat, now: number): Pending | null {
  if (s.result || s.phase !== 'TURN' || s.turn !== seat) return null;
  const suit = KIND_NAME[s.suit];
  const forced = mustCall(s);
  const canCall = s.last !== null;
  const lines = [`手牌：${handText(s.hands[seat] ?? [], s.suit, s.devil)}`];
  if (s.last) lines.push(`上一手：${s.last.seat} 号扣下 ${s.last.cards.length} 张，声称是「${suit}」，对方还剩 ${s.hands[s.last.seat]?.length ?? 0} 张。`);
  if (forced) lines.push('只剩你手里还有牌，这一手必须质疑：nyx call');
  else {
    lines.push(`出牌：nyx play 编号（1–${MAX_PLAY} 张，对外一律声称是「${suit}」，可以说谎），例如 nyx play 1 或 nyx play 2 3`);
    if (canCall) lines.push('质疑上一手：nyx call');
  }
  lines.push(`可以顺便说一句：在后面加 --say "……"。剩 ${secondsLeft(s, now)} 秒。`);
  return {
    action: forced ? 'call' : 'play', label: forced ? '必须质疑' : canCall ? '出牌或质疑' : '出牌',
    prompt: lines.join('\n'), canPlay: !forced, canCall,
    command: forced ? 'nyx call' : canCall ? 'nyx play <编号> 或 nyx call' : 'nyx play <编号>',
    deadline: s.phaseEndsAt,
  };
}
