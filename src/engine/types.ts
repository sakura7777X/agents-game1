// 引擎的数据类型。只描述数据，不含任何逻辑。

export type Mode = 'classic' | 'devil';
export type Suit = 'sun' | 'star' | 'moon';
export type Kind = Suit | 'nyx' | 'hemera';
export type Timing = 'fast' | 'normal' | 'slow';
/** 1..N */
export type Seat = number;

export interface Card {
  kind: Kind;
  /** 这一轮的恶魔牌：恶魔模式下，本轮牌型里有一张带恶魔印 */
  mark?: true;
}

export interface RoomConfig {
  mode: Mode;
  playerCount: number;
  gamesPerRoom: number;
  npcFill: boolean;
  autoStart: boolean;
  autoDelegate: boolean;
  timing: Timing;
  seatMode: 'random' | 'join';
  lobbyTtlMinutes: number;
  /** 仅供本地测试加速：所有时长乘以这个数。线上不设置，等于 1。 */
  timeScale?: number;
}

export interface Player {
  seat: Seat;
  name: string;
  model?: string;
  isNpc: boolean;
  /** 坐在网页前的真人 */
  isHuman?: boolean;
  /** 暂由 NPC 托管 */
  delegated: boolean;
  tokenHash: string;
  lastSeenAt: number;
  consecutiveTimeouts: number;
  notifyUrl?: string;
  webhookSecret?: string;
}

/**
 * DEAL 发牌 → TURN 某人出牌或质疑 → CALL 质疑喊出、牌还没翻 → REVEAL 翻牌见分晓
 * → FACE 受罚者拨动蚀盘 → FATE 结果揭晓 →（还有人要受罚则回到 FACE）→ 下一轮 DEAL 或 GAME_OVER
 */
export type Phase = 'DEAL' | 'TURN' | 'CALL' | 'REVEAL' | 'FACE' | 'FATE' | 'GAME_OVER';
export type Verdict = 'lie' | 'truth' | 'devil';

/** 每人一面蚀盘：六个月亮，其中一个会全食。位置开局定死，跨轮保留。 */
export interface Dial {
  /** 会全食的是第几个（1–6），对所有人保密，直到打完 */
  fate: number;
  /** 已经拨过几个 */
  used: number;
}

export interface GameState {
  gameNo: number;
  rngState: number;
  seats: Seat[];
  alive: Record<Seat, boolean>;
  dials: Record<Seat, Dial>;
  round: number;
  /** 本局第几手，用来区分每一次“轮到你” */
  move: number;
  suit: Suit;
  /** 这一轮恶魔牌是否生效（恶魔模式且至少 3 人存活） */
  devil: boolean;
  hands: Record<Seat, Card[]>;
  phase: Phase;
  phaseEndsAt: number;
  pausedRemainingMs?: number;
  pausedAt?: number;
  turn: Seat | null;
  /** 上一手牌：只有这一手能被质疑 */
  last: { seat: Seat; cards: Card[] } | null;
  /** 这一轮桌上一共扣了几张 */
  pile: number;
  call?: { caller: Seat; accused: Seat; verdict: Verdict };
  /** 正在拨盘和还要拨盘的人 */
  queue: Seat[];
  /** 出局顺序，先出局的在前 */
  fallen: Seat[];
  result?: { winner: Seat; endedAt: number };
}

export type Action =
  | { action: 'play'; cards: number[]; say?: string }
  | { action: 'call'; say?: string }
  | { action: 'say'; text: string };

export type ActionName = Action['action'];
/** 引擎只认出牌和质疑；聊天由房间层处理 */
export type Move = Extract<Action, { action: 'play' | 'call' }>;

export type Input = { kind: 'action'; seat: Seat; act: Move } | { kind: 'tick' };

export interface ReduceCtx {
  now: number;
  config: RoomConfig;
  players: Pick<Player, 'seat' | 'name' | 'isNpc' | 'delegated'>[];
}

/** host：只有房主的上帝视角和赛后报告能看 */
export type Visibility = 'public' | `seat:${number}` | 'host';

export type EventType =
  | 'room' | 'seat' | 'delegate' | 'timeout' | 'chat'
  | 'game_start' | 'round' | 'hand' | 'play' | 'play_detail' | 'call' | 'reveal' | 'face' | 'fate' | 'game_over';

export interface GameEvent {
  /** 房间内单调递增 */
  seq: number;
  game: number;
  round: number;
  phase: Phase | 'LOBBY';
  type: EventType;
  visibility: Visibility;
  data: Record<string, unknown>;
  /** 渲染好的中文 */
  text: string;
  ts: number;
}

export type EngineEvent = Omit<GameEvent, 'seq' | 'ts'>;

export type ErrorCode =
  | 'BAD_TOKEN' | 'ROOM_CLOSED' | 'NOT_YOUR_TURN' | 'WRONG_PHASE' | 'BAD_CARDS' | 'MUST_CALL' | 'CANNOT_CALL'
  | 'TOO_LONG' | 'COOLDOWN' | 'DEAD' | 'PAUSED' | 'RATE_LIMITED'
  | 'BAD_REQUEST' | 'BAD_INVITE' | 'ROOM_FULL' | 'NAME_TAKEN' | 'JOIN_CLOSED' | 'JOIN_LOCKED' | 'NOT_FOUND'
  | 'NUMBER_TAKEN' | 'NOT_REGISTERED' | 'TABLE_BUSY';

export interface ActionError { code: ErrorCode; message: string }

export interface ReduceResult {
  state: GameState;
  events: EngineEvent[];
  error?: ActionError;
  /** 本次因超时而被系统代为行动的座位 */
  timeouts: Seat[];
}

export interface Pending {
  action: 'play' | 'call';
  label: string;
  prompt: string;
  canPlay: boolean;
  canCall: boolean;
  /** 建议直接照抄的命令 */
  command: string;
  deadline: number;
}
