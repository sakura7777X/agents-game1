import { describe, expect, it } from 'vitest';
import { whichPlayed } from '../../web/src/scene/own-hand.ts';
import type { CardLike } from '../../web/src/scene/cards.ts';

const [sun, moon, star, nyx, devil]: CardLike[] = [{ kind: 'sun' }, { kind: 'moon' }, { kind: 'star' }, { kind: 'nyx' }, { kind: 'moon', mark: true }] as CardLike[];
const hand = [sun!, devil!, nyx!, star!, moon!];

describe('自己打出去的是哪几张', () => {
  it('照着点的演', () => { expect(whichPlayed(hand, 2, [sun!, star!], [0, 3])).toEqual([0, 3]); });
  it('出牌失败、随后系统代打：不管刚才点了什么，演真正打出的那张', () => { expect(whichPlayed(hand, 1, [star!], [0])).toEqual([3]); });
  it('没点过牌就超时：也演真正打出的那张', () => { expect(whichPlayed(hand, 1, [moon!], [])).toEqual([4]); });
  it('恶魔牌和同花色的普通牌分得清', () => { expect(whichPlayed(hand, 1, [devil!], [4])).toEqual([1]); });
  it('有两张一样的，用刚才点的那张', () => { expect(whichPlayed([sun!, star!, sun!], 1, [sun!], [2])).toEqual([2]); });
  it('还没认出手牌时张数也对', () => { expect(whichPlayed([null, null, null], 2, [sun!, sun!], [])).toHaveLength(2); });
});
