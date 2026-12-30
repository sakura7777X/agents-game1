import { reduce, setupGame } from '../../src/engine/index.ts';
import type { Card, GameState, Kind, Mode, Move, ReduceCtx, ReduceResult, RoomConfig, Suit } from '../../src/engine/index.ts';

export const config = (mode: Mode = 'classic', playerCount = 4): RoomConfig => ({
  mode, playerCount, gamesPerRoom: 1, npcFill: true, autoStart: true, autoDelegate: true, timing: 'normal', seatMode: 'join', lobbyTtlMinutes: 60,
});

const C: Record<string, Kind> = { s: 'sun', t: 'star', m: 'moon', n: 'nyx', h: 'hemera' };
/** 'ssM' → 太阳、太阳、带印的月亮 */
export const cards = (text: string): Card[] => [...text].map((x) => (x === x.toUpperCase() ? { kind: C[x.toLowerCase()] as Kind, mark: true } : { kind: C[x] as Kind }));

export class Table {
  now = 1_000;
  state: GameState;
  events: ReduceResult['events'] = [];
  readonly ctx: () => ReduceCtx;

  constructor(readonly mode: Mode = 'classic', n = 4, seed = 7) {
    const cfg = config(mode, n);
    const players = Array.from({ length: n }, (_, i) => ({ seat: i + 1, name: `P${i + 1}`, isNpc: false, delegated: false }));
    this.ctx = () => ({ now: this.now, config: cfg, players });
    this.state = this.take(setupGame(players.map((p) => p.seat), seed, 1, this.ctx()));
  }

  private take(r: ReduceResult): GameState {
    this.events.push(...r.events);
    return r.state;
  }

  /** 走到下一个阶段 */
  tick(): void {
    this.now = this.state.phaseEndsAt + 5_000;
    this.state = this.take(reduce(this.state, { kind: 'tick' }, this.ctx()));
  }

  /** 摆好局面：牌型、手牌、轮到谁 */
  arrange(suit: Suit, hands: Record<number, string>, turn: number, devil = this.state.devil): this {
    if (this.state.phase === 'DEAL') this.tick();
    this.state = { ...this.state, suit, turn, devil, hands: Object.fromEntries(Object.entries(hands).map(([k, v]) => [k, cards(v)])) };
    return this;
  }

  do(seat: number, act: Move): ReduceResult {
    const r = reduce(this.state, { kind: 'action', seat, act }, this.ctx());
    if (!r.error) this.state = this.take(r);
    return r;
  }

  /** 从质疑一直走到下一次出牌或结束 */
  settle(): void {
    for (let i = 0; i < 40 && this.state.phase !== 'TURN' && !this.state.result; i++) this.tick();
  }

  find(type: string) { return this.events.filter((e) => e.type === type); }
}
export const play = (...n: number[]): Move => ({ action: 'play', cards: n });
export const call: Move = { action: 'call' };
