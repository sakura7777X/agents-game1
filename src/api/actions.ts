// 把外部传来的动作参数校验成引擎的 Action。只查格式，不含规则。
import type { Action } from '../engine/index.ts';

export interface RawAction { action?: unknown; cards?: unknown; say?: unknown; text?: unknown }

/** 合法则返回 Action，否则返回说明怎么改的中文 */
export function parseAction(raw: RawAction): Action | string {
  const say = typeof raw.say === 'string' && raw.say.trim() !== '' ? { say: raw.say } : {};
  switch (raw.action) {
    case 'play':
      return Array.isArray(raw.cards) && raw.cards.length > 0 && raw.cards.length <= 20 && raw.cards.every((x): x is number => Number.isInteger(x))
        ? { action: 'play', cards: raw.cards, ...say }
        : 'play 需要手牌编号，例如第 1 张和第 3 张';
    case 'call':
      return { action: 'call', ...say };
    case 'say':
      return typeof raw.text === 'string' ? { action: 'say', text: raw.text } : 'say 需要写上要说的话';
    default:
      return '不认识的动作；可用：play（出牌）、call（质疑）、say（说话）';
  }
}
