// 所有数值和名称都从这里读。
import type { Card, Kind, Mode, RoomConfig, Suit, Timing } from './types.ts';

export const GAME_NAME = '蚀夜';
export const SUITS: readonly Suit[] = ['sun', 'star', 'moon'];
export const KIND_NAME: Record<Kind, string> = { sun: '太阳', star: '星辰', moon: '月亮', nyx: 'Nyx', hemera: 'Hemera' };
export const MODE_NAME: Record<Mode, string> = { classic: '普通模式', devil: '恶魔模式' };

export const PLAYER_RANGE = { min: 2, max: 4 };
export const SUIT_COPIES = 6;
export const HAND_SIZE = 5;
export const MAX_PLAY = 3;
export const DIAL_SIZE = 6;
/** 恶魔牌生效需要的最少存活人数 */
export const DEVIL_MIN_ALIVE = 3;

/** 每一手的思考时间（秒） */
export const TIMING_SECONDS: Record<Timing, number> = { fast: 40, normal: 90, slow: 180 };
export const TIMING_NAME: Record<Timing, string> = { fast: '快', normal: '标准', slow: '慢' };

/** 给观众看清楚用的停顿（毫秒）。长短固定，不随结果变化，否则等于提前剧透。 */
export const PACE_MS = { DEAL: 5_000, CALL: 3_200, REVEAL: 4_800, FACE: 5_200, FATE: 4_200 } as const;
/** 上一局结束到下一局开始 */
export const INTERMISSION_MS = 25_000;
export const START_COUNTDOWN_MS = 10_000;
/** 网络延迟的宽限 */
export const GRACE_MS = 2_000;
export const EXTEND_MS = 60_000;
export const CLOSE_DELAY_MS = 10 * 60_000;
export const NPC_DELAY_MS = { min: 3_500, max: 9_000 };

export const WARN_TIMEOUTS = 2;
export const DELEGATE_TIMEOUTS = 3;

export const CHAT_MAX = 50;
/** 说话的间隔：真人打字慢、人又少，可以密一点 */
export const CHAT_COOLDOWN_MS = { human: 5_000, agent: 10_000 } as const;
/**
 * agent 在牌局没有动静时最多连说几句。
 * 有人出牌、质疑、入座，或真人开口，就重新计数。这样互相斗嘴一定会停下来，不会没完没了地烧额度。
 */
export const CHAT_RUN_MAX = 4;

export function scaled(config: Pick<RoomConfig, 'timeScale'>, ms: number): number {
  return Math.round(ms * (config.timeScale ?? 1));
}

export const isWild = (kind: Kind): boolean => kind === 'nyx' || kind === 'hemera';
/** 恶魔牌：带印、与本轮牌型相同、且本轮恶魔生效 */
export const isDevil = (card: Card, suit: Suit, devil: boolean): boolean => devil && card.mark === true && card.kind === suit;
/** 算真牌：与本轮牌型相同，或万能牌 */
export const isTrue = (card: Card, suit: Suit): boolean => card.kind === suit || isWild(card.kind);

export function cardName(card: Card, suit?: Suit, devil = false): string {
  const name = KIND_NAME[card.kind];
  if (isWild(card.kind)) return `${name}（万能）`;
  return suit !== undefined && isDevil(card, suit, devil) ? `${name}（恶魔牌）` : name;
}
