// 与时间有关的纯函数：何时该叫醒、暂停、继续、跳过、延长。
import { EXTEND_MS, GRACE_MS, scaled } from './constants.ts';
import type { GameState, ReduceCtx, RoomConfig } from './types.ts';

export function nextWakeAt(s: GameState, config: RoomConfig): number | null {
  if (s.result || s.pausedRemainingMs !== undefined) return null;
  return s.phaseEndsAt + (s.phase === 'TURN' ? scaled(config, GRACE_MS) : 0);
}

export function pauseGame(s: GameState, now: number): GameState {
  if (s.result || s.pausedRemainingMs !== undefined) return s;
  return { ...s, pausedRemainingMs: Math.max(0, s.phaseEndsAt - now), pausedAt: now };
}

export function resumeGame(s: GameState, now: number): GameState {
  if (s.pausedRemainingMs === undefined) return s;
  const { pausedRemainingMs, pausedAt: _pausedAt, ...rest } = s;
  return { ...rest, phaseEndsAt: now + pausedRemainingMs };
}

/** 把截止时间设为现在，随后的 tick 会按超时默认处理 */
export function skipPhase(s: GameState, ctx: ReduceCtx): GameState {
  return { ...s, phaseEndsAt: ctx.now - scaled(ctx.config, GRACE_MS) };
}

export function extendPhase(s: GameState, config: RoomConfig): GameState {
  const extra = scaled(config, EXTEND_MS);
  return s.pausedRemainingMs === undefined
    ? { ...s, phaseEndsAt: s.phaseEndsAt + extra }
    : { ...s, pausedRemainingMs: s.pausedRemainingMs + extra };
}
