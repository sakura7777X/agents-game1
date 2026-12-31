// 战报的数据结构，网页也用。
import type { Card, Mode, RoomConfig, Seat, Suit, Verdict } from '../engine/types.ts';

export interface ReportPlayer { seat: Seat; name: string; model: string | null; isNpc: boolean; isHuman?: boolean; everDelegated: boolean; timeouts: number }

export type ReportStep =
  | { kind: 'play'; seat: Seat; cards: Card[]; verdict: Verdict; left: number; ts: number }
  | { kind: 'call'; caller: Seat; accused: Seat; verdict: Verdict; cards: Card[]; ts: number }
  | { kind: 'fate'; seat: Seat; slot: number; eclipsed: boolean; ts: number }
  | { kind: 'timeout'; seat: Seat; ts: number }
  | { kind: 'chat'; seat: Seat; text: string; ts: number };

export interface ReportRound { round: number; suit: Suit; starter: Seat; devil: boolean; hands: Record<Seat, Card[]>; steps: ReportStep[] }

export interface SeatStats {
  /** 出过几手，其中几手掺了假，几手假牌没被当场抓到 */
  plays: number;
  bluffs: number;
  bluffsSafe: number;
  calls: number;
  callsRight: number;
  /** 拨过几次蚀盘 */
  faced: number;
  chats: number;
  wins: number;
}

export interface ReportGame {
  game: number;
  startedAt: number;
  endedAt: number | null;
  winner: Seat | null;
  /** 名次：第一名在前 */
  ranking: Seat[];
  /** 全食的月亮是第几个 */
  dials: Record<Seat, { fate: number; used: number }>;
  rounds: ReportRound[];
}

export interface Award { title: string; seat: Seat; detail: string }

export interface Report {
  roomCode: string;
  mode: Mode;
  config: RoomConfig;
  aborted: boolean;
  startedAt: number | null;
  finishedAt: number | null;
  players: ReportPlayer[];
  stats: Record<Seat, SeatStats>;
  awards: Award[];
  games: ReportGame[];
}
