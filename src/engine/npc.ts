// NPC 的打法：只用自己看得到的信息，不偷看别人的牌。
import { HAND_SIZE, isDevil, isTrue, MAX_PLAY } from './constants.ts';
import { mustCall } from './machine.ts';
import type { Rng } from './rng.ts';
import type { Card, GameState, Move, Seat } from './types.ts';

/** 一副牌里算真牌的总数：6 张本轮牌型 + 2 张万能 */
const TRUE_TOTAL = 8;
const DECK = 20;

/** 脾气：bluff 越大越爱说谎，nerve 越大越爱质疑 */
export interface Temper { bluff: number; nerve: number }
const EVEN: Temper = { bluff: 1, nerve: 1 };
/** 每个电脑玩家脾气不同，免得一桌人都一个样 */
export const TEMPERS: readonly { name: string; temper: Temper }[] = [
  { name: '守夜人', temper: { bluff: 0.8, nerve: 0.9 } },
  { name: '掌灯人', temper: { bluff: 1.7, nerve: 1 } },
  { name: '摆渡人', temper: { bluff: 1.1, nerve: 1.45 } },
  { name: '敲钟人', temper: { bluff: 1.45, nerve: 1.25 } },
];

export function npcDecide(s: GameState, seat: Seat, rng: Rng, temper: Temper = EVEN): Move | null {
  if (s.phase !== 'TURN' || s.turn !== seat) return null;
  if (mustCall(s)) return { action: 'call' };
  if (s.last && rng.next() < Math.min(0.95, suspicion(s, seat) * temper.nerve)) return { action: 'call' };
  return { action: 'play', cards: choose(s, seat, rng, temper) };
}

/** 觉得上一手在说谎的把握，0–1 */
function suspicion(s: GameState, seat: Seat): number {
  const last = s.last as NonNullable<GameState['last']>;
  const mine = (s.hands[seat] ?? []).filter((c) => isTrue(c, s.suit)).length;
  const count = last.cards.length;
  if (count > TRUE_TOTAL - mine) return 1;
  const density = (TRUE_TOTAL - mine) / (DECK - HAND_SIZE);
  // 对方五张里有不少于 count 张真牌的机会
  let honest = 0;
  for (let k = count; k <= HAND_SIZE; k++) honest += binomial(HAND_SIZE, k) * density ** k * (1 - density) ** (HAND_SIZE - k);
  const crowded = Math.max(0, s.pile - 4) * 0.05;
  const lastChance = (s.hands[last.seat]?.length ?? 0) === 0 ? 0.18 : 0;
  // 自己的蚀盘越危险越谨慎
  const fear = (s.dials[seat]?.used ?? 0) * 0.035;
  return clamp((1 - honest) * 0.62 + crowded + lastChance - fear, 0.04, 0.92);
}

function choose(s: GameState, seat: Seat, rng: Rng, temper: Temper): number[] {
  const hand = (s.hands[seat] ?? []).map((card, i) => ({ card, n: i + 1 }));
  const devil = hand.find((x) => isDevil(x.card, s.suit, s.devil));
  // 恶魔牌：前面有人出过、气氛正好时拿来钓鱼
  if (devil && rng.next() < (s.pile > 0 ? 0.55 : 0.3)) return [devil.n];
  const rest = hand.filter((x) => x !== devil);
  const truths = rest.filter((x) => isTrue(x.card, s.suit));
  const lies = rest.filter((x) => !isTrue(x.card, s.suit));
  if (rest.length === 0) return [(devil as { card: Card; n: number }).n];
  const bluff = truths.length === 0 || (lies.length > 0 && rng.next() < 0.4 * temper.bluff);
  if (!bluff) return take(rng, truths, Math.min(truths.length, rng.next() < 0.55 ? 1 : 2));
  const size = Math.min(MAX_PLAY, lies.length, rng.next() < 0.7 ? 1 : 2);
  // 真假掺着出，更像真的
  if (truths.length > 0 && size === 1 && rng.next() < 0.35) return [...take(rng, lies, 1), ...take(rng, truths, 1)];
  return take(rng, lies, size);
}

const take = (rng: Rng, items: { n: number }[], count: number): number[] => rng.shuffle(items).slice(0, count).map((x) => x.n);
const clamp = (x: number, min: number, max: number) => Math.min(max, Math.max(min, x));
function binomial(n: number, k: number): number {
  let out = 1;
  for (let i = 1; i <= k; i++) out = (out * (n - k + i)) / i;
  return out;
}

// ---------- NPC 的闲聊：只看公开发生的事来挑句子，和手牌无关 ----------

export type Mood = 'play' | 'call' | 'lie' | 'truth' | 'devil' | 'survive' | 'fall' | 'round';

export const NPC_LINES: Record<Mood, readonly string[]> = {
  play: ['这么快就扣牌，手在抖吧？', '哦，又是真的？我记下了。', '你每次说谎都先停两秒。', '我什么都没说，你自己心虚。', '这手牌，月亮听了都想笑。', '稳得很嘛，那下一手呢？', '来，看着我的眼睛再说一遍。'],
  call: ['终于有人忍不住了。', '翻开，都别眨眼。', '好戏来了。', '胆子不小，希望你是对的。'],
  lie: ['演技差了一点点。', '我早就看出来了，只是没说。', '下次撒谎记得先骗过自己。', '黑夜不收学费，只收命。'],
  truth: ['冤枉好人，要付利息的。', '急什么呢，人家明明很老实。', '谢谢你替我试毒。', '这一口，质疑得真香。'],
  devil: ['谁让你们这么好奇的？', '不是吧，连我也要拨？', '请客是吧，全桌都有份。'],
  survive: ['命还挺硬。', '月亮今晚心情不错。', '下一次可没这么亮了。', '笑吧，盘子里的月亮又少一个。'],
  fall: ['晚安。', '椅子空出来了，挺好。', '替你留盏灯。', '安静多了。'],
  round: ['新的一轮，新的谎。', '这轮我只说真话，信吗？', '各位，手别抖。', '赢了的人记得关灯。'],
};
