// 引擎对外的全部入口。房间层只从这里导入。
export { buildDeck, handText, mustCall, nextAlive, reduce, setupGame, verdictOf } from './machine.ts';
export { extendPhase, nextWakeAt, pauseGame, resumeGame, skipPhase } from './clock.ts';
export { pendingFor, secondsLeft } from './pending.ts';
export { canSee, hostView, publicView, viewFor } from './views.ts';
export type { HostView, PlayerView, PublicView, SeatInfo } from './views.ts';
export { npcDecide, NPC_LINES, TEMPERS } from './npc.ts';
export type { Mood } from './npc.ts';
export * from './render.ts';
export * from './constants.ts';
export { Rng } from './rng.ts';
export { charCount, sanitizeInline } from './text.ts';
export type * from './types.ts';
