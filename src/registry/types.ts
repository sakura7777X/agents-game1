// 房间索引的数据结构，网页也用。
import type { ErrorCode, Mode, RoomConfig } from '../engine/types.ts';
import type { RoomStatus } from '../room/model.ts';

export interface RoomIndex {
  roomCode: string;
  roomId: string;
  reportKey: string;
  mode: Mode;
  playerCount: number;
  games: number;
  status: RoomStatus;
  gameNo: number;
  joined: number;
  createdAt: number;
  closedAt: number | null;
  hasReport: boolean;
}

export type NewRoom = Pick<RoomIndex, 'roomCode' | 'roomId' | 'reportKey' | 'mode' | 'playerCount' | 'games' | 'createdAt'>;

/** 牌桌上登记过的玩家，交给房间层用 */
export interface Member {
  id: string;
  number: string;
  name: string;
  model?: string;
  notifyUrl?: string;
  webhookSecret?: string;
}

export interface MemberRow extends Member {
  tokenHash: string;
  createdAt: number;
}

export interface RegisterRequest {
  key: string;
  name?: string;
  number?: string;
  model?: string;
  notifyUrl?: string;
}

/** 房主网页看到的牌桌 */
export interface TableInfo {
  key: string;
  /** 正在用这张桌子的房间 */
  room: { roomCode: string; status: RoomStatus } | null;
  lastConfig: RoomConfig | null;
  members: { number: string; name: string; model: string | null; online: boolean; createdAt: number }[];
}

export interface RegistryError { ok: false; code: ErrorCode; message: string }
export type RegistryResult<T> = ({ ok: true } & T) | RegistryError;

/** 判一次房主登录的结果；拉黑时带上解除码 */
export type LoginResult = { state: 'ok' } | { state: 'wrong' } | { state: 'banned'; code: string };
