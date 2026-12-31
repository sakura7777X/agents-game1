// 房间层的数据结构。
import type { Card, ErrorCode, GameEvent, GameState, HostView, Pending, Player, PlayerView, PublicView, RoomConfig, Seat, Status } from '../engine/index.ts';

export type RoomStatus = 'LOBBY' | 'STARTING' | 'PLAYING' | 'INTERMISSION' | 'FINISHED' | 'CLOSED';

export interface GameSummary {
  game: number;
  startedAt: number;
  endedAt: number | null;
  rounds: number;
  winner: Seat | null;
}

export interface RoomRecord {
  roomCode: string;
  roomId: string;
  joinKey: string;
  /** 观战链接里的钥匙：只能看公开内容 */
  watchKey: string;
  /** 开在固定牌桌上的房间才有 */
  tableKey?: string;
  reportKey: string;
  origin: string;
  config: RoomConfig;
  status: RoomStatus;
  gameNo: number;
  createdAt: number;
  startedAt: number | null;
  finishedAt: number | null;
  /** 大厅关闭、倒计时开局、局间结束、销毁房间的时刻 */
  stageEndsAt: number | null;
  /** 局间休息被暂停时剩余的毫秒 */
  stagePausedMs: number | null;
  aborted: boolean;
  reportSaved: boolean;
  games: GameSummary[];
  npcRng: number;
  /** 每个 NPC 或托管座位的下一次行动时刻 */
  npcDue: Record<Seat, number>;
  /** NPC 准备说的话 */
  npcChat: { seat: Seat; at: number; text: string }[];
  /** 每个座位上次说话的时刻 */
  chatAt: Record<Seat, number>;
  /** 牌局没有动静的这段时间里，每个 agent 已经说了几句。旧房间没有这一项。 */
  chatRun?: Record<Seat, number>;
  joinFails: number;
  joinLockedUntil: number;
}

export interface RoomPlayer extends Player {
  /** 该玩家已读到第几条（按他可见的消息计数） */
  cursor: number;
  totalTimeouts: number;
  everDelegated: boolean;
}

export interface RoomData {
  record: RoomRecord;
  players: RoomPlayer[];
  events: GameEvent[];
  game: GameState | null;
}

export type Presence = 'online' | 'maybe' | 'offline';

export interface PlayerOutput {
  ok: true;
  status: Status;
  /** 这份结果来自哪间房；还没开房时没有 */
  room?: string;
  cursor: number;
  text: string;
  pending: Pending | null;
  deadline: number | null;
  next: string | null;
  mustContinue: boolean;
  /** 因等待超时而返回；命令行据此决定是否继续等 */
  timedOut?: boolean;
  view?: PlayerView | null;
}

export interface PlayerError {
  ok: false;
  code: ErrorCode;
  message: string;
  next: string | null;
  text: string;
  mustContinue: boolean;
}

export type PlayerResult = PlayerOutput | PlayerError;

export interface LiveSeat {
  seat: Seat;
  name: string;
  model: string | null;
  isNpc: boolean;
  isHuman: boolean;
  /** 坐在这里的就是房主 */
  isHost: boolean;
  /** 固定牌桌的登记玩家：没有单独的令牌可重置 */
  isMember: boolean;
  delegated: boolean;
  presence: Presence;
  consecutiveTimeouts: number;
  /** 本房间赢了几局 */
  wins: number;
}

export interface LiveEvent { seq: number; game: number; round: number; type: string; data: Record<string, unknown>; text: string; ts: number }

/** 只有房主能看到的房间信息 */
export interface HostInfo {
  roomId: string;
  inviteUrl: string;
  inviteMessage: string;
  /** 发给真人朋友的链接 */
  playUrl: string;
  watchUrl: string;
  reportUrl: string;
  reportSaved: boolean;
  isTable: boolean;
  /** 房主自己也在桌上打牌：只能看到自己的手牌，也不能重发别人的钥匙 */
  playing: boolean;
}

/** 坐在桌上的人在网页里能看到的自己那一份 */
export interface MySeat {
  seat: Seat;
  name: string;
  alive: boolean;
  hand: Card[];
  delegated: boolean;
  /** 现在能做什么；没轮到则为 null */
  can: { play: boolean; call: boolean } | null;
  /** 从这个时刻起可以再说一句 */
  chatFrom: number;
}

export interface RoomLive {
  ok: true;
  cursor: number;
  now: number;
  room: {
    roomCode: string; status: RoomStatus; gameNo: number; config: RoomConfig; stageEndsAt: number | null;
    paused: boolean; remainingMs: number | null; aborted: boolean;
  };
  host: HostInfo | null;
  me: MySeat | null;
  seats: LiveSeat[];
  view: PublicView | HostView | PlayerView | null;
  events: LiveEvent[];
}

export type HostOp =
  | 'start' | 'pause' | 'resume' | 'skip' | 'extend' | 'delegate' | 'undelegate' | 'reset_token' | 'kick' | 'abort';

/** 需要在写库之后执行的外部动作 */
export type Effect =
  | { kind: 'webhook'; seat: Seat; url: string; secret: string; action: string; deadline: number }
  | { kind: 'telegram'; text: string }
  | { kind: 'index' }
  | { kind: 'save_report' }
  | { kind: 'destroy' };

/** 加入页要显示的内容：不含任何手牌 */
export interface RoomIntro {
  roomCode: string;
  config: RoomConfig;
  open: boolean;
  names: string[];
}
