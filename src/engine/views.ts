// 谁能看到什么。所有对外输出都必须经过这里，手牌、扣下的牌和蚀盘位置不会从别处流出去。
import { DIAL_SIZE } from './constants.ts';
import { mustCall } from './machine.ts';
import type { Card, GameEvent, GameState, Mode, Phase, ReduceCtx, Seat, Suit } from './types.ts';

export interface SeatInfo {
  seat: Seat;
  name: string;
  alive: boolean;
  isNpc: boolean;
  delegated: boolean;
  /** 还剩几张牌 */
  cards: number;
  /** 蚀盘拨过几个 */
  used: number;
}

export interface PublicView {
  gameNo: number;
  round: number;
  suit: Suit;
  mode: Mode;
  devil: boolean;
  phase: Phase;
  turn: Seat | null;
  mustCall: boolean;
  pile: number;
  last: { seat: Seat; count: number } | null;
  call: { caller: Seat; accused: Seat } | null;
  /** 正在拨盘的人 */
  facing: Seat | null;
  dialSize: number;
  seats: SeatInfo[];
  winner: Seat | null;
}

export interface PlayerView extends PublicView {
  me: { seat: Seat; alive: boolean; hand: Card[] };
}

export interface HostView extends PublicView {
  hands: Record<Seat, Card[]>;
  lastCards: Card[];
}

export function publicView(s: GameState, ctx: ReduceCtx): PublicView {
  return {
    gameNo: s.gameNo, round: s.round, suit: s.suit, mode: ctx.config.mode, devil: s.devil, phase: s.phase, turn: s.phase === 'TURN' ? s.turn : null,
    mustCall: s.phase === 'TURN' && mustCall(s), pile: s.pile,
    last: s.last ? { seat: s.last.seat, count: s.last.cards.length } : null,
    call: s.call ? { caller: s.call.caller, accused: s.call.accused } : null,
    facing: s.phase === 'FACE' ? s.queue[0] ?? null : null,
    dialSize: DIAL_SIZE,
    seats: ctx.players.map((p) => ({
      seat: p.seat, name: p.name, isNpc: p.isNpc, delegated: p.delegated,
      alive: s.alive[p.seat] ?? true, cards: s.hands[p.seat]?.length ?? 0, used: s.dials[p.seat]?.used ?? 0,
    })),
    winner: s.result?.winner ?? null,
  };
}

export function viewFor(s: GameState, seat: Seat, ctx: ReduceCtx): PlayerView {
  return { ...publicView(s, ctx), me: { seat, alive: s.alive[seat] === true, hand: s.hands[seat] ?? [] } };
}

/** 上帝视角：能看到手牌和扣下的牌，但看不到蚀盘的位置，留一点悬念 */
export function hostView(s: GameState, ctx: ReduceCtx): HostView {
  return { ...publicView(s, ctx), hands: s.hands, lastCards: s.last?.cards ?? [] };
}

export function canSee(e: Pick<GameEvent, 'visibility'>, seat: Seat): boolean {
  return e.visibility === 'public' || e.visibility === `seat:${seat}`;
}
