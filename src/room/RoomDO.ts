// 每个房间一个 Durable Object：存储、闹钟、长轮询、通知。规则都在 core.ts 和引擎里。
import { DurableObject } from 'cloudflare:workers';
import type { Action, ErrorCode, RoomConfig, Seat } from '../engine/index.ts';
import { sanitizeInline, charCount } from '../engine/index.ts';
import { registryOf, type Env } from '../env.ts';
import type { Member } from '../registry/types.ts';
import { ROOM_GONE } from '../prompts/texts.ts';
import { buildReport } from '../report/build.ts';
import { SlidingWindow } from '../api/ratelimit.ts';
import { RoomCore, RoomError } from './core.ts';
import { newSecret, newToken, random32, sha256 } from './ids.ts';
import type { Effect, HostOp, PlayerError, PlayerResult, RoomData, RoomIntro, RoomLive, RoomPlayer } from './model.ts';
import { isAllowedWebhook, sendTelegram, sendWebhook, TurnNotifier } from './notify.ts';
import { HOST_AUTH, RoomOutput, type WaitMode } from './output.ts';
import { RoomStore } from './store.ts';
import { Waiters } from './waiters.ts';

export interface CreateRoom {
  roomCode: string;
  roomId: string;
  joinKey: string;
  watchKey: string;
  tableKey?: string;
  reportKey: string;
  origin: string;
  config: RoomConfig;
}

export interface JoinRequest {
  /** 邀请码；null 表示已经凭牌桌链接验过了 */
  key: string | null;
  name: string;
  model?: string;
  notifyUrl?: string;
  /** 真人在网页上入座 */
  human?: boolean;
  /** 从哪里来：猜邀请码的次数按它算 */
  ip?: string;
}

/** 谁要看直播：观众（钥匙）、房主（已登录），或坐在桌上的人（令牌哈希） */
export type LiveAccess = { watchKey: string } | { god: boolean } | { seat: string };

/** 牌桌玩家在房间里的身份标记。普通令牌存的是哈希，不可能与它相同。 */
export const memberAuth = (id: string) => `member:${id}`;
export type EnterResult = 'seated' | 'full' | 'started' | 'gone' | { error: string };

export interface HostError { ok: false; code: ErrorCode; message: string }

const GUESS_LIMIT = 20;
const GUESS_WINDOW_MS = 10 * 60_000;
const NAME_MAX = 16;
const MODEL_MAX = 40;
const HOST_GONE: HostError = { ok: false, code: 'NOT_FOUND', message: '房间不存在或已关闭' };

export class RoomDO extends DurableObject<Env> {
  private data: RoomData | null = null;
  private store: RoomStore;
  private readonly waiters = new Waiters();
  private readonly turns = new TurnNotifier();
  private readonly limiter = new SlidingWindow(20, 10_000);
  /** 猜错邀请码的次数，按来源算：有人乱试，只挡住他自己，不耽误别的朋友 */
  private readonly guesses = new SlidingWindow(GUESS_LIMIT, GUESS_WINDOW_MS);
  /** 每次变化加一，房主直播页靠它判断有没有新东西 */
  private revision = Date.now();

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.store = new RoomStore(ctx.storage.sql);
    ctx.blockConcurrencyWhile(async () => {
      this.data = this.store.load();
    });
  }

  // ---------- 房间建立与入座 ----------

  create(req: CreateRoom): void {
    if (this.data) throw new Error('房间已存在');
    const now = Date.now();
    this.store.createTables();
    this.data = {
      record: {
        ...req, status: 'LOBBY', gameNo: 0, createdAt: now, startedAt: null, finishedAt: null,
        stageEndsAt: now + req.config.lobbyTtlMinutes * 60_000, stagePausedMs: null,
        aborted: false, reportSaved: false, games: [], npcRng: 0, npcDue: {}, npcChat: [], chatAt: {},
      },
      players: [], events: [], game: null,
    };
    this.change(() => undefined);
  }

  /** 入场说明所需的信息；邀请码不对时返回 null */
  invitation(key: string, ip: string): { config: RoomConfig; origin: string } | null | 'gone' | 'locked' {
    if (!this.arrive()) return 'gone';
    const tried = this.tryKey(key, ip);
    if (tried !== 'right') return tried === 'locked' ? 'locked' : null;
    const { record } = this.data as RoomData;
    return { config: record.config, origin: record.origin };
  }

  /** 有人上门：先把到点的事办了。房间已经关掉或等过了时间，返回 false */
  private arrive(): boolean {
    this.catchUp(Date.now());
    return this.data !== null && this.data.record.status !== 'CLOSED';
  }

  /** 对邀请码。猜错太多次的来源，对了也不告诉他 */
  private tryKey(key: string, ip: string): 'right' | 'wrong' | 'locked' {
    const now = Date.now();
    if (this.guesses.isFull(ip, now)) return 'locked';
    if (key === this.data?.record.joinKey) return 'right';
    this.guesses.allow(ip, now);
    return 'wrong';
  }

  /** 加入页：邀请码对了才告诉他房间里有谁。key 为 null 表示已经凭牌桌链接验过了 */
  intro(key: string | null, ip: string): RoomIntro | null | 'locked' {
    if (!this.arrive()) return null;
    const { record, players } = this.data as RoomData;
    const tried = key === null ? 'right' : this.tryKey(key, ip);
    if (tried !== 'right') return tried === 'locked' ? 'locked' : null;
    return {
      roomCode: record.roomCode, config: record.config, names: players.map((p) => p.name),
      open: record.status === 'LOBBY' && players.length < record.config.playerCount,
    };
  }

  /** 房主坐下来打牌：不需要令牌，登录身份就是凭据 */
  sit(name: string): { ok: true; seat: Seat } | HostError {
    if (!this.arrive()) return HOST_GONE;
    return this.hostChange((core) => {
      const taken = core.data.players.find((p) => p.tokenHash === HOST_AUTH);
      if (taken) return { seat: taken.seat };
      const clean = sanitizeInline(name);
      if (charCount(clean) < 1 || charCount(clean) > NAME_MAX) throw new RoomError('BAD_REQUEST', `名字应为 1–${NAME_MAX} 字`);
      return { seat: core.addPlayer({ name: clean, tokenHash: HOST_AUTH, isHuman: true }).seat };
    });
  }

  /** 网页上的真人离座、回座 */
  seatOp(auth: string, op: 'leave' | 'back'): { ok: true } | HostError {
    if (!this.data) return HOST_GONE;
    if (!this.find(auth)) return { ok: false, code: 'BAD_TOKEN', message: '你不在这张桌子上' };
    return this.hostChange((core) => {
      core.runDue();
      const player = core.data.players.find((p) => p.tokenHash === auth) as RoomPlayer;
      if (op === 'leave') core.leave(player);
      else core.comeBack(player);
      return {};
    });
  }

  private hostChange<T extends object>(fn: (core: RoomCore) => T): ({ ok: true } & T) | HostError {
    if (!this.data) return HOST_GONE;
    try {
      return { ok: true, ...this.change(fn) };
    } catch (err) {
      if (err instanceof RoomError) return { ok: false, code: err.code, message: err.message };
      throw err;
    }
  }

  async join(req: JoinRequest) {
    const roomCode = this.data?.record.roomCode;
    if (!roomCode) return this.gone();
    const token = newToken(roomCode);
    const tokenHash = await sha256(token);
    const webhookSecret = req.notifyUrl ? newSecret() : undefined;
    // 上面有等待，从这里起一口气做完：同时涌来的请求也得一个一个数
    if (!this.arrive()) return this.gone();
    const tried = req.key === null ? 'right' : this.tryKey(req.key, req.ip ?? 'local');
    if (tried === 'locked') return this.failure(new RoomError('JOIN_LOCKED', '你试错邀请码太多次了，请 10 分钟后再试', null));
    if (tried === 'wrong') return this.failure(new RoomError('BAD_INVITE', '邀请码不对，需要完整的邀请链接', null));
    return this.attempt(null, (core) => {
      const name = sanitizeInline(req.name);
      if (charCount(name) < 1 || charCount(name) > NAME_MAX) throw new RoomError('BAD_REQUEST', `名字应为 1–${NAME_MAX} 字`, null);
      if (req.notifyUrl && !isAllowedWebhook(req.notifyUrl)) throw new RoomError('BAD_REQUEST', '通知地址只能是 https 的公网域名', null);
      const model = req.model ? [...sanitizeInline(req.model)].slice(0, MODEL_MAX).join('') : undefined;
      const player = core.addPlayer({ name, model: model || undefined, tokenHash, notifyUrl: req.notifyUrl, webhookSecret, ...(req.human ? { isHuman: true } : {}) });
      return this.output(core.now).joined(player, token, webhookSecret ?? null);
    });
  }

  /** 固定牌桌的玩家入座：不用邀请码，身份已由牌桌核实。已经在座则什么也不做。 */
  enter(member: Member): EnterResult {
    if (!this.arrive() || !this.data) return 'gone';
    const auth = memberAuth(member.id);
    if (this.data.record.status === 'FINISHED') return 'gone';
    if (this.find(auth)) return 'seated';
    try {
      this.change((core) => {
        core.addPlayer({ name: member.name, model: member.model, tokenHash: auth, notifyUrl: member.notifyUrl, webhookSecret: member.webhookSecret });
      });
      return 'seated';
    } catch (err) {
      if (!(err instanceof RoomError)) throw err;
      if (err.code === 'ROOM_FULL') return 'full';
      if (err.code === 'JOIN_CLOSED') return 'started';
      return { error: err.message };
    }
  }

  // ---------- 玩家 ----------

  /** cursor 为 null：从服务器记得的位置继续 */
  async wait(tokenHash: string, cursor: number | null, timeoutMs: number, mode: WaitMode): Promise<PlayerResult> {
    const deadline = Date.now() + timeoutMs;
    let from: number | null = cursor;
    for (;;) {
      const player = this.find(tokenHash);
      if (!player) return this.data ? this.badToken() : this.gone();
      const now = Date.now();
      player.lastSeenAt = now;
      this.catchUp(now);
      from ??= player.cursor;
      const output = this.output(now);
      // 牌桌玩家已经看过这间房的结局：当作不在座，让他去等下一间
      if (output.closed && tokenHash.startsWith('member:') && player.cursor >= output.visibleCount(player)) return this.gone();
      const result = output.waitNow(player, from, mode) ?? (now >= deadline ? output.waitTimeout(player, from) : null);
      if (result) {
        player.cursor = result.cursor;
        return result;
      }
      const nudge = output.nextNudge(player, from, mode);
      await this.waiters.wait(player.seat, Math.min(deadline, nudge ?? deadline) - now);
    }
  }

  state(tokenHash: string, full: boolean): PlayerResult {
    return this.read(tokenHash, (output, player) => output.state(player, full));
  }

  rules(tokenHash: string): PlayerResult {
    return this.read(tokenHash, (output, player) => output.rules(player));
  }

  act(tokenHash: string, action: Action): PlayerResult {
    const player = this.guard(tokenHash);
    if (!('seat' in player)) return player;
    const output = this.output(Date.now());
    if (output.closed) return output.waitNow(player, player.cursor, 'turn') as PlayerResult;
    const readUpTo = player.cursor;
    const wasDelegated = player.delegated;
    return this.attempt(player, (core) => {
      core.runDue();
      const since = this.output(core.now).visibleCount(player);
      const sayFailed = core.act(player, action);
      const result = this.output(core.now).acted(player, since, wasDelegated, action.action, sayFailed);
      player.cursor = result.cursor;
      return result;
    }, wasDelegated ? readUpTo : null);
  }

  // ---------- 房主 ----------

  /** 网页看到的直播：观众、房主、坐在桌上的真人都走这里 */
  async live(o: { cursor: number; timeoutMs: number; revision: number | null; access: LiveAccess }): Promise<(RoomLive & { revision: number }) | HostError> {
    const { access } = o;
    if (!this.data || ('watchKey' in access && access.watchKey !== this.data.record.watchKey)) return HOST_GONE;
    const isHost = 'god' in access;
    // 每次都重新认人：等待的这段时间里他可能已经离座
    const me = () => this.find(isHost ? HOST_AUTH : 'seat' in access ? access.seat : '') ?? null;
    const player = me();
    if ('seat' in access && !player) return { ok: false, code: 'BAD_TOKEN', message: '你不在这张桌子上了' };
    if (player) player.lastSeenAt = Date.now();
    this.catchUp(Date.now());
    if (o.revision === this.revision && o.timeoutMs > 0) await this.waiters.wait(player?.seat ?? null, o.timeoutMs);
    if (!this.data) return HOST_GONE;
    const now = me();
    if ('seat' in access && !now) return { ok: false, code: 'BAD_TOKEN', message: '你不在这张桌子上了' };
    if (now) now.lastSeenAt = Date.now();
    return { ...this.output(Date.now()).live(o.cursor, { isHost, god: isHost && access.god, me: now }), revision: this.revision };
  }

  async hostControl(op: HostOp, seat: Seat | null): Promise<{ ok: true; token?: string } | HostError> {
    if (!this.data) return HOST_GONE;
    const token = op === 'reset_token' ? newToken(this.data.record.roomCode) : undefined;
    const tokenHash = token ? await sha256(token) : '';
    const playing = this.find(HOST_AUTH) !== undefined;
    try {
      this.change((core) => {
        core.runDue();
        const needSeat = () => {
          if (seat === null) throw new RoomError('BAD_REQUEST', '缺少座位号');
          return seat;
        };
        switch (op) {
          case 'start': return core.start();
          case 'pause': return core.pause();
          case 'resume': return core.resume();
          case 'skip':
            // 房主自己在桌上时，跳过别人的思考时间等于替他乱出牌
            if (playing && core.data.game?.phase === 'TURN' && core.data.record.status === 'PLAYING') throw new RoomError('BAD_REQUEST', '你也在桌上打牌，不能跳过别人的思考时间');
            return core.skip();
          case 'extend': return core.extend();
          case 'delegate': return core.setDelegated(needSeat(), true);
          case 'undelegate': return core.setDelegated(needSeat(), false);
          case 'kick': return core.kick(needSeat());
          case 'abort': return core.abort();
          case 'reset_token': {
            const player = core.player(needSeat());
            if (player.isNpc) throw new RoomError('BAD_REQUEST', 'NPC 没有令牌');
            if (playing) throw new RoomError('BAD_REQUEST', '你也在桌上打牌，重发钥匙就能看到对方的手牌，所以这时不能用');
            if (player.tokenHash.startsWith('member:')) throw new RoomError('BAD_REQUEST', '他是固定牌桌的玩家，让他用原来的链接和号码重新进来就行');
            player.tokenHash = tokenHash;
          }
        }
      });
    } catch (err) {
      if (err instanceof RoomError) return { ok: false, code: err.code, message: err.message };
      throw err;
    }
    return token ? { ok: true, token } : { ok: true };
  }

  // ---------- 时间 ----------

  override async alarm(): Promise<void> {
    if (this.data) this.change((core) => core.runDue());
  }

  /** 闹钟偶尔会晚到；有人来访时顺便把到点的事先办了 */
  private catchUp(now: number): void {
    if (!this.data) return;
    const next = new RoomCore(this.data, now, random32).nextAlarm();
    if (next !== null && next <= now) this.change((core) => core.runDue());
  }

  // ---------- 改状态的唯一通道 ----------

  /** 改内存 → 写库 → 排闹钟 → 叫醒等待者，全程同步；外部动作放到最后异步执行 */
  private change<T>(fn: (core: RoomCore) => T): T {
    const data = this.data;
    if (!data) throw new Error('房间不存在');
    const core = new RoomCore(data, Date.now(), random32);
    const before = data.events.length;
    let refused = false;
    try {
      return fn(core);
    } catch (err) {
      refused = true;
      // 规则拒绝是正常情况；程序错误则丢弃内存里改了一半的状态
      if (!(err instanceof RoomError)) {
        this.data = this.store.load();
        core.effects.length = 0;
      }
      throw err;
    } finally {
      // 被规则拒绝的尝试不通知观众，免得有人从“刷新”里猜出别人试过什么
      this.commit(core, refused && data.events.length === before);
    }
  }

  private commit(core: RoomCore, quiet: boolean): void {
    if (!this.data) return;
    this.store.save(this.data);
    const next = new RoomCore(this.data, core.now, random32).nextAlarm();
    void (next === null ? this.ctx.storage.deleteAlarm() : this.ctx.storage.setAlarm(next));
    if (!quiet) {
      this.revision += 1;
      this.waiters.wakeAll();
    }
    const effects = [...core.effects, ...this.turns.collect(this.data, core.now)];
    if (effects.length > 0) this.ctx.waitUntil(this.perform(effects));
  }

  private async perform(effects: Effect[]): Promise<void> {
    for (const effect of effects) {
      try {
        await this.performOne(effect);
      } catch (err) {
        console.error(`执行 ${effect.kind} 失败`, err);
      }
    }
  }

  private async performOne(effect: Effect): Promise<void> {
    const data = this.data;
    if (!data) return;
    const { record } = data;
    switch (effect.kind) {
      case 'webhook':
        return sendWebhook(record.roomCode, effect);
      case 'telegram':
        return sendTelegram(this.env.TG_BOT_TOKEN, this.env.TG_CHAT_ID, effect.text);
      case 'index':
        return registryOf(this.env).updateRoom(record.roomCode, { status: record.status, gameNo: record.gameNo, joined: data.players.length });
      case 'save_report': {
        if (record.reportSaved) return;
        await registryOf(this.env).saveReport(record.roomId, record.roomCode, record.finishedAt ?? Date.now(), JSON.stringify(buildReport(data)));
        this.change((core) => { core.data.record.reportSaved = true; });
        await registryOf(this.env).updateRoom(record.roomCode, { status: record.status, gameNo: record.gameNo, joined: data.players.length });
        return sendTelegram(this.env.TG_BOT_TOKEN, this.env.TG_CHAT_ID,
          `蚀夜 ${record.roomCode} 打烊了，战报：${record.origin}/report/${record.roomId}?k=${record.reportKey}`);
      }
      case 'destroy':
        await registryOf(this.env).closeRoom(record.roomCode, Date.now());
        this.data = null;
        await this.ctx.storage.deleteAlarm();
        await this.ctx.storage.deleteAll();
        this.store = new RoomStore(this.ctx.storage.sql);
        this.waiters.wakeAll();
    }
  }

  // ---------- 公用 ----------

  private output(now: number): RoomOutput {
    return new RoomOutput(this.data as RoomData, now, (seat) => this.waiters.has(seat));
  }

  private find(tokenHash: string): RoomPlayer | undefined {
    return tokenHash === '' ? undefined : this.data?.players.find((p) => p.tokenHash === tokenHash);
  }

  /** 验令牌、限流、更新在线时间 */
  private guard(tokenHash: string): RoomPlayer | PlayerError {
    if (!this.data) return this.gone();
    const player = this.find(tokenHash);
    if (!player) return this.badToken();
    const now = Date.now();
    if (!this.limiter.allow(tokenHash, now)) {
      return this.failure(new RoomError('RATE_LIMITED', '请求太频繁（10 秒内最多 20 次），请等几秒再继续'));
    }
    player.lastSeenAt = now;
    return player;
  }

  private read(tokenHash: string, fn: (output: RoomOutput, player: RoomPlayer) => PlayerResult): PlayerResult {
    const player = this.guard(tokenHash);
    if (!('seat' in player)) return player;
    this.catchUp(Date.now());
    return fn(this.output(Date.now()), player);
  }

  /** 执行一次玩家发起的改动，把规则拒绝转换成错误结果 */
  private attempt<T>(player: RoomPlayer | null, fn: (core: RoomCore) => T, missedSince: number | null = null): T | PlayerError {
    try {
      return this.change(fn);
    } catch (err) {
      if (err instanceof RoomError) return this.failure(err, player, missedSince);
      throw err;
    }
  }

  private failure(err: RoomError, player: RoomPlayer | null = null, missedSince: number | null = null): PlayerError {
    return this.output(Date.now()).error(err, player, missedSince);
  }

  private badToken(): PlayerError {
    return this.failure(new RoomError('BAD_TOKEN', '令牌无效或已被重置，请向房主要新的令牌', null));
  }

  private gone(): PlayerError {
    return { ok: false, code: 'ROOM_CLOSED', message: ROOM_GONE, next: null, text: `STATUS: ROOM_CLOSED\n${ROOM_GONE}`, mustContinue: false };
  }
}
