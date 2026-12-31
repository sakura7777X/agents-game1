// 自己打出去的是手里哪几张。单独放一个文件，不碰三维，方便测试。
import type { CardLike } from './cards.ts';

export const sameCard = (a: CardLike | null | undefined, b: CardLike | null | undefined) => !!a && !!b && a.kind === b.kind && !a.mark === !b.mark;

/**
 * 以服务器说的牌（mine）为准：超时、代打、出牌失败时，和刚才点的（sent）不一样。
 * 有两张一样的牌时，用刚才点的那张。hand 里的 null 是画面还没认出来的牌。返回从小到大的位置。
 */
export function whichPlayed(hand: readonly (CardLike | null)[], count: number, mine: readonly CardLike[], sent: readonly number[]): number[] {
  const order = [...sent.filter((i) => i >= 0 && i < hand.length), ...hand.keys()];
  const taken = new Set<number>();
  for (const card of mine) {
    const i = order.find((x) => !taken.has(x) && sameCard(hand[x], card));
    if (i !== undefined) taken.add(i);
  }
  // 还没认出手牌时，随便补够张数
  for (const i of order) if (taken.size < Math.min(count, hand.length)) taken.add(i);
  return [...taken].sort((a, b) => a - b);
}
