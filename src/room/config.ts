// 开房参数的校验与默认值。
import { PLAYER_RANGE, TIMING_SECONDS } from '../engine/index.ts';
import type { RoomConfig, Timing } from '../engine/index.ts';

export const CONFIG_DEFAULTS: Omit<RoomConfig, 'timeScale'> = {
  mode: 'classic', playerCount: 4, gamesPerRoom: 3, npcFill: true, autoStart: true, autoDelegate: true,
  timing: 'normal', seatMode: 'random', lobbyTtlMinutes: 120,
};

type Raw = Record<string, unknown>;

/** 返回合法配置，或一句说明哪里不对的中文 */
export function parseConfig(raw: Raw): RoomConfig | string {
  const mode = raw.mode ?? CONFIG_DEFAULTS.mode;
  if (mode !== 'classic' && mode !== 'devil') return '模式只能是 classic（普通）或 devil（恶魔）';
  const timing = raw.timing ?? CONFIG_DEFAULTS.timing;
  if (typeof timing !== 'string' || !Object.hasOwn(TIMING_SECONDS, timing)) return '计时只能是 fast、normal 或 slow';
  const seatMode = raw.seatMode ?? CONFIG_DEFAULTS.seatMode;
  if (seatMode !== 'random' && seatMode !== 'join') return '排座方式只能是 random 或 join';
  const playerCount = intIn(raw.playerCount, CONFIG_DEFAULTS.playerCount, PLAYER_RANGE.min, PLAYER_RANGE.max);
  if (playerCount === null) return `人数应为 ${PLAYER_RANGE.min}–${PLAYER_RANGE.max}`;
  const gamesPerRoom = intIn(raw.gamesPerRoom, CONFIG_DEFAULTS.gamesPerRoom, 1, 9);
  if (gamesPerRoom === null) return '局数应为 1–9';
  const lobbyTtlMinutes = intIn(raw.lobbyTtlMinutes, CONFIG_DEFAULTS.lobbyTtlMinutes, 5, 1440);
  if (lobbyTtlMinutes === null) return '大厅等待上限应为 5–1440 分钟';
  return {
    mode, timing: timing as Timing, seatMode, playerCount, gamesPerRoom, lobbyTtlMinutes,
    npcFill: bool(raw.npcFill, CONFIG_DEFAULTS.npcFill),
    autoStart: bool(raw.autoStart, CONFIG_DEFAULTS.autoStart),
    autoDelegate: bool(raw.autoDelegate, CONFIG_DEFAULTS.autoDelegate),
  };
}

function intIn(raw: unknown, fallback: number, min: number, max: number): number | null {
  const value = raw ?? fallback;
  return typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max ? value : null;
}

function bool(raw: unknown, fallback: boolean): boolean {
  return typeof raw === 'boolean' ? raw : fallback;
}
