// 画面走到哪一步，界面上就显示哪一步：每个人的牌数和蚀盘、屏幕中央的大字。
// 这些数字跟着动画走，不直接用服务器的最新值，免得结果提前露出来。
import { DIAL_SIZE, HAND_SIZE, KIND_NAME } from '@shared/engine/constants.ts';
import { useCallback, useReducer } from 'react';
import type { Live } from '@/lib/api.ts';
import type { Cue } from '@/scene/stage.ts';

export interface SeatShown { cards: number; used: number; alive: boolean }
export interface Caption { id: number; title: string; sub: string; tone: 'gold' | 'blood' | 'pale'; place: 'center' | 'lower' | 'raised'; stay: boolean }
export interface Shown { seats: Record<number, SeatShown>; round: number; suit: keyof typeof KIND_NAME | null; devil: boolean; caption: Caption | null; winner: number | null }

type Msg = { cue: Cue; live: Live };
const EMPTY: Shown = { seats: {}, round: 0, suit: null, devil: false, caption: null, winner: null };

const ODDS = ['', '', '二分之一', '三分之一', '四分之一', '五分之一', '六分之一'];
let nextId = 1;

function reduce(s: Shown, { cue, live }: Msg): Shown {
  const name = (seat: number) => (live.me?.seat === seat ? '你' : live.seats.find((x) => x.seat === seat)?.name ?? `${seat} 号`);
  const say = (title: string, sub: string, tone: Caption['tone'], place: Caption['place'] = 'lower', stay = false): Caption => ({ id: nextId++, title, sub, tone, place, stay });
  const patch = (seat: number, p: Partial<SeatShown>) => ({ ...s.seats, [seat]: { ...(s.seats[seat] ?? { cards: 0, used: 0, alive: true }), ...p } });
  switch (cue.type) {
    case 'synced': return fromView(live) ?? s;
    case 'start': return {
      ...EMPTY,
      seats: Object.fromEntries(live.seats.map((x) => [x.seat, { cards: 0, used: 0, alive: true }])),
      caption: say(`第 ${cue.game} 局`, '六个月亮里，有一个会月全食', 'pale', 'center'),
    };
    case 'round': return {
      ...s, round: cue.round, suit: cue.suit, devil: cue.devil, winner: null,
      seats: Object.fromEntries(Object.entries(s.seats).map(([k, v]) => [k, { ...v, cards: v.alive ? HAND_SIZE : 0 }])),
      caption: say(KIND_NAME[cue.suit], `第 ${cue.round} 轮${cue.devil ? '，恶魔牌已混入' : ''}`, 'gold', 'center'),
    };
    case 'play': return { ...s, seats: patch(cue.seat, { cards: cue.left }), caption: null };
    case 'call': return { ...s, caption: say('质疑', `${name(cue.caller)} 不信 ${name(cue.accused)}`, 'blood', 'center') };
    case 'reveal': return { ...s, caption: null };
    case 'verdict': return {
      ...s,
      caption: cue.verdict === 'lie' ? say('说谎', `${name(cue.accused)} 要面对蚀盘`, 'blood')
        : cue.verdict === 'truth' ? say('真话', `${name(cue.caller)} 冤枉了人，自己面对蚀盘`, 'gold')
          : say('恶魔', `除了 ${name(cue.accused)}，所有人都要面对蚀盘`, 'blood'),
    };
    case 'face': return { ...s, caption: say(name(cue.seat), `第 ${cue.slot} 个月亮，${ODDS[DIAL_SIZE + 1 - cue.slot] ? `${ODDS[DIAL_SIZE + 1 - cue.slot]}的可能是月全食` : '一定是月全食'}`, 'pale', 'lower', true) };
    case 'fate': return {
      ...s,
      seats: patch(cue.seat, { used: cue.slot, alive: !cue.eclipsed, ...(cue.eclipsed ? { cards: 0 } : {}) }),
      caption: cue.eclipsed ? say('月全食', `${name(cue.seat)} 出局`, 'blood') : say('月光还在', `${name(cue.seat)} 活下来了，还剩 ${DIAL_SIZE - cue.slot} 个月亮没拨`, 'pale'),
    };
    case 'over': return { ...s, winner: cue.winner, caption: say(name(cue.winner), '活到了天亮', 'gold', 'raised', true) };
    case 'timeout': return s;
  }
}

function fromView(live: Live): Shown | null {
  const { view } = live;
  if (!view) return null;
  const winner = live.seats.find((x) => x.seat === view.winner);
  return {
    seats: Object.fromEntries(view.seats.map((x) => [x.seat, { cards: x.cards, used: x.used, alive: x.alive }])),
    round: view.round, suit: view.suit, devil: view.devil, winner: view.winner,
    caption: winner ? { id: nextId++, title: winner.name, sub: '活到了天亮', tone: 'gold', place: 'raised', stay: true } : null,
  };
}

export function useShown(): [Shown, (cue: Cue, live: Live) => void] {
  const [shown, dispatch] = useReducer(reduce, EMPTY);
  return [shown, useCallback((cue, live) => dispatch({ cue, live }), [])];
}

/** 放不了三维画面时，直接把消息翻译成同样的步骤 */
export function cuesOf(e: Live['events'][number]): Cue[] {
  const d = e.data as Record<string, any>;
  switch (e.type) {
    case 'game_start': return [{ type: 'start', game: d.game }];
    case 'round': return [{ type: 'round', round: d.round, suit: d.suit, starter: d.starter, devil: d.devil }];
    case 'play': return [{ type: 'play', seat: d.seat, count: d.count, left: d.left }];
    case 'call': return [{ type: 'call', caller: d.caller, accused: d.accused }];
    case 'reveal': return [{ type: 'verdict', verdict: d.verdict, caller: d.caller, accused: d.accused, queue: d.queue }];
    case 'face': return [{ type: 'face', seat: d.seat, slot: d.slot }];
    case 'fate': return [{ type: 'fate', seat: d.seat, slot: d.slot, eclipsed: d.eclipsed }];
    case 'game_over': return [{ type: 'over', winner: d.winner }];
    default: return [];
  }
}
